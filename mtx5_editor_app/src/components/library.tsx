// MIDI 명령을 골라 넣는 창. 스위치, 프리셋, MIDI IN, SysEx가 함께 쓴다.
import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export interface Entry {
  group: string
  name: string
  hint?: string
  keywords?: string[]
  add: () => void
}
export interface Source {
  label: string
  entries: Entry[]
}

const matches = (value: string, search: string, keywords: string[] = []) => {
  const text = [value, ...keywords].join(" ").toLowerCase()
  return search.toLowerCase().split(/\s+/).every((word) => text.includes(word)) ? 1 : 0
}

/** 창을 여는 버튼과 창. 검색하면 왼쪽에서 고른 것과 상관없이 전체에서 찾는다. */
export function Library({ label, disabled, className, sources }: { label: string; disabled?: boolean; className?: string; sources: () => Source[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger disabled={disabled} render={<Button variant="outline" className={className} />}>
        <PlusIcon data-icon="inline-start" />
        {label}
      </DialogTrigger>
      {open && <Body label={label} sources={sources().filter((s) => s.entries.length)} close={() => setOpen(false)} />}
    </Dialog>
  )
}

function Body({ label, sources, close }: { label: string; sources: Source[]; close: () => void }) {
  const [chosen, setChosen] = useState(0)
  const [search, setSearch] = useState("")
  const searching = search.trim() !== ""
  return (
    <DialogContent className="flex h-[min(36rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
      <DialogHeader className="border-b p-4">
        <DialogTitle>{label}</DialogTitle>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 max-sm:flex-col">
        {sources.length > 1 && (
          <div role="group" aria-label="명령 종류" className="flex shrink-0 gap-1 p-2 max-sm:overflow-x-auto max-sm:border-b sm:w-44 sm:flex-col sm:border-r">
            {sources.map((s, n) => (
              <Button
                key={s.label}
                variant="ghost"
                aria-pressed={!searching && n === chosen}
                className={cn("justify-start", !searching && n === chosen && "bg-muted")}
                onClick={() => {
                  setChosen(n)
                  setSearch("")
                }}
              >
                {s.label}
              </Button>
            ))}
          </div>
        )}
        <Command filter={matches} className="min-h-0 min-w-0 flex-1 rounded-none!">
          <CommandInput autoFocus placeholder="이름이나 번호로 검색" value={search} onValueChange={setSearch} />
          <CommandList key={searching ? "all" : chosen} className="max-h-none flex-1">
            <CommandEmpty>검색 결과가 없습니다.</CommandEmpty>
            {(searching ? sources : [sources[chosen]]).flatMap((s) =>
              [...new Set(s.entries.map((e) => e.group))].map((group) => (
                <CommandGroup key={`${s.label} ${group}`} heading={searching && group !== s.label ? `${s.label} ${group}` : group}>
                  {s.entries
                    .filter((e) => e.group === group)
                    .map((e) => (
                      <CommandItem
                        key={`${e.name} ${e.hint}`}
                        value={`${s.label} ${group} ${e.name} ${e.hint ?? ""}`}
                        keywords={e.keywords}
                        onSelect={() => {
                          close()
                          e.add()
                        }}
                      >
                        {e.name}
                        {e.hint && <span className="text-muted-foreground tabular-nums">{e.hint}</span>}
                      </CommandItem>
                    ))}
                </CommandGroup>
              ))
            )}
          </CommandList>
        </Command>
      </div>
    </DialogContent>
  )
}
