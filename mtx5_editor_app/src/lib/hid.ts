// 실제 MTX-5와의 USB 연결. 에디터와 시뮬레이터가 함께 쓴다.
import { Link } from "@/lib/mtx5.js"

interface HidDevice extends EventTarget {
  vendorId: number
  productId: number
  opened: boolean
  open(): Promise<void>
  close(): Promise<void>
  sendReport(id: number, data: Uint8Array): Promise<void>
}
interface Hid extends EventTarget {
  getDevices(): Promise<HidDevice[]>
  requestDevice(options: object): Promise<HidDevice[]>
}
const hid = (navigator as unknown as { hid?: Hid }).hid
export const HAS_HID = !!hid

/** 업로드가 중간에 끊기면 localStorage에 남기는 표시. 이때 보내는 것은 무엇이든 설정값으로 저장되므로, 전원을 껐다 켜기 전에는 읽지도 않는다. */
export const NEEDS_POWER = "mtx5-needs-power-cycle"

export interface Connection {
  link: Link
  close: () => Promise<void>
}
/** MTX-5는 한 번에 한 곳에서만 쓴다. 업로드 중에 다른 명령이 끼어들면 설정값으로 저장되기 때문이다. */
async function takeTurn() {
  if (!navigator.locks) return null
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 5000)
  return new Promise<(() => void) | null>((resolve, reject) => {
    navigator.locks
      .request("mtx5-usb", { signal: stop.signal }, () => {
        clearTimeout(timer)
        return new Promise<void>((release) => resolve(release))
      })
      .catch(() => (stop.signal.aborted ? reject(new Error("에디터나 다른 탭에서 MTX-5를 사용하고 있습니다. 끝난 뒤 다시 시도하세요.")) : resolve(null)))
  })
}
export async function openMtx5(): Promise<Connection> {
  if (!hid) throw new Error("이 브라우저에서는 MTX-5에 연결할 수 없습니다. 맥의 Chrome이나 Edge에서 여세요.")
  const release = await takeTurn()
  try {
    const { link, close } = await openDevice(hid)
    return { link, close: () => close().finally(() => release?.()) }
  } catch (e) {
    release?.()
    throw e
  }
}
/** 설정을 바꾸지 않고 읽기만 할 때 쓴다. */
export async function openToRead() {
  if (localStorage.getItem(NEEDS_POWER)) throw new Error("지난번 업로드가 중간에 끊겼습니다. MTX-5의 전원을 껐다 켜고, 에디터에서 먼저 설정을 불러오세요.")
  return openMtx5()
}
async function openDevice(hid: Hid) {
  const filter = { vendorId: 0x04d8, productId: 0xf234 }
  const known = (await hid.getDevices()).find((d) => d.vendorId === filter.vendorId && d.productId === filter.productId)
  const device = known ?? (await hid.requestDevice({ filters: [filter] }))[0]
  if (!device) throw new Error("MTX-5를 선택하지 않았습니다. 목록에 MTX-5가 없으면 USB 연결을 확인하세요.")
  try {
    if (!device.opened) await device.open()
  } catch {
    throw new Error("MTX-5를 열지 못했습니다. 기존 에디터나 다른 탭에서 사용하고 있는지 확인하세요.")
  }
  const link = new Link({ send: (p: Uint8Array) => device.sendReport(0, p) })
  const onReport = (e: Event) => {
    const { buffer, byteOffset, byteLength } = (e as unknown as { data: DataView }).data
    link.receive(new Uint8Array(buffer.slice(byteOffset, byteOffset + byteLength)))
  }
  const onDisconnect = (e: Event) => {
    if ((e as unknown as { device: HidDevice }).device === device) link.fail("USB 연결이 끊겼습니다.")
  }
  device.addEventListener("inputreport", onReport)
  hid.addEventListener("disconnect", onDisconnect)
  return {
    link,
    close: async () => {
      device.removeEventListener("inputreport", onReport)
      hid.removeEventListener("disconnect", onDisconnect)
      await device.close().catch(() => {})
    },
  }
}
