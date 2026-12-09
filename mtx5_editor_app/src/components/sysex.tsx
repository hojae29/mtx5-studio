// 저장된 SysEx 80칸. 이름은 이 브라우저와 저장한 파일에만 남고, 스위치에서는 이 이름으로 고른다.
import { PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { useRef, useState } from "react"

import { Row } from "@/components/controls"
import { Library, type Source } from "@/components/library"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ask, commit, store } from "@/lib/editor"
import { gtCommands, gtRequests, type GtCommand } from "@/lib/library"
import { readyPresets } from "@/lib/presets"
import { NONE, T, checksumOf, gtInfo, parseSysex, spaced, swapSysex, sysexBody, sysexSlot, toHex } from "@/lib/mtx5.js"

const SLOTS = Array.from({ length: 80 }, (_, n) => n)

const hex = (v: number) => v.toString(16).toUpperCase().padStart(2, "0")
const toCells = (bytes: ArrayLike<number>) => Array.from({ length: 16 }, (_, i) => (i < bytes.length ? hex(bytes[i]) : ""))

/** 한글 상태로 친 글자도 같은 자리의 A~F로 바꾼다. 이어 친 'ㅁㅠ'는 '뮤'로 들어오므로 자모로 나눈 뒤 바꾼다. */
const JAMO: Record<string, string> = { "\u1106": "A", "\u11b7": "A", "\u1172": "B", "\u110e": "C", "\u11be": "C", "\u110b": "D", "\u11bc": "D", "\u1103": "E", "\u11ae": "E", "\u1105": "F", "\u11af": "F" }
const digits = (text: string) =>
  Array.from(text.normalize("NFKD"), (c) => JAMO[c] ?? c.toUpperCase())
    .filter((c) => /^[0-9A-F]$/.test(c))
    .slice(0, 2)
    .join("")

function check(cells: string[]) {
  const values = cells.map(digits)
  const length = values.findLastIndex((v) => v) + 1
  const bytes = values.slice(0, length).map((v) => parseInt(v, 16))
  const bad = bytes.findIndex((v) => !(v <= 0x7f))
  const error = bad < 0 ? "" : values[bad] ? `${bad + 1}번째 값(${values[bad]})이 너무 큽니다. 00부터 7F까지 입력하세요.` : `${bad + 1}번째 칸이 비어 있습니다.`
  return { bytes, bad, error }
}

/** 한 칸에 두 자리씩 넣는 SysEx 입력 칸. 두 자리를 채우면 다음 칸으로 넘어가고, 붙여넣으면 칸마다 나눠 넣는다. */
function ByteCells({ id, cells, bad, onChange, onError }: { id: string; cells: string[]; bad: number; onChange: (edit: (cells: string[]) => string[]) => void; onError: (message: string) => void }) {
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const go = (i: number) => inputs.current[Math.min(15, Math.max(0, i))]?.focus()
  const set = (i: number, edit: (value: string) => string) => onChange((now) => now.map((c, n) => (n === i ? edit(c) : c)))
  const paste = (i: number, text: string) => {
    try {
      const bytes = parseSysex(text)
      if (!bytes.length) return
      const whole = /^\s*(0x)?f0/i.test(text) || (i === 0 && bytes.length > 1)
      const from = whole ? 0 : i
      if (from + bytes.length > 16) throw new Error(`${from + 1}번째 칸부터 ${bytes.length}바이트를 붙여넣을 칸이 부족합니다.`)
      const pasted = toCells(bytes)
      onChange((now) => (whole ? pasted : now.map((c, n) => (n >= from && n < from + bytes.length ? pasted[n - from] : c))))
      go(from + bytes.length)
    } catch (e) {
      onError(`붙여넣지 못했습니다. ${(e as Error).message}`)
    }
  }
  const keyDown = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    const move = { ArrowLeft: i - 1, ArrowRight: i + 1 }[e.key]
    if (move !== undefined) {
      e.preventDefault()
      if (move >= 0 && move < 16) go(move)
    } else if ((e.key === "Backspace" || e.key === "Delete") && !cells[i]) {
      e.preventDefault()
      onChange((now) => [...now.slice(0, i), ...now.slice(i + 1), ""]) // 빈 칸에서 한 번 더 지우면 뒤의 값을 당긴다
      if (e.key === "Backspace") go(i - 1)
    }
  }
  return (
    <div role="group" aria-label="SysEx 내용" className="grid grid-cols-16 gap-0.5 sm:gap-1">
      {cells.map((value, i) => (
        <Input
          key={i}
          ref={(el) => {
            inputs.current[i] = el
          }}
          id={i ? undefined : id}
          aria-label={`${i + 1}번째 값`}
          aria-invalid={i === bad || undefined}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="px-0 text-center font-mono max-sm:text-xs"
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const text = e.target.value
            const next = digits(text)
            const composing = (e.nativeEvent as InputEvent).isComposing
            set(i, () => (composing ? text : next)) // 한글 조합 중에 값을 바꾸면 글자가 겹친다
            if (next.length === 2 && i < 15) go(i + 1)
          }}
          onBlur={() => set(i, (c) => digits(c) && digits(c).padStart(2, "0"))}
          onPaste={(e) => {
            e.preventDefault()
            paste(i, e.clipboardData.getData("text"))
          }}
          onKeyDown={(e) => keyDown(i, e)}
        />
      ))}
    </div>
  )
}

/** 번호, 이름, 내용을 함께 고친다. 적용을 누를 때 한 번에 반영한다. */
function EditDialog({ slot, onClose }: { slot: number; onClose: () => void }) {
  const before = store.sysex(slot)
  const [number, setNumber] = useState(String(slot + 1))
  const [name, setName] = useState(store.names[toHex(before)] ?? "")
  const [cells, setCells] = useState(() => toCells(before))
  const [pasteError, setPasteError] = useState("")
  const { bytes, bad, error } = check(cells)
  const info = error ? null : gtInfo(bytes)
  const sum = error ? null : checksumOf(bytes)
  const target = Number(number) - 1
  const badNumber = SLOTS.includes(target) ? "" : "1부터 80까지 입력하세요."
  const taken = !badNumber && target !== slot && store.sysex(target).length > 0
  const wrongSum = sum !== null && sum !== bytes.at(-1)
  const change = (edit: (cells: string[]) => string[]) => {
    setCells(edit)
    setPasteError("")
  }
  const save = async () => {
    if (!bytes.length || error || badNumber) return
    const moves = target !== slot && (before.length > 0 || taken)
    if (moves && !(await readyPresets("SysEx 번호는 프리셋에도 저장되어 있습니다. SysEx만 변경하면 프리셋을 호출했을 때 다른 SysEx를 보낼 수 있습니다.", "SysEx만 변경"))) return
    const ok = commit(`SysEx ${target + 1}번`, (d) => {
      if (target !== slot) swapSysex(store, d, slot, target)
      const place = sysexSlot(d(T.SYSEX, target >> 3), target)
      place.fill(NONE)
      place.set(bytes)
      const names = d.names()
      if (name.trim()) names[toHex(bytes)] = name.trim()
      else delete names[toHex(bytes)]
    })
    if (ok) onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[min(48rem,calc(100%-2rem))]">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <DialogHeader>
            <DialogTitle>{before.length ? `SysEx ${slot + 1}번` : "SysEx 추가"}</DialogTitle>
            <DialogDescription>이름은 이 브라우저와 저장한 파일에만 남고, MTX-5에는 내용만 저장됩니다.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-3">
            <Row label="번호" className="max-sm:grid-cols-1" error={badNumber} hint={taken ? `${target + 1}번에 저장된 SysEx(${store.sysexName(target) || "이름 없음"})는 ${slot + 1}번으로 이동합니다.` : undefined}>
              {(id) => <Input id={id} type="number" min={1} max={80} className="w-20 tabular-nums" aria-invalid={!!badNumber || undefined} value={number} onFocus={(e) => e.target.select()} onChange={(e) => setNumber(e.target.value)} />}
            </Row>
            <Row label="이름" className="max-sm:grid-cols-1">{(id) => <Input id={id} className="max-w-72" value={name} maxLength={40} placeholder={info ? info.name : "이름 붙이기"} onChange={(e) => setName(e.target.value)} />}</Row>
            <Row label="내용" className="max-sm:grid-cols-1" error={pasteError || error} hint={info ? `${info.name} 명령입니다.` : "F0과 F7은 자동으로 붙습니다."}>
              {(id) => <ByteCells id={id} cells={cells} bad={bad} onChange={change} onError={setPasteError} />}
            </Row>
            {wrongSum && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  마지막 값(체크섬)이 맞지 않아 받는 MIDI 기기가 무시할 수 있습니다.
                  <Button type="button" variant="outline" size="sm" onClick={() => change((now) => now.map((c, i) => (i === bytes.length - 1 ? hex(sum) : c)))}>
                    자동 수정
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              취소
            </Button>
            <Button type="submit" disabled={!bytes.length || !!error || !!badNumber}>
              적용
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Sysex() {
  const [find, setFind] = useState("")
  const [editing, setEditing] = useState<number | null>(null)
  const used = SLOTS.filter((n) => store.sysex(n).length)
  const free = SLOTS.find((n) => !store.sysex(n).length)
  const shown = used.filter((n) => `${n + 1} ${store.sysexName(n)} ${spaced(store.sysex(n))}`.toLowerCase().includes(find.trim().toLowerCase()))
  const sources = (): Source[] => {
    const add = (name: string, commands: GtCommand[]) => () => void commit(`${name} 추가`, (d) => commands.forEach((c) => [c.on, ...(c.off === undefined ? [] : [c.off])].forEach((v) => store.ensureGt(d, c.address, v))))
    const all = [...gtCommands(true), ...gtRequests]
    const blocks = all.filter((c) => c.group === "블록 ON/OFF")
    return [{ label: "GT", entries: [...all.map((c) => ({ group: c.group, name: c.name, add: add(c.name, [c]) })), { group: "블록 ON/OFF", name: `블록 ${blocks.length}개 모두`, add: add("블록 ON/OFF", blocks) }] }]
  }
  const remove = async (n: number, uses: string[]) => {
    if (uses.length && !(await ask(`SysEx ${n + 1}번을 삭제할까요?`, `${uses.join(", ")}에서 사용하고 있습니다. 삭제하면 그곳에서는 이 SysEx를 보내지 않습니다.`, [{ label: "삭제", value: "yes", destructive: true }]))) return
    commit(`SysEx ${n + 1}번 삭제`, (d) => sysexSlot(d(T.SYSEX, n >> 3), n).fill(NONE))
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b p-3 lg:px-4">
        <InputGroup className="w-56">
          <InputGroupInput type="search" aria-label="SysEx 검색" placeholder="이름이나 번호로 검색" value={find} onChange={(e) => setFind(e.target.value)} />
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
        </InputGroup>
        <span className="text-sm text-muted-foreground tabular-nums">80칸 중 {used.length}칸 사용</span>
        <div className="ml-auto flex gap-2">
          <Library label="GT 명령 추가" sources={sources} />
          <Button variant="outline" disabled={free === undefined} onClick={() => setEditing(free!)}>
            <PlusIcon data-icon="inline-start" />
            직접 입력
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-16 lg:px-4 lg:pt-4">
        {shown.length ? (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-12">번호</TableHead>
                <TableHead>이름</TableHead>
                <TableHead className="max-md:hidden">내용</TableHead>
                <TableHead>사용처</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">수정과 삭제</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((n) => {
                const bytes = store.sysex(n)
                const uses: string[] = store.sysexUses(n)
                const info = gtInfo(sysexBody(bytes))
                return (
                  <TableRow key={n} className="cursor-pointer hover:bg-muted" onClick={() => !getSelection()?.toString() && setEditing(n)}>
                    <TableCell className="text-muted-foreground tabular-nums">{n + 1}</TableCell>
                    <TableCell>
                      <button type="button" className="rounded-sm text-left font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                        {store.sysexName(n) || "이름 없음"}
                      </button>
                      {info && !info.valid && <p className="text-destructive">체크섬이 맞지 않음</p>}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground max-md:hidden">{spaced(bytes)}</TableCell>
                    <TableCell className="whitespace-normal">{uses.length ? uses.join(", ") : <span className="text-muted-foreground">없음</span>}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <Button variant="ghost" size="icon-sm" aria-label={`${n + 1}번 수정`} title="수정" onClick={() => setEditing(n)}>
                          <PencilIcon />
                        </Button>
                        <Button variant="ghost-destructive" size="icon-sm" aria-label={`${n + 1}번 삭제`} title="삭제" onClick={() => remove(n, uses)}>
                          <Trash2Icon />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{used.length ? "검색 결과가 없습니다" : "저장된 SysEx가 없습니다"}</EmptyTitle>
              <EmptyDescription>{used.length ? "다른 이름이나 번호로 검색해 보세요." : "직접 입력하거나 템플릿에서 추가하세요."}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
      {editing !== null && <EditDialog key={editing} slot={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
