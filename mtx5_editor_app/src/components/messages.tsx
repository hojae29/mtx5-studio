// 스위치와 프리셋이 보내는 MIDI 메시지 목록. 표에서 바로 고치고, 왼쪽 손잡이를 끌어 순서를 바꾼다.
import { ChevronDownIcon, ChevronsUpDownIcon, Trash2Icon } from "lucide-react"
import { useState, type ReactNode } from "react"

import { Choice, Grip, NumberInput, devices, options, useReorder } from "@/components/controls"
import { Library, type Source } from "@/components/library"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { savedSysex } from "@/lib/describe"
import { commit, store, type Draft } from "@/lib/editor"
import { gtCommands, gtDevice, gtPatches, gtRequests } from "@/lib/library"
import { NONE, PC_SPECIAL, PORTS, SYSRT } from "@/lib/mtx5.js"
import { tonexCommands, tonexDevice, tonexName } from "@/lib/tonex"
import { cn } from "@/lib/utils"

const KINDS = [
  { value: 2, label: "CC" },
  { value: 1, label: "PC" },
  { value: 6, label: "SysEx" },
  { value: 3, label: "Note On" },
  { value: 4, label: "Note Off" },
  { value: 5, label: "SysRT", hint: "Start, Stop" },
  { value: 7, label: "딜레이" },
]

const WHAT: Record<number, string> = { 1: "PC 번호", 2: "값", 3: "세기", 4: "세기", 5: "신호", 6: "SysEx", 7: "시간" }

/** 찾아서 고르는 목록이 달린 버튼 */
export function Finder({ trigger, label, placeholder, disabled, className, children }: { className?: string; trigger: ReactNode; label: string; placeholder: string; disabled?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} render={<Button variant="outline" aria-label={label} className={cn("max-w-full justify-between", className)} />}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>검색 결과가 없습니다.</CommandEmpty>
            {children(() => setOpen(false))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** 저장된 SysEx를 이름으로 고른다. 번호는 1~80이고 0은 none에 적은 뜻이다. */
export function SysexPicker({ label, value, none = "안 보냄", onPick }: { label: string; value: number; none?: string; onPick: (v: number) => void }) {
  const saved = Array.from({ length: 80 }, (_, n) => n + 1).filter((n) => store.sysex(n - 1).length || n === value)
  const name = (n: number) => store.sysexName(n - 1) || (store.sysex(n - 1).length ? "이름 없음" : "비어 있음")
  const shown = value ? name(value) : none
  const cut = /\s(ON|OFF|A|B|FAST|SLOW|LOW|MIDDLE|HIGH)$/i.exec(shown)?.index ?? -1
  return (
    <Finder
      label={label}
      placeholder="SysEx 검색"
      className="w-full border-input px-2"
      trigger={
        <>
          {/* 좁으면 앞부분만 줄이고 맨 뒤의 ON, OFF는 남긴다. */}
          <span className="flex min-w-0 gap-1" title={value ? `${value}번 ${shown}` : undefined}>
            {cut > 0 && <span className="truncate">{shown.slice(0, cut)}</span>}
            <span className={cut > 0 ? "shrink-0" : "truncate"}>{shown.slice(cut + 1)}</span>
          </span>
          <ChevronsUpDownIcon data-icon="inline-end" />
        </>
      }
    >
      {(close) => {
        const pick = (v: number) => () => {
          close()
          onPick(v)
        }
        return (
            <CommandGroup heading="저장된 SysEx">
              <CommandItem value={none} data-checked={!value} onSelect={pick(0)}>
                {none}
              </CommandItem>
              {saved.map((n) => (
                <CommandItem key={n} value={`${n} ${name(n)}`} data-checked={n === value} onSelect={pick(n)}>
                  <span className="w-6 text-muted-foreground tabular-nums">{n}</span>
                  {name(n)}
                </CommandItem>
              ))}
            </CommandGroup>
        )
      }}
    </Finder>
  )
}

/** PC 번호는 바로 쓰고, 번호가 아닌 값은 오른쪽 목록에서 고른다. */
function PcInput({ label, value, base, onChange }: { label: string; value: number; base: number; onChange: (v: number) => void }) {
  const fixed = value < 128
  return (
    <div className="relative w-full">
      <NumberInput label={label} className={cn("w-full pr-6 pl-2", !fixed && value !== NONE && "placeholder:text-foreground")} value={fixed ? value : NONE} min={base} max={127 + base} add={base} none={fixed ? PC_SPECIAL[NONE] : PC_SPECIAL[value]} onChange={onChange} />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${label} 대신 보낼 값`} className="absolute top-1 right-1 h-6 w-5" />}>
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-36">
          <DropdownMenuGroup>
            {[0x80, 0x81, 0x82, 0x83].map((v) => (
              <DropdownMenuItem key={v} onClick={() => v !== value && onChange(v)}>
                {PC_SPECIAL[v]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

interface MessagesProps {
  type: number
  index: number
  start: number
  count: number
  size: 3 | 4 // 스위치는 4바이트, 프리셋은 3바이트
  pair: boolean // 켤 때와 끌 때 값이 따로 있는지
  tag: string
}
export function Messages({ type: blockType, index, start, count, size, pair, tag }: MessagesProps) {
  const b = store.get(blockType, index)
  const at = (i: number) => start + i * size
  const rows = Array.from({ length: count }, (_, i) => i).filter((i) => b[at(i)] >> 4)
  const next = rows.length ? rows[rows.length - 1] + 1 : 0
  const full = next >= count
  const change = (label: string, fn: (b: Uint8Array) => void) => commit(`${tag} ${label}`, (d) => fn(d(blockType, index)))
  const set = (i: number, offset: number, v: number) => change(`메시지 ${i + 1}`, (x) => void (x[at(i) + offset] = v))
  const put = (x: Uint8Array, i: number, kind: number) => {
    const [first, on, off] = { 1: [0, 0, NONE], 2: [0, 127, 0], 3: [60, 100, 0], 4: [60, 0, 0] }[kind] ?? [0, 0, 0]
    x.set([kind << 4, first, on, off].slice(0, size), at(i))
  }
  const reorder = useReorder(rows.length, (from, to) =>
    change("메시지 순서", (x) => {
      const items = rows.map((i) => x.slice(at(i), at(i) + size))
      items.splice(to, 0, ...items.splice(from, 1))
      rows.forEach((i, n) => x.set(items[n], at(i)))
    })
  )

  const control = (i: number, offset: number, prefix: string) => {
    const kind = b[at(i)] >> 4
    const v = b[at(i) + offset]
    const name = prefix + WHAT[kind]
    if (kind === 1) return <PcInput label={name} value={v} base={store.pcOffset(b[at(i)] & 15)} onChange={(x) => set(i, offset, x)} />
    if (kind === 5) return <Choice label={name} className="w-full" value={v} items={options(SYSRT)} onChange={(x) => set(i, offset, x)} />
    if (kind === 6) return <SysexPicker label={`${prefix}보낼 SysEx`} value={v} onPick={(x) => set(i, offset, x)} />
    if (kind === 7)
      return (
        <div className="flex items-center gap-2">
          <NumberInput label={name} className="w-16" value={v} min={0} max={99} onChange={(x) => set(i, offset, x)} />
          <span className="text-muted-foreground">ms</span>
        </div>
      )
    return <NumberInput label={name} className="w-full" value={v} min={0} max={127} none="안 보냄" onChange={(x) => set(i, offset, x)} />
  }

  // 쓰지 않는 열은 만들지 않는다. 첫 칸과 마지막 칸의 너비에는 줄의 좌우 여백 0.75rem이 들어 있다. SysEx는 이름이 길어서 값 열을 넓힌다.
  const numbered = (i: number) => [2, 3, 4].includes(b[at(i)] >> 4)
  const hasTarget = rows.some((i) => b[at(i)] >> 4 <= 5)
  const hasNumber = rows.some(numbered)
  const wide = !hasTarget || rows.some((i) => b[at(i)] >> 4 === 6)
  const valueWidth = wide ? "minmax(5.5rem, 1.6fr)" : pair ? `minmax(${rows.every(numbered) ? 4 : 5}rem, 1fr)` : "minmax(7rem, 1fr)"
  const columns = [
    ...(rows.length > 1 ? [["", "2rem"], ["종류", "6rem"]] : [["종류", "6.75rem"]]),
    ...(hasTarget ? [["보낼 곳", wide ? "minmax(5rem, 1fr)" : "minmax(5rem, 1.6fr)"]] : []),
    ...(hasNumber ? [["번호", "minmax(3.5rem, 0.6fr)"]] : []),
    ...(pair ? ["켤 때", "끌 때"] : ["값"]).map((h) => [h, valueWidth]),
    ["", "2.5rem"],
  ]

  const row = (i: number, position: number) => {
    const kind = b[at(i)] >> 4
    const low = b[at(i)] & 15
    const meaning = kind === 2 ? tonexName(low, b[at(i) + 1]) : ""
    const target = kind <= 4 ? { what: "보낼 곳", items: devices() } : kind === 5 ? { what: "단자", items: options(PORTS) } : null
    const spots: [number, string][] = pair ? [[2, "켤 때 "], [3, "끌 때 "]] : [[size === 4 || numbered(i) ? 2 : 1, ""]]
    return (
      <div key={i} role="row" {...reorder.row(position)} className={cn("col-span-full grid grid-cols-subgrid items-center px-3 py-2.5 not-last:border-b", reorder.mark(position))}>
        {rows.length > 1 && (
          <span role="cell">
            <Grip {...reorder.grip(position)} label={`메시지 ${position + 1} 순서`} />
          </span>
        )}
        <span role="cell">
          <Choice label={`메시지 ${position + 1} 종류`} className="w-full" value={kind} items={KINDS} onChange={(v) => change(`메시지 ${i + 1} 종류`, (x) => put(x, i, v))} />
        </span>
        {hasTarget && (
          <span role="cell" className="min-w-0">
            {target && <Choice label={`메시지 ${position + 1} ${target.what}`} className="w-full" value={low} items={target.items} onChange={(v) => set(i, 0, (kind << 4) | v)} />}
          </span>
        )}
        {hasNumber && <span role="cell">{numbered(i) && <NumberInput label={kind === 2 ? "CC 번호" : "음 번호"} className="w-full" value={b[at(i) + 1]} min={0} max={127} onChange={(v) => set(i, 1, v)} />}</span>}
        {spots.map(([offset, when]) => (
          <span key={offset} role="cell" className="min-w-0">
            {control(i, offset, when)}
          </span>
        ))}
        <span role="cell">
          <Button variant="ghost-destructive" size="icon-sm" aria-label={`메시지 ${position + 1} 삭제`} title="삭제" onClick={() => remove(i)}>
            <Trash2Icon />
          </Button>
        </span>
        {meaning && (
          <span role="cell" className="-col-end-1 pt-1 text-xs text-muted-foreground" style={{ gridColumnStart: rows.length > 1 ? 3 : 2 }}>
            {meaning}
          </span>
        )}
      </div>
    )
  }
  const remove = (i: number) =>
    change("메시지 삭제", (x) => {
      x.copyWithin(at(i), at(i + 1), at(count))
      x.fill(0, at(count - 1), at(count))
    })

  const sources = (): Source[] => {
    // 받을 때마다 동작하는 명령은 토글이면 끌 때도 보낸다. 모멘터리나 그룹이면 켤 때만 보낸다. 이 설정은 메시지보다 7바이트 앞에 있다.
    const once = !pair || (b[start - 7] & 0xe1) !== 0
    const sysex = (on: number, off: number) => (size === 4 ? [0x60, 0, on, off] : [0x60, on, 0])
    const add = (name: string, message: (d: Draft) => number[]) => () => void commit(`${tag} ${name} 추가`, (d) => d(blockType, index).set(message(d), at(next)))
    return [
      {
        label: "GT",
        entries: [
          ...gtPatches.map((c) => ({
            group: "패치 이동",
            name: c.name,
            hint: c.hint,
            keywords: ["프리셋"],
            add: add(`GT ${c.name}`, () => [0x10 | gtDevice(), ...(size === 3 ? [c.value, 0] : [0, c.value, once ? NONE : c.value])]),
          })),
          ...[...gtCommands(pair), ...gtRequests].map((c) => ({
            group: c.group,
            name: c.name,
            hint: "SysEx",
            add: add(c.name, (d) => {
              const on = store.ensureGt(d, c.address, c.on)
              return sysex(on, c.off !== undefined ? store.ensureGt(d, c.address, c.off) : c.on === null && !once ? on : 0)
            }),
          })),
        ],
      },
      {
        label: "ToneX One+",
        entries: tonexCommands(pair, once).map((c) => ({
          group: c.group,
          name: c.name,
          hint: c.kind === 1 ? "PC" : `CC ${c.number}`,
          keywords: [c.english, "톤엑스"],
          add: add(`ToneX ${c.name}`, () => [(c.kind << 4) | tonexDevice(), ...(size === 3 && c.kind === 1 ? [c.on, 0] : [c.number, c.on, c.off])].slice(0, size)),
        })),
      },
      { label: "저장된 SysEx", entries: savedSysex(pair).map(({ on, off, name }) => ({ group: "저장된 SysEx", name, hint: off ? `${on}, ${off}번` : `${on}번`, add: add(name, () => sysex(on, off)) })) },
      { label: "직접 입력", entries: KINDS.map((k) => ({ group: "직접 입력", name: k.label, hint: k.hint, add: () => void change(`${k.label} 추가`, (x) => put(x, next, k.value)) })) },
    ]
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <div role="table" aria-label="보낼 메시지" data-reorder className="grid items-center gap-x-2 text-sm" style={{ gridTemplateColumns: columns.map((c) => c[1]).join(" ") }}>
            <div role="row" className="col-span-full grid grid-cols-subgrid border-b bg-muted px-3 py-2.5 font-medium text-muted-foreground">
              {columns.map(([h], n) => (
                <span key={n} role="columnheader">
                  {h}
                </span>
              ))}
            </div>
            {rows.map(row)}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Library label="메시지 추가" disabled={full} sources={sources} />
        {full && <span className="text-sm text-muted-foreground">메시지는 {count}개까지 추가할 수 있습니다.</span>}
      </div>
    </div>
  )
}
