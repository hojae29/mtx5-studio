// 시뮬레이터의 명령 계산(core.js)을 별도 구현과 비교한다.
// 이 파일의 해석기는 disassembly.tsv를 쓰지 않는다. 펌웨어의 24비트 원본 값을 Microchip 설명서 DS70000157G의 부호화와 상태 비트 규칙대로 해석한다.
// 사용: node verify_cpu.js <listing.txt와 rom.bin이 있는 폴더> [명령마다 시험할 횟수]
const fs = require('fs'), {MTX5, HOOKED, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js');
const dir = process.argv[2], rounds = +process.argv[3] || 20;
const listing = fs.readFileSync(dir + '/listing.txt', 'utf8'), rom = new Uint8Array(fs.readFileSync(dir + '/rom.bin'));
const SR = 0x42, C = 1, Z = 2, OV = 4, N = 8, WREG = 0;
const s16 = v => v << 16 >> 16, s8 = v => v << 24 >> 24;

class Raw extends MTX5 {
  compile() {
    const stubs = this.stubs(); this.seen = new Uint8Array(0x10000); this.odd = new Set();
    this.ops = Array.from({length: 0x10000}, (_, i) => { const f = () => { this.seen[i] = 1; return this.step(i * 2, stubs); }; return f; });
    this.ops[0x1fffe >> 1] = () => { this.w.set(this.saved, 0); this.w[SR >> 1] = this.savedSr; this.w[0x2a] = this.savedTbl; this.saved = null; return this.resume; };
  }
  word(pc) { const a = pc * 2; return rom[a] | rom[a + 1] << 8 | rom[a + 2] << 16; }
  rd(a, B) { a &= 0xffff; if (B) return this.b[a]; if (a & 1) this.odd.add(this.at); return this.w[a >> 1]; }
  wr(a, v, B) { a &= 0xffff; const r = a & ~1, old = this.w[r >> 1]; if (B) this.b[a] = v; else { if (a & 1) this.odd.add(this.at); this.w[a >> 1] = v; } if (r < 0x800 && HOOKED.has(r)) this.written(r, old); }
  // 파일 레지스터. 주변 장치 레지스터의 동작은 core.js와 같은 가정을 쓴다.
  rf(a, B) { if (a === 0x19a) return Math.floor((this.cyc - this.timers[2].base) / 64) & 0xffff; if (a === 0x39e) return this.readRx(); if (a === 0x494) this.w[0x49e >> 1] &= ~2; return this.rd(a, B); }
  wf(a, v, B) {
    if (a === 0x39c) { this.sendTx(v); return; }
    if (a === 0x19a) { this.timers[2].base = this.cyc; return; }
    this.wr(a, v, B);
  }
  // 표 5-2, 5-3: 주소 지정 방식. 레지스터도 메모리 0x00~0x1F에 있다.
  ea(mode, r, B, wb) {
    const {w} = this, n = B ? 1 : 2; let a;
    switch (mode) {
      case 0: return r * 2;
      case 1: return w[r];
      case 2: a = w[r]; w[r] = a - n; return a;
      case 3: a = w[r]; w[r] = a + n; return a;
      case 4: w[r] -= n; return w[r];
      case 5: w[r] += n; return w[r];
      default: if (wb === undefined) throw new Error('주소 방식 ' + mode); return w[r] + w[wb] & 0xffff;
    }
  }
  sr(mask, v) { this.w[SR >> 1] = this.w[SR >> 1] & ~mask | v & mask; }
  nz(v, B) { return (v & (B ? 0xff : 0xffff) ? 0 : Z) | (v >> (B ? 7 : 15) & 1 ? N : 0); }
  // kind: 0 더하기, 1 빼기(y를 뒤집어 더한다). sticky면 Z를 지울 수만 있다.
  sum(x, y, carry, B, sticky) {
    const m = B ? 0xff : 0xffff, h = B ? 0x80 : 0x8000; x &= m; y &= m;
    const t = x + y + carry, v = t & m, was = this.w[SR >> 1] & Z;
    let f = this.nz(v, B) | (t > m ? C : 0) | (~(x ^ y) & (x ^ v) & h ? OV : 0);
    if (sticky && !was) f &= ~Z;
    this.sr(C | Z | OV | N, f); return v;
  }
  logic(v, B) { this.sr(N | Z, this.nz(v, B)); return v & (B ? 0xff : 0xffff); }
  alu(code, x, y, B) {                                // ADD ADDC SUB SUBB AND XOR IOR
    const c = this.w[SR >> 1] & 1;
    switch (code) {
      case 'add': return this.sum(x, y, 0, B); case 'addc': return this.sum(x, y, c, B, true);
      case 'sub': return this.sum(x, ~y, 1, B); case 'subb': return this.sum(x, ~y, c, B, true);
      case 'and': return this.logic(x & y, B); case 'xor': return this.logic(x ^ y, B); case 'ior': return this.logic(x | y, B);
    }
  }
  shift(code, x, B) {                                 // 한 자리 이동
    const m = B ? 0xff : 0xffff, top = B ? 7 : 15, c = this.w[SR >> 1] & 1; let v, out;
    if (code === 'sl') { v = x << 1 & m; out = x >> top & 1; } else if (code === 'lsr') { v = x >> 1; out = x & 1; }
    else if (code === 'rlc') { v = (x << 1 | c) & m; out = x >> top & 1; } else { v = x >> 1 | c << top; out = x & 1; }
    this.sr(N | Z | C, this.nz(v, B) | out); return v;
  }
  step(pc, stubs) {
    this.at = pc;
    const {w} = this, i = this.word(pc), top = i >>> 16, B = i >> 14 & 1, n = pc + 2, f13 = i & 0x1fff, s = i & 15, p = i >> 4 & 7, d = i >> 7 & 15, q = i >> 11 & 7, b4 = i >> 15 & 15, D = i >> 13 & 1;
    const no = () => { throw new Error('모르는 명령 ' + pc.toString(16) + ': ' + i.toString(16)); };
    const toF = v => D ? this.wf(f13, v, B) : this.wr(WREG, v, B);
    const hi = i >>> 20;
    if (hi === 2) { w[s] = i >> 4; return n; }                                             // MOV #lit16,Wnd
    if (hi === 3) {                                                                        // BRA 조건,Slit16
      const t = n + 2 * s16(i & 0xffff), f = w[SR >> 1], c = !!(f & C), z = !!(f & Z), o = !!(f & OV), m = !!(f & N);
      const yes = [o, c, z, m, z || m !== o, m !== o, !c || z, true, !o, !c, !z, !m, !z && m === o, m === o, c && !z, no][top & 15];
      return (yes === no ? no() : yes) ? t : n;
    }
    const three = {0x40: 'add', 0x48: 'addc', 0x50: 'sub', 0x58: 'subb', 0x60: 'and', 0x68: 'xor', 0x70: 'ior'}[top & 0xf8];
    if (three) {                                                                           // Wb op (Ws 또는 lit5) -> Wd
      const x = B ? w[b4] & 0xff : w[b4], y = p >= 6 ? i & 31 : this.rd(this.ea(p, s, B), B), v = this.alu(three, x, y, B);
      this.wr(this.ea(q, d, B), v, B); return n;
    }
    if ((top & 0xf8) === 0x78) { const v = this.rd(this.ea(p, s, B, b4), B); this.wr(this.ea(q, d, B, b4), v, B); return n; }   // MOV Ws,Wd (PUSH, POP)
    if (hi === 8) { const a = (i >> 4 & 0x7fff) * 2; if (i & 0x80000) this.wf(a, w[s], 0); else w[s] = this.rf(a, 0); return n; } // MOV f,Wnd / MOV Wns,f
    if (hi === 9) {                                                                        // MOV [Ws+Slit10],Wnd / MOV Wns,[Wd+Slit10]
      let k = (i >> 15 & 15) << 6 | (i >> 11 & 7) << 3 | i >> 4 & 7; if (k & 0x200) k -= 0x400; if (!B) k *= 2;
      if (i & 0x80000) this.wr(w[d] + k, this.rd(s * 2, B), B); else this.wr(d * 2, this.rd(w[s] + k, B), B);
      return n;
    }
    const lit = (i >> 4 & 0x3ff) & (B ? 0xff : 0x3ff), bit = i >> 12 & 15, skip = () => { const t = this.word(n) >>> 16; return t === 2 || t === 4 ? n + 4 : n + 2; };
    switch (top) {
      case 0x00: case 0xff: return n;                                                      // NOP, NOPR
      case 0x02: { const t = (i & 0xfffe) | (this.word(n) & 0x7f) << 16; if (stubs[t]) { stubs[t](); return n + 2; } const r = n + 2, sp = w[15]; this.wr(sp, r & 0xffff, 0); this.wr(sp + 2, r >> 16, 0); w[15] = sp + 4; return t; }
      case 0x04: return (i & 0xfffe) | (this.word(n) & 0x7f) << 16;                        // GOTO
      case 0x06: {                                                                         // RETURN, RETFIE
        if (i & 0xbfff) no(); w[15] -= 2; const h = this.rd(w[15], 0); w[15] -= 2; const l = this.rd(w[15], 0);
        if (i & 0x4000) w[SR >> 1] = w[SR >> 1] & 0xff00 | h >> 8; return (h & 0x7f) << 16 | l & 0xfffe;
      }
      case 0x09: {                                                                         // REPEAT와 되풀이할 명령
        const k = (i & 0x8000 ? w[s] : i) & 0x3fff, x = this.word(n);
        if (x >>> 16 === 0xd8) { if (k !== 17) no(); this.div(x); this.cyc += 17; return n + 2; }
        if (!(x >>> 16)) return this.wait(pc, k) ? pc : n + 2;
        for (let j = 0; j <= k; j++) this.step(n, stubs);
        this.cyc += k; return n + 2;
      }
      case 0xa0: case 0xa1: case 0xa2: { const b = i >> 10 & 1, a = this.ea(p, s, b), m = 1 << (b ? bit & 7 : bit), v = this.rd(a, b); this.wr(a, top === 0xa0 ? v | m : top === 0xa1 ? v & ~m : v ^ m, b); return n; }
      case 0xa3: { const v = this.rd(this.ea(p, s, 0), 0) >> bit & 1; this.sr(i & 0x800 ? Z : C, i & 0x800 ? (v ? 0 : Z) : v); return n; }
      case 0xa5: { const v = this.rd(this.ea(p, s, 0), 0) >> (w[i >> 11 & 15] & 15) & 1; this.sr(i & 0x8000 ? Z : C, i & 0x8000 ? (v ? 0 : Z) : v); return n; }
      case 0xa6: case 0xa7: return (this.rd(this.ea(p, s, 0), 0) >> bit & 1) === (top === 0xa6 ? 1 : 0) ? skip() : n;
      case 0xa8: case 0xa9: case 0xaa: { const m = 1 << (i >> 13 & 7), v = this.rd(f13, 1); this.wr(f13, top === 0xa8 ? v | m : top === 0xa9 ? v & ~m : v ^ m, 1); return n; }
      case 0xae: case 0xaf: { const v = f13 === 0x734 && !(i >> 13 & 7) ? (top === 0xae ? 1 : 1) : this.rd(f13, 1) >> (i >> 13 & 7) & 1; return v === (top === 0xae ? 1 : 0) ? skip() : n; }
      case 0xad: { const a = this.ea(p, s, 0), m = 1 << (w[i >> 11 & 15] & 15), on = i & 0x8000 ? !(w[SR >> 1] & Z) : w[SR >> 1] & C, v = this.rd(a, 0); this.wr(a, on ? v | m : v & ~m, 0); return n; }
      case 0xb0: this.wr(s * 2, this.alu(i & 0x8000 ? 'addc' : 'add', this.rd(s * 2, B), lit, B), B); return n;
      case 0xb1: this.wr(s * 2, this.alu(i & 0x8000 ? 'subb' : 'sub', this.rd(s * 2, B), lit, B), B); return n;
      case 0xb2: this.wr(s * 2, this.alu(i & 0x8000 ? 'xor' : 'and', this.rd(s * 2, B), lit, B), B); return n;
      case 0xb3: if (i & 0x8000) { if ((i & 0xf000) !== 0xc000) no(); this.wr(s * 2, i >> 4 & 0xff, 1); } else this.wr(s * 2, this.alu('ior', this.rd(s * 2, B), lit, B), B); return n;
      case 0xb4: toF(this.alu(i & 0x8000 ? 'addc' : 'add', this.rf(f13, B), this.rd(WREG, B), B)); return n;
      case 0xb5: toF(this.alu(i & 0x8000 ? 'subb' : 'sub', this.rf(f13, B), this.rd(WREG, B), B)); return n;
      case 0xb6: toF(this.alu(i & 0x8000 ? 'xor' : 'and', this.rf(f13, B), this.rd(WREG, B), B)); return n;
      case 0xb7: if (i & 0x8000) { if (!D) no(); this.wf(f13, this.rd(WREG, B), B); } else toF(this.alu('ior', this.rf(f13, B), this.rd(WREG, B), B)); return n;
      case 0xb8: case 0xb9: {                                                              // MUL.UU, US, SU, SS
        const sb = top === 0xb9, sy = !!(i & 0x8000), wb = i >> 11 & 15, x = w[wb], y = p >= 6 ? i & 31 : this.rd(this.ea(p, s, 0), 0);
        const v = BigInt(sb ? s16(x) : x) * BigInt(sy && p < 6 ? s16(y) : y); w[d] = Number(v & 0xffffn); w[d + 1] = Number(v >> 16n & 0xffffn); return n;
      }
      case 0xba: { const e = this.ea(p, s, B), a = (w[0x54 >> 1] & 0xff) << 16 | e, at = (a & ~1) * 2, v = i & 0x8000 ? (B ? (a & 1 ? 0 : rom[at + 2]) : rom[at + 2]) : B ? rom[at + (a & 1)] : rom[at] | rom[at + 1] << 8; this.wr(this.ea(q, d, B), v, B); return n; }
      case 0xbe: if (p || i & 0xf800) no(); { const x = w[s], y = w[s + 1]; w[d] = x; w[d + 1] = y; } return n;       // MOV.D Wns,Wnd
      case 0xbf: if (!(i & 0x8000)) no(); { const v = this.rf(f13, B); this.sr(N | Z, this.nz(v, B)); toF(v); } return n;
      case 0xd0: case 0xd1: case 0xd2: case 0xd3: { const o = {0xd00: 'sl', 0xd10: 'lsr', 0xd28: 'rlc', 0xd38: 'rrc'}[top << 4 | (i & 0x8000 ? 8 : 0)]; if (!o) no(); const v = this.shift(o, this.rd(this.ea(p, s, B), B), B); this.wr(this.ea(q, d, B), v, B); return n; }
      case 0xd4: case 0xd5: case 0xd6: case 0xd7: { const o = {0xd40: 'sl', 0xd50: 'lsr', 0xd68: 'rlc', 0xd78: 'rrc'}[top << 4 | (i & 0x8000 ? 8 : 0)]; if (!o) no(); toF(this.shift(o, this.rf(f13, B), B)); return n; }
      case 0xdd: case 0xde: {                                                              // SL, LSR 여러 자리
        if (i & 0x8000 || i & 0x30) no(); const k = i & 0x40 ? i & 15 : w[s] & 31, x = w[i >> 11 & 15], v = k > 15 ? 0 : top === 0xdd ? x << k & 0xffff : x >> k;
        w[d] = v; this.sr(N | Z, this.nz(v, 0)); return n;
      }
      case 0xe0: { const b = i >> 10 & 1; this.sum(this.rd(this.ea(p, s, b), b), ~0, 1, b); return n; }              // CP0 Ws
      case 0xe1: {                                                                         // CP, CPB Wb,(Ws 또는 lit5, 이 코어에서는 lit8)
        const b = i >> 10 & 1, x = this.rd((i >> 11 & 15) * 2, b), y = p >= 6 ? (i >> 7 & 7) << 5 | i & 31 : this.rd(this.ea(p, s, b), b);
        this.sum(x, ~y, i & 0x8000 ? w[SR >> 1] & 1 : 1, b, !!(i & 0x8000)); return n;
      }
      case 0xe2: this.sum(this.rf(f13, B), ~0, 1, B); return n;                            // CP0 f
      case 0xe3: this.sum(this.rf(f13, B), ~this.rd(WREG, B), i & 0x8000 ? w[SR >> 1] & 1 : 1, B, !!(i & 0x8000)); return n;
      case 0xe8: case 0xe9: if (i & 0x8000) no(); { const v = this.sum(this.rd(this.ea(p, s, B), B), top === 0xe8 ? 1 : ~1, top === 0xe8 ? 0 : 1, B); this.wr(this.ea(q, d, B), v, B); } return n;
      case 0xea: { const x = this.rd(this.ea(p, s, B), B), v = i & 0x8000 ? this.logic(~x, B) : this.sum(0, ~x, 1, B); this.wr(this.ea(q, d, B), v, B); return n; }
      case 0xeb: this.wr(this.ea(q, d, B), i & 0x8000 ? 0xffff : 0, B); return n;           // CLR, SETM Wd
      case 0xec: case 0xed: if (i & 0x8000) no(); toF(this.sum(this.rf(f13, B), top === 0xec ? 1 : ~1, top === 0xec ? 0 : 1, B)); return n;
      case 0xef: toF(i & 0x8000 ? 0xffff : 0); return n;                                   // CLR, SETM f
      case 0xf8: { const sp = w[15]; this.wr(sp, this.rf(i & 0xfffe, 0), 0); w[15] = sp + 2; return n; }
      case 0xf9: { w[15] -= 2; this.wf(i & 0xfffe, this.rd(w[15], 0), 0); return n; }
      case 0xfb: { const x = this.rd(this.ea(p, s, 1), 1), v = i & 0x8000 ? x : s8(x) & 0xffff; w[d] = v; const f = this.nz(v, 0); this.sr(N | Z | C, f | (f & N ? 0 : C)); return n; }
      case 0xfc: return n;                                                                 // DISI
      case 0xfd: if (!(i & 0x8000)) no(); if (B) { const v = this.b[s * 2]; this.b[s * 2] = v << 4 | v >> 4; } else w[s] = w[s] << 8 | w[s] >> 8; return n;
      case 0xfe: if (i & 0xffff) no(); if (this.onReset) this.onReset(); return 0x19bc8;
    }
    no();
  }
  div(x) {                                            // DIV.UW, DIV.SW Wm,Wn
    const {w} = this, wm = x >> 7 & 15, hi = x >> 11 & 15, wn = x & 15, signed = !(x & 0x8000); if (x & 0x40) throw new Error('32비트 나누기');
    void hi; const a = signed ? s16(w[wm]) : w[wm], y = signed ? s16(w[wn]) : w[wn]; if (!y) return;   // 0으로 나누면 실제 칩은 오류 처리로 간다
    const t = Math.trunc(a / y), r = a - t * y; w[0] = t; w[1] = r;
    this.sr(N | Z | OV | C, (r < 0 ? N : 0) | (r ? 0 : Z) | (t !== (signed ? s16(t) : t & 0xffff) ? OV : 0) | (y < 0 !== a < 0 && signed ? C : 0)); this.divs = (this.divs || 0) + 1;
  }
}
module.exports = {Raw, listing, rom};
if (require.main !== module) return;

const code = new Map(listing.split('\n').filter(Boolean).map(l => { const i = l.indexOf(' '); return [parseInt(l.slice(0, i), 16), l.slice(i + 1)]; }));
const hex = v => v.toString(16).padStart(4, '0');
let seed = 1; const rnd = () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed ^ seed >>> 13) >>> 0);
const EDGE = [0, 1, 2, 0x7f, 0x80, 0xff, 0x100, 0x7fff, 0x8000, 0xfffe, 0xffff];

// 1. 명령마다 무작위 값으로 한 번씩 실행해 메모리 64KB 전체를 비교한다.
{
  const quiet = M => class extends M { stubs() { return {}; } };
  const A = new (quiet(MTX5))(listing, rom, sampleSettings()), R = new (quiet(Raw))(listing, rom, sampleSettings());
  const a64 = new BigUint64Array(A.ram), r64 = new BigUint64Array(R.ram), bad = new Map(); let tests = 0, sent = [[], []];
  A.onMidi = v => sent[0].push(v); R.onMidi = v => sent[1].push(v);
  for (let i = 0; i < 0x8000; i++) A.w[i] = rnd(); R.w.set(A.w);
  for (const [pc, text] of code) for (let k = 0; k < rounds; k++) {
    for (let r = 0; r < 16; r++) A.w[r] = R.w[r] = rnd() % 3 ? rnd() >>> 8 : EDGE[rnd() % EDGE.length];
    if (/\[W\d*(\+\+|--)?|\[(\+\+|--)/.test(text)) for (let r = 0; r < 16; r++) if (k % 4) A.w[r] = R.w[r] = 0x1000 + (rnd() % 0x6000 & ~1);   // 주소로 쓰는 값
    A.w[15] = R.w[15] = 0x7000 + (rnd() % 0x400) * 2; A.w[0x21] = R.w[0x21] = rnd() & 0xef; A.w[0x2a] = R.w[0x2a] = rnd() & 3;
    if (text.startsWith('repeat W')) { const r = +/W(\d+)/.exec(text)[1]; A.w[r] = R.w[r] = rnd() % 40; }
    A.cyc = R.cyc = 1e6; A.timers[2].base = R.timers[2].base = 0; tests++;
    const before = A.w.slice(0, 0x22), x = A.ops[pc >> 1](), y = R.ops[pc >> 1]();
    let same = x === y && A.cyc === R.cyc && sent[0].length === sent[1].length && sent[0].at(-1) === sent[1].at(-1);
    let where = []; for (let j = 0; j < a64.length; j++) if (a64[j] !== r64[j]) for (let m = j * 4; m < j * 4 + 4; m++) if (A.w[m] !== R.w[m]) { where.push(hex(m * 2) + ': ' + hex(A.w[m]) + ' / ' + hex(R.w[m])); R.w[m] = A.w[m]; }
    if (!same || where.length) { const key = text.replace(/W\d+/g, 'W').replace(/0x[0-9a-f]+/g, (m, o) => /0x00?42/.test(m) ? 'SR' : 'k'); const e = bad.get(key) || {n: 0, at: new Set(), ex: pc.toString(16) + ' ' + text + '  [다음 ' + x.toString(16) + ' / ' + y.toString(16) + '] ' + where.slice(0, 4).join(', ') + '  W0~5 전 ' + [...before.slice(0, 6)].map(hex)}; e.n++; e.at.add(pc); bad.set(key, e); }
  }
  console.log(`명령 ${code.size}개를 ${tests}번 실행, 다른 종류 ${bad.size}`); for (const [k, e] of bad) console.log('  다름', k, e.n + '번', e.at.size + '곳', e.ex);
  }

// 2. 같은 조작을 두 구현에 똑같이 하고, 전체 메모리, 화면, LED, MIDI, USB 응답, 저장 데이터를 비교한다.
{
  const make = M => { const m = new M(listing, rom, sampleSettings()); m.out = []; m.onMidi = v => m.out.push(v); m.onHid = p => m.out.push(...p); return m; };
  const A = make(MTX5), R = make(Raw); let steps = 0, differ = 0;
  const both = f => { f(A); f(R); }, skip = new Set([0x42 >> 1]);
  const check = name => {
    steps++; const where = [];
    for (let i = 0; i < 0x8000; i++) if (A.w[i] !== R.w[i] && !skip.has(i)) where.push(hex(i * 2));
    const live = where.filter(a => !(parseInt(a, 16) >= A.w[15] && parseInt(a, 16) < 0x8000));        // 스택에서 이미 버린 값은 뺀다
    const bad = [live.length && '메모리 ' + live.slice(0, 6), A.pc !== R.pc && '실행 위치', A.cyc !== R.cyc && '시간', String(A.screen()) !== String(R.screen()) && '화면', String(A.leds()) !== String(R.leds()) && 'LED', String(A.out) !== String(R.out) && 'MIDI/USB', Buffer.compare(A.ee, R.ee) && '저장 데이터'].filter(Boolean);
    if (bad.length) { differ++; console.log('  다름', name, bad.join(' | ')); }
  };
  const tap = (ks, s = 0.12) => { both(m => { ks.forEach(k => m.press(k, true)); m.run(s); ks.forEach(k => m.press(k, false)); m.run(0.3); }); check(ks.map(k => k + 1).join('+') + '번 ' + s + '초'); };
  both(m => m.run(9)); check('부팅');
  for (let n = 0; n < 120; n++) tap([rnd() % 5], rnd() % 6 ? 0.1 : 1.3);
  for (const b of [[0xc0, 3], [0xb0, 0, 1, 0xc0, 5], [0xf8, 0xf8, 0xf8], [0xf0, 0x41, 0x10, 0xf7], [0xb0, 20, 127], [0x90, 60, 100]]) { both(m => { m.midiIn(b); m.run(0.3); }); check('MIDI IN ' + b.map(x => x.toString(16)).join(' ')); }
  for (const p of [[0xf1, 0, 0xf7], [0xf1, 0x0a, 0xf7], [0xf2, 0x0c, 3, 0, 0, 0xf7], [0xf2, 6, 0xf7], [0xf2, 0x0c, 8, 0, 0, 0xf7], [0xf1, 0x0b, 0xf7], [0xf1, 0x7f, 0xf7]]) { both(m => { m.hid(p); m.run(0.4); }); check('USB ' + p.map(x => x.toString(16)).join(' ')); }
  tap([3, 4], 0.25); for (let n = 0; n < 250; n++) tap([rnd() % 5], 0.1);                                  // 설정 메뉴에서 아무 값이나 고치고 저장한다
  const saves = A.eeWrites; both(m => { m.power(); m.run(9); }); check('껐다 켜기'); for (let n = 0; n < 40; n++) tap([rnd() % 5], rnd() % 6 ? 0.1 : 1.3);
  const ran = [...code.keys()].filter(a => R.seen[a >> 1]).length;
  console.log(`전체 실행: ${steps}번 비교, 다름 ${differ}번, 실행 시간 ${(A.cyc / 16e6).toFixed(0)}초, 저장 ${saves}번`);
  console.log(`실제로 지나간 명령 ${ran} / ${code.size} (${(ran / code.size * 100).toFixed(0)}%), 목록에 없는 곳 실행 ${[...R.seen.keys()].filter(i => R.seen[i] && !code.has(i * 2)).length}곳, 홀수 주소 접근 ${R.odd.size}곳, 나누기 ${R.divs || 0}번`);
}

