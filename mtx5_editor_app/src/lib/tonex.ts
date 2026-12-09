// ToneX One+가 받는 MIDI. One+ 설명서 36~41쪽의 표를 옮겼다.
// 페이저만 다르다. One+ 설명서에는 트레몰로와 같은 CC 38~42로 적혀 있지만 43~46이 비어 있어, ToneX Pedal 설명서 38쪽의 43~46을 쓴다.
// 동기화와 핑퐁의 값은 One+ 설명서에 없어서 ToneX Pedal 설명서를 따랐다. 실제 One+에서는 아직 확인하지 않았다.
import { store } from "@/lib/editor"
import { NONE } from "@/lib/mtx5.js"

type Kind = { pair: [number, string, string] } | { list: string[] } | "trigger" | "amount"
interface Parameter {
  group: string
  name: string
  english: string
  cc: number
  kind: Kind
}
const ON_OFF: Kind = { pair: [127, "ON", "OFF"] }
const place = (on: string, off: string): Kind => ({ pair: [127, on, off] })
const REVERBS = ["Spring 1", "Spring 2", "Spring 3", "Spring 4", "Room", "Plate"]
const MODULATIONS = ["코러스", "트레몰로", "페이저", "플랜저", "로터리"]

const PARAMETERS: Parameter[] = (
  [
    ["전환", "", "", [["이전 프리셋", "Preset Down", 86, "trigger"], ["다음 프리셋", "Preset Up", 87, "trigger"], ["프리셋", "Preset On/Off", 12, ON_OFF], ["튜너", "Tuner", 9, "trigger"], ["탭 템포", "Tap Tempo", 10, "trigger"], ["BPM", "BPM", 88]]],
    ["앰프", "앰프 ", "Amp ", [["게인", "Gain", 102], ["베이스", "Bass", 23], ["미들", "Mid", 25], ["트레블", "Treble", 28], ["볼륨", "Volume", 103], ["프레즌스", "Presence", 106], ["뎁스", "Depth", 107], ["믹스", "Mix", 104]]],
    ["노이즈 게이트", "노이즈 게이트", "Noise Gate ", [["", "Power", 14, ON_OFF], [" 스레숄드", "Threshold", 15], [" 릴리스", "Release", 16], [" 뎁스", "Depth", 17], [" 위치", "Position", 13, place("Post Amp", "First")]]],
    ["컴프레서", "컴프레서", "Compressor ", [["", "Power", 18, ON_OFF], [" 스레숄드", "Threshold", 19], [" 게인", "Gain", 20], [" 어택", "Attack", 21], [" 위치", "Position", 22]]],
    ["EQ", "EQ ", "EQ ", [["베이스 주파수", "Bass Freq", 24], ["미들 Q", "Mid Q", 26], ["미들 주파수", "Mid Freq", 27], ["트레블 주파수", "Treble Freq", 29], ["위치", "Position", 30, place("Post", "Pre")]]],
    ["리버브", "리버브", "Reverb ", [["", "Power", 75, ON_OFF], [" 종류", "Type", 85, { list: REVERBS }], [" 위치", "Position", 84, place("Last", "Post Amp")]]],
    ...[59, 63, 67, 80, 71, 76].map((cc, i) => ["리버브", `리버브 ${REVERBS[i]} `, `Reverb ${REVERBS[i]} `, [["타임", "Time", cc], ["프리딜레이", "Pre-Delay", cc + 1], ["컬러", "Color", cc + 2], ["믹스", "Mix", cc + 3]]]),
    ["딜레이", "딜레이", "Delay ", [["", "Power", 2, ON_OFF], [" 종류", "Type", 3, { list: ["Digital", "Tape"] }], [" 위치", "Position", 1, place("Post Amp", "Pre Amp")]]],
    ...[["Digital", 4], ["Tape", 91]].map(([type, cc]) => ["딜레이", `딜레이 ${type} `, `Delay ${type} `, [["템포 동기화", "Sync", cc, ON_OFF], ["타임", "Time", +cc + 1], ["피드백", "Feedback", +cc + 2], ["모드", "Mode", +cc + 3, { pair: [64, "Ping Pong", "Normal"] }], ["믹스", "Mix", +cc + 4]]]),
    ["모듈레이션", "모듈레이션", "Modulation ", [["", "Power", 32, ON_OFF], [" 종류", "Type", 33, { list: MODULATIONS }], [" 위치", "Position", 31, place("Post Amp", "Pre Amp")]]],
    ["모듈레이션", "코러스 ", "Chorus ", [["템포 동기화", "Sync", 34, ON_OFF], ["레이트", "Rate", 35], ["뎁스", "Depth", 36], ["레벨", "Level", 37]]],
    ["모듈레이션", "트레몰로 ", "Tremolo ", [["템포 동기화", "Sync", 38, ON_OFF], ["레이트", "Rate", 39], ["셰이프", "Shape", 40], ["스프레드", "Spread", 41], ["레벨", "Level", 42]]],
    ["모듈레이션", "페이저 ", "Phaser ", [["템포 동기화", "Sync", 43, ON_OFF], ["레이트", "Rate", 44], ["뎁스", "Depth", 45], ["레벨", "Level", 46]]],
    ["모듈레이션", "플랜저 ", "Flanger ", [["템포 동기화", "Sync", 47, ON_OFF], ["레이트", "Rate", 48], ["뎁스", "Depth", 49], ["피드백", "Feedback", 50], ["레벨", "Level", 51]]],
    ["모듈레이션", "로터리 ", "Rotary ", [["템포 동기화", "Sync", 52, ON_OFF], ["스피드", "Speed", 53], ["레이디어스", "Radius", 54], ["스프레드", "Spread", 55], ["레벨", "Level", 56]]],
  ] as [string, string, string, [string, string, number, Kind?][]][]
).flatMap(([group, ko, en, items]) => items.map(([name, english, cc, kind = "amount"]) => ({ group, name: ko + name, english: en + english, cc, kind })))

export interface Command {
  group: string
  name: string
  english: string
  kind: 1 | 2 // PC, CC
  number: number
  on: number
  off: number
}
/** 메시지로 넣을 수 있는 명령. pair면 켤 때와 끌 때 값을 함께 넣는다. 세기를 정하는 값은 소리가 갑자기 커지지 않게 가운데 값으로 넣는다. */
export function tonexCommands(pair: boolean, once: boolean): Command[] {
  const commands = PARAMETERS.flatMap(({ group, name, english, cc, kind }) => {
    const one = (label: string, on: number, off = NONE): Command => ({ group, name: label, english, kind: 2, number: cc, on, off })
    if (kind === "amount") return [one(name, 64)]
    if (kind === "trigger") return [one(name, 127, once ? NONE : 127)]
    if ("list" in kind) return kind.list.map((label, v) => one(`${name} ${label}`, v))
    const [on, a, b] = kind.pair
    return pair ? [one(`${name} ${a}/${b}`, on, 0)] : [one(`${name} ${a}`, on), one(`${name} ${b}`, 0)]
  })
  const presets = Array.from({ length: 20 }, (_, n): Command => ({ group: "프리셋", name: `프리셋 ${n + 1}`, english: `Preset ${n + 1}`, kind: 1, number: 0, on: n, off: NONE }))
  return [...commands.filter((c) => c.group === "전환"), ...presets, ...commands.filter((c) => c.group !== "전환")]
}

const isTonex = (device: number) => /tonex/i.test(store.deviceName(device))
/** 이름에 TONEX가 들어간 기기의 번호. 없으면 첫 번째 기기. */
export const tonexDevice = () => Math.max(0, Array.from({ length: 16 }, (_, i) => i).findIndex(isTonex))
/** ToneX로 보내는 CC의 이름. ToneX가 아니거나 모르는 번호이면 빈 글자. */
export function tonexName(device: number, cc: number) {
  return (isTonex(device) && PARAMETERS.find((p) => p.cc === cc)?.name) || ""
}
