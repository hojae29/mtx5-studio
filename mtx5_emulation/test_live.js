// 연동 기능을 시험한다. 기기 확인 명령만으로 화면과 LED를 읽고 스위치를 밟으면서, 직접 밟은 것과 결과가 같은지 본다.
// 사용: node test_live.js <build_midi_in.py로 만든 폴더> <비교할 펌웨어 폴더> [백업 파일]
// 비교할 펌웨어에는 원본이나 연동 기능이 없는 펌웨어를 준다. 시뮬레이터와 기계어 해석기에서 한 번씩 한다.
const fs = require('fs'), [,, dir, before, backup] = process.argv, {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js'), E = require('../mtx5_editor_app/src/lib/mtx5.js'), {Raw} = require('./verify_cpu.js');
const load = d => [fs.readFileSync(d + '/listing.txt', 'utf8'), new Uint8Array(fs.readFileSync(d + '/rom.bin'))], live = load(dir), old = load(before), hex = a => Buffer.from(a).toString('hex');
let passed = 0; const ok = (name, got, want = true) => { const [g, w] = [got, want].map(x => JSON.stringify(x)); if (g === w) passed++; else { console.log('실패', name, g.slice(0, 200), '/ 기대', w.slice(0, 200)); process.exitCode = 1; } };
const LCD = 0x1220, PART = 50;
function settings() {
  const ee = sampleSettings(); if (!backup) return ee;
  const st = new E.Store(); st.openFile(JSON.parse(fs.readFileSync(backup))); for (const [k, v] of st.blocks) { const [t, i] = E.parseKey(k); ee.set(v, LAYOUT[t][0] + LAYOUT[t][1] * i); } return ee;
}
function boot(Engine, files, every = 0, garbage = false) {
  const m = new Engine(...files, settings()); if (garbage) m.b.fill(0xff, 0x5400, 0x5420);
  m.out = []; m.onMidi = v => m.out.push(v); m.remote = 0; m.address = 0; m.reply = null; m.onHid = p => { m.reply = p; };
  m.go = t => { for (let left = t; left > 1e-9; left -= every || left) { if (every) m.hid([0xF1, 0, 0xF7, m.remote, m.address & 255, m.address >> 8]); m.run(every ? Math.min(every, left) : left); } };
  m.ask = (address, mask = 0) => { m.reply = null; m.hid([0xF1, 0, 0xF7, mask, address & 255, address >> 8]); for (let i = 0; i < 100 && !m.reply; i++) m.run(.001); return m.reply && m.reply.slice(14); };
  m.shown = () => [m.leds().flat().join(''), hex(m.screen())]; m.menu = () => m.w[0x4aea >> 1] >> 8;
  m.read = () => { const all = new Uint8Array(1050); for (let i = 0; i < 21; i++) { const r = m.ask(LCD + i * PART); if (!r) return null; all.set(r, i * PART); } const e = m.ask(0x68c), g = m.ask(0x6ac), w = (r, at) => r[at] | r[at + 1] << 8, bit = (v, n) => v >> n & 1, f = w(g, 8), E = w(e, 0), G = w(g, 0x30); return [[f, f, f, E, G].map((v, i) => [[2, 1], [4, 3], [6, 5], [14, 13], [7, 6]][i].map(n => bit(v, n)).join('')).join(''), hex(all.slice(0, 1024))]; };
  m.run(3); m.go(6); m.out = []; return m;                            // 실제 기기도 USB를 준비하기 전에는 패킷을 받지 않는다
}
const steps = [[[0], .15], [[1], .15], [[4], .15], [[3], .15], [[0], .15], [[1], .4], [[2], 1.6], [[3], .15], [[2], .15], [[4], 1.6], [[3], .15], [[3, 4], .25], [[1], .15], [[1], .15], [[3], .15], [[4], .15], [[0], .15], [[3, 4], .25], [[0], .15], [[3], .15], [[1], .15]];
function suite(name, Engine) {
  const start = passed, list = [['비교할 펌웨어', old, 0], ['조회 없음', live, 0], ['15ms마다 조회', live, .015], ['15ms마다 조회하며 밟기', live, .015, 1], ['40ms마다 조회하며 밟기', live, .04, 1], ['100ms마다 조회하며 밟기', live, .1, 1]].map(([n, f, t, far]) => Object.assign(boot(Engine, f, t), {title: n, far}));
  let menus = 0;
  steps.forEach(([keys, time], i) => {
    for (const m of list) { m.out = []; const set = on => { for (const k of keys) if (m.far) m.remote = on ? m.remote | 1 << k : m.remote & ~(1 << k); else m.press(k, on); }; set(true); m.go(time); set(false); m.go(2.4); }
    const [a, ...rest] = list, what = `${i + 1}단계 ${keys.map(k => k + 1).join('+')}번 ${time}초`; if (a.menu()) menus++;
    for (const m of rest) { const s = m.shown(), w = a.shown(); ok(`${m.title}, ${what}`, [m.menu(), s[0], s[1] === w[1] || (a.menu() === 1 && m.menu() === 1), hex(m.out)], [a.menu(), w[0], true, hex(a.out)]); }
    const m = list[2], got = m.read(); ok(`읽은 화면과 LED, ${what}`, got, m.shown());
  });
  ok('메뉴에도 들어갔음', menus > 3); ok('잃은 바이트', list.map(m => m.lost), list.map(() => 0));
  { // 신호가 끊기면 저절로 떼어짐, 프로그램이 보이는 창은 읽지 않음, 세션을 열지 않음
    const m = boot(Engine, live), plain = boot(Engine, live, 0, true); ok('전원을 켤 때 남은 값은 무시', plain.shown(), m.shown()); ok('  값이 지워짐', plain.w[0x5414 >> 1], 0);
    m.ask(0, 2); ok('밟기가 들어감', m.b[0x5415], 2); m.run(1.5); ok('끊기면 떼어짐', m.w[0x5414 >> 1], 0); m.b.set([1, 2, 3, 4], 0x5500); ok('0x8000부터는 램을 읽음', hex(m.ask(0xd500).slice(0, 4)), '01020304');
    ok('확인 응답', hex(m.reply.slice(0, 3)) + hex(m.reply.slice(12, 14)), 'f00c01f702'); ok('세션은 열리지 않음', m.b[0x4dd6], 0);
  }
  console.log('통과', passed - start, name);
}
suite('시뮬레이터', MTX5); suite('기계어 해석기', Raw);
