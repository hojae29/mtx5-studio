// 여러 화면에서 쓰는 입력 칸
import { GripVerticalIcon } from "lucide-react"
import { useId, useState, type ReactNode } from "react"

import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { commit, endTyping, notify, store } from "@/lib/editor"
import { NONE, setText } from "@/lib/mtx5.js"
import { cn } from "@/lib/utils"

export type Option = { value: number; label: string; hint?: string }
export const options = (labels: string[]): Option[] => labels.map((label, value) => ({ value, label }))
export const devices = () => Array.from({ length: 16 }, (_, i) => ({ value: i, label: store.deviceName(i) }))
export const channels = [{ value: 16, label: "없음" }, ...Array.from({ length: 16 }, (_, i) => ({ value: i, label: String(i + 1) }))]

/** 왼쪽에 이름, 오른쪽에 입력 칸. children은 입력 칸의 id를 받는다. */
export function Row({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId()
  return (
    <Field data-invalid={!!error || undefined} className={cn("grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-3", className)}>
      <FieldLabel htmlFor={id} className="min-h-8 items-center">
        {label}
      </FieldLabel>
      <FieldContent className="gap-1.5">
        {children(id)}
        {error ? <FieldError>{error}</FieldError> : hint ? <FieldDescription>{hint}</FieldDescription> : null}
      </FieldContent>
    </Field>
  )
}

export function Choice({ id, label, value, items, groups, onChange, className }: { id?: string; label: string; value: number; items?: Option[]; groups?: { label: string; items: Option[] }[]; onChange: (v: number) => void; className?: string }) {
  const sections = groups ?? [{ label: "", items: items ?? [] }]
  const known = sections.flatMap((g) => g.items)
  const all = known.some((o) => o.value === value) ? known : [{ value, label: `알 수 없는 값 ${value}` }, ...known]
  return (
    <Select items={all} value={value} onValueChange={(v) => v !== null && v !== value && onChange(v)}>
      <SelectTrigger id={id} aria-label={label} className={cn("max-w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="w-auto min-w-(--anchor-width)">
        {sections.map((g) => (
          <SelectGroup key={g.label}>
            {g.label && <SelectLabel>{g.label}</SelectLabel>}
            {g.items.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
                {o.hint && <span className="text-muted-foreground">{o.hint}</span>}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

/** 선택지가 몇 개 안 될 때 쓴다. 한눈에 보이고 한 번에 고른다. */
export function Pick({ id, label, value, items, onChange }: { id?: string; label: string; value: number; items: (Omit<Option, "label"> & { label: ReactNode; name?: string })[]; onChange: (v: number) => void }) {
  return (
    <ToggleGroup id={id} aria-label={label} variant="outline" spacing={1} className="flex-wrap" value={[String(value)]} onValueChange={(v) => v.length && onChange(Number(v[0]))}>
      {items.map((o) => (
        <ToggleGroupItem key={o.value} value={String(o.value)} aria-label={o.name}>
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

export function LedPick({ id, value, onChange }: { id?: string; value: number; onChange: (v: number) => void }) {
  const items = ["꺼짐", "파랑", "빨강", "보라"].map((name, v) => ({
    value: v,
    label: (
      <>
        <Led color={v} />
        {name}
      </>
    ),
  }))
  return <Pick id={id} label="LED 색" value={value} items={items} onChange={onChange} />
}
const LED_COLORS = ["bg-led-0", "bg-led-1", "bg-led-2", "bg-led-3"]
export const Led = ({ color }: { color: number }) => <span aria-hidden className={cn("size-3 shrink-0 rounded-full", LED_COLORS[color] ?? LED_COLORS[0])} />

/** 다 쓰고 Enter를 누르거나 칸을 벗어날 때 반영한다. none이 있으면 비워서 '없음'을 넣는다. */
export function NumberInput({ id, label, value, min, max, add = 0, none, onChange, className }: { id?: string; label: string; value: number; min: number; max: number; add?: number; none?: string; onChange: (v: number) => void; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = none && value === NONE ? "" : String(value + add)
  const finish = (el: HTMLInputElement) => {
    if (draft === null) return
    setDraft(null)
    const v = Number(draft)
    if (draft.trim() === "" && none && !el.validity.badInput) onChange(NONE)
    else if (draft.trim() === "" || !Number.isInteger(v) || v < min || v > max) notify(`${label}에는 ${min}부터 ${max}까지 입력할 수 있습니다.`, "error")
    else if (v - add !== value) onChange(v - add)
  }
  return (
    <Input
      id={id}
      type="number"
      aria-label={label}
      min={min}
      max={max}
      placeholder={none}
      value={draft ?? shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => finish(e.target)}
      onKeyDown={(e) => e.key === "Enter" && finish(e.currentTarget)}
      onFocus={(e) => e.target.select()}
      className={cn("w-20 tabular-nums", className)}
    />
  )
}

/** MTX-5에 저장되는 이름. 쓰는 대로 반영하고, 넣을 수 없는 글자는 이유를 바로 보여 준다. */
export function useName(label: string, field: string, value: string, type: number, index: number, at: number) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState("")
  const input = {
    value: draft ?? value,
    maxLength: 16,
    spellCheck: false,
    autoComplete: "off",
    "aria-invalid": !!error || undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value
      setDraft(text)
      try {
        setText(new Uint8Array(16), 0, text)
      } catch (x) {
        return setError((x as Error).message)
      }
      setError("")
      commit(label, (d) => setText(d(type, index), at, text), field)
    },
    onBlur: () => {
      setDraft(null)
      setError("")
      endTyping()
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur()
    },
  }
  return { input, error }
}
export function NameRow({ label = "이름", hint, ...name }: { label?: string; hint?: ReactNode; title: string; value: string; type: number; index: number; at: number }) {
  const { input, error } = useName(name.title, `${name.type}:${name.index}:${name.at}`, name.value, name.type, name.index, name.at)
  return (
    <Row label={label} hint={hint} error={error}>
      {(id) => <Input id={id} {...input} className="max-w-56" />}
    </Row>
  )
}

/** 줄을 끌어 순서를 바꾼다. 손잡이에 초점을 두고 위아래 화살표를 눌러도 된다. 줄을 감싸는 요소에 data-reorder를 붙인다. */
export function useReorder(count: number, move: (from: number, to: number) => void) {
  const [from, setFrom] = useState<number | null>(null)
  const [gap, setGap] = useState<number | null>(null) // 놓을 자리. n이면 n번째 줄의 위
  const end = () => {
    setFrom(null)
    setGap(null)
  }
  const moves = from !== null && gap !== null && gap !== from && gap !== from + 1
  const gapAt = (n: number, e: React.DragEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return e.clientY < box.top + box.height / 2 ? n : n + 1
  }
  const over = (n: number, e: React.DragEvent<HTMLElement>) => {
    if (from === null) return
    e.preventDefault()
    setGap(gapAt(n, e))
  }
  return {
    row: (n: number) => ({
      "data-reorder-row": true,
      onDragEnter: (e: React.DragEvent<HTMLElement>) => over(n, e), // 들어오자마자 놓으면 dragover 없이 끝난다
      onDragOver: (e: React.DragEvent<HTMLElement>) => over(n, e),
      onDrop: (e: React.DragEvent<HTMLElement>) => {
        if (from === null) return
        e.preventDefault()
        const to = gapAt(n, e) // 빨리 놓으면 마지막 dragover가 아직 화면에 반영되지 않았을 수 있다
        if (to !== from && to !== from + 1) move(from, to > from ? to - 1 : to)
        end()
      },
    }),
    mark: (n: number) => cn(from === n && "opacity-50", moves && gap === n && "shadow-[inset_0_2px_0_var(--primary)]", moves && gap === count && n === count - 1 && "shadow-[inset_0_-2px_0_var(--primary)]"),
    grip: (n: number) => ({
      disabled: count < 2,
      onDragStart: (e: React.DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move"
        e.dataTransfer.setData("text/mtx5-row", String(n))
        e.dataTransfer.setDragImage(e.currentTarget.closest("[data-reorder-row]")!, 12, 16)
        setFrom(n)
      },
      onDragEnd: end,
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        const to = n + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0)
        if (to === n) return
        e.preventDefault()
        if (to < 0 || to >= count) return
        move(n, to)
        e.currentTarget.closest("[data-reorder]")!.querySelectorAll<HTMLElement>("[data-grip]")[to]?.focus()
      },
    }),
  }
}
export function Grip({ label, disabled, ...props }: { label: string; disabled: boolean } & Omit<React.ComponentProps<"button">, "type">) {
  return (
    <button type="button" data-grip aria-label={label} title="끌어서 순서 변경" disabled={disabled} draggable={!disabled} className="-mx-0.5 flex h-8 w-6 cursor-grab! items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing! disabled:invisible" {...props}>
      <GripVerticalIcon className="size-4" />
    </button>
  )
}
