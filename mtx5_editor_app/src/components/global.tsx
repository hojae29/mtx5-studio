// 전체 설정. 작은 글씨는 MTX-5 설정 메뉴에 나오는 이름이다.
import { useState } from "react"

import { Choice, NumberInput, Pick, channels, devices, options, useName } from "@/components/controls"
import { setPageCount } from "@/components/switches"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { commit, store } from "@/lib/editor"
import { GLOBAL, PORTS, T, globalValue, optionText } from "@/lib/mtx5.js"

function Setting({ item }: { item: (typeof GLOBAL)[number] }) {
  const b = store.get(T.GLOBAL, 0)
  if (item.when && !item.when(b)) return null
  const value = globalValue(item, b)
  const id = `global-${item.at}`
  const set = (v: number) =>
    item.at === 46
      ? setPageCount(v + 1)
      : commit(item.ko, (d) => {
          const g = d(T.GLOBAL, 0)
          if (item.high !== undefined) g[item.high] = v >> 8
          g[item.at] = v & 255
        })
  const items = item.opts && Object.entries(item.opts as Record<string, string>).map(([v, text]) => ({ value: Number(v), label: optionText(text) }))
  const on = item.opts?.length === 2 && item.opts.includes("Enabled") ? item.opts.indexOf("Enabled") : -1
  const max = typeof item.max === "function" ? item.max(b) : item.max
  const common = { id, label: item.ko as string, value, onChange: set }
  return (
    <Field orientation="horizontal" className="items-start justify-between gap-4 max-sm:flex-col max-sm:gap-2">
      <FieldContent>
        <FieldLabel htmlFor={id}>{item.ko}</FieldLabel>
        <FieldDescription>
          {item.label}
          {item.help && <span className="block">{item.help}</span>}
        </FieldDescription>
      </FieldContent>
      {on >= 0 ? (
        <Switch id={id} checked={value === on} onCheckedChange={(checked) => set(checked ? on : 1 - on)} />
      ) : item.channel ? (
        <Choice {...common} items={channels} />
      ) : item.device ? (
        <Choice {...common} items={devices()} />
      ) : items && items.length <= 4 ? (
        <Pick {...common} items={items} />
      ) : items ? (
        <Choice {...common} items={items} />
      ) : (
        <div className="flex items-center gap-2">
          <NumberInput {...common} min={item.min} max={max} add={item.add} none={item.none && "안 보냄"} />
          {item.unit && <span className="text-sm text-muted-foreground">{item.unit}</span>}
        </div>
      )}
    </Field>
  )
}

function DeviceRow({ n }: { n: number }) {
  const at = n * 8
  const b = store.get(T.DEVSET, 0)
  const set = (label: string, offset: number) => (v: number) => commit(`MIDI 기기 ${n + 1} ${label}`, (d) => void (d(T.DEVSET, 0)[at + offset] = v))
  const { input, error } = useName(`MIDI 기기 ${n + 1} 이름`, `device:${n}`, store.deviceName(n), T.DEVNAME, n >> 3, (n & 7) * 16)
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="text-muted-foreground tabular-nums">{n + 1}</TableCell>
      <TableCell className="whitespace-normal">
        <Input aria-label={`${n + 1}번 MIDI 기기 이름`} {...input} className="w-40" />
        {error && <FieldError>{error}</FieldError>}
      </TableCell>
      <TableCell>
        <Choice label={`${n + 1}번 MIDI 기기 채널`} value={b[at + 1]} items={channels} onChange={set("채널", 1)} />
      </TableCell>
      <TableCell>
        <Pick label={`${n + 1}번 MIDI 기기 단자`} value={b[at]} items={options(PORTS)} onChange={set("단자", 0)} />
      </TableCell>
      <TableCell>
        <Pick label={`${n + 1}번 MIDI 기기 PC 시작 번호`} value={b[at + 2]} items={options(["0부터", "1부터"])} onChange={set("PC 시작 번호", 2)} />
      </TableCell>
      <TableCell>
        <NumberInput label={`${n + 1}번 MIDI 기기 마지막 PC`} value={b[at + 3]} min={1} max={128} add={1} onChange={set("마지막 PC", 3)} />
      </TableCell>
    </TableRow>
  )
}

function Devices() {
  const [all, setAll] = useState(false)
  const everything = Array.from({ length: 16 }, (_, n) => n)
  // 처음 열었을 때의 이름으로 정해 두어, 이름을 고치는 중에 줄이 사라지지 않게 한다.
  const [named] = useState(() => everything.filter((n) => !/^Device\.\d\d$/.test(store.deviceName(n))))
  const shown = all || !named.length ? everything : named
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">MIDI 기기</h2>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">번호</TableHead>
            <TableHead>이름</TableHead>
            <TableHead>채널</TableHead>
            <TableHead>단자</TableHead>
            <TableHead title="PC# Offset">PC 시작 번호</TableHead>
            <TableHead title="Max.Scr.PC#">마지막 PC</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((n) => (
            <DeviceRow key={n} n={n} />
          ))}
        </TableBody>
      </Table>
      {named.length > 0 && named.length < 16 && (
        <Button variant="outline" className="self-start" onClick={() => setAll(!all)}>
          {all ? "이름을 붙인 MIDI 기기만 보기" : "16개 모두 보기"}
        </Button>
      )}
    </section>
  )
}

export function Global() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="flex max-w-3xl flex-col gap-10 p-4 pb-16 lg:p-6">
        <Devices />
        {[...new Set<string>(GLOBAL.map((g) => g.group))].map((group) => (
          <section key={group} className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{group}</h2>
            <FieldGroup className="gap-4">
              {GLOBAL.filter((g) => g.group === group).map((g) => (
                <Setting key={g.at} item={g} />
              ))}
            </FieldGroup>
          </section>
        ))}
      </div>
    </div>
  )
}
