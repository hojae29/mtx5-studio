// 편집 상태와 MTX-5 연결. 기기와는 '불러오기'와 '업로드'를 누를 때만 통신한다.
import { useSyncExternalStore } from "react"

import { toast } from "@/components/ui/toast"
import { HAS_HID, NEEDS_POWER, openMtx5, type Connection } from "@/lib/hid"
import { BASIC, Link, Store, T, TYPES, keyOf, keysOf, parseKey, readKeys, same, writeKeys } from "@/lib/mtx5.js"

export const VIRTUAL = location.hash === "#virtual" // MTX-5 시뮬레이터 페이지 안에 펼쳐진 경우
const HOST = window.parent !== window ? window.parent : null
/** 불러오고 업로드할 곳. 시뮬레이터 페이지에서는 둘 중에 고르고, 에디터만 열면 실제 MTX-5뿐이다. */
export type Place = "virtual" | "device"
export const PLACES: Place[] = VIRTUAL ? ["virtual", "device"] : ["device"]
export const PLACE_NAME: Record<Place, string> = { virtual: "시뮬레이터", device: "기기" }
export const canConnect = (place: Place) => place === "virtual" || HAS_HID

export type Draft = { (type: number, index: number): Uint8Array; names(): Record<string, string> }
export type Tab = "switch" | "sysex" | "rules" | "preset" | "song" | "global"
export type ListKind = "preset" | "song" | "set"

type Dialog =
  | { kind: "progress"; title: string; note: string; done: number; total: number; canStop: boolean }
  | { kind: "ask"; title: string; text: string; buttons: { label: string; value: string; destructive?: boolean }[]; resolve: (value: string) => void }
  | { kind: "upload"; keys: string[]; moved: string[]; skipped: boolean; moving: boolean }

export const store = new Store()
export const ui = {
  tab: "switch" as Tab,
  page: 0,
  target: 0 as number | "page", // 0~8은 스위치, "page"는 LCD를 눌러 고른 페이지
  copiedSwitch: null as Uint8Array | null,
  copiedItem: {} as Partial<Record<ListKind, Uint8Array>>,
  selected: { preset: 0, song: 0, set: 0 } as Record<ListKind, number>,
  songTab: "song" as "song" | "set",
  dialog: null as Dialog | null,
  place: PLACES[0], // 마지막으로 불러오거나 비교한 곳. 고친 것은 이곳의 값을 기준으로 센다
  serial: null as string | null,
  unsaved: false,
}

// ── 화면 갱신 ──
let version = 0
const listeners = new Set<() => void>()
export function refresh() {
  version++
  listeners.forEach((f) => f())
}
export function setUi(patch: Partial<typeof ui>) {
  Object.assign(ui, patch)
  refresh()
}
/** 화면 맨 위에서 한 번만 부른다. 값이 바뀌면 전체를 다시 그린다. */
export const useEditor = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => version
  )

export const isReady = () => store.has(T.SWITCH) && store.has(T.GLOBAL) && store.has(T.SYSEX)
export const pageCount = () => Math.min(8, store.get(T.GLOBAL, 0)[46] + 1)
export const isChanged = (type: number, index: number) => {
  const base = store.base.get(keyOf(type, index))
  return !!base && !same(store.get(type, index), base)
}
export const notify = (title: string, type?: "error") => void toast.add({ title, type, timeout: type ? 8000 : 4000 })
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ── 고치기 ──
const NAMES = "mtx5-sysex-names"
const powerKey = (place: Place) => NEEDS_POWER + (place === "virtual" ? "-virtual" : "")
const memory = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
      return true
    } catch {
      return false
    }
  },
}
try {
  store.names = JSON.parse(memory.get(NAMES) ?? "{}") || {}
} catch {
  store.names = {}
}
function keepNames() {
  if (!memory.set(NAMES, JSON.stringify(store.names))) notify("이 브라우저에 SysEx 이름을 저장하지 못했습니다. 파일로 저장해 두세요.", "error")
}

let typing = "" // 지금 이어서 쓰고 있는 입력 칸. 한 번에 실행 취소되도록 기록을 합친다.
export const endTyping = () => void (typing = "")

/** 값을 고친다. 고칠 수 없으면 이유를 알리고 false를 돌려준다. field를 주면 이어 쓴 글자를 한 기록으로 합친다. */
export function commit(label: string, change: (draft: Draft) => void, field = "") {
  const last = store.undoList.at(-1)
  try {
    store.edit(label, change)
  } catch (e) {
    notify(errorText(e), "error")
    return false
  }
  if (store.undoList.at(-1) !== last) {
    if (field && field === typing && last) store.mergeLast()
    typing = field
    ui.unsaved = true
    keepNames()
  }
  refresh()
  return true
}
export function undo(back: boolean) {
  endTyping()
  const step = back ? store.undo() : store.redo()
  if (!step) return
  ui.unsaved = true
  ui.page = Math.min(ui.page, pageCount() - 1)
  keepNames()
  notify((back ? "실행 취소: " : "다시 실행: ") + step.label)
  refresh()
}

// ── 대화 상자 ──
let cancelled = false
export const stopReading = () => void (cancelled = true)
export function ask(title: string, text: string, buttons: { label: string; value: string; destructive?: boolean }[]) {
  return new Promise<string>((done) =>
    setUi({
      dialog: {
        kind: "ask",
        title,
        text,
        buttons,
        resolve: (value) => {
          setUi({ dialog: null })
          done(value)
        },
      },
    })
  )
}
const tell = (title: string, text: string) => void ask(title, text, [])
function progress(title: string, note: string, canStop: boolean) {
  cancelled = false
  setUi({ dialog: { kind: "progress", title, note, done: 0, total: 0, canStop } })
  return (done: number, total: number) => {
    if (cancelled) throw new Error("중단했습니다. 변경된 내용은 없습니다.")
    setUi({ dialog: { kind: "progress", title, note, done, total, canStop } })
  }
}

// ── 연결 ── 누를 때만 열고 끝나면 닫는다.
let link: Link | null = null
let busy = false

class Quiet extends Error {} // 사용자가 그만둔 경우. 오류로 알리지 않는다.

async function connect(place: Place): Promise<Connection> {
  if (place === "device") return openMtx5()
  if (!HOST) throw new Error('MTX-5 시뮬레이터 페이지의 "에디터"로 여세요.')
  const virtual = new Link({ send: async (p: Uint8Array) => HOST.postMessage({ mtx5: "packet", bytes: Array.from(p) }, "*") })
  const onMessage = (e: MessageEvent) => {
    if (e.source === HOST && e.data?.mtx5 === "reply") virtual.receive(Uint8Array.from(e.data.bytes))
  }
  addEventListener("message", onMessage)
  return { link: virtual, alone: true, close: async () => removeEventListener("message", onMessage) }
}

async function withLink(place: Place, work: (link: Link, serial: string) => Promise<void>) {
  if (memory.get(powerKey(place))) {
    const ok = await ask(`${PLACE_NAME[place]}의 전원을 껐다 켰나요?`, "지난번 업로드가 중간에 끊겼습니다. 전원을 껐다 켜야 안전하게 다시 연결할 수 있습니다.", [{ label: "껐다 켰습니다", value: "yes" }])
    if (!ok) throw new Quiet()
    memory.set(powerKey(place), null)
  }
  busy = true
  let close = async () => {}
  try {
    const connection = await connect(place)
    close = connection.close
    link = connection.link
    await work(link, await link.identify())
  } catch (e) {
    if (link?.midWrite) {
      memory.set(powerKey(place), "1")
      throw new Error("업로드가 중간에 끊겼습니다. MTX-5의 전원을 껐다 켠 뒤 다시 업로드하세요. 수정한 내용은 에디터에 남아 있습니다.", { cause: e })
    }
    if (link?.stuck) throw new Error(errorText(e) + " 풋스위치가 반응하지 않으면 MTX-5의 전원을 껐다 켜세요.", { cause: e })
    throw e
  } finally {
    await close()
    link = null
    busy = false
  }
}
function failed(title: string, e: unknown) {
  if (e instanceof Quiet) setUi({ dialog: null })
  else tell(title, errorText(e))
}

export async function load(place: Place) {
  let keep = false
  if (ui.unsaved && store.blocks.size) {
    const answer = await ask("수정한 내용을 남길까요?", "아직 업로드하지 않은 내용이 있습니다.", [
      { label: "버리고 불러오기", value: "drop", destructive: true },
      { label: "남기고 불러오기", value: "keep" },
    ])
    if (!answer) return
    keep = answer === "keep"
  }
  try {
    await withLink(place, async (l, serial) => {
      const fresh = await readKeys(l, keysOf(l.rules ? [...BASIC, T.RULES] : BASIC), progress(`${PLACE_NAME[place]}의 설정을 불러오는 중`, "불러오는 동안에는 풋스위치가 멈춥니다.", true))
      if (!keep) {
        store.reset()
        ui.unsaved = false
      }
      if (keep && (place !== ui.place || serial !== ui.serial)) store.adopt(fresh)
      else store.loaded(fresh, keep)
      ui.place = place
      ui.serial = serial
      ui.page = Math.min(ui.page, pageCount() - 1)
    })
    setUi({ dialog: null })
    notify(`${PLACE_NAME[place]}의 설정을 불러왔습니다.`)
  } catch (e) {
    failed("불러오지 못했습니다", e)
  }
}

export const LISTS = {
  preset: { type: T.PRESET, name: "프리셋", last: 870, nameAt: 78 },
  song: { type: T.SONG, name: "송", last: 870, nameAt: 18 },
  set: { type: T.SET, name: "셋리스트", last: 64, nameAt: 112 },
}
/** 프리셋, 송, 셋리스트는 필요한 만큼만 불러온다. 고친 항목은 그대로 둔다. */
export async function loadList(kind: ListKind, from: number, to: number) {
  const { type, name, last } = LISTS[kind]
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > last || from > to) return notify(`시작 번호와 끝 번호는 1부터 ${last}까지 입력할 수 있고, 시작 번호가 끝 번호보다 클 수 없습니다.`, "error")
  const keys = [...keysOf([type], from - 1, to - 1), ...(kind === "preset" ? [keyOf(type, 870)] : [])] // 871번째는 글로벌 프리셋
  try {
    await withLink(ui.place, async (l, serial) => {
      if (ui.serial && serial !== ui.serial) throw new Error("설정을 불러온 MTX-5와 다른 MTX-5가 연결되어 있습니다. 설정을 다시 불러오세요.")
      store.loaded(await readKeys(l, keys, progress(`${name} 불러오는 중`, "불러오는 동안에는 풋스위치가 멈춥니다.", true)), true)
    })
    if (!store.has(type, ui.selected[kind])) ui.selected[kind] = from - 1
    setUi({ dialog: null })
    notify(`${name} ${from}~${to}번을 불러왔습니다.`)
  } catch (e) {
    failed("불러오지 못했습니다", e)
  }
}
export const loadedItems = (kind: ListKind) =>
  Array.from({ length: TYPES[LISTS[kind].type].n }, (_, i) => i).filter((i) => store.has(LISTS[kind].type, i) && !(kind === "song" && i === 870))

export const NO_RULES = "MIDI IN 규칙은 이 MTX-5의 펌웨어에 기능이 없어 업로드하지 않습니다."
/** 업로드할 곳의 지금 값과 비교한 뒤 바뀐 목록을 보여 준다. 아직 쓰지 않는다. 불러온 곳과 다르면 편집 중인 설정 전체를 비교한다. */
export async function compare(place: Place) {
  const moving = place !== ui.place
  try {
    let moved: string[] = []
    let rules = false
    const uploadable = () => store.changedKeys().filter((k) => rules || parseKey(k)[0] !== T.RULES)
    await withLink(place, async (l, serial) => {
      if (!moving && ui.serial && serial !== ui.serial) throw new Error("설정을 불러온 MTX-5와 다른 MTX-5가 연결되어 있습니다. 설정을 다시 불러오세요.")
      rules = l.rules
      const step = progress(`${PLACE_NAME[place]}의 값과 비교하는 중`, "아직 아무것도 업로드하지 않았습니다.", true)
      if (moving) {
        const keys = [...store.blocks.keys()].filter((k) => parseKey(k)[0] !== T.RULES)
        store.adopt(await readKeys(l, rules ? [...keys, ...keysOf([T.RULES])] : keys, step))
      } else moved = store.rebase(await readKeys(l, uploadable(), step))
      ui.place = place
      ui.serial = serial
    })
    const keys = uploadable()
    const skipped = keys.length < store.changedKeys().length
    if (keys.length) return setUi({ dialog: { kind: "upload", keys, moved, skipped, moving } })
    if (skipped) return tell("업로드할 내용이 없습니다", NO_RULES)
    ui.unsaved = false
    tell("업로드할 내용이 없습니다", `${PLACE_NAME[place]}에 저장된 값과 모두 같습니다.`)
  } catch (e) {
    failed("업로드하지 못했습니다", e)
  }
}
export async function upload(keys: string[], backup: boolean) {
  if (backup) download(store.toFile(store.base), "MTX5_업로드전")
  try {
    await withLink(ui.place, async (l, serial) => {
      if (serial !== ui.serial) throw new Error("비교한 MTX-5와 다른 MTX-5가 연결되어 있습니다. 설정을 다시 불러오세요.")
      await writeKeys(l, store, keys, progress(`${PLACE_NAME[ui.place]}에 업로드하는 중`, ui.place === "device" ? "USB 케이블을 빼거나 전원을 끄지 마세요." : "", false))
    })
    ui.unsaved = false
    setUi({ dialog: null })
    notify(`${PLACE_NAME[ui.place]}에 ${keys.length}개 항목을 업로드하고, 다시 읽어 같은 값인지 확인했습니다.`)
  } catch (e) {
    failed("업로드를 마치지 못했습니다", e)
  }
}

// ── 파일 ──
function download(json: object, name: string) {
  const d = new Date()
  const z = (n: number) => String(n).padStart(2, "0")
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([JSON.stringify(json, null, 1)], { type: "application/json" }))
  a.download = `${name}_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
export function saveFile() {
  download(store.toFile(), "MTX5_설정")
  setUi({ unsaved: false })
  notify("지금 설정을 파일로 저장했습니다.")
}
export async function openFile(file: File) {
  try {
    let json
    try {
      json = JSON.parse(await file.text())
    } catch {
      throw new Error("MTX-5 에디터나 백업 페이지에서 저장한 파일이 아닙니다.")
    }
    const first = !store.blocks.size
    const changed = store.openFile(json)
    keepNames()
    if (!first && changed) ui.unsaved = true
    if (!isReady()) notify("파일에 스위치, SysEx, 전체 설정 중 빠진 것이 있습니다. 먼저 설정을 불러오세요.", "error")
    else {
      ui.page = Math.min(ui.page, pageCount() - 1)
      notify(first ? "파일을 열었습니다." : changed ? `파일을 열어 ${changed}개 항목이 변경되었습니다. 실행 취소로 되돌릴 수 있습니다.` : "지금 설정과 같은 파일입니다.")
    }
  } catch (e) {
    notify(errorText(e), "error")
  }
  refresh()
}

// ── 창 ──
addEventListener("beforeunload", (e) => {
  if (busy || ui.unsaved) e.preventDefault()
})
addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || ui.dialog) return
  if (e.target instanceof Element && e.target.matches("input, textarea")) return
  e.preventDefault()
  undo(!e.shiftKey)
})
if (VIRTUAL) document.title = "MTX-5 에디터 (시뮬레이터)"
if (VIRTUAL && !HOST) location.replace("mtx5_simulator.html") // 시뮬레이터 없이 따로 열린 경우
