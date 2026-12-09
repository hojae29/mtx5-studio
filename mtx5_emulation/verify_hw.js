// core.js의 부품 모델을 시험한다. LCD와 EEPROM은 원본 코드가 신호로 주고받은 결과를, 함수를 통째로 바꿔 데이터만 옮긴 결과(Direct)와 비교한다.
// 사용: node verify_hw.js <listing.txt와 rom.bin이 있는 폴더>
const fs = require('fs'), {MTX5, CLOCK, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js');
const dir = process.argv[2], listing = fs.readFileSync(dir + '/listing.txt', 'utf8'), rom = new Uint8Array(fs.readFileSync(dir + '/rom.bin'));

class Direct extends MTX5 {
  stubs() {
    const {b, w} = this, block = (n, part) => n < 0x400 ? [n * 128 + (part === 0 ? 94 : 0), {0: 34, 2: 94, 3: 128}[part]] : [n * 64, 64];
    const save = () => { const [a, n] = block(w[0x511e >> 1], b[0x5120]); this.ee.set(b.subarray(0x4aec, 0x4aec + n), a); this.eeWrites++; };
    return {...super.stubs(), 0xd112: save, 0xd264: save, 0x7f1a: () => this.lcdCommand(b[0x5154]), 0x7f66: () => this.lcdData(b[0x5154]),
      0x8956: () => { const [a, n] = block(w[0x5142 >> 1], b[0x5144]); b.set(this.ee.subarray(a, a + n), 0x4aec); }};
  }
}
class Signal extends MTX5 {                           // 신호가 규격을 벗어나는지 센다
  power() { this.nack = this.cross = 0; super.power(); }
  i2cControl(c) { if (c & 4 && this.i2c.page.length) { const p = this.i2c.page; if (p[0][0] >> 7 !== p.at(-1)[0] >> 7) this.cross++; } super.i2cControl(c); }
  i2cSend(v) { super.i2cSend(v); if (this.w[0x49e >> 1] & 0x8000) this.nack++; }
}
let seed = 5; const rnd = () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed ^ seed >>> 13) >>> 0);
const make = (M, ee = sampleSettings()) => { const m = new M(listing, rom, ee); m.out = []; m.times = []; m.onMidi = (v, t) => { m.out.push(v); m.times.push(t); }; m.onHid = p => m.out.push(...p); return m; };
const ok = (name, good, note = '') => { console.log(good ? '통과' : '실패', name, note); if (!good) process.exitCode = 1; };

{ // 1. LCD와 EEPROM. 걸리는 시간이 달라 LED가 깜박이는 때는 어긋나므로, 다르면 1.2초 동안 나온 모습을 모아 비교한다.
  const A = make(Direct), H = make(Signal), both = f => { f(A); f(H); }; let n = 0, blink = 0, bad = 0, saves;
  const look = m => m.leds().join('|') + ' ' + Buffer.from(m.screen()).toString('base64');
  const looks = m => { const s = new Set(); for (let i = 0; i < 120; i++) { m.run(.01); s.add(look(m)); } return [...s].sort().join('\n'); };
  const check = name => {
    n++; const d = [A.lcd.on !== H.lcd.on && 'LCD 켜짐', A.lcd.contrast !== H.lcd.contrast && '밝기', String(A.out) !== String(H.out) && 'MIDI/USB', Buffer.compare(A.ee, H.ee) && '저장 데이터'].filter(Boolean);
    if (look(A) !== look(H)) { blink++; both(m => m.run(.5)); if (looks(A) !== looks(H)) d.push('화면이나 LED'); }
    if (d.length) { bad++; console.log('  다름', name, d.join(', ')); }
  };
  const tap = (k, s = .12) => { both(m => { k.forEach(x => m.press(x, true)); m.run(s); k.forEach(x => m.press(x, false)); m.run(.5); }); check(k.map(x => x + 1).join('+') + '번'); };
  const ask = (...p) => { both(m => { m.hid(p); m.run(.08); }); check('USB ' + p.slice(0, 5).map(x => x.toString(16)).join(' ')); };
  both(m => m.run(9)); check('부팅'); for (let i = 0; i < 40; i++) tap([rnd() % 5], rnd() % 6 ? .1 : 1.3);
  for (const b of [[0xc0, 3], [0xb0, 0, 1, 0xc0, 5]]) { both(m => { m.midiIn(b); m.run(.5); }); check('MIDI IN'); }
  ask(0xf1, 0x0a, 0xf7);
  for (const [t, i, size, base, step] of [[0, 5, 94, 0, 128], [1, 5, 34, 94, 128], [2, 3, 128, 0x1b380, 128], [3, 0, 128, 0x1d380, 128], [4, 0, 128, 0x1f780, 128], [5, 2, 128, 0x1f800, 128], [6, 1, 128, 0x1fd80, 128], [7, 0, 128, 0x1fe80, 128], [8, 0, 64, 0x1ff00, 64]]) {
    const read = () => { ask(0xf2, 0x0c, t, 0, i, 0xf7); if (size > 64) ask(0xf2, 6, 0xf7); }, at = base + step * i, data = A.ee.slice(at, at + size); data[t === 8 ? 49 : 20] ^= 1;
    read(); ask(0xf3, 0x0c, t, 0, i, 0xf7); ask(...data.subarray(0, 64)); if (size > 64) ask(...data.subarray(64)); read();
  }
  ask(0xf1, 0x0b, 0xf7); ask(0xf1, 0x7f, 0xf7); both(m => m.run(3)); check('설정 다시 읽기');
  tap([3, 4], .25); for (let i = 0; i < 160; i++) tap([rnd() % 5], .1); saves = [A.eeWrites, H.eeWrites];
  ok('신호 규격', !H.nack && !H.cross, `응답 없는 I2C ${H.nack}, 128바이트 경계를 넘은 쓰기 ${H.cross}`);
  both(m => { m.power(); m.run(9); }); check('껐다 켜기'); for (let i = 0; i < 10; i++) tap([rnd() % 5]);
  ok('LCD와 EEPROM', !bad, `${n}번 비교, 다름 ${bad}, 깜박이는 때만 다름 ${blink - bad}, 저장 ${saves.join(' / ')}`);
}

{ // 2. MIDI OUT: 메시지 12개를 한 번에 보낼 때 31,250bps를 지키고 빠진 바이트가 없는지
  const ee = sampleSettings(); ee[0x1d380 + 1] = 0; for (let i = 0; i < 12; i++) ee.set([0x20, 30 + i, 100, 0], 0x1d380 + 8 + i * 4);
  const m = make(MTX5, ee); m.run(9); m.out = []; m.times = []; m.press(0, true); m.run(.12); m.press(0, false); m.run(.5);
  const want = Array.from({length: 12}, (_, i) => [0xb0, 30 + i, 100]).flat(), gap = Math.min(...m.times.slice(1).map((t, i) => t - m.times[i]));
  ok('MIDI OUT', String(m.out) === String(want) && gap > 319e-6, `${m.out.length}바이트, 가장 좁은 간격 ${(gap * 1e6).toFixed(0)}µs, 모두 ${((m.times.at(-1) - m.times[0]) * 1e3).toFixed(1)}ms`);
}

{ // 3. MIDI IN: 쉬지 않고 들어오는 SysEx 뒤에 온 PC가 제대로 처리되는지. 남은 바이트는 펌웨어가 읽지 않고 수신 버퍼에 남긴 것이다.
  const sysex = n => [0xf0, 0x41, 0x10, 0, 0, 0, 0x4f, 0x12, ...Array(n - 9).fill(1), 0xf7];
  const cases = {'가만히 있을 때': () => {}, '페이지를 바꾸는 중': m => { for (let i = 0; i < 3; i++) { m.press(3, true); m.run(.06); m.press(3, false); m.run(.06); } }, '메시지를 보내는 중': m => { for (let i = 0; i < 4; i++) { m.press(i % 3, true); m.run(.05); m.press(i % 3, false); m.run(.05); } },
    'USB로 저장하는 중': m => { const d = m.ee.slice(0x1d380, 0x1d400); for (const p of [[0xf3, 0x0c, 3, 0, 0, 0xf7], d.subarray(0, 64), d.subarray(64)]) m.hid(p); m.run(.1); }};
  for (const [name, act] of Object.entries(cases)) {
    const m = make(MTX5); m.run(9); let late = 0; const read = m.readRx; m.readRx = function () { late = Math.max(late, this.fifo.length); return read.call(this); };
    for (let i = 0; i < 20; i++) m.midiIn(sysex(64)); act(m); m.run(1.2);
    console.log('MIDI IN 1280바이트,', name + ':', `잃은 바이트 ${m.lost}, 버퍼에 남은 바이트 ${m.fifo.length}, 가장 많이 밀렸을 때 ${late}바이트`);
  }
}
