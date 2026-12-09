// 저장된 값을 화면에 보일 말로 바꾼다.
import { store } from "@/lib/editor"
import { tonexName } from "@/lib/tonex"
import { MSG, PC_SPECIAL, SWITCH_TYPES, T, getText } from "@/lib/mtx5.js"

/** 스위치 기능. original은 MTX-5 메뉴에 나오는 이름이다. */
export const FUNCTIONS = [
  { original: "None" },
  { original: "Preset" },
  { original: "IA" },
  { original: "Tap Tempo" },
  { original: "IA Store" },
  { original: "Goto Page" },
  { original: "Page+" },
  { original: "Page-" },
  { original: "Bank+" },
  { original: "Bank-" },
  { original: "Inc+" },
  { original: "Dec-" },
  { original: "Pst.BPM+" },
  { original: "Pst.BPM-" },
].map((f, i) => ({ ...f, label: SWITCH_TYPES[i] }))
export const FUNCTION_GROUPS = [
  { label: "", items: [0, 2] },
  { label: "페이지", items: [6, 7, 5] },
  { label: "프리셋과 뱅크", items: [1, 10, 11, 8, 9, 4] },
  { label: "템포", items: [3, 12, 13] },
]

const sysexName = (v: number) => (v ? store.sysexName(v - 1) || `SysEx ${v}번` : "안 보냄")

/** 이름이 "… ON"과 "… OFF"처럼 짝이 맞으면 "… ON/OFF"를, 아니면 빈 글자를 돌려준다. */
function pairName(on: number, off: number) {
  for (const [a, b] of [["ON", "OFF"], ["채널 B", "채널 A"], ["FAST", "SLOW"]]) {
    const base = new RegExp(`^(.+?)\\s*${a}$`, "i").exec(store.sysexName(on - 1))?.[1]
    if (base && new RegExp(`^(.+?)\\s*${b}$`, "i").exec(store.sysexName(off - 1))?.[1] === base) return `${base} ${a}/${b.replace("채널 ", "")}`
  }
  return ""
}
/** 메시지로 넣을 수 있는 SysEx. pair면 ON과 OFF처럼 짝이 맞는 것을 하나로 묶는다. */
export function savedSysex(pair: boolean) {
  const slots = Array.from({ length: 80 }, (_, n) => n + 1).filter((n) => store.sysex(n - 1).length)
  const single = (n: number) => ({ on: n, off: 0, name: sysexName(n) })
  if (!pair) return slots.map(single)
  const pairs = slots.flatMap((on) => {
    const off = slots.find((n) => pairName(on, n))
    return off ? [{ on, off, name: pairName(on, off) }] : []
  })
  return [...pairs, ...slots.filter((n) => !pairs.some((p) => p.on === n || p.off === n)).map(single)]
}

/** 스위치 메시지 한 개의 짧은 이름. pair면 켤 때와 끌 때 값이 따로 있다. */
function messageTitle(m: Uint8Array, pair: boolean) {
  const type = m[0] >> 4
  if (type === 1) return pair ? "PC" : "PC " + (PC_SPECIAL[m[2]] ?? m[2] + store.pcOffset(m[0] & 15))
  const name = type === 2 && tonexName(m[0] & 15, m[1])
  if (name) return name
  if (type >= 2 && type <= 4) return `${MSG[type]} ${m[1]}`
  if (type === 5) return "SysRT"
  if (type === 7) return "딜레이"
  if (type !== 6) return "알 수 없는 메시지"
  return pair ? (m[2] && m[3] && pairName(m[2], m[3])) || "SysEx" : sysexName(m[2])
}

/** 스위치 판에 적는 한 줄. side는 0(밟았을 때)이나 56(길게 밟았을 때)이다. */
export function pressSummary(b: Uint8Array, side: number) {
  const type = b[side]
  if (!type) return ""
  const name = type === 1 ? `프리셋 ${b[side + 1] + 1}` : type === 5 ? `${b[side + 1] + 1}페이지로 이동` : (FUNCTIONS[type]?.label ?? "알 수 없음")
  const messages = []
  for (let o = side + 8; o < side + 56; o += 4) if (b[o] >> 4) messages.push(messageTitle(b.subarray(o, o + 4), type === 2))
  if (!messages.length) return name
  const text = messages[0] + (messages.length > 1 ? ` 외 ${messages.length - 1}개` : "")
  return type === 2 ? text : `${name}, ${text}`
}

/** 쓰는 페이지에 Preset 스위치가 있으면 MTX-5는 페이지 화면 대신 프리셋 화면을 보인다. */
export function showsPreset(pages: number) {
  for (let i = 0; i < pages * 9; i++) if (store.get(T.SWITCH, i)[0] === 1) return true
  return false
}
export const switchTitle = (page: number, k: number) => getText(store.get(T.SWITCH, page * 9 + k), 112).trim()
