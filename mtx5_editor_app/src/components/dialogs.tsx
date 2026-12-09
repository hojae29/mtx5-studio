// 불러오기와 업로드 중에 뜨는 대화 상자
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { NO_RULES, PLACE_NAME, VIRTUAL, setUi, stopReading, store, ui, upload } from "@/lib/editor"

function UploadBody({ keys, moved, skipped, moving }: { keys: string[]; moved: string[]; skipped: boolean; moving: boolean }) {
  const real = ui.place === "device"
  const name = PLACE_NAME[ui.place]
  const [backup, setBackup] = useState(real)
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {name}에 {keys.length}개 항목을 업로드할까요?
        </DialogTitle>
        <DialogDescription className={moving && real ? "text-destructive" : undefined}>{moving ? `${name}의 값과 다른 항목을 모두 아래 값으로 덮어씁니다.` : `아래 항목만 ${name}에 업로드합니다.`}</DialogDescription>
      </DialogHeader>
      <div tabIndex={0} className="-mx-4 flex max-h-[45dvh] flex-col gap-4 overflow-y-auto border-y px-4 py-3">
        {store.changes().filter((c) => keys.includes(c.key)).map((c) => (
          <section key={c.key} className="flex flex-col gap-1">
            <h3 className="font-medium">{c.title}</h3>
            {moved.includes(c.key) && <p className="text-destructive">불러온 뒤 MTX-5에서도 변경된 항목입니다. 업로드하면 아래 값으로 덮어씁니다.</p>}
            {c.lines.map((l, i) => (
              <p key={i} className="wrap-anywhere">
                {l.label && <span className="text-muted-foreground">{l.label}: </span>}
                {l.from && <span className="text-muted-foreground">{l.from} → </span>}
                {l.to}
              </p>
            ))}
          </section>
        ))}
      </div>
      {skipped && <p className="text-destructive">{NO_RULES}</p>}
      <p className="text-muted-foreground">업로드가 끝나면 켜 둔 스위치 상태가 초기화됩니다. 프리셋을 호출하는 스위치가 있으면 그 프리셋에 설정된 MIDI 메시지도 전송될 수 있습니다.</p>
      {real && (
        <Label>
          <Checkbox checked={backup} onCheckedChange={setBackup} />
          업로드 전 {name}의 설정을 파일로 저장
        </Label>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={() => setUi({ dialog: null })}>
          취소
        </Button>
        <Button onClick={() => upload(keys, backup)}>{VIRTUAL ? `${name}에 업로드` : "업로드"}</Button>
      </DialogFooter>
    </>
  )
}

export function Dialogs() {
  const d = ui.dialog
  const close = () => {
    if (d?.kind === "ask") d.resolve("")
    else if (d?.kind === "upload") setUi({ dialog: null })
  }
  return (
    <Dialog open={!!d} onOpenChange={(open) => !open && close()}>
      {d && (
        <DialogContent showCloseButton={false} className={d.kind === "upload" ? "sm:max-w-xl" : "sm:max-w-md"}>
          {d.kind === "upload" && <UploadBody keys={d.keys} moved={d.moved} skipped={d.skipped} moving={d.moving} />}
          {d.kind === "progress" && (
            <>
              <DialogHeader>
                <DialogTitle>{d.title}</DialogTitle>
                <DialogDescription>{d.note}</DialogDescription>
              </DialogHeader>
              <Progress aria-label={d.title} value={d.total ? (d.done / d.total) * 100 : 0} />
              <p className="text-muted-foreground tabular-nums">{d.total ? `${d.done} / ${d.total}` : "MTX-5에 연결하는 중입니다."}</p>
              {d.canStop && (
                <DialogFooter>
                  <Button variant="outline" onClick={stopReading}>
                    중단
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
          {d.kind === "ask" && (
            <>
              <DialogHeader>
                <DialogTitle>{d.title}</DialogTitle>
                <DialogDescription>{d.text}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => d.resolve("")}>
                  {d.buttons.length ? "취소" : "닫기"}
                </Button>
                {d.buttons.map((b) => (
                  <Button key={b.value} variant={b.destructive ? "destructive" : "default"} onClick={() => d.resolve(b.value)}>
                    {b.label}
                  </Button>
                ))}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      )}
    </Dialog>
  )
}
