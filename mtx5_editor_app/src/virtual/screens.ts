// 조각으로 나눠 읽는 화면을 맞춘다. 전에 본 화면은 기억해 두고, 바뀐 조각이 그 화면과 맞으면 나머지를 미리 채운다.
// 미리 채운 조각도 이어서 읽으므로, 다르면 읽은 값으로 바뀐다.
export class Screens {
  private size: number
  private parts: number
  private seen: Uint8Array[] = [] // 최근에 본 것부터
  private fresh = new Set<number>() // 화면이 바뀌기 시작한 뒤에 읽은 조각
  private steady = 0 // 바뀌지 않은 채 이어서 읽은 조각 수
  readonly pixels: Uint8Array

  constructor(size: number, parts: number) {
    this.size = size
    this.parts = parts
    this.pixels = new Uint8Array(size * parts)
  }
  private part(screen: Uint8Array, n: number) {
    return screen.subarray(n * this.size, (n + 1) * this.size)
  }
  private same(a: Uint8Array, b: Uint8Array) {
    return a.every((v, i) => v === b[i])
  }
  /** 읽은 조각을 넣는다. 보이는 화면이 바뀌면 true를 돌려준다. */
  put(n: number, bytes: Uint8Array) {
    const now = this.part(this.pixels, n)
    if (this.same(now, bytes)) {
      this.fresh.add(n)
      if (++this.steady === this.parts) this.seen = [this.pixels.slice(), ...this.seen.filter((s) => !this.same(s, this.pixels))].slice(0, 32)
      return false
    }
    if (this.steady >= this.parts || this.fresh.has(n)) this.fresh.clear() // 다 읽은 뒤나 이미 읽은 조각이 바뀌면 새로 시작한다
    this.steady = 0
    this.fresh.add(n)
    now.set(bytes)
    const known = this.seen.find((s) => [...this.fresh].every((k) => this.same(this.part(s, k), this.part(this.pixels, k))))
    if (known) this.pixels.set(known)
    return true
  }
}
