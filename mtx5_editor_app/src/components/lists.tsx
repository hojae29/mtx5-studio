// 프리셋, 송, 셋리스트. 왼쪽 목록에서 고르고 오른쪽에서 고친다.
import { ClipboardPasteIcon, CopyIcon, DownloadIcon, EllipsisIcon, SearchIcon } from "lucide-react"
import { memo, useState, type ReactNode } from "react"

import { Choice, Grip, NameRow, NumberInput, Pick, Row, devices, useReorder } from "@/components/controls"
import { Messages } from "@/components/messages"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"
import { switchTitle } from "@/lib/describe"
import { LISTS, canConnect, commit, isChanged, loadList, loadedItems, notify, pageCount, setUi, store, ui, type ListKind } from "@/lib/editor"
import { T, getText, presetTitle } from "@/lib/mtx5.js"
import { cn } from "@/lib/utils"

const number = (kind: ListKind, i: number) => (kind === "preset" ? presetTitle(i) : kind === "song" ? "S" + String(i + 1).padStart(3, "0") : String(i + 1))

function Loader({ kind, onStart }: { kind: ListKind; onStart?: () => void }) {
  const { last } = LISTS[kind]
  const [from, setFrom] = useState("1")
  const [to, setTo] = useState(String(Math.min(30, last)))
  const start = (a: number, b: number) => {
    onStart?.()
    loadList(kind, a, b)
  }
  const box = (label: string, value: string, set: (v: string) => void) => <Input type="number" aria-label={label} min={1} max={last} value={value} onChange={(e) => set(e.target.value)} onFocus={(e) => e.target.select()} className="w-16 tabular-nums" />
  return (
    <form
      className="flex flex-wrap items-center justify-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        start(Number(from), Number(to))
      }}
    >
      {box("시작 번호", from, setFrom)}
      ~
      {box("끝 번호", to, setTo)}
      <Button type="submit" disabled={!canConnect(ui.place)}>
        불러오기
      </Button>
      <Button type="button" variant="outline" disabled={!canConnect(ui.place)} onClick={() => start(1, last)}>
        전체 {last}개
      </Button>
    </form>
  )
}

/** 목록에서 오른쪽 클릭한 메뉴와 제목 옆 메뉴가 같다. */
function itemActions(kind: ListKind, i: number) {
  const { type, name, nameAt } = LISTS[kind]
  const copied = ui.copiedItem[kind]
  const paste = (label: string, fill: (b: Uint8Array, from: Uint8Array) => void) => ({ label, icon: <ClipboardPasteIcon />, disabled: !copied, run: () => void commit(`${name} ${label}`, (d) => fill(d(type, i), copied!)) })
  return [
    {
      label: "복사",
      icon: <CopyIcon />,
      disabled: false,
      run: () => {
        setUi({ copiedItem: { ...ui.copiedItem, [kind]: store.get(type, i).slice() } })
        notify(`복사했습니다. 붙여넣을 ${name}을(를) 오른쪽 클릭하세요.`.replace("을(를)", kind === "set" ? "를" : "을"))
      },
    },
    paste("붙여넣기", (b, from) => b.set(from)),
    paste("이름만 빼고 붙여넣기", (b, from) => {
      const keep = b.slice(nameAt, nameAt + 16)
      b.set(from)
      b.set(keep, nameAt)
    }),
    ...(kind === "preset" ? [paste("메시지만 붙여넣기", (b, from) => b.set(from.subarray(16, 64), 16))] : []),
  ]
}

function swapItems(kind: ListKind, from: number, to: number) {
  const { type, name } = LISTS[kind]
  if (from === to || !store.has(type, from)) return
  const ok = commit(`${name} 교환`, (d) => {
    const a = d(type, from)
    const c = d(type, to)
    const keep = a.slice()
    a.set(c)
    c.set(keep)
  })
  if (!ok) return
  setUi({ selected: { ...ui.selected, [kind]: to } })
  const used = { preset: " 송에 넣은 프리셋 번호는 그대로입니다.", song: " 셋리스트에 넣은 송 번호는 그대로입니다.", set: "" }[kind]
  notify(`${number(kind, from)}, ${number(kind, to)}의 내용을 서로 교환했습니다.${used}`)
}

/** 목록이 870줄까지 길어지므로, 내용이나 선택이 바뀐 줄만 다시 그린다. block은 고칠 때마다 새 배열로 바뀐다. */
const ListItem = memo(function ListItem({ kind, i, current, block, changed }: { kind: ListKind; i: number; current: boolean; block: Uint8Array; changed: boolean }) {
  const [over, setOver] = useState(false)
  const DRAG = `text/mtx5-${kind}`
  return (
    <li>
      <button
        type="button"
        data-item={i}
        aria-current={current}
        draggable
        onClick={() => setUi({ selected: { ...ui.selected, [kind]: i } })}
        onKeyDown={(e) => {
          const li = e.currentTarget.parentElement!
          const next = { ArrowUp: li.previousElementSibling, ArrowDown: li.nextElementSibling }[e.key]?.querySelector("button")
          if (!next) return
          e.preventDefault()
          next.focus()
          next.click()
        }}
        onDragStart={(e) => e.dataTransfer.setData(DRAG, String(i))}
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
          if (from) swapItems(kind, Number(from), i)
        }}
        className={cn(
          "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:bg-primary/10 aria-[current=true]:font-medium aria-[current=true]:text-primary",
          over && "ring-2 ring-primary"
        )}
      >
        <span className={cn("shrink-0 tabular-nums", !current && "text-muted-foreground")}>{number(kind, i)}</span>
        <span className="truncate">{getText(block, LISTS[kind].nameAt)}</span>
        {changed && <span className="ml-auto shrink-0 text-xs text-primary">수정됨</span>}
      </button>
    </li>
  )
})

function ListScreen({ kind, top, children }: { kind: ListKind; top?: ReactNode; children: (index: number) => ReactNode }) {
  const [find, setFind] = useState("")
  const [loading, setLoading] = useState(false)
  const [clicked, setClicked] = useState(0) // 오른쪽 클릭한 항목
  const { type, name, nameAt } = LISTS[kind]
  const all = loadedItems(kind)
  if (!all.length)
    return (
      <div className="flex h-full flex-col">
        {top && <div className="p-3">{top}</div>}
        <Empty>
          <EmptyHeader>
            <EmptyTitle className="text-lg">{name} 불러오기</EmptyTitle>
          </EmptyHeader>
          <EmptyContent className="max-w-md">
            <Loader kind={kind} />
          </EmptyContent>
        </Empty>
      </div>
    )
  const title = (i: number) => getText(store.get(type, i), nameAt)
  const word = find.trim().toLowerCase()
  const shown = word ? all.filter((i) => `${number(kind, i)} ${title(i)}`.toLowerCase().includes(word)) : all
  const index = store.has(type, ui.selected[kind]) ? ui.selected[kind] : all[0]
  return (
    <div className="grid h-full grid-rows-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-cols-[16rem_minmax(0,1fr)] sm:grid-rows-1">
      <div className="flex min-h-0 flex-col border-b sm:border-r sm:border-b-0">
        <div className="flex flex-col gap-2 p-3">
          {top}
          <div className="flex gap-2">
            <InputGroup>
              <InputGroupInput type="search" aria-label={`${name} 검색`} placeholder="이름이나 번호" value={find} onChange={(e) => setFind(e.target.value)} />
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
            </InputGroup>
            <Popover open={loading} onOpenChange={setLoading}>
              <PopoverTrigger render={<Button variant="outline" size="icon" aria-label={`${name} 더 불러오기`} title="더 불러오기" />}>
                <DownloadIcon />
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto">
                <Loader kind={kind} onStart={() => setLoading(false)} />
              </PopoverContent>
            </Popover>
          </div>
        </div>
        <ContextMenu>
          <ContextMenuTrigger
            render={<ul />}
            onContextMenu={(e) => {
              const item = (e.target as Element).closest<HTMLElement>("[data-item]")
              if (item) setClicked(Number(item.dataset.item))
              else e.preventBaseUIHandler()
            }}
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
          >
            {shown.map((i) => (
              <ListItem key={i} kind={kind} i={i} current={i === index} block={store.get(type, i)} changed={isChanged(type, i)} />
            ))}
            {!shown.length && <li className="px-2 text-sm text-muted-foreground">불러온 {name} 중에는 검색 결과가 없습니다.</li>}
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52">
            <ContextMenuGroup>
              {itemActions(kind, clicked).map((a) => (
                <ContextMenuItem key={a.label} disabled={a.disabled} onClick={a.run}>
                  {a.icon}
                  {a.label}
                </ContextMenuItem>
              ))}
            </ContextMenuGroup>
          </ContextMenuContent>
        </ContextMenu>
      </div>
      <div key={index} className="overflow-y-auto">
        <div className={cn("flex flex-col gap-5 p-4 pb-16 lg:p-6", kind !== "preset" && "max-w-2xl")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              {name} {number(kind, index)}
            </h2>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`${name} 메뉴`} />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  {itemActions(kind, index).map((a) => (
                    <DropdownMenuItem key={a.label} disabled={a.disabled} onClick={a.run}>
                      {a.icon}
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <NameRow title={`${name} 이름`} value={title(index)} type={type} index={index} at={nameAt} />
          {children(index)}
        </div>
      </div>
    </div>
  )
}

function Bpm({ id, label = "BPM", value, onChange }: { id?: string; label?: string; value: number; onChange: (v: number) => void }) {
  const fixed = value !== 39 && value !== 211
  return (
    <div className="flex gap-2">
      <Choice
        id={id}
        label={label}
        value={fixed ? 0 : value}
        items={[
          { value: 39, label: "전체 BPM", hint: "Global" },
          { value: 211, label: "그대로 두기", hint: "None" },
          { value: 0, label: "직접 정하기" },
        ]}
        onChange={(v) => onChange(v || 120)}
      />
      {fixed && <NumberInput label={`${label} 값`} value={value} min={40} max={210} onChange={onChange} />}
    </div>
  )
}

function Pedal({ index, pedal }: { index: number; pedal: number }) {
  const at = 64 + pedal * 6
  const b = store.get(T.PRESET, index)
  const name = `페달 ${pedal + 1}`
  const put = (offset: number) => (v: number) => commit(`프리셋 ${name}`, (d) => void (d(T.PRESET, index)[at + offset] = v))
  return (
    <>
      <Row label={name}>
        {(id) => (
          <Pick
            id={id}
            label={name}
            value={b[at]}
            items={[
              { value: 0, label: "전체 설정대로" },
              { value: 1, label: "이 프리셋에서 정하기" },
            ]}
            onChange={put(0)}
          />
        )}
      </Row>
      {b[at] === 1 && (
        <>
          <Row label="보낼 MIDI 기기">{(id) => <Choice id={id} label={`${name} 보낼 MIDI 기기`} value={b[at + 1]} items={devices()} onChange={put(1)} />}</Row>
          <Row label="CC 번호">{(id) => <NumberInput id={id} label="CC 번호" value={b[at + 2]} min={0} max={127} none="안 보냄" onChange={put(2)} />}</Row>
          <Row label="최솟값, 최댓값">
            {(id) => (
              <div className="flex items-center gap-2">
                <NumberInput id={id} label="최솟값" value={b[at + 4]} min={0} max={127} onChange={put(4)} />
                ~
                <NumberInput label="최댓값" value={b[at + 3]} min={0} max={127} onChange={put(3)} />
              </div>
            )}
          </Row>
          <Row label="처음 보낼 값">
            {(id) => <NumberInput id={id} label="처음 보낼 값" value={b[at + 5]} min={0} max={127} none="안 보냄" onChange={put(5)} />}
          </Row>
        </>
      )}
    </>
  )
}

function PresetEditor({ index }: { index: number }) {
  const b = store.get(T.PRESET, index)
  const set = (label: string, fn: (b: Uint8Array) => void) => commit(`프리셋 ${label}`, (d) => fn(d(T.PRESET, index)))
  const pages = Array.from({ length: pageCount() }, (_, p) => ({ p, keys: [0, 1, 2, 3, 4].filter((k) => store.get(T.SWITCH, p * 9 + k)[0] === 2) })).filter((x) => x.keys.length)
  return (
    <>
      <Row label="BPM">{(id) => <Bpm id={id} value={b[76]} onChange={(v) => set("BPM", (x) => void (x[76] = v))} />}</Row>
      <Separator />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <section className="flex min-w-0 flex-col gap-3">
          <h3 className="font-semibold">보낼 메시지</h3>
          <Messages type={T.PRESET} index={index} start={16} count={16} size={3} pair={false} tag="프리셋" />
        </section>
        <div className="flex flex-col gap-5 xl:border-l xl:pl-6">
          <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold">이 프리셋에서 켤 스위치</h3>
              {!pages.length && <p className="text-sm text-muted-foreground">사용하는 페이지에 켜고 끄기 스위치가 없습니다.</p>}
            </div>
            {pages.map(({ p, keys }) => (
              <div key={p} role="group" aria-label={`${p + 1}페이지에서 켤 스위치`} className="flex flex-col gap-1.5">
                <span className="text-sm text-muted-foreground">
                  {p + 1}페이지 {store.pageName(p)}
                </span>
                <div className="flex flex-wrap gap-1">
                  {keys.map((k) => (
                    <Toggle key={k} variant="outline" pressed={!!((b[p * 2] >> k) & 1)} onPressedChange={(on) => set("켤 스위치", (x) => void (x[p * 2] = (x[p * 2] & ~(1 << k)) | (on ? 1 << k : 0)))}>
                      {switchTitle(p, k) || `${k + 1}번`}
                    </Toggle>
                  ))}
                </div>
              </div>
            ))}
          </section>
          <Separator />
          <section className="flex flex-col gap-3">
            <h3 className="font-semibold">외부 페달</h3>
            <FieldGroup className="gap-3">
              <Pedal index={index} pedal={0} />
              <Pedal index={index} pedal={1} />
            </FieldGroup>
          </section>
        </div>
      </div>
    </>
  )
}

/** 송의 프리셋이나 셋리스트의 송처럼 순서가 있는 줄 */
function Ordered({ type, index, size, count, label, children }: { type: number; index: number; size: number; count: number; label: (n: number) => string; children: (n: number, set: (fn: (b: Uint8Array) => void) => void) => ReactNode }) {
  const set = (fn: (b: Uint8Array) => void) => commit("순서", (d) => fn(d(type, index)))
  const reorder = useReorder(count, (from, to) =>
    set((b) => {
      const items = Array.from({ length: count }, (_, n) => b.slice(n * size, (n + 1) * size))
      items.splice(to, 0, ...items.splice(from, 1))
      items.forEach((x, n) => b.set(x, n * size))
    })
  )
  return (
    <ol data-reorder className="flex flex-col divide-y rounded-lg border">
      {Array.from({ length: count }, (_, n) => (
        <li key={n} {...reorder.row(n)} className={cn("flex items-center gap-2.5 px-3 py-2.5", reorder.mark(n))}>
          <Grip {...reorder.grip(n)} label={`${n + 1}번째 순서`} />
          <span className="w-6 shrink-0 text-sm text-muted-foreground tabular-nums">{label(n)}</span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children(n, set)}</div>
        </li>
      ))}
    </ol>
  )
}
const put16 = (b: Uint8Array, at: number, v: number) => b.set([v >> 8, v & 255], at)

function SongEditor({ index }: { index: number }) {
  const b = store.get(T.SONG, index)
  const count = Math.min(6, store.get(T.GLOBAL, 0)[43] || 6)
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold">프리셋 순서</h3>
      <Ordered type={T.SONG} index={index} size={3} count={count} label={(n) => "P" + (n + 1)}>
        {(n, set) => {
          const preset = (b[n * 3] << 8) | b[n * 3 + 1]
          return (
            <>
              <NumberInput label={`P${n + 1} 프리셋 번호`} value={preset} min={1} max={870} add={1} onChange={(v) => set((x) => put16(x, n * 3, v))} />
              <span className={cn("min-w-24 flex-1 truncate text-sm", !store.presetName(preset) && "text-muted-foreground")}>{store.presetName(preset) || (store.has(T.PRESET, preset) ? "이름 없음" : "아직 불러오지 않음")}</span>
              <Bpm label={`P${n + 1} BPM`} value={b[n * 3 + 2]} onChange={(v) => set((x) => void (x[n * 3 + 2] = v))} />
            </>
          )
        }}
      </Ordered>
    </section>
  )
}

function SetEditor({ index }: { index: number }) {
  const b = store.get(T.SET, index)
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold">송 순서</h3>
      <Ordered type={T.SET} index={index} size={2} count={56} label={(n) => String(n + 1)}>
        {(n, set) => {
          const song = (b[n * 2] << 8) | b[n * 2 + 1]
          return (
            <>
              <NumberInput label={`${n + 1}번째 송 번호`} value={song} min={1} max={870} add={1} onChange={(v) => set((x) => put16(x, n * 2, v))} />
              <span className={cn("min-w-24 flex-1 truncate text-sm", !store.songName(song) && "text-muted-foreground")}>{store.songName(song) || (store.has(T.SONG, song) ? "이름 없음" : "아직 불러오지 않음")}</span>
            </>
          )
        }}
      </Ordered>
    </section>
  )
}

export const Presets = () => <ListScreen kind="preset">{(i) => <PresetEditor index={i} />}</ListScreen>
export function Songs() {
  const top = (
    <Pick
      label="송과 셋리스트"
      value={ui.songTab === "song" ? 0 : 1}
      items={[
        { value: 0, label: "송" },
        { value: 1, label: "셋리스트" },
      ]}
      onChange={(v) => setUi({ songTab: v ? "set" : "song" })}
    />
  )
  return (
    <ListScreen key={ui.songTab} kind={ui.songTab} top={top}>
      {(i) => (ui.songTab === "song" ? <SongEditor index={i} /> : <SetEditor index={i} />)}
    </ListScreen>
  )
}
