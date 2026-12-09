import { ChevronDownIcon, DownloadIcon, FolderOpenIcon, Redo2Icon, SaveIcon, Undo2Icon, UploadIcon } from "lucide-react"
import { useRef, type ReactElement, type ReactNode } from "react"

import { Dialogs } from "@/components/dialogs"
import { Global } from "@/components/global"
import { Presets, Songs } from "@/components/lists"
import { Rules } from "@/components/rules"
import { Switches } from "@/components/switches"
import { Sysex } from "@/components/sysex"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toaster } from "@/components/ui/toast"
import { T } from "@/lib/mtx5.js"
import { PLACES, PLACE_NAME, VIRTUAL, canConnect, compare, isReady, load, openFile, saveFile, setUi, store, ui, undo, useEditor, type Place, type Tab } from "@/lib/editor"

const TABS: { id: Tab; name: string; view: () => ReactElement }[] = [
  { id: "switch", name: "스위치", view: Switches },
  { id: "sysex", name: "SysEx", view: Sysex },
  { id: "rules", name: "MIDI IN", view: Rules },
  { id: "preset", name: "프리셋", view: Presets },
  { id: "song", name: "송·셋리스트", view: Songs },
  { id: "global", name: "전체 설정", view: Global },
]

const NO_HID = "이 브라우저에서는 MTX-5에 연결할 수 없습니다. 맥의 Chrome이나 Edge에서 여세요."

/** 시뮬레이터와 실제 MTX-5 중에서 골라 실행하는 버튼 */
function PlaceMenu({ variant, to, onPick, children }: { variant: "default" | "outline"; to: string; onPick: (place: Place) => void; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant={variant} />}>
        {children}
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto">
        <DropdownMenuGroup>
          {PLACES.map((p) => (
            <DropdownMenuItem key={p} disabled={!canConnect(p)} onClick={() => onPick(p)}>
              {PLACE_NAME[p]}
              {to}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Start({ onOpen }: { onOpen: () => void }) {
  return (
    <Empty className="h-full">
      <EmptyHeader className="max-w-md">
        <EmptyTitle className="text-lg">설정을 불러오세요</EmptyTitle>
        <EmptyDescription>{VIRTUAL && "기기에서 불러오려면 "}기존 에디터를 끄고 MTX-5를 USB로 연결하세요. MTX-5가 설정 메뉴가 아닌 평소 화면이어야 하고, 불러오는 동안에는 풋스위치가 멈춥니다.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-xl">
        <div className="flex flex-wrap justify-center gap-2">
          {PLACES.map((p, n) => (
            <Button key={p} size="lg" variant={n ? "outline" : "default"} disabled={!canConnect(p)} onClick={() => load(p)}>
              <DownloadIcon data-icon="inline-start" />
              {VIRTUAL ? `${PLACE_NAME[p]}에서 불러오기` : "설정 불러오기"}
            </Button>
          ))}
          <Button size="lg" variant="outline" onClick={onOpen}>
            <FolderOpenIcon data-icon="inline-start" />
            파일 열기
          </Button>
        </div>
        {!canConnect("device") && <p className="text-muted-foreground">{NO_HID}</p>}
      </EmptyContent>
    </Empty>
  )
}

export default function App() {
  useEditor()
  const file = useRef<HTMLInputElement>(null)
  const ready = isReady()
  // 규칙 기능이 없는 MTX-5에 올릴 수 없는 MIDI IN 규칙은 남은 것으로 세지 않는다
  const stuck = (key: string) => VIRTUAL && !!ui.serial && key.startsWith(`${T.RULES}:`) && !store.base.has(key)
  const changed = ready ? store.changedKeys().filter((k) => !stuck(k)).length : 0
  const count = changed > 0 && ui.serial && <span className="tabular-nums">{changed}</span>
  const pickFile = () => file.current?.click()
  return (
    <Toaster>
      <Tabs value={ui.tab} onValueChange={(tab) => setUi({ tab })} className="h-dvh gap-0">
        <header className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 lg:px-4">
          <h1 className="flex items-center gap-2 font-semibold">
            MTX-5
            {VIRTUAL && ui.serial && <Badge variant="secondary">{PLACE_NAME[ui.place]}</Badge>}
          </h1>
          {ready && (
            <TabsList className="max-sm:order-last max-sm:w-full">
              {TABS.map((t) => (
                <TabsTrigger key={t.id} value={t.id} className="px-2.5">
                  {t.name}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {ready && (
            <div className="ml-auto flex items-center gap-1.5">
              <Button variant="ghost" size="icon" aria-label="실행 취소" title="실행 취소 (⌘Z)" disabled={!store.undoList.length} onClick={() => undo(true)}>
                <Undo2Icon />
              </Button>
              <Button variant="ghost" size="icon" aria-label="다시 실행" title="다시 실행 (⇧⌘Z)" disabled={!store.redoList.length} onClick={() => undo(false)}>
                <Redo2Icon />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" />}>
                  파일
                  <ChevronDownIcon data-icon="inline-end" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={pickFile}>
                      <FolderOpenIcon />
                      파일 열기
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={saveFile}>
                      <SaveIcon />
                      파일로 저장
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {VIRTUAL ? (
                <>
                  <PlaceMenu variant="outline" to="에서 불러오기" onPick={load}>
                    불러오기
                  </PlaceMenu>
                  <PlaceMenu variant="default" to="에 업로드" onPick={compare}>
                    <UploadIcon data-icon="inline-start" />
                    업로드
                    {count}
                  </PlaceMenu>
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={!canConnect("device")} title="MTX-5의 설정을 불러옵니다" onClick={() => load("device")}>
                    불러오기
                  </Button>
                  <Button disabled={!changed || !canConnect("device")} title={ui.serial ? undefined : "MTX-5의 값과 비교한 뒤 수정한 항목만 업로드합니다"} onClick={() => compare("device")}>
                    <UploadIcon data-icon="inline-start" />
                    업로드
                    {count}
                  </Button>
                </>
              )}
            </div>
          )}
        </header>
        <main className="min-h-0 flex-1">
          {ready ? (
            TABS.map((t) => (
              <TabsContent key={t.id} value={t.id} className="h-full">
                <t.view key={t.id} />
              </TabsContent>
            ))
          ) : (
            <Start onOpen={pickFile} />
          )}
        </main>
      </Tabs>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const chosen = e.target.files?.[0]
          e.target.value = ""
          if (chosen) openFile(chosen)
        }}
      />
      <Dialogs />
    </Toaster>
  )
}
