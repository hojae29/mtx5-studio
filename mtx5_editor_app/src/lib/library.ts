// MIDI 명령 창에 나오는 GT 명령. ToneX 명령은 tonex.ts에 있다.
import { store } from "@/lib/editor"
import { GT, GT_REQUESTS } from "@/lib/mtx5.js"

export interface GtCommand {
  group: string
  name: string
  address: number[]
  on: number | null // null이면 값을 묻는 명령
  off?: number
}
/** pair면 ON과 OFF처럼 값이 둘인 명령을 하나로 묶는다. */
export const gtCommands = (pair: boolean): GtCommand[] =>
  GT.flatMap(({ group, name, address, values }) =>
    pair && values.length === 2 ? [{ group, name: `${name} ${values[0][1]}/${values[1][1]}`, address, on: values[0][0], off: values[1][0] }] : values.map(([on, label]) => ({ group, name: `${name} ${label}`, address, on }))
  )
export const gtRequests: GtCommand[] = GT_REQUESTS.map((c) => ({ ...c, group: "상태 요청", on: null }))

// GT에는 다음 패치로 가는 MIDI 명령이 없다. MTX-5가 그 기기에 마지막으로 보낸 PC 번호에서 하나씩 올리거나 내려 보낸다.
export const gtPatches = [
  { name: "다음 패치", value: 0x81, hint: "PC Inc+" },
  { name: "이전 패치", value: 0x82, hint: "PC Dec-" },
]
/** 이름이 GT로 시작하는 기기의 번호. 없으면 첫 번째 기기. */
export const gtDevice = () => Math.max(0, Array.from({ length: 16 }, (_, i) => i).findIndex((i) => /^GT/i.test(store.deviceName(i))))
