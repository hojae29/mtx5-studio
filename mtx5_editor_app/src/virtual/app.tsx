import { CableIcon, DownloadIcon, FolderOpenIcon, PowerIcon, RotateCcwIcon, SendIcon, SettingsIcon, Trash2Icon, UnplugIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toaster, toast } from "@/components/ui/toast"
import { HAS_HID } from "@/lib/hid"
import { parseSysex } from "@/lib/mtx5.js"
import { cn } from "@/lib/utils"
import { attachLcd, clearSent, connectEditor, hasRules, importDevice, loadSample, openMenu, openSettings, powerCycle, press, receive, release, savedSysex, showDevice, startLive, stopLive, useMachine } from "@/virtual/machine"

const LED = ["꺼짐", "파랑", "빨강", "보라"]
const LED_COLORS = ["bg-led-0", "bg-led-1", "bg-led-2", "bg-led-3"]
const notify = (title: string, type?: "error") => void toast.add({ title, type, timeout: type ? 8000 : 4000 })

function FootSwitch({ n, name, mark, front }: { n: number; name: string; mark: string; front?: boolean }) {
  const { leds, held } = useMachine()
  const isKey = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter"
  const cap = <span className="mtx5-cap" />
  return (
    <button
      type="button"
      className="mtx5-switch"
      data-down={held[n]}
      aria-label={`${n + 1}번 스위치, LED ${LED[leds[n]]}`}
      onPointerDown={(e) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        press(n)
      }}
      onPointerUp={() => release(n)}
      onPointerCancel={() => release(n)}
      onKeyDown={(e) => isKey(e) && !e.repeat && press(n)}
      onKeyUp={(e) => isKey(e) && release(n)}
    >
      <b>{name}</b>
      {!front && cap}
      <span className="mtx5-marks">
        <span>#{n + 1}</span>
        <span className={cn("mtx5-led", LED_COLORS[leds[n]])} />
        <span>{mark}</span>
      </span>
      {front && cap}
    </button>
  )
}

function Device() {
  return (
    <div className="mtx5">
      <div className="mtx5-body">
        <FootSwitch n={3} name="PAGE" mark={"ENTER\n/SAVE"} />
        <div>
          <div className="mtx5-brand">
            MTX-5
            <small>
              MIDI CONTROLLER
              <br />
              MusicomLAB
            </small>
          </div>
          <canvas ref={attachLcd} width={1024} height={512} role="img" aria-label="MTX-5 화면" className="mtx5-lcd" />
        </div>
        <FootSwitch n={4} name="TAP" mark={"▲\n▲"} />
        <div className="mtx5-front">
          <FootSwitch n={0} name="P1" mark="▼" front />
          <span className="mtx5-bank">BANK DOWN</span>
          <FootSwitch n={1} name="P2" mark="▲" front />
          <span className="mtx5-bank">BANK UP</span>
          <FootSwitch n={2} name="P3" mark={"▼\n▼"} front />
        </div>
      </div>
    </div>
  )
}

const SIGNALS = [
  { value: "sysex", label: "SysEx" },
  { value: "cc", label: "CC" },
  { value: "pc", label: "PC" },
  { value: "on", label: "Note On" },
  { value: "off", label: "Note Off" },
]
function Pick({ label, value, items, onChange, className }: { label: string; value: string; items: { value: string; label: string }[]; onChange: (v: string) => void; className?: string }) {
  return (
    <Select items={items} value={value} onValueChange={(v) => v !== null && onChange(v)}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="w-auto min-w-(--anchor-width)">
        <SelectGroup>
          {items.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
/** 다른 기기가 MTX-5의 MIDI IN으로 보내는 신호를 대신 보낸다. */
function MidiIn() {
  const { ready } = useMachine()
  const [kind, setKind] = useState("sysex")
  const [slot, setSlot] = useState("")
  const [text, setText] = useState("")
  const [numbers, setNumbers] = useState({ channel: "1", number: "0", value: "127", pc: "1" })
  const saved = ready && kind === "sysex" ? savedSysex() : []
  const items = [...saved.map((s) => ({ value: String(s.n), label: `${s.n} ${s.name}` })), { value: "", label: "직접 입력" }]
  const chosen = items.some((o) => o.value === slot) ? slot : ""
  const field = (key: keyof typeof numbers, label: string, min: number, max: number) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input type="number" required min={min} max={max} step={1} className="text-foreground tabular-nums" value={numbers[key]} onChange={(e) => setNumbers({ ...numbers, [key]: e.target.value })} />
    </label>
  )
  const send = () => {
    const [channel, number, value, pc] = [Number(numbers.channel) - 1, Number(numbers.number), Number(numbers.value), Number(numbers.pc) - 1]
    if (kind === "pc") return receive([0xc0 | channel, pc])
    if (!hasRules()) return notify("MIDI IN 규칙이 없어 동작하지 않습니다. 에디터의 MIDI IN 탭에서 규칙을 추가하고 업로드하세요.", "error")
    if (kind !== "sysex") return receive([{ cc: 0xb0, on: 0x90, off: 0x80 }[kind]! | channel, number, value])
    try {
      const body = chosen ? saved.find((s) => String(s.n) === chosen)!.body : parseSysex(text)
      if (!body.length) throw new Error("보낼 SysEx를 입력하세요.")
      receive([0xf0, ...body, 0xf7])
    } catch (e) {
      notify((e as Error).message, "error")
    }
  }
  return (
    <section className="shrink-0 border-b">
      <div className="flex h-12 items-center border-b px-4">
        <h2 className="font-semibold">MIDI IN</h2>
      </div>
      <form
        className="flex flex-col gap-2 p-4"
        onKeyDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <div className="flex gap-2">
          <Pick label="보낼 신호" className="flex-1" value={kind} items={SIGNALS} onChange={setKind} />
          <Button type="submit" disabled={!ready}>
            <SendIcon data-icon="inline-start" />
            보내기
          </Button>
        </div>
        {kind === "sysex" ? (
          <>
            <Pick label="보낼 SysEx" className="w-full" value={chosen} items={items} onChange={setSlot} />
            {!chosen && <Input aria-label="SysEx 내용" className="font-mono" placeholder="F0 … F7" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />}
          </>
        ) : (
          <div className="flex gap-2">
            {field("channel", "채널", 1, 16)}
            {kind === "pc" ? (
              field("pc", "PC 번호", 1, 128)
            ) : (
              <>
                {field("number", kind === "cc" ? "CC 번호" : "음 번호", 0, 127)}
                {field("value", kind === "cc" ? "값" : "세기", 0, 127)}
              </>
            )}
          </div>
        )}
      </form>
    </section>
  )
}

function MidiOut() {
  const { sent } = useMachine()
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <h2 className="font-semibold">MIDI OUT</h2>
        <Button variant="ghost-destructive" size="sm" disabled={!sent.length} onClick={clearSent}>
          <Trash2Icon data-icon="inline-start" />
          비우기
        </Button>
      </div>
      {sent.length ? (
        <ol aria-live="polite" className="min-h-0 flex-1 divide-y overflow-y-auto">
          {sent.map((m) => (
            <li key={m.id} className="px-4 py-2 text-sm">
              {m.text}
              <code className="block text-xs wrap-anywhere text-muted-foreground">{m.bytes}</code>
            </li>
          ))}
        </ol>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>아직 보낸 MIDI가 없습니다</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  )
}

function Editor() {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => connectEditor(frame.current!.contentWindow!), [])
  return <iframe ref={frame} src="mtx5_editor.html#virtual" allow="hid *" title="MTX-5 에디터" className="block size-full border-0" />
}

/** 실제 MTX-5의 설정을 시뮬레이터로 복사한다. MTX-5에서는 읽기만 한다. */
function ImportButton({ disabled, editorOpened }: { disabled: boolean; editorOpened: boolean }) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const stopped = useRef(false)
  const reading = !!progress
  useEffect(() => {
    if (!reading) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault() // 읽는 중에 닫으면 MTX-5의 풋스위치가 멈춘 채로 남는다
    addEventListener("beforeunload", warn)
    return () => removeEventListener("beforeunload", warn)
  }, [reading])
  const run = async () => {
    stopped.current = false
    setProgress({ done: 0, total: 0 })
    try {
      await importDevice((done, total) => {
        if (stopped.current) throw new Error("불러오기를 중단했습니다. 시뮬레이터의 설정은 그대로입니다.")
        setProgress({ done, total })
      })
      notify("시뮬레이터를 기기의 설정으로 다시 켰습니다." + (editorOpened ? " 에디터에서는 설정을 다시 불러오세요." : ""))
    } catch (e) {
      notify((e as Error).message, stopped.current ? undefined : "error")
    }
    setProgress(null)
  }
  return (
    <>
      <Button variant="ghost" disabled={disabled || !HAS_HID || reading} title={HAS_HID ? undefined : "맥의 Chrome이나 Edge에서 사용할 수 있습니다"} onClick={run}>
        <DownloadIcon data-icon="inline-start" />
        기기에서 불러오기
      </Button>
      <Dialog open={reading}>
        <DialogContent showCloseButton={false} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>기기에서 설정을 불러오는 중</DialogTitle>
            <DialogDescription>1분 정도 걸립니다. 그동안 MTX-5의 풋스위치가 멈춥니다.</DialogDescription>
          </DialogHeader>
          <Progress aria-label="불러오기" value={progress?.total ? (progress.done / progress.total) * 100 : 0} />
          <p className="text-muted-foreground tabular-nums">{progress?.total ? `${progress.done} / ${progress.total}` : "MTX-5에 연결하는 중입니다."}</p>
          <DialogFooter>
            <Button variant="outline" disabled={!progress?.total} onClick={() => (stopped.current = true)}>
              중단
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function VirtualApp() {
  const { ready, error, live } = useMachine()
  const [view, setView] = useState(location.hash === "#editor" ? "editor" : "device")
  const [opened, setOpened] = useState(view === "editor") // 한 번 연 에디터는 고친 내용이 남도록 닫지 않는다
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => showDevice(view === "device"), [view])
  useEffect(() => {
    if (view !== "device") return
    const key = (e: KeyboardEvent) => (/^[1-5]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey ? Number(e.key) - 1 : -1)
    const down = (e: KeyboardEvent) => void (key(e) >= 0 && !e.repeat && press(key(e)))
    const up = (e: KeyboardEvent) => void (key(e) >= 0 && release(key(e)))
    const all = () => [0, 1, 2, 3, 4].forEach(release)
    addEventListener("keydown", down)
    addEventListener("keyup", up)
    addEventListener("blur", all)
    return () => {
      all()
      removeEventListener("keydown", down)
      removeEventListener("keyup", up)
      removeEventListener("blur", all)
    }
  }, [view])

  return (
    <Toaster>
      <Tabs
        value={view}
        onValueChange={(v) => {
          setView(v)
          if (v === "editor") setOpened(true)
        }}
        className="h-dvh gap-0"
      >
        <header className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 lg:px-4">
          <h1 className="font-semibold">MTX-5 시뮬레이터</h1>
          <TabsList>
            <TabsTrigger value="device" className="px-2.5">
              시뮬레이터
            </TabsTrigger>
            <TabsTrigger value="editor" className="px-2.5">
              에디터
            </TabsTrigger>
          </TabsList>
          {view === "device" && live && <Badge>기기 연동 중</Badge>}
          {view === "device" && live && (
            <Button variant="outline" className="ml-auto" onClick={stopLive}>
              <UnplugIcon data-icon="inline-start" />
              연동 끄기
            </Button>
          )}
          {view === "device" && !live && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button variant="ghost" disabled={!ready || !HAS_HID} title={HAS_HID ? undefined : "맥의 Chrome이나 Edge에서 사용할 수 있습니다"} onClick={() => startLive((message) => notify(message, "error"))}>
                <CableIcon data-icon="inline-start" />
                기기와 연동
              </Button>
              <ImportButton disabled={!ready} editorOpened={opened} />
              <Button variant="ghost" disabled={!ready} onClick={() => file.current?.click()}>
                <FolderOpenIcon data-icon="inline-start" />
                설정 파일 열기
              </Button>
              <Button
                variant="ghost"
                disabled={!ready}
                onClick={() => {
                  loadSample()
                  notify("시뮬레이터를 예시 설정으로 다시 켰습니다.")
                }}
              >
                <RotateCcwIcon data-icon="inline-start" />
                예시 설정 불러오기
              </Button>
              <Button
                variant="outline"
                disabled={!ready}
                onClick={() => {
                  powerCycle()
                  notify("전원을 껐다 켰습니다.")
                }}
              >
                <PowerIcon data-icon="inline-start" />
                전원 껐다 켜기
              </Button>
            </div>
          )}
        </header>
        <TabsContent value="device" keepMounted className="min-h-0">
          <div className={cn("grid h-full overflow-y-auto", !live && "grid-rows-[auto_minmax(12rem,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1 lg:overflow-hidden")}>
            <div className="flex flex-col items-center gap-4 p-4 lg:overflow-y-auto lg:p-6">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="w-full max-w-[clamp(20rem,calc((100dvh-11rem)*1.45),60rem)]">
                <Device />
                <div className="mt-3 flex justify-end">
                  <Button variant="outline" disabled={!ready} title="4번과 5번을 함께 밟습니다" onClick={openMenu}>
                    <SettingsIcon data-icon="inline-start" />
                    설정 메뉴 (4+5번)
                  </Button>
                </div>
              </div>
            </div>
            {/* 시뮬레이터의 MIDI이다. 실제 MTX-5가 주고받는 MIDI는 볼 수 없다. */}
            <div className={cn("flex min-h-0 flex-col border-t lg:border-t-0 lg:border-l", live && "hidden")}>
              <MidiIn />
              <MidiOut />
            </div>
          </div>
        </TabsContent>
        <TabsContent value="editor" keepMounted className="min-h-0">
          {opened && <Editor />}
        </TabsContent>
      </Tabs>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const chosen = e.target.files?.[0]
          e.target.value = ""
          if (!chosen) return
          try {
            await openSettings(chosen)
            notify("시뮬레이터를 파일의 설정으로 다시 켰습니다.")
          } catch (x) {
            notify((x as Error).message, "error")
          }
        }}
      />
    </Toaster>
  )
}
