// MIDI IN 규칙 기능을 더한 v3.02 펌웨어를 실행하고, 화면과 에디터에 상태를 알린다.
import { useSyncExternalStore } from "react"

import { NEEDS_POWER, openMtx5 } from "@/lib/hid"
import { ACTION, ANY_CHANNEL, BASIC, SIGNAL, T, gtInfo, keysOf, parseKey, putRules, readFile, readKeys, rulesIn, spaced, sysexBody, toHex } from "@/lib/mtx5.js"
import { CLOCK, LAYOUT, MTX5, sampleSettings } from "@/virtual/core.js"
import firmware from "@/virtual/firmware.json"
import { mirror, type Mirror } from "@/virtual/live"

export interface Sent {
  id: number
  text: string
  bytes: string
}
let state = { ready: false, error: "", leds: [0, 0, 0, 0, 0], held: [false, false, false, false, false], sent: [] as Sent[], live: false }
const listeners = new Set<() => void>()
function update(patch: Partial<typeof state>) {
  state = { ...state, ...patch }
  listeners.forEach((f) => f())
}
export const useMachine = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => state
  )

let mtx: MTX5
const blockOf = (bytes: Uint8Array, type: number, index: number) => {
  const [start, step, size] = LAYOUT[type]
  return bytes.subarray(start + step * index, start + step * index + size)
}
/** 예시 설정. 2페이지 스위치가 보내는 ON, OFF SysEx(1~8번)를 받으면 그 스위치의 LED를 켜고 끈다. */
function example() {
  const bytes: Uint8Array = sampleSettings()
  const rules = [0, 1, 2, 4].flatMap((key, n) => [ACTION.ON, ACTION.OFF].map((action, off) => ({ signal: SIGNAL.SYSEX, channel: ANY_CHANNEL, number: n * 2 + off + 1, low: 0, high: 127, action, page: 1, key })))
  putRules((type: number, index: number) => blockOf(bytes, type, index), rules)
  return bytes
}
let settings = example()

// ── MIDI OUT ── 보낸 바이트를 메시지 단위로 모은다.
let message: number[] = []
let count = 0
function describe(m: number[]) {
  const channel = `채널 ${(m[0] & 15) + 1}`
  if (m[0] === 0xf0) return gtInfo(Uint8Array.from(m.slice(1, -1)))?.name ?? "SysEx"
  const name = { 0x80: "Note Off", 0x90: "Note On", 0xb0: "CC" }[m[0] & 0xf0]
  if (name) return `${name} ${m[1]}, 값 ${m[2]} (${channel})`
  if ((m[0] & 0xf0) === 0xc0) return `PC ${m[1] + 1} (${channel})`
  return { 0xfa: "Start", 0xfb: "Continue", 0xfc: "Stop" }[m[0]] ?? "그 밖의 신호"
}
function record(m: number[]) {
  const bytes = m.map((x) => x.toString(16).padStart(2, "0")).join(" ").toUpperCase()
  update({ sent: [{ id: ++count, text: describe(m), bytes }, ...state.sent].slice(0, 200) })
}
function onMidi(v: number) {
  if (v >= 0xf8) {
    if (v !== 0xf8) record([v]) // 클록은 너무 많아 기록하지 않는다
    return
  }
  if (v >= 0x80 && v !== 0xf7) message = []
  message.push(v)
  const need = message[0] === 0xf0 ? Infinity : (message[0] & 0xe0) === 0xc0 ? 2 : 3
  if (v === 0xf7 || message.length === need) {
    record(message)
    message = []
  }
}
export const clearSent = () => update({ sent: [] })

// ── MIDI IN ──
export const receive = (bytes: number[]) => mtx.midiIn(bytes)
export const hasRules = () => [0, 1].some((i) => rulesIn(blockOf(mtx.ee, T.RULES, i)).length > 0)
/** 시뮬레이터에 저장된 SysEx. 이름은 에디터가 이 브라우저에 남긴 것을 쓴다. */
export function savedSysex() {
  let names: Record<string, string> = {}
  try {
    names = JSON.parse(localStorage.getItem("mtx5-sysex-names") ?? "{}") || {}
  } catch {
    // 이름이 없으면 내용으로 보인다
  }
  const [start] = LAYOUT[T.SYSEX]
  return Array.from({ length: 80 }, (_, n) => ({ n: n + 1, body: sysexBody(mtx.ee.slice(start + n * 16, start + n * 16 + 16)) as Uint8Array }))
    .filter((s) => s.body.length)
    .map((s) => ({ ...s, name: names[toHex(s.body)] || gtInfo(s.body)?.name || spaced(s.body) }))
}

// ── 스위치 ──
const since = [0, 0, 0, 0, 0]
export function press(n: number) {
  if (state.held[n] || !state.ready) return
  since[n] = performance.now()
  update({ held: state.held.with(n, true) })
  if (!state.live) mtx.press(n, true)
}
/** 아주 짧게 눌러도 펌웨어가 알아챌 만큼은 누른 상태를 유지한다. */
export function release(n: number) {
  if (!state.held[n]) return
  setTimeout(
    () => {
      update({ held: state.held.with(n, false) })
      mtx.press(n, false)
    },
    Math.max(0, (state.live ? 120 : 80) - (performance.now() - since[n]))
  )
}
export function openMenu() {
  press(3)
  press(4)
  setTimeout(() => {
    release(3)
    release(4)
  }, 250)
}

// ── 전원과 설정 ──
function start() {
  mtx.ee.set(settings)
  mtx.power()
  drawn = -1
  message = []
  clearSent()
}
export function loadSample() {
  settings = example()
  start()
}
export function powerCycle() {
  settings = mtx.ee.slice()
  start()
}
/** 받은 항목으로 켠다. 없는 항목은 예시 설정을 쓴다. */
function startWith(blocks: Map<string, Uint8Array>) {
  settings = sampleSettings()
  for (const [key, bytes] of blocks) {
    const [type, index] = parseKey(key)
    settings.set(bytes, LAYOUT[type][0] + LAYOUT[type][1] * index)
  }
  start()
}
/** 실제 MTX-5의 설정을 모두 읽어 그 설정으로 켠다. 다 읽기 전에 멈추면 시뮬레이터는 그대로다. */
export async function importDevice(step: (done: number, total: number) => void) {
  if (localStorage.getItem(NEEDS_POWER)) throw new Error("지난번 업로드가 중간에 끊겼습니다. MTX-5의 전원을 껐다 켜고, 에디터에서 먼저 설정을 불러오세요.")
  const { link, close } = await openMtx5()
  try {
    await link.identify()
    startWith(await readKeys(link, keysOf([...BASIC, ...(link.rules ? [T.RULES] : []), T.SET, T.PRESET, T.SONG]), step))
  } catch (e) {
    if (link.stuck) throw new Error((e as Error).message + " 풋스위치가 반응하지 않으면 MTX-5의 전원을 껐다 켜세요.", { cause: e })
    throw e
  } finally {
    await close()
  }
}
/** 백업이나 에디터에서 저장한 파일로 켠다. */
export async function openSettings(file: File) {
  let json
  try {
    json = JSON.parse(await file.text())
  } catch {
    throw new Error("MTX-5 에디터나 백업 페이지에서 저장한 파일이 아닙니다.")
  }
  startWith(readFile(json).blocks)
}

// ── 화면 ── 점 하나를 8×8로 크게 그려 두고 줄여서 보여 준다. 128×64 그대로 늘리면 선이 어긋난다.
let canvas: HTMLCanvasElement | null = null
let drawn = -1
export function attachLcd(element: HTMLCanvasElement | null) {
  canvas = element
  drawn = -1
}
function showLeds(pairs: number[][]) {
  const leds = pairs.map(([blue, red]) => blue + 2 * red)
  if (leds.some((v, i) => v !== state.leds[i])) update({ leds })
}
function draw() {
  showLeds(mtx.leds())
  if (!canvas || drawn === mtx.lcd!.version) return
  drawn = mtx.lcd!.version
  paint(mtx.lcd!.on ? mtx.screen() : null)
}
function paint(pixels: Uint8Array | null) {
  const context = canvas?.getContext("2d")
  if (!context) return
  context.clearRect(0, 0, 1024, 512)
  if (!pixels) return
  context.fillStyle = "#e8eeff"
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) if ((pixels[(y >> 3) * 128 + x] >> (y & 7)) & 1) context.fillRect(x * 8, y * 8, 8, 8)
}
// 에디터를 보는 동안에는 켜지는 데까지만 실행하고 쉰다. 에디터가 보낸 패킷은 connectEditor에서 따로 처리한다.
let shown = true
export function showDevice(on: boolean) {
  shown = on
  if (on && state.live) runLive()
  else session?.stop()
}

// ── 연동 ── 실제 MTX-5의 화면과 LED를 보여 주고, 밟은 스위치를 실제 MTX-5로 보낸다. 시뮬레이터는 그동안 쉰다.
// 에디터를 보는 동안에는 연결을 끊어, 에디터가 실제 MTX-5와 통신할 수 있게 한다.
let session: Mirror | null = null
let failed: (message: string) => void = () => {}
function runLive() {
  if (session) return void session.done.catch(() => {}).then(() => setTimeout(() => state.live && shown && runLive())) // 앞의 연결이 닫힌 뒤에 다시 연결한다
  const now = (session = mirror({ held: () => state.held.reduce((all, on, n) => all | (Number(on) << n), 0), leds: showLeds, screen: paint }))
  now.done
    .catch((e) => {
      if (!state.live) return
      update({ live: false })
      failed((e as Error).message)
    })
    .finally(() => {
      session = null
      drawn = -1
    })
}
export function startLive(onFail: (message: string) => void) {
  failed = onFail
  update({ live: true })
  paint(null)
  runLive()
}
export function stopLive() {
  update({ live: false })
  session?.stop()
}
let last = 0
function frame(now: number) {
  const seconds = Math.min(0.1, (now - last) / 1000)
  const until = performance.now() + 12 // 컴퓨터가 바쁘면 시뮬레이터가 느려지게 두고, 클릭이 밀리지 않게 한다
  last = now
  try {
    if ((shown && !state.live) || mtx.cyc! < CLOCK * 9) {
      for (let left = seconds; left > 0 && performance.now() < until; left -= 0.002) mtx.run(Math.min(0.002, left))
      if (!state.live) draw()
    }
  } catch (e) {
    return update({ ready: false, error: `MTX-5 시뮬레이터가 중단되었습니다: ${(e as Error).message}` })
  }
  requestAnimationFrame(frame)
}

// ── 에디터 ── 에디터가 보낸 USB 패킷을 펌웨어에 넣고 답을 돌려준다.
export function connectEditor(editor: Window) {
  const onMessage = (e: MessageEvent) => {
    if (e.source !== editor || !state.ready || e.data?.mtx5 !== "packet") return
    let reply: Uint8Array | null = null
    mtx.onHid = (p: Uint8Array) => void (reply = p)
    while (mtx.cyc! < CLOCK * 9) mtx.run(0.1) // 켜지는 중이면 부팅부터 마친다
    mtx.run(0.003)
    mtx.hid(e.data.bytes)
    for (let i = 0; i < 1000 && !reply; i++) mtx.run(0.002)
    if (reply) editor.postMessage({ mtx5: "reply", bytes: Array.from(reply) }, "*")
  }
  addEventListener("message", onMessage)
  return () => removeEventListener("message", onMessage)
}

const unpack = async (text: string) => new Uint8Array(await new Response(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
async function boot() {
  try {
    const [listing, rom] = await Promise.all([unpack(firmware.listing), unpack(firmware.rom)])
    mtx = new MTX5(new TextDecoder().decode(listing), rom, new Uint8Array(0x20000))
    mtx.onMidi = onMidi
    start()
    update({ ready: true })
    last = performance.now()
    requestAnimationFrame(frame)
  } catch (e) {
    update({ error: `펌웨어를 준비하지 못했습니다: ${(e as Error).message}` })
  }
}
boot()
