// 기기가 MIDI IN으로 받은 메시지를 USB로 읽어 보여 준다.
import { PlugIcon, Trash2Icon, UnplugIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { HAS_HID, openToRead } from "@/lib/hid"
import { midiText, toHex, watchMidi } from "@/lib/mtx5.js"
import { sysexNames } from "@/virtual/machine"

interface Row {
  id: number
  time: string
  text: string
  bytes: string
}
let count = 0
const clock = () => {
  const now = new Date()
  return `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, "0")}`
}

/** shown이 거짓이면 연결을 끊는다. 에디터가 기기와 통신할 수 있어야 하기 때문이다. */
export function Monitor({ shown }: { shown: boolean }) {
  const [state, setState] = useState<"off" | "connecting" | "on">("off")
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState("")
  const running = useRef(false)
  useEffect(() => {
    if (!shown) running.current = false
  }, [shown])

  const add = (messages: number[][], missed: boolean) => {
    const time = clock()
    const names = sysexNames()
    const found = messages.map((m) => ({
      id: ++count,
      time,
      text: (m[0] === 0xf0 && names[toHex(Uint8Array.from(m.slice(1, -1)))]) || midiText(m),
      bytes: m.map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join(" ") + (m[0] === 0xf0 && m.at(-1) !== 0xf7 ? " …" : ""),
    }))
    if (missed) found.unshift({ id: ++count, time, text: "이 앞에 빠진 메시지가 있을 수 있습니다", bytes: "" })
    setRows((old) => [...found.reverse(), ...old].slice(0, 500))
  }
  const connect = async () => {
    running.current = true
    setError("")
    setState("connecting")
    try {
      const { link, close } = await openToRead()
      try {
        await watchMidi(link, { running: () => running.current, ready: () => setState("on"), add })
      } finally {
        await close()
      }
    } catch (e) {
      if (running.current) setError((e as Error).message)
    }
    running.current = false
    setState("off")
  }

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        {state === "on" ? (
          <Button variant="outline" onClick={() => (running.current = false)}>
            <UnplugIcon data-icon="inline-start" />
            연결 끊기
          </Button>
        ) : (
          <Button disabled={!HAS_HID || state === "connecting"} title={HAS_HID ? undefined : "맥의 Chrome이나 Edge에서 사용할 수 있습니다"} onClick={connect}>
            {state === "connecting" ? <Spinner data-icon="inline-start" /> : <PlugIcon data-icon="inline-start" />}
            기기 연결
          </Button>
        )}
        <Button variant="ghost-destructive" disabled={!rows.length} onClick={() => setRows([])}>
          <Trash2Icon data-icon="inline-start" />
          비우기
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {rows.length ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-32">시각</TableHead>
                <TableHead className="w-72">메시지</TableHead>
                <TableHead>바이트</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-muted-foreground tabular-nums">{r.time}</TableCell>
                  <TableCell>{r.text}</TableCell>
                  <TableCell className="whitespace-normal">
                    <code className="text-xs wrap-anywhere text-muted-foreground">{r.bytes}</code>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{state === "on" ? "아직 받은 MIDI가 없습니다" : "기기가 연결되지 않았습니다"}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
