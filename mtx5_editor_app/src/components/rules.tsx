// MIDI IN 규칙: 받은 신호마다 할 동작을 정한다. MIDI IN 규칙 기능이 있는 펌웨어에서만 동작한다.
import { Trash2Icon } from "lucide-react"
import { useRef, type ReactNode } from "react"

import { Choice, Grip, NumberInput, useReorder, type Option } from "@/components/controls"
import { Library, type Source } from "@/components/library"
import { SysexPicker } from "@/components/messages"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Switch } from "@/components/ui/switch"
import { savedSysex } from "@/lib/describe"
import { commit, pageCount, store, ui, type Draft } from "@/lib/editor"
import { gtCommands } from "@/lib/library"
import { ACTION, ALL_PAGES, ALL_SWITCHES, ANY_CHANNEL, MAX_RULES, SIGNAL, T, putRules } from "@/lib/mtx5.js"
import { cn } from "@/lib/utils"

type Rule = ReturnType<typeof store.rules>[number]

/** 새로 고를 수는 없고, 이미 있는 규칙에만 보인다. */
const FOLLOW = { value: SIGNAL.FOLLOW, label: "스위치 ON/OFF 알림" }
const SIGNALS = [
  { value: SIGNAL.SYSEX, label: "SysEx 전체 일치" },
  { value: SIGNAL.SYSEX_VALUE, label: "SysEx 앞부분 일치", hint: "일치한 앞부분 바로 뒤의 값이 범위 안일 때" },
  { value: SIGNAL.CC, label: "CC" },
  { value: SIGNAL.PC, label: "PC" },
  { value: SIGNAL.NOTE_ON, label: "Note On" },
  { value: SIGNAL.NOTE_OFF, label: "Note Off" },
]
const LEDS = [
  { value: ACTION.ON, label: "켜기" },
  { value: ACTION.OFF, label: "끄기" },
  { value: ACTION.TOGGLE, label: "반전" },
]
const CHANNELS = [{ value: ANY_CHANNEL, label: "모두" }, ...Array.from({ length: 16 }, (_, i) => ({ value: i, label: String(i + 1) }))]

const isSysex = (r: Rule) => r.signal === SIGNAL.SYSEX || r.signal === SIGNAL.SYSEX_VALUE
const isFollow = (r: Rule) => r.signal === SIGNAL.FOLLOW
const isPage = (r: Rule) => !isFollow(r) && r.action === ACTION.PAGE
const hasChannel = (r: Rule) => r.signal >= SIGNAL.PC && r.signal <= SIGNAL.NOTE_OFF
const hasNumber = (r: Rule) => hasChannel(r) && r.signal !== SIGNAL.PC
const hasRange = (r: Rule) => [SIGNAL.PC, SIGNAL.CC, SIGNAL.SYSEX_VALUE].includes(r.signal)

const at = (page: number, key: number) => page * 16 + key
/** 대상 목록에서 '페이지로 이동'을 나타내는 자리. 스위치 번호(0~8)와 모든 스위치(9) 다음이다. */
const MOVE = 10
/** 규칙으로 켜고 끌 수 있는 스위치. 기능이 '켜고 끄기'여야 한다. */
const isOnOff = (page: number, key: number) => store.get(T.SWITCH, page * 9 + key)?.[0] === 2
const pages = () => Array.from({ length: pageCount() }, (_, p) => p)
const switches = () => pages().flatMap((p) => Array.from({ length: 9 }, (_, k) => ({ p, k })).filter(({ p, k }) => isOnOff(p, k)))

function targets(r: Rule): { label: string; items: Option[] }[] {
  const all = isFollow(r) ? [{ value: at(ALL_PAGES, ALL_SWITCHES), label: "모든 스위치" }, ...pages().map((p) => ({ value: at(p, ALL_SWITCHES), label: `${p + 1}페이지 모든 스위치` }))] : []
  const list = [...all, ...switches().map(({ p, k }) => ({ value: at(p, k), label: store.switchLabel(p, k) }))]
  if (!isPage(r) && r.page < 8 && r.key < 9 && !list.some((o) => o.value === at(r.page, r.key)))
    list.unshift({ value: at(r.page, r.key), label: `${store.switchLabel(r.page, r.key)} (${r.page < pageCount() ? "켜고 끄기 기능이 아님" : "사용하지 않는 페이지"})` })
  if (isFollow(r)) return [{ label: "", items: list }]
  const move = (p: number): Option => ({ value: at(p, MOVE), label: `${p + 1}페이지로 이동`, hint: store.pageName(p) })
  const moves = pages().map(move)
  if (isPage(r) && r.page >= pageCount()) moves.unshift({ ...move(r.page), label: `${r.page + 1}페이지로 이동 (사용하지 않는 페이지)` })
  return [
    { label: "스위치", items: list },
    { label: "페이지", items: moves },
  ]
}
/** 고른 대상을 규칙에 넣는다. 페이지 이동에서 스위치로 바꾸면 켜기로 시작한다. */
const aim = (r: Rule, v: number): Partial<Rule> => ((v & 15) === MOVE ? { action: ACTION.PAGE, page: v >> 4, key: 0 } : { page: v >> 4, key: v & 15, ...(isPage(r) && { action: ACTION.ON }) })

/** 신호를 바꾸면 그 신호에 맞는 값으로 채운다. 대상과 동작은 쓸 수 있으면 그대로 둔다. */
function withSignal(signal: number, r?: Rule): Rule {
  const chosen = typeof ui.target === "number" && isOnOff(ui.page, ui.target) ? { p: ui.page, k: ui.target } : (switches()[0] ?? { p: 0, k: 0 })
  const base = r && !isFollow(r) ? r : { action: ACTION.ON, page: chosen.p, key: chosen.k, channel: ANY_CHANNEL }
  const sysex = signal === SIGNAL.SYSEX || signal === SIGNAL.SYSEX_VALUE
  const number = sysex ? (r && isSysex(r) ? r.number : 0) : signal === SIGNAL.PC ? 0 : r && hasNumber(r) ? r.number : signal === SIGNAL.CC ? 0 : 60
  const [low, high] = signal === SIGNAL.PC ? [0, 0] : signal === SIGNAL.CC ? [64, 127] : signal === SIGNAL.SYSEX_VALUE ? [1, 1] : [0, 127]
  return { signal, channel: sysex ? ANY_CHANNEL : base.channel, number, low, high, action: base.action, page: base.page, key: base.key }
}

/** on을 받으면 켜고 off를 받으면 끄는 규칙. 그 SysEx를 보내는 스위치가 있으면 모두 대상으로 하고, 없으면 고른 스위치를 대상으로 한다. */
function follow(on: number, off: number): Rule[] {
  const rule = { ...withSignal(SIGNAL.SYSEX), number: on }
  const senders = switches().filter(({ p, k }) => {
    const b = store.get(T.SWITCH, p * 9 + k)
    return off && Array.from({ length: 12 }, (_, m) => 8 + m * 4).some((o) => b[o] >> 4 === 6 && b[o + 2] === on && b[o + 3] === off)
  })
  return (senders.length ? senders : [{ p: rule.page, k: rule.key }]).flatMap(({ p, k }) => {
    const to = { ...rule, page: p, key: k }
    return off ? [to, { ...to, number: off, action: ACTION.OFF }] : [to]
  })
}

function RuleTable({ rules }: { rules: Rule[] }) {
  const save = (label: string, next: Rule[]) => commit(`MIDI IN ${label}`, (d) => putRules(d, next))
  const reorder = useReorder(rules.length, (from, to) => {
    const next = [...rules]
    next.splice(to, 0, ...next.splice(from, 1))
    save("규칙 순서", next)
  })

  // 쓰지 않는 열은 만들지 않는다. SysEx 이름은 채널과 번호 자리에 이어서 놓는다.
  const channel = rules.some(hasChannel)
  const number = rules.some(hasNumber)
  const sysex = rules.some(isSysex)
  const range = rules.some(hasRange)
  const led = rules.some((r) => !isPage(r))
  const message = rules.some((r) => !isPage(r) && !isFollow(r))
  const columns = [
    ["", "1.5rem"],
    ["받은 신호", "11rem"],
    ...(channel || sysex ? [[channel ? "채널" : "SysEx", channel ? "5.5rem" : "minmax(10rem, 1fr)"]] : []),
    ...(channel && (number || sysex) ? [[number ? "번호" : "", sysex ? "minmax(7rem, 1fr)" : "4.5rem"]] : []),
    ...(range ? [["값", "9.5rem"]] : []),
    ["대상", "minmax(11rem, 1.2fr)"],
    ...(led ? [["LED", "6rem"]] : []),
    ...(message ? [["스위치 메시지 전송", "7.5rem"]] : []),
    ["", "2rem"],
  ]
  const cell = (children: ReactNode, className?: string) => (
    <span role="cell" className={cn("min-w-0", className)}>
      {children}
    </span>
  )

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div role="table" aria-label="MIDI IN 규칙" data-reorder className="grid min-w-max items-center gap-x-2 text-sm" style={{ gridTemplateColumns: columns.map((c) => c[1]).join(" ") }}>
        <div role="row" className="col-span-full grid grid-cols-subgrid border-b bg-muted px-3 py-2.5 font-medium text-muted-foreground">
          {columns.map(([h], n) => (
            <span key={n} role="columnheader">
              {h}
            </span>
          ))}
        </div>
        {rules.map((r, n) => {
          const tag = `규칙 ${n + 1}`
          const set = (patch: Partial<Rule>) => save(tag, rules.with(n, { ...r, ...patch }))
          const pc = r.signal === SIGNAL.PC ? 1 : 0
          const what = pc ? "PC 번호" : "값"
          const send = r.action & ACTION.SEND
          return (
            <div key={n} role="row" {...reorder.row(n)} className={cn("col-span-full grid grid-cols-subgrid items-center px-3 py-2.5 not-last:border-b", reorder.mark(n))}>
              {cell(<Grip {...reorder.grip(n)} label={`${tag} 순서`} />)}
              {cell(<Choice label={`${tag} 받은 신호`} className="w-full" value={r.signal} items={isFollow(r) ? [FOLLOW, ...SIGNALS] : SIGNALS} onChange={(v) => v !== r.signal && save(tag, rules.with(n, withSignal(v, r)))} />)}
              {isSysex(r)
                ? cell(<SysexPicker label={`${tag} SysEx`} none="고르지 않음" value={r.number} onPick={(v) => set({ number: v })} />, channel ? "col-span-2" : "")
                : (channel || sysex) && (
                    <>
                      {cell(hasChannel(r) && <Choice label={`${tag} 채널`} className="w-full" value={r.channel} items={CHANNELS} onChange={(v) => set({ channel: v })} />)}
                      {channel && (number || sysex) && cell(hasNumber(r) && <NumberInput label={r.signal === SIGNAL.CC ? "CC 번호" : "음 번호"} className="w-18" value={r.number} min={0} max={127} onChange={(v) => set({ number: v })} />)}
                    </>
                  )}
              {range &&
                cell(
                  hasRange(r) && (
                    <span className="flex items-center gap-1.5">
                      <NumberInput label={`${what} 최솟값`} className="w-full" value={r.low} min={pc} max={127 + pc} add={pc} onChange={(v) => set({ low: v, high: Math.max(v, r.high) })} />
                      ~
                      <NumberInput label={`${what} 최댓값`} className="w-full" value={r.high} min={pc} max={127 + pc} add={pc} onChange={(v) => set({ high: v, low: Math.min(v, r.low) })} />
                    </span>
                  )
                )}
              {cell(<Choice label={`${tag} 대상`} className="w-full" value={at(r.page, isPage(r) ? MOVE : r.key)} groups={targets(r)} onChange={(v) => set(aim(r, v))} />)}
              {led && cell(isFollow(r) ? "받은 대로" : !isPage(r) && <Choice label={`${tag} LED`} className="w-full" value={r.action & ~ACTION.SEND} items={LEDS} onChange={(v) => set({ action: v | send })} />)}
              {message && cell(!isPage(r) && !isFollow(r) && <Switch aria-label={`${tag} 스위치 메시지 전송`} className="align-middle" checked={!!send} onCheckedChange={(on) => set({ action: (r.action & 3) | (on ? ACTION.SEND : 0) })} />)}
              {cell(
                <Button variant="ghost-destructive" size="icon-sm" aria-label={`${tag} 삭제`} title="삭제" onClick={() => save("규칙 삭제", rules.toSpliced(n, 1))}>
                  <Trash2Icon />
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function Rules() {
  const list = useRef<HTMLDivElement>(null)
  if (!store.has(T.RULES))
    return (
      <Empty className="h-full">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>{ui.serial ? "이 펌웨어에는 MIDI IN 규칙 기능이 없습니다" : "MIDI IN 규칙을 불러오지 않았습니다"}</EmptyTitle>
          <EmptyDescription>{ui.serial ? "MIDI IN 규칙을 사용하려면 MTX5_v302_midi_in.mlf 펌웨어를 설치해야 합니다." : "먼저 설정을 불러오세요."}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  const rules = store.rules()
  const add = (make: (d: Draft) => Rule[]) => () => {
    commit("MIDI IN 규칙 추가", (d) => putRules(d, [...rules, ...make(d)]))
    // 새 규칙은 맨 아래에 생기므로 보이게 한다.
    setTimeout(() => list.current?.scrollTo({ top: list.current.scrollHeight }))
  }
  const sources = (): Source[] => [
    {
      label: "GT",
      entries: gtCommands(true).map((c) => ({ group: c.group, name: c.name, hint: "SysEx", add: add((d) => follow(store.ensureGt(d, c.address, c.on), c.off === undefined ? 0 : store.ensureGt(d, c.address, c.off))) })),
    },
    { label: "저장된 SysEx", entries: savedSysex(true).map(({ on, off, name }) => ({ group: "저장된 SysEx", name, hint: off ? `${on}, ${off}번` : `${on}번`, add: add(() => follow(on, off)) })) },
    { label: "직접 입력", entries: SIGNALS.map((s) => ({ group: "직접 입력", name: s.label, hint: s.hint, add: add(() => [withSignal(s.value)]) })) },
  ]
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b p-3 lg:px-4">
        <span className="text-sm text-muted-foreground tabular-nums">
          {MAX_RULES}개 중 {rules.length}개 사용
        </span>
        <Library label="규칙 추가" className="ml-auto" disabled={rules.length >= MAX_RULES} sources={sources} />
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-16 lg:px-4 lg:pt-4">
        {rules.length ? (
          <RuleTable rules={rules} />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>MIDI IN 규칙이 없습니다</EmptyTitle>
              <EmptyDescription>MIDI IN으로 받은 신호마다 할 동작을 추가하세요.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </div>
  )
}
