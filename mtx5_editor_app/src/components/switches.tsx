// 스위치 화면. 왼쪽(좁으면 위)의 MTX-5 모양 판에서 고르고, 오른쪽에서 고친다.
import { ArrowLeftRightIcon, ChevronDownIcon, ClipboardPasteIcon, CopyIcon, EraserIcon, EllipsisIcon, PlusIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Choice, Led, LedPick, NameRow, NumberInput, Pick, Row } from "@/components/controls"
import { Messages } from "@/components/messages"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { FieldGroup } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FUNCTIONS, FUNCTION_GROUPS, pressSummary, showsPreset, switchTitle } from "@/lib/describe"
import { commit, isChanged, notify, pageCount, setUi, store, ui } from "@/lib/editor"
import { drawPage } from "@/lib/lcd"
import { HOLD_TYPES, T, getText, swapPages, swapSwitches } from "@/lib/mtx5.js"
import { readyPresets } from "@/lib/presets"
import { cn } from "@/lib/utils"

/** 쓰는 페이지 수를 바꾼다. Page+/-로 오가는 수가 같았으면 함께 바꾼다. */
export const setPageCount = (n: number) => {
  commit("사용 페이지 수", (d) => {
    const g = d(T.GLOBAL, 0)
    g[45] = g[45] === g[46] ? n - 1 : Math.min(g[45], n - 1)
    g[46] = n - 1
  })
  setUi({ page: Math.min(ui.page, n - 1) })
}

/** 페이지를 서로 바꾸고, 옮긴 내용을 따라가서 보여 준다. */
async function exchangePages(from: number, to: number) {
  if (!(await readyPresets("프리셋에는 페이지마다 켤 스위치가 저장되어 있습니다. 페이지만 교환하면 프리셋을 호출했을 때 다른 스위치가 켜질 수 있습니다.", "페이지만 교환"))) return
  if (!commit("페이지 교환", (d) => swapPages(store, d, from, to))) return
  setUi({ page: to })
  notify(`${from + 1}페이지와 ${to + 1}페이지를 서로 교환했습니다.`)
}

function PageTab({ p }: { p: number }) {
  const [over, setOver] = useState(false)
  const DRAG = "text/mtx5-page"
  return (
    <ToggleGroupItem
      value={String(p)}
      draggable
      onDragStart={(e) => e.dataTransfer.setData(DRAG, String(p))}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const from = e.dataTransfer.getData(DRAG)
        if (from && Number(from) !== p) exchangePages(Number(from), p)
      }}
      className={cn(over && "ring-2 ring-primary")}
    >
      <span className="tabular-nums">{p + 1}</span>
      {store.pageName(p)}
    </ToggleGroupItem>
  )
}

function Pages() {
  const pages = pageCount()
  return (
    <div className="flex items-center gap-1 overflow-x-auto p-0.5">
      <ToggleGroup aria-label="페이지" variant="outline" spacing={1} value={[String(ui.page)]} onValueChange={(v) => v.length && setUi({ page: Number(v[0]) })}>
        {Array.from({ length: pages }, (_, p) => (
          <PageTab key={p} p={p} />
        ))}
      </ToggleGroup>
      {pages < 8 && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="페이지 추가"
          title="페이지 추가"
          onClick={() => {
            setPageCount(pages + 1)
            setUi({ page: pages, target: "page" })
          }}
        >
          <PlusIcon />
        </Button>
      )}
    </div>
  )
}

/** MTX-5가 실제로 그리는 화면과 같은 그림 */
function Lcd() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const name = store.pageName(ui.page)
  const switches = [0, 1, 2, 3, 4].map((k) => getText(store.get(T.SWITCH, ui.page * 9 + k), 112))
  const showSwitches = store.get(T.GLOBAL, 0)[48] === 1
  const pixels = drawPage({ page: ui.page, name, switches, showSwitches })
  useEffect(() => {
    const context = canvas.current!.getContext("2d")!
    context.clearRect(0, 0, 1024, 512) // 점 하나를 8×8로 크게 그려 두고 줄여서 보여 준다. 128×64 그대로 늘리면 선이 어긋난다.
    context.fillStyle = "#e8eeff"
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) if ((pixels[(y >> 3) * 128 + x] >> (y & 7)) & 1) context.fillRect(x * 8, y * 8, 8, 8)
  })
  return (
    <button
      type="button"
      aria-label={`${ui.page + 1}페이지 ${name} 설정`}
      aria-pressed={ui.target === "page"}
      onClick={() => setUi({ target: "page" })}
      className="flex min-w-0 cursor-pointer items-center justify-center rounded-md border-2 border-transparent bg-lcd p-1 outline-none transition-colors hover:border-device-border hover:bg-lcd-hover focus-visible:ring-3 focus-visible:ring-ring aria-pressed:border-device-foreground"
    >
      <canvas ref={canvas} width={1024} height={512} className="w-full max-w-52 lg:max-w-none" />
    </button>
  )
}

function Key({ k }: { k: number }) {
  const [over, setOver] = useState(false)
  const index = ui.page * 9 + k
  const b = store.get(T.SWITCH, index)
  const hold = pressSummary(b, 56)
  const DRAG = "text/mtx5-switch"
  return (
    <button
      type="button"
      aria-pressed={ui.target === k}
      onClick={() => setUi({ target: k })}
      draggable
      onDragStart={(e) => e.dataTransfer.setData(DRAG, String(index))}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const from = Number(e.dataTransfer.getData(DRAG) || NaN)
        if (!(from >= 0 && from < 72) || from === index) return
        commit("스위치 교환", (d) => swapSwitches(store, d, from, index))
        setUi({ target: k })
        notify(`${(from % 9) + 1}번과 ${k + 1}번 스위치를 교환했습니다.`)
      }}
      className={cn(
        "flex min-h-22 min-w-0 cursor-pointer flex-col items-start justify-between gap-1 rounded-md border-2 border-device-border bg-device-key p-2 text-left text-device-foreground outline-none transition-colors hover:border-device-muted hover:bg-device-hover focus-visible:ring-3 focus-visible:ring-ring aria-pressed:border-device-foreground aria-pressed:bg-device-active lg:@2xl:min-h-40 lg:@2xl:p-4",
        over && "border-device-note"
      )}
    >
      <span className="flex w-full items-center gap-1.5 text-xs text-device-muted lg:@2xl:text-sm">
        {k + 1}번
        <Led color={b[3]} />
        {isChanged(T.SWITCH, index) && <span className="ml-auto text-device-note">수정됨</span>}
      </span>
      <span className="flex w-full flex-col gap-0.5">
        <span className={cn("truncate font-semibold lg:@2xl:text-xl", !switchTitle(ui.page, k) && "font-normal text-device-muted")}>{switchTitle(ui.page, k) || "이름 없음"}</span>
        <span className="line-clamp-2 text-xs text-device-muted lg:@2xl:text-sm">{pressSummary(b, 0) || "기능 없음"}</span>
        {hold && <span className="truncate text-xs text-device-muted lg:@2xl:text-sm">길게: {hold}</span>}
      </span>
    </button>
  )
}

function Panel() {
  const [open, setOpen] = useState(() => [5, 6, 7, 8].some((k) => store.get(T.SWITCH, ui.page * 9 + k)[0]))
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Pages />
        <Toggle
          size="sm"
          pressed={open}
          onPressedChange={(show) => {
            setOpen(show)
            if (!show && typeof ui.target === "number" && ui.target > 4) setUi({ target: 0 })
          }}
        >
          외부 스위치
        </Toggle>
      </div>
      <div className="@container rounded-lg bg-device">
        <div className="flex flex-col gap-2 p-2.5 lg:@2xl:gap-3 lg:@2xl:p-4">
          <div className="grid grid-cols-[1fr_1.2fr_1fr] gap-2 lg:grid-cols-[1fr_1.6fr_1fr] lg:@2xl:gap-3">
            <Key k={3} />
            <Lcd />
            <Key k={4} />
          </div>
          <div className="grid grid-cols-3 gap-2 lg:@2xl:gap-3">
            <Key k={0} />
            <Key k={1} />
            <Key k={2} />
          </div>
        </div>
      </div>
      {open && (
        <div className="@container rounded-lg bg-device">
          <div className="grid grid-cols-4 gap-2 p-2.5 lg:@2xl:gap-3 lg:@2xl:p-4">
            {[5, 6, 7, 8].map((k) => (
              <Key key={k} k={k} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function Press({ index, side }: { index: number; side: 0 | 56 }) {
  const b = store.get(T.SWITCH, index)
  const type = b[side]
  const option = b[side + 1]
  const title = side ? "길게 밟았을 때" : "밟았을 때"
  const set = (label: string, fn: (b: Uint8Array) => void) => commit(`${title} ${label}`, (d) => fn(d(T.SWITCH, index)))
  const bits = (label: string, mask: number, shift: number) => (v: number) => set(label, (x) => void (x[side + 1] = (x[side + 1] & ~mask) | (v << shift)))
  const groups = FUNCTION_GROUPS.map((g) => ({ label: g.label, items: g.items.filter((n) => !side || HOLD_TYPES.includes(n)).map((n) => ({ value: n, label: FUNCTIONS[n].label, hint: n ? FUNCTIONS[n].original : undefined })) })).filter((g) => g.items.length)
  const group = (option >> 5) & 3
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold">{title}</h3>
      <FieldGroup className="gap-3">
        <Row label="기능" hint={!side && type && b[56] ? "길게 밟을 때의 기능이 있어서 이 기능은 발을 뗄 때 동작합니다." : undefined}>
          {(id) => (
            <Choice
              id={id}
              label={`${title} 기능`}
              value={type}
              groups={groups}
              onChange={(v) =>
                set("기능", (x) => {
                  x[side] = v
                  x[side + 1] = 0
                  if (v && !x[side + 3]) x[side + 3] = 1
                  if (v !== 2) x.fill(0, side + 4, side + 8)
                })
              }
            />
          )}
        </Row>
        {type === 1 && <Row label="프리셋 번호">{(id) => <NumberInput id={id} label="프리셋 번호" value={option} min={1} max={9} add={1} onChange={(v) => set("프리셋 번호", (x) => void (x[side + 1] = v))} />}</Row>}
        {type === 5 && <Row label="이동할 페이지">{(id) => <Pick id={id} label="이동할 페이지" value={option} items={Array.from({ length: Math.max(pageCount(), Math.min(8, option + 1)) }, (_, p) => ({ value: p, label: String(p + 1) }))} onChange={(v) => set("이동할 페이지", (x) => void (x[side + 1] = v))} />}</Row>}
        {type === 2 && (
          <>
            <Row label="밟는 방식">
              {(id) => (
                <Pick
                  id={id}
                  label="밟는 방식"
                  value={option & 1}
                  items={[
                    { value: 0, label: "토글" },
                    { value: 1, label: "모멘터리" },
                  ]}
                  onChange={bits("밟는 방식", 1, 0)}
                />
              )}
            </Row>
            <Row label="그룹">
              {(id) => <Pick id={id} label="그룹" value={group} items={["없음", "1", "2", "3"].map((label, value) => ({ value, label }))} onChange={bits("그룹", 0xe0, 5)} />}
            </Row>
          </>
        )}
        {type > 0 && (
          <>
            <Row label="LED 색">{(id) => <LedPick id={id} value={b[side + 3]} onChange={(v) => set("LED 색", (x) => void (x[side + 3] = v))} />}</Row>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">보낼 메시지</span>
              <Messages type={T.SWITCH} index={index} start={side + 8} count={12} size={4} pair={type === 2} tag={title} />
            </div>
          </>
        )}
        {type === 2 && (
          <Collapsible>
            <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="group -ml-2.5 text-muted-foreground" />}>
              추가 설정
              <ChevronDownIcon data-icon="inline-end" className="transition-transform group-data-panel-open:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <FieldGroup className="gap-3 pt-2">
                <Row label="프리셋이 변경되면">
                  {(id) => (
                    <Choice
                      id={id}
                      label="프리셋이 변경되면"
                      value={(option >> 1) & 3}
                      items={[
                        { value: 0, label: "프리셋에 저장된 상태로", hint: "Link/Pst" },
                        { value: 1, label: "끄기", hint: "Clr/Pst" },
                        { value: 2, label: "그대로 두기", hint: "NC/Pst" },
                      ]}
                      onChange={bits("프리셋이 변경되면", 6, 1)}
                    />
                  )}
                </Row>
                <Row label="화면 표시 위치">
                  {() => (
                    <div className="flex flex-col gap-2">
                      {[0, 1, 2, 3].map((n) => {
                        const v = b[side + 4 + n]
                        const put = (y: number) => set("화면 표시 위치", (x) => void (x[side + 4 + n] = y))
                        return (
                          <div key={n} className="flex items-center gap-3">
                            <Choice label={`화면 표시 위치 ${n + 1}`} value={v & 127} items={Array.from({ length: 21 }, (_, z) => ({ value: z, label: z ? `${z}번 위치` : "없음" }))} onChange={(y) => put((v & 128) | y)} className="w-28" />
                            {(v & 127) > 0 && (
                              <Label>
                                <Checkbox checked={!!(v & 128)} onCheckedChange={(on) => put((v & 127) | (on ? 128 : 0))} />
                                꺼졌을 때 표시
                              </Label>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </Row>
              </FieldGroup>
            </CollapsibleContent>
          </Collapsible>
        )}
      </FieldGroup>
    </section>
  )
}

function SwitchEditor({ k }: { k: number }) {
  const index = ui.page * 9 + k
  const b = store.get(T.SWITCH, index)
  const name = getText(b, 112)
  const change = (label: string, fn: (b: Uint8Array) => void) => commit(`${k + 1}번 스위치 ${label}`, (d) => fn(d(T.SWITCH, index)))
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {ui.page + 1}페이지 {k + 1}번 스위치
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="스위치 메뉴" />}>
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => {
                  setUi({ copiedSwitch: b.slice() })
                  notify("복사했습니다. 다른 스위치를 고르고 붙여넣으세요.")
                }}
              >
                <CopyIcon />
                복사
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!ui.copiedSwitch} onClick={() => change("붙여넣기", (x) => x.set(ui.copiedSwitch!))}>
                <ClipboardPasteIcon />
                붙여넣기
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!ui.copiedSwitch} onClick={() => change("메시지 붙여넣기", (x) => [8, 64].forEach((s) => x.set(ui.copiedSwitch!.subarray(s, s + 48), s)))}>
                <ClipboardPasteIcon />
                메시지만 붙여넣기
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={() => change("비우기", (x) => x.fill(0, 0, 112).fill(32, 112))}>
                <EraserIcon />
                비우기
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <NameRow title={`${k + 1}번 스위치 이름`} value={name} type={T.SWITCH} index={index} at={112} hint={name.length > 7 && k < 5 ? `페이지 화면에는 앞 7글자만 나옵니다: ${name.slice(0, 7)}` : undefined} />
      <Separator />
      <Press index={index} side={0} />
      <Separator />
      <Press index={index} side={56} />
    </div>
  )
}

function PageEditor() {
  const pages = pageCount()
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{ui.page + 1}페이지</h2>
        {pages > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <ArrowLeftRightIcon data-icon="inline-start" />
              페이지 교환
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuGroup>
                {Array.from({ length: pages }, (_, p) => p)
                  .filter((p) => p !== ui.page)
                  .map((p) => (
                    <DropdownMenuItem key={p} onClick={() => exchangePages(ui.page, p)}>
                      <span className="text-muted-foreground tabular-nums">{p + 1}</span>
                      {store.pageName(p)}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <NameRow title="페이지 이름" value={store.pageName(ui.page)} type={T.PAGES} index={0} at={ui.page * 16} />
      <Separator />
      <section className="flex flex-col gap-3">
        <h3 className="font-semibold">모든 페이지</h3>
        <FieldGroup className="gap-3">
          <Row label="사용 페이지 수">
            {(id) => <Pick id={id} label="사용 페이지 수" value={pages} items={Array.from({ length: 8 }, (_, n) => ({ value: n + 1, label: String(n + 1) }))} onChange={setPageCount} />}
          </Row>
          <Row label="화면에 스위치 이름 표시" hint={showsPreset(pages) ? "프리셋을 호출하는 스위치가 있으면 MTX-5가 이 화면 대신 프리셋 화면을 보여 줄 수 있습니다." : undefined}>
            {(id) => (
              <div className="flex h-8 items-center">
                <Switch id={id} aria-label="화면에 스위치 이름 표시" checked={store.get(T.GLOBAL, 0)[48] === 1} onCheckedChange={(on) => commit("화면에 스위치 이름 표시", (d) => void (d(T.GLOBAL, 0)[48] = on ? 1 : 0))} />
              </div>
            )}
          </Row>
        </FieldGroup>
      </section>
    </div>
  )
}

export function Switches() {
  const key = `${ui.page}:${ui.target}`
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(26rem,1fr)] lg:grid-rows-1">
      <div className="border-b p-3 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:p-5">
        <div className="mx-auto max-w-5xl">
          <Panel />
        </div>
      </div>
      <div key={key} className="overflow-y-auto">
        <div className="p-4 pb-16 lg:p-6">{ui.target === "page" ? <PageEditor /> : <SwitchEditor k={ui.target} />}</div>
      </div>
    </div>
  )
}
