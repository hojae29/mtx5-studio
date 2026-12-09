// 실제 MTX-5의 화면과 LED를 계속 읽는다. 연동 기능이 있는 펌웨어(MTX5_v302_live.mlf)에서만 된다.
import { NEEDS_POWER, openMtx5 } from "@/lib/hid"
import { Screens } from "@/virtual/screens"

const LCD = 0x1220 // 화면의 점 1,024바이트
const PART = 50 // 한 번에 읽는 크기
const PARTS = Math.ceil(1024 / PART)
const STEP = 5 // 조각을 건너뛰며 읽어 화면 전체를 고루 본다. 바뀐 곳을 빨리 찾는다
const screens = new Screens(PART, PARTS) // 다시 연결해도 본 화면을 기억한다
const LED_4 = 0x68c // 4번 스위치의 LED 단자. 1~3번의 단자도 들어 있다
const LED_5 = 0x6ac // 5번 스위치의 LED 단자. 1~3번의 단자도 들어 있다
const SESSION = 0x4dd6 // 다른 프로그램이 설정을 읽거나 쓰는 중이면 1

export interface Mirror {
  done: Promise<void>
  stop: () => void
}
interface View {
  held: () => number
  leds: (pairs: number[][]) => void
  screen: (pixels: Uint8Array) => void
}

export function mirror(view: View): Mirror {
  let on = true
  return { done: run(view, () => on), stop: () => void (on = false) }
}

async function run(view: View, on: () => boolean) {
  if (localStorage.getItem(NEEDS_POWER)) throw new Error("지난번 업로드가 중간에 끊겼습니다. MTX-5의 전원을 껐다 켜고, 에디터에서 먼저 설정을 불러오세요.")
  const { link, alone, close } = await openMtx5(10 * 60 * 1000) // 에디터가 쓰고 있으면 끝날 때까지 기다린다
  try {
    if (!on()) return
    if (!alone) throw new Error("이 브라우저에서는 연동할 수 없습니다. 맥의 최신 Chrome이나 Edge에서 여세요.")
    await link.identify()
    if (!link.live) throw new Error("이 MTX-5의 펌웨어에는 연동 기능이 없습니다. MTX5_v302_live.mlf 펌웨어를 설치하세요.")

    const pairs = [0, 1, 2, 3, 4].map(() => [0, 0])
    const bits = (word: number, places: number[]) => places.map((n) => (word >> n) & 1)
    const word = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8)
    const read = (address: number) => link.peek(address, view.held())
    const readLeds = async (five: boolean) => {
      const bytes = await read(five ? LED_5 : LED_4)
      const front = word(bytes, 0x6b4 - (five ? LED_5 : LED_4))
      ;[[2, 1], [4, 3], [6, 5]].forEach((places, n) => (pairs[n] = bits(front, places)))
      if (five) pairs[4] = bits(word(bytes, 0x6dc - LED_5), [7, 6])
      else pairs[3] = bits(word(bytes, 0), [14, 13])
    }
    await readLeds(false)
    for (let part = 0, turn = 0; on(); turn++) {
      if ((await read(SESSION))[0]) throw new Error("다른 프로그램이 MTX-5의 설정을 읽거나 저장하고 있어 연동을 껐습니다.")
      await readLeds(turn % 2 === 0)
      view.leds(pairs)
      for (let n = 0; n < 4 && on(); n++) {
        const bytes: Uint8Array = await read(LCD + part * PART)
        const changed = screens.put(part, bytes)
        part = (part + STEP) % PARTS
        if (changed || (turn < 6 && !part)) view.screen(screens.pixels)
      }
    }
    await link.peek(SESSION, 0) // 밟고 있던 스위치를 뗀다
  } finally {
    await close()
  }
}
