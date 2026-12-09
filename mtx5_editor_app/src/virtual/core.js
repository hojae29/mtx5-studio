// MTX-5 시뮬레이터의 실행 엔진. v3.02 원본 명령을 그대로 실행하고, 칩 바깥의 부품만 흉내 낸다.
// 흉내 내는 부품: EEPROM(I2C 신호), LCD(단자 신호), LED·스위치 단자, 타이머, MIDI 송수신 회로, USB HID 패킷. USB를 뺀 통신은 원본 코드가 레지스터를 직접 다룬다.
const CLOCK = 16e6;                                  // 초당 명령 수 (MIDI 속도 설정값 31에서 계산)
const RESET = 0x19bc8, HID_RETURN = 0x1fffe;
const MIDI_BYTE = CLOCK * 320e-6, I2C_BIT = CLOCK / 1e6;      // MIDI는 31,250bps, I2C는 1MHz(I2CxBRG = 6)
const HOOKED = new Set([0x39a, 0x496, 0x49a, 0x678, 0x6c8]);  // 쓰면 부품이 반응하는 레지스터
// 종류별 EEPROM 시작 주소, 간격, 크기, 개수
const LAYOUT = [[0, 128, 94, 871], [94, 128, 34, 871], [0x1b380, 128, 128, 64], [0x1d380, 128, 128, 72], [0x1f780, 128, 128, 1],
  [0x1f800, 128, 128, 10], [0x1fd80, 128, 128, 2], [0x1fe80, 128, 128, 1], [0x1ff00, 64, 64, 1], [0x1ff40, 64, 64, 1],
  [0x1fd00, 0x280, 128, 2]];                          // MIDI IN 규칙. 원본이 쓰지 않는 두 블록

class MTX5 {
  constructor(listing, rom, eeprom) {
    this.rom = rom; this.ee = eeprom;
    this.ram = new ArrayBuffer(0x10000); this.b = new Uint8Array(this.ram); this.w = new Uint16Array(this.ram);
    this.onMidi = this.onHid = this.onReset = null;
    this.held = 0;
    this.compile(listing);
    this.power();
  }

  power() {
    this.w.fill(0); this.pc = RESET; this.cyc = 0; this.packets = []; this.saved = null; this.eeWrites = this.hidNext = 0; this.waits = new Map();
    this.rx = []; this.fifo = []; this.rxNext = this.rxLast = this.txEnd = this.lost = 0;
    this.i2c = {state: 'idle', chip: 0, at: 0, n: 0, page: [], busy: 0}; this.lcdBits = this.lcdShift = 0;
    this.lcd = {ram: new Uint8Array(8 * 132), page: 0, col: 0, on: false, arg: false, contrast: 0, version: 0};
    // [IFS 주소, 비트, PR 주소, CON 주소, 벡터]
    this.timers = [[0x88, 3, 0x192, 0x194, 0x7a56], [0x88, 7, 0x19c, 0x1a0, 0x7cf2], [0x88, 8, 0x19e, 0x1a2, 0x7d2e],
      [0x8a, 11, 0x1aa, 0x1ae, 0x7d86], [0x8a, 12, 0x1ac, 0x1b0, 0x7dde]].map(([f, bit, pr, con, vec]) => ({f, bit, pr, con, vec, base: 0}));
    this.setPorts();
  }

  // 풋스위치는 눌렀을 때 0이 되는 단자에 연결돼 있다.
  press(n, down) { this.held = down ? this.held | 1 << n : this.held & ~(1 << n); this.setPorts(); }
  setPorts() {
    const up = n => this.held >> n & 1 ? 0 : 1, w = this.w;
    w[0x6c6 >> 1] = up(0) | up(1) << 1; w[0x6b2 >> 1] = up(2) | up(4) << 7; w[0x69e >> 1] = up(3);
    w[0x676 >> 1] = 0xffff;                          // 외부 스위치 단자는 비어 있음
  }
  // 스위치마다 [첫째 LED, 둘째 LED]
  leds() {
    const w = this.w, f = w[0x6b4 >> 1], e = w[0x68c >> 1], g = w[0x6dc >> 1], t = (v, n) => v >> n & 1;
    return [[t(f, 2), t(f, 1)], [t(f, 4), t(f, 3)], [t(f, 6), t(f, 5)], [t(e, 14), t(e, 13)], [t(g, 7), t(g, 6)]];
  }

  // MIDI 수신: 선에서 한 바이트씩 들어와 4칸 버퍼에 쌓인다. 버퍼와 수신 회로가 모두 찬 채 다음 바이트가 시작되면 넘침(OERR)이 되고, 펌웨어가 지울 때까지 더 받지 않는다.
  midiIn(bytes) { if (!bytes.length) return; if (!this.rx.length) { this.rxNext = this.cyc + MIDI_BYTE; this.rxStart(); } for (const v of bytes) this.rx.push(v); }
  rxStart() { if (this.fifo.length > 4) this.w[0x39a >> 1] |= 2; }
  receive() {
    const {w} = this;
    while (this.rx.length && this.cyc >= this.rxNext) {
      const v = this.rx.shift();
      if (w[0x39a >> 1] & 2 || !(w[0x398 >> 1] & 0x8000)) this.lost++; else { this.fifo.push(v); if (this.fifo.length < 5) w[0x88 >> 1] |= 1 << 11; }
      this.rxNext += MIDI_BYTE; if (this.rx.length) this.rxStart();
    }
  }
  readRx() { if (this.fifo.length) { if (this.fifo.length > 4) this.w[0x88 >> 1] |= 1 << 11; this.rxLast = this.fifo.shift(); } this.uart(); return this.rxLast; }
  // MIDI 송신: 보내는 중인 한 바이트와 4칸 버퍼
  sendTx(v) { if (this.txEnd - this.cyc <= 4 * MIDI_BYTE) { this.txEnd = Math.max(this.txEnd, this.cyc) + MIDI_BYTE; if (this.onMidi) this.onMidi(v & 0xff, this.txEnd / CLOCK); } this.uart(); }
  uart() { const left = this.txEnd - this.cyc; this.w[0x39a >> 1] = this.w[0x39a >> 1] & ~0x301 | (this.fifo.length ? 1 : 0) | (left > 4 * MIDI_BYTE ? 0x200 : 0) | (left <= 0 ? 0x100 : 0); }

  // 레지스터에 쓴 뒤 부품이 하는 일. old는 쓰기 전 값
  written(a, old) {
    const {w} = this, v = w[a >> 1];
    if (a === 0x678 || a === 0x6c8) {                 // LCD: 선택 RG4, 명령·데이터 구분 RD14, 데이터 RD12, 클록 RD13
      if (w[0x6c8 >> 1] & 16) this.lcdBits = 0;
      else if (a === 0x678 && v & ~old & 0x2000) {
        this.lcdShift = (this.lcdShift << 1 | v >> 12 & 1) & 0xff;
        if (++this.lcdBits === 8) { this.lcdBits = 0; if (v & 0x4000) this.lcdData(this.lcdShift); else this.lcdCommand(this.lcdShift); }
      }
    } else if (a === 0x49a) this.i2cControl(v); else if (a === 0x496) this.i2cSend(v & 0xff);
    else { if (old & ~v & 2) this.fifo = []; if (v & ~old & 2) w[a >> 1] &= ~2; this.uart(); }      // OERR는 지울 수만 있고, 지우면 버퍼도 비워진다
  }
  i2cControl(c) {                                     // SEN, RSEN, PEN, RCEN, ACKEN
    const {w} = this, i = this.i2c, st = 0x49e >> 1; if (!(c & 31)) return;
    if (c & 3) { i.state = 'address'; w[st] = w[st] & ~16 | 8; this.cyc += I2C_BIT; }
    if (c & 4) {
      if (i.page.length) { for (const [at, v] of i.page) this.ee[at & 0x1ffff] = v; this.eeWrites++; i.page = []; i.busy = this.cyc + CLOCK * 0.005; }       // 칩 안에서 기록하는 5ms 동안은 응답하지 않는다
      i.state = 'idle'; w[st] = w[st] & ~8 | 16; this.cyc += I2C_BIT;
    }
    if (c & 8) { w[0x494 >> 1] = i.state === 'read' ? this.ee[i.at++ & 0x1ffff] : 0xff; w[st] |= 2; this.cyc += 8 * I2C_BIT; }
    if (c & 16) { if (c & 32) i.state = 'done'; this.cyc += I2C_BIT; }
    w[0x49a >> 1] &= ~31;
  }
  i2cSend(v) {
    const i = this.i2c, st = 0x49e >> 1; let ack = true; this.cyc += 9 * I2C_BIT;
    if (i.state === 'address') {
      ack = (v & 0xfc) === 0xa0 && this.cyc >= i.busy; i.chip = (v >> 1 & 1) << 16;
      if (!ack) i.state = 'idle'; else if (v & 1) { i.state = 'read'; i.at = i.at & 0xffff | i.chip; } else { i.state = 'word'; i.n = 0; }
    } else if (i.state === 'word') { i.at = i.n ? i.at & ~0xff | v : i.chip | v << 8; if (++i.n === 2) i.state = 'data'; }
    else if (i.state === 'data') { i.page.push([i.at, v]); i.at++; } else ack = false;
    this.w[st] = this.w[st] & 0x3fff | (ack ? 0 : 0x8000);
  }
  hid(packet) { const p = new Uint8Array(64); p.set(packet); this.packets.push(p); }

  lcdCommand(c) {
    const l = this.lcd;
    if (l.arg) { l.arg = false; l.contrast = c & 63; return; }
    if (c >= 0xb0 && c <= 0xb7) l.page = c & 7;
    else if (c >= 0x10 && c <= 0x1f) l.col = l.col & 15 | (c & 15) << 4;
    else if (c <= 0x0f) l.col = l.col & 0xf0 | c;
    else if (c === 0x81) l.arg = true;
    else if (c === 0xae || c === 0xaf) { l.on = c === 0xaf; l.version++; }
  }
  lcdData(d) { const l = this.lcd; if (l.col < 132) { l.ram[l.page * 132 + l.col++] = d; l.version++; } }

  // 원본 함수 대신 실행할 것: USB 회로
  stubs() {
    const {b, w} = this;
    return {
      0xa2d4: () => {}, 0x6a38: () => {},
      0x704c: () => { b.set(this.packet, 0x4c16); },
      0x6576: () => { const p = w[0x52b0 >> 1]; if (this.onHid) this.onHid(b.slice(p, p + 64)); }
    };
  }

  interrupts() {
    const {w} = this;
    for (const t of this.timers) {
      if (!(w[t.con >> 1] & 0x8000)) { t.base = this.cyc; continue; }
      const period = (w[t.pr >> 1] + 1) * [1, 8, 64, 256][w[t.con >> 1] >> 4 & 3];
      if (this.cyc - t.base >= period) { t.base += period; if (this.cyc - t.base >= period) t.base = this.cyc; w[t.f >> 1] |= 1 << t.bit; }
    }
    this.receive(); this.uart();
    if (w[0x42 >> 1] & 0xe0) return;                 // 이미 처리 중이거나 막아 둔 상태
    // 우선순위가 모두 같아 벡터 번호 순서로 처리한다. 처리했다는 표시(IFS)는 펌웨어가 직접 지운다.
    const on = (f, bit) => w[f >> 1] & w[f + 0x10 >> 1] & 1 << bit, t = this.timers;
    for (let i = 0; i < 5; i++) {
      if (i === 3 && on(0x88, 11)) { this.enter(0x75da); return; }
      if (on(t[i].f, t[i].bit)) { this.enter(t[i].vec); return; }
    }
    if (this.packets.length && !this.saved && this.cyc >= this.hidNext) {       // USB는 10ms마다 한 번 주고받는다
      this.hidNext = this.cyc + CLOCK * 0.01;
      this.packet = this.packets.shift(); this.saved = w.slice(0, 15); this.savedSr = w[0x21]; this.savedTbl = w[0x2a];
      this.enter(0x708e); const sp = w[15]; w[sp - 4 >> 1] = HID_RETURN & 0xffff; w[sp - 2 >> 1] = HID_RETURN >> 16; this.resume = this.pcBefore; return;
    }
  }
  enter(vector) {
    const {w} = this, sp = w[15];
    w[sp >> 1] = this.pc & 0xffff; w[sp + 2 >> 1] = this.pc >> 16 | (w[0x21] & 0xff) << 8; w[15] = sp + 4;
    this.pcBefore = this.pc; w[0x21] = w[0x21] & 0xff1f | 0x80; this.pc = vector;
  }

  // "repeat nop"은 기다리는 명령이다. 칩은 이 중에도 인터럽트를 처리하므로 나눠서 기다린다. 남은 시간은 명령과 스택 위치마다 따로 센다.
  wait(pc, count) {
    const id = pc * 0x10000 + this.w[15], left = this.waits.get(id) ?? count, n = Math.min(left, 64);
    this.cyc += n; if (left > n) { this.waits.set(id, left - n); return true; }
    this.waits.delete(id); return false;
  }

  // 정한 시간(초)만큼 실행한다.
  run(seconds) {
    const end = this.cyc + seconds * CLOCK, ops = this.ops;
    while (this.cyc < end) {
      this.interrupts();
      let pc = this.pc;
      for (let k = 0; k < 64; k++) pc = ops[pc >> 1]();
      this.pc = pc; this.cyc += 74;                  // 호출과 분기는 두 박자 이상이라, 설명서의 박자 수로 잰 평균 1.16을 곱한다
    }
  }

  compile(listing) {
    const {b, w, rom} = this, self = this, code = new Map();
    for (const line of listing.split('\n')) { const i = line.indexOf(' '); if (i > 0) code.set(parseInt(line.slice(0, i), 16), line.slice(i + 1)); }
    const order = [...code.keys()].sort((x, y) => x - y), next = new Map(order.map((a, i) => [a, order[i + 1]]));
    const stubs = this.stubs(), SR = 0x21;
    const ops = this.ops = new Array(0x10000);
    const flag = (bit, v) => { if (v) w[SR] |= 1 << bit; else w[SR] &= ~(1 << bit); };
    const nz = (v, n) => { const s = n === 1 ? v & 0xff : v & 0xffff; w[SR] = w[SR] & ~10 | (s === 0 ? 2 : 0) | (s >> (n * 8 - 1) & 1) << 3; };
    const signed = (v, n) => n === 1 ? v << 24 >> 24 : v << 16 >> 16;

    const fixed = x => {
      if (x === 'wreg') return 0;
      let m = /^W(\d+)(byte)?$/.exec(x); if (m) return 2 * m[1];
      if (x === 'SPLIM') return 0x20; if (x === 'RCOUNT') return 0x36;
      return /^0x[0-9a-f]+$/.test(x) ? parseInt(x, 16) : -1;
    };
    const address = (x, n) => {
      let m = /^\[W(\d+)(?:\+(-?)0x([0-9a-f]+))?\]$/.exec(x);
      if (m) { const r = +m[1], o = m[3] ? parseInt(m[3], 16) * (m[2] ? -1 : 1) : 0; return () => w[r] + o & 0xffff; }
      m = /^\[(\+\+|--)?W(\d+)(\+\+|--)?\]$/.exec(x);
      if (!m) throw new Error('주소 형식: ' + x);
      const r = +m[2], pre = m[1] ? (m[1] === '++' ? n : -n) : 0, post = m[3] ? (m[3] === '++' ? n : -n) : 0;
      return () => { w[r] += pre; const a = w[r]; w[r] += post; return a; };
    };
    const get = (x, n) => {
      if (x[0] === '#') { const v = Number(x[1] === '-' ? -parseInt(x.slice(2), 16) : parseInt(x.slice(1), 16)) & (n === 1 ? 0xff : 0xffff); return () => v; }
      const a = fixed(x);
      if (a === 0x19a) return () => Math.floor((self.cyc - self.timers[2].base) / 64) & 0xffff;   // 타이머 3의 현재 값
      if (a === 0x39e) return () => self.readRx();
      if (a === 0x494) return () => { w[0x49e >> 1] &= ~2; return w[0x494 >> 1] & (n === 1 ? 0xff : 0xffff); };
      if (a >= 0) { if (n === 1) return () => b[a]; const i = a >> 1; return () => w[i]; }
      const e = address(x, n); return n === 1 ? () => b[e()] : () => w[e() >> 1];
    };
    const put = (x, n) => {
      const a = fixed(x);
      if (a === 0x39c) return v => self.sendTx(v);
      if (a === 0x19a) return () => { self.timers[2].base = self.cyc; };
      if (HOOKED.has(a & ~1)) { const r = a & ~1; return v => { const old = w[r >> 1]; wr(a, v, n); self.written(r, old); }; }
      if (a >= 0) { if (n === 1) return v => { b[a] = v; }; const i = a >> 1; return v => { w[i] = v; }; }
      const e = address(x, n); return n === 1 ? v => { b[e()] = v; } : v => { w[e() >> 1] = v; };
    };
    // 읽고 고쳐 같은 자리에 쓰는 명령용
    const place = (x, n) => { const a = fixed(x); return a >= 0 ? () => a : address(x, n); };
    const rd = (a, n) => n === 1 ? b[a] : w[a >> 1], wr = (a, v, n) => { if (n === 1) b[a] = v; else w[a >> 1] = v; };

    const build = (pc, text) => {
      const sp = text.indexOf(' '), op = sp < 0 ? text : text.slice(0, sp), rest = sp < 0 ? '' : text.slice(sp + 1);
      const a = rest ? rest.split(',').map(s => s.trim()).filter(Boolean) : [], o = op.split('.')[0], z = op.endsWith('.b') ? 1 : 2, n = next.get(pc);
      const mask = z === 1 ? 0xff : 0xffff, top = z === 1 ? 0x80 : 0x8000;
      switch (o) {
        case 'nop': case 'disi': return () => n;
        case 'mov': {
          if (op === 'mov.d') { const s = fixed(a[0]) >> 1, d = fixed(a[1]) >> 1; return () => { const x = w[s], y = w[s + 1]; w[d] = x; w[d + 1] = y; return n; }; }
          if (z === 1 && /^0x/.test(a[0]) && a[1] !== 'wreg') { const v = parseInt(a[0], 16), p = put(a[1], 1); return () => { p(v); return n; }; }
          const g = get(a[0], z), p = put(a[1], z);
          if (a[1] === 'wreg' && a[0][0] !== '#') return () => { const v = g(); p(v); nz(v, z); return n; };
          return () => { p(g()); return n; };
        }
        case 'push': { const g = get(a[0], 2); return () => { const v = g(), s = w[15]; w[s >> 1] = v; w[15] = s + 2; return n; }; }
        case 'pop': { const p = put(a[0], 2); return () => { const s = w[15] - 2; w[15] = s; p(w[s >> 1]); return n; }; }
        case 'clr': { const p = put(a[0], z); return () => { p(0); return n; }; }
        case 'setm': { const p = put(a[0], z); return () => { p(0xffff); return n; }; }
        case 'lsr': case 'sl': {
          if (a.length === 3) {
            const g = get(a[0], 2), k = get(a[1], 2), p = put(a[2], 2);
            return o === 'lsr' ? () => { const v = g() >>> (k() & 31); p(v); nz(v, 2); return n; } : () => { const v = k() & 31; const r = v > 15 ? 0 : g() << v & 0xffff; p(r); nz(r, 2); return n; };
          }
          const g = get(a[0], z), p = put(a[a.length - 1], z);
          return () => { const x = g(), v = o === 'lsr' ? x >> 1 : x << 1 & mask; flag(0, o === 'lsr' ? x & 1 : x & top); p(v); nz(v, z); return n; };
        }
        case 'rlc': case 'rrc': {
          const g = get(a[0], z), p = put(a[a.length - 1], z);
          return () => { const x = g(), c = w[SR] & 1, v = o === 'rlc' ? (x << 1 | c) & mask : x >> 1 | (c ? top : 0); flag(0, o === 'rlc' ? x & top : x & 1); p(v); nz(v, z); return n; };
        }
        case 'add': case 'sub': case 'addc': case 'subb': case 'and': case 'ior': case 'xor': {
          let s = a;
          if (a.length === 1) s = [a[0], 'wreg', a[0]];
          else if (a.length === 2) s = a[1] === 'wreg' ? [a[0], 'wreg', 'wreg'] : [a[1], a[0], a[1]];
          const gx = get(s[0], z), gy = get(s[1], z), p = put(s[2], z);
          if (o === 'and') return () => { const v = gx() & gy(); p(v); nz(v, z); return n; };
          if (o === 'ior') return () => { const v = gx() | gy(); p(v); nz(v, z); return n; };
          if (o === 'xor') return () => { const v = gx() ^ gy(); p(v); nz(v, z); return n; };
          const carry = o === 'addc' || o === 'subb', plus = o[0] === 'a';
          return () => {
            const x = gx(), y = gy(), c = w[SR] & 1, wasZ = w[SR] & 2, v = plus ? x + y + (carry ? c : 0) : x - y - (carry ? 1 - c : 0);
            p(v & mask); nz(v, z); flag(0, plus ? v > mask : v >= 0);
            flag(2, plus ? ~(x ^ y) & (x ^ v) & top : (x ^ y) & (x ^ v) & top);
            if (carry && !wasZ) flag(1, 0);
            return n;
          };
        }
        case 'inc': case 'dec': {
          const g = get(a[0], z), p = put(a[a.length - 1], z), d = o === 'inc' ? 1 : -1;
          return () => { const x = g(), v = x + d; p(v & mask); nz(v, z); flag(0, d > 0 ? v > mask : v >= 0); flag(2, d > 0 ? x === top - 1 : x === top); return n; };
        }
        case 'cp': case 'cpb': {
          const gx = get(a[0], z), gy = get(a.length > 1 ? a[1] : 'wreg', z), borrow = o === 'cpb';
          return () => { const x = gx(), y = gy(), wasZ = w[SR] & 2, v = x - y - (borrow ? 1 - (w[SR] & 1) : 0); nz(v, z); flag(0, v >= 0); flag(2, (x ^ y) & (x ^ v) & top); if (borrow && !wasZ) flag(1, 0); return n; };
        }
        case 'cp0': { const g = get(a[0], z); return () => { const x = g(); w[SR] = w[SR] & ~4 | 1; nz(x, z); return n; }; }
        case 'neg': case 'com': { const g = get(a[0], z), p = put(a[1], z); return () => { const x = g(), v = (o === 'neg' ? -x : ~x) & mask; p(v); nz(v, z); if (o === 'neg') { flag(0, x === 0); flag(2, x === top); } return n; }; }
        case 'swap': {
          const r = fixed(a[0]);
          if (op === 'swap.b') return () => { const v = b[r]; b[r] = v << 4 | v >> 4; return n; };
          return () => { const v = w[r >> 1]; w[r >> 1] = v >> 8 | v << 8; return n; };
        }
        case 'ze': { const g = get(a[0], 1), p = put(a[1], 2); return () => { const v = g(); p(v); nz(v, 2); flag(0, 1); return n; }; }
        case 'se': { const g = get(a[0], 1), p = put(a[1], 2); return () => { const v = signed(g(), 1) & 0xffff; p(v); nz(v, 2); flag(0, !(v & 0x8000)); return n; }; }
        case 'mul': {
          const gx = get(a[0], 2), gy = get(a[1], 2), d = fixed(a[2]) >> 1, sx = op === 'mul.ss', sy = op !== 'mul.uu';
          return () => { const x = gx(), y = gy(), v = (sx ? signed(x, 2) : x) * (sy ? signed(y, 2) : y); w[d] = v; w[d + 1] = Math.floor(v / 65536); return n; };
        }
        case 'btst': { const g = get(a[0], 2), k = get(a[1], 2); return () => { flag(0, g() >> (k() & 15) & 1); return n; }; }
        case 'bsw': { const e = place(a[0], 2), k = get(a[1], 2); return () => { const i = e() >> 1, m = 1 << (k() & 15); if (w[SR] & 2) w[i] &= ~m; else w[i] |= m; return n; }; }
        case 'bset': case 'bclr': case 'btg': {
          const e = place(a[0], z), m = 1 << parseInt(a[1].slice(1), 16), f = fixed(a[0]) & ~1;
          if (HOOKED.has(f)) return () => { const i = e(), old = w[f >> 1], v = rd(i, z); wr(i, o === 'bset' ? v | m : o === 'bclr' ? v & ~m : v ^ m, z); self.written(f, old); return n; };
          return () => { const i = e(), v = rd(i, z); wr(i, o === 'bset' ? v | m : o === 'bclr' ? v & ~m : v ^ m, z); return n; };
        }
        case 'btss': case 'btsc': {
          if (fixed(a[0]) === 0x734 && a[1] === '#0x0') { const d = next.get(n); return () => o === 'btss' ? d : n; }   // 페달 값 변환은 바로 끝난 것으로 본다
          const e = place(a[0], z), k = parseInt(a[1].slice(1), 16), want = o === 'btss' ? 1 : 0, skip = next.get(n);
          return () => (rd(e(), z) >> k & 1) === want ? skip : n;
        }
        case 'bra': {
          const t = parseInt(a[a.length - 1], 16);
          if (a.length === 1) return () => t;
          const lt = f => (f >> 3 ^ f >> 2) & 1;
          const test = {z: f => f & 2, nz: f => !(f & 2), c: f => f & 1, nc: f => !(f & 1), leu: f => !(f & 1) || f & 2, gtu: f => f & 1 && !(f & 2), n: f => f & 8, nn: f => !(f & 8),
            lt, ge: f => !lt(f), gt: f => !(f & 2) && !lt(f), le: f => f & 2 || lt(f)}[a[0]];
          if (!test) throw new Error('분기 조건: ' + a[0]);
          return () => test(w[SR]) ? t : n;
        }
        case 'goto': { const t = parseInt(a[0], 16); return () => t; }
        case 'call': {
          const t = parseInt(a[0], 16), s = stubs[t];
          if (s) return () => { s(); return n; };
          return () => { const p = w[15]; w[p >> 1] = n & 0xffff; w[p + 2 >> 1] = n >> 16; w[15] = p + 4; return t; };
        }
        case 'return': return () => { const p = w[15] - 4; w[15] = p; return w[p >> 1] | (w[p + 2 >> 1] & 0x7f) << 16; };
        case 'retfie': return () => { const p = w[15] - 4, h = w[p + 2 >> 1]; w[15] = p; w[SR] = w[SR] & 0xff00 | h >> 8; return w[p >> 1] | (h & 0x7f) << 16; };
        case 'reset': return () => { if (self.onReset) self.onReset(); return RESET; };
        case 'tblrdl': case 'tblrdh': {
          const e = address(a[0], z), p = put(a[1], z);
          return () => {
            const at = w[0x2a] << 16 | e(), word = (at & ~1) * 2;
            p(o === 'tblrdh' ? (z === 1 && at & 1 ? 0 : rom[word + 2]) : z === 1 ? rom[word + (at & 1)] : rom[word] | rom[word + 1] << 8); return n;
          };
        }
        case 'repeat': {
          const div = /div\.([us])w W(\d+),W(\d+)/.exec(rest);
          if (div) { const x = +div[2], y = +div[3], s = div[1] === 's'; return () => { const p = s ? signed(w[x], 2) : w[x], q = s ? signed(w[y], 2) : w[y]; if (q) { const t = Math.trunc(p / q); w[0] = t; w[1] = p - t * q; } self.cyc += 17; return n; }; }
          const k = get(a[0], 2), after = next.get(n), body = code.get(n);
          if (body === 'nop') return () => self.wait(pc, k() & 0x3fff) ? pc : after;
          return () => { const c = k() & 0x3fff, f = ops[n >> 1]; for (let i = 0; i <= c; i++) f(); self.cyc += c; return after; };
        }
      }
      throw new Error('모르는 명령: ' + text);
    };
    for (const [pc, text] of code) ops[pc >> 1] = build(pc, text);
    // 끼워 넣은 USB 처리가 끝나면 원래 상태로 되돌린다.
    ops[HID_RETURN >> 1] = () => { w.set(self.saved, 0); w[SR] = self.savedSr; w[0x2a] = self.savedTbl; self.saved = null; return self.resume; };
  }

  screen() { const out = new Uint8Array(1024); for (let p = 0; p < 8; p++) out.set(this.lcd.ram.subarray(p * 132, p * 132 + 128), p * 128); return out; }
}

// 백업 파일이 없을 때 쓰는 예시 설정. 1페이지는 CC20~23 그룹, 2페이지는 천코어 이펙터 ON/OFF.
function sampleSettings() {
  const ee = new Uint8Array(0x20000), at = (t, i) => LAYOUT[t][0] + LAYOUT[t][1] * i;
  const put = (a, text) => { for (let i = 0; i < 16; i++) ee[a + i] = text.charCodeAt(i) || 32; };
  // 나머지는 펌웨어의 Factory Reset이 만드는 기본값과 같다.
  const g = at(8, 0); ee.set([0, 16, 0, 0, 0, 0, 0, 0x80, 127, 0, 3, 0, 0x80, 3, 0, 0x80, 10], g); ee.set([1, 0, 1, 1, 3, 0x21, 1, 1, 1, 1, 5], g + 39); ee.set([3, 255, 0, 0, 3, 255], g + 56);
  for (let i = 0; i < 16; i++) { ee.set([0, i < 2 ? i : 16, 1, 127], at(7, 0) + i * 8); put(at(6, 0) + i * 16, ['GT-1000CORE', 'TONEX ONE'][i] || 'Device.' + String(i + 1).padStart(2, '0')); }
  for (let i = 0; i < 871; i++) { ee.set([0, 0, 0x80, 127, 0, 0x80, 0, 0, 0x80, 127, 0, 0x80, 39], at(0, i) + 64); for (let n = 0; n < 6; n++) ee.set([0, n, 39], at(1, i) + n * 3); }
  for (let i = 0; i < 64; i++) { for (let n = 0; n < 56; n++) ee[at(2, i) + n * 2 + 1] = n; put(at(2, i) + 112, 'Setlist ' + (i + 1)); }
  for (let i = 0; i < 871; i++) { put(at(0, i) + 78, 'Preset ' + (i + 1)); put(at(1, i) + 18, 'Song ' + (i + 1)); }
  for (let p = 0; p < 8; p++) put(at(4, 0) + 16 * p, ['SCENE', 'GT BLOCK'][p] || 'PAGE ' + (p + 1));
  for (let i = 0; i < 72; i++) put(at(3, i) + 112, '');
  ee.fill(0x80, at(5, 0), at(5, 10));
  const sw = (page, k, name, head, message) => { const a = at(3, page * 9 + k); ee.set(head, a); if (message) ee.set(message, a + 8); put(a + 112, name); };
  const SLOT = [0, 1, 2, 4];                         // 4번 스위치는 Page+
  ['CLEAN', 'CRUNCH', 'LEAD', 'AMBIENT'].forEach((n, k) => sw(0, SLOT[k], n, [2, 1 << 5, 0, 2], [0x20, 20 + k, 127, 0]));
  [['COMP', 0x12], ['DIST 1', 0x13], ['DELAY 1', 0x1d], ['REVERB', 0x74]].forEach(([n, c], k) => {
    sw(1, SLOT[k], n, [2, 0, 0, 1], [0x60, 0, 2 * k + 1, 2 * k + 2]);
    for (const on of [1, 0]) ee.set([0x41, 0x10, 0, 0, 0, 0x4f, 0x12, 0x10, 0, c, 0, on, (256 - 0x10 - c - on) % 128], at(5, 0) + 16 * (2 * k + 1 - on));
  });
  for (const p of [0, 1]) sw(p, 3, 'PAGE+', [6, 0, 0, 3]);
  return ee;
}

export {MTX5, LAYOUT, CLOCK, HOOKED, sampleSettings};
