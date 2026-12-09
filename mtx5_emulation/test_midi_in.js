// MIDI IN 규칙 펌웨어를 시험한다. 에디터 코드로 규칙을 올리고, MIDI IN에 신호를 넣어 상태와 LED, LCD, MIDI OUT을 본다.
// 사용: node test_midi_in.js <build_midi_in.py로 만든 폴더> [원본 폴더]
// 같은 시험을 명령 글자를 실행하는 시뮬레이터와, 24비트 기계어를 직접 해석하는 해석기(verify_cpu.js)에서 한 번씩 한다.
const fs = require('fs'), [,, dir, original] = process.argv, {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js'), E = require('../mtx5_editor_app/src/lib/mtx5.js');
const {Raw} = require('./verify_cpu.js'), {T, SIGNAL: S, ACTION: A, Store, Link} = E;
const load = d => [fs.readFileSync(d + '/listing.txt', 'utf8'), new Uint8Array(fs.readFileSync(d + '/rom.bin'))], [listing, rom] = load(dir);
const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join(' ').toUpperCase(), at = (t, i) => LAYOUT[t][0] + LAYOUT[t][1] * i;
let passed = 0; const ok = (name, got, want = true) => { const good = JSON.stringify(got) === JSON.stringify(want); if (good) passed++; else { console.log('실패', name, JSON.stringify(got), '/ 기대', JSON.stringify(want)); process.exitCode = 1; } };
const rule = (signal, x = {}) => ({signal, channel: 16, number: 0, low: 0, high: 127, action: A.ON, page: 0, key: 0, ...x});
const sx = b => [0xF0, ...b, 0xF7], on = [0x41, 0x10, 0, 0, 0, 0x4F, 0x12, 0x10, 0, 0x12, 0];

// 켜고 끄기 스위치만 있는 설정: 1페이지 1~5번 CC(1~3번은 그룹 1), 2페이지 1, 2, 3, 5번 SysEx, 4번은 다음 페이지
function settings(rules, change = () => {}) {
  const ee = sampleSettings(), block = (t, i) => ee.subarray(at(t, i), at(t, i) + E.TYPES[t].size);
  const sw = (p, k, head, ...m) => { const b = block(T.SWITCH, p * 9 + k); b.fill(0, 0, 112); b.set(head); m.forEach((x, i) => b.set(x, 8 + i * 4)); };
  const slot = (n, d) => { const x = E.sysexSlot(block(T.SYSEX, n - 1 >> 3), n - 1); x.fill(0x80); x.set(d); };
  for (const k of [0, 1, 2]) sw(0, k, [2, 0x20, 0, k + 1], [0x20, 20 + k, 127, 0]);
  sw(0, 4, [2, 0, 0, 1], [0x20, 24, 127, 0]);
  for (const p of [0, 1]) sw(p, 3, [6, 0, 0, 3]);
  [0, 1, 2, 4].forEach((k, i) => { slot(1 + 2 * i, E.gtBody([0x10, 0, 0x12 + i, 0], 1)); slot(2 + 2 * i, E.gtBody([0x10, 0, 0x12 + i, 0], 0)); sw(1, k, [2, 0, 0, 1 + i % 3, i + 1], [0x60, 0, 1 + 2 * i, 2 + 2 * i]); });
  slot(20, on); E.putRules((t, i) => block(t, i), rules); change(block, sw, slot); return ee;
}
function boot(Engine, rules, change, files = [listing, rom]) {
  const m = new Engine(...files, settings(rules, change)); m.out = []; m.onMidi = v => m.out.push(v); m.onHid = p => { m.reply = p; }; m.run(9);
  m.go = (bytes, t = .15) => { m.out = []; m.midiIn(bytes); m.run(t + bytes.length * 320e-6); return m.state(); };
  m.state = () => [0, 1].map(p => m.w[(0x5022 >> 1) + p].toString(2).padStart(5, '0')).join(' ');          // 오른쪽이 1번 스위치
  m.lit = () => m.leds().map(x => x[0] + 2 * x[1]).join('');
  m.tap = (k, t = .12) => { m.out = []; m.press(k, true); m.run(t); m.press(k, false); m.run(.4); return hex(m.out); };
  return m;
}
const gt = (block, v) => sx(E.gtBody([0x10, 0, 0x12 + block, 0], v));
const dump = m => { const s = m.screen(); return Buffer.from(s).toString('base64'); };

function suite(name, Engine) {
  const start = passed;
  { // 스위치의 ON·OFF SysEx를 따라가기
    const m = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})]), off = m.lit(); ok('처음', m.state(), '00000 00000');
    ok('다른 페이지의 스위치 켜기', [m.go(gt(0, 1)), m.lit(), m.out.length], ['00000 00001', off, 0]);
    m.tap(3); const p2 = m.lit(); ok('그 페이지로 가면 LED가 켜져 있음', p2[0] !== '0', true);
    const before = dump(m); ok('지금 페이지의 스위치 켜기', [m.go(gt(1, 1)), m.lit()[1] !== p2[1], m.out.length], ['00000 00011', true, 0]);
    ok('  LCD 표시도 바뀜', dump(m) !== before); ok('끄기', [m.go(gt(1, 0)), m.lit(), dump(m) === before, m.out.length], ['00000 00001', p2, true, 0]);
    ok('이미 켜진 것을 또 켜기', [m.go(gt(0, 1)), m.lit()], ['00000 00001', p2]);
    ok('받은 뒤 밟으면 끄는 메시지를 보냄', [m.tap(0), m.state()], [hex(gt(0, 0)), '00000 00000']);
    // 밟아서 바꾼 결과와 받아서 바꾼 결과의 LED와 화면이 같아야 한다
    const x = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})]); x.tap(3); x.tap(3); x.tap(3); for (const k of [0, 1, 2, 4]) x.tap(k); x.run(3);
    const y = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})]); y.tap(3); y.tap(3); y.tap(3); for (const k of [0, 1, 2, 3]) y.go(gt(k, 1)); y.run(3);
    ok('밟은 것과 LED, LCD가 같음', [x.state(), x.lit(), dump(x)], [y.state(), y.lit(), dump(y)]);
    ok('쉬지 않고 40개', [m.go([0, 1].flatMap(v => Array.from({length: 20}, (_, i) => gt(i % 4, 1 - v)).flat()).concat(gt(2, 1)), .3), m.lost], ['00000 00100', 0]);
  }
  { // 잘못된 SysEx
    const m = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})]), g = gt(0, 1);
    ok('체크섬이 다름', m.go([...g.slice(0, -2), 0, 0xF7]), '00000 00000'); ok('끝이 없음', m.go(g.slice(0, -1)), '00000 00000'); ok('  다음 메시지는 받음', m.go(gt(1, 1)), '00000 00010');
    ok('중간에 다른 메시지', m.go([...g.slice(0, 8), 0xB0, 1, 2, ...g.slice(8)]), '00000 00010'); ok('중간에 클록과 센싱', m.go(g.flatMap(v => [v, 0xF8, 0xFE])), '00000 00011');
    ok('너무 긴 SysEx', m.go([0xF0, ...Array(300).fill(0x41), 0xF7]), '00000 00011'); ok('빈 SysEx', m.go([0xF0, 0xF7]), '00000 00011'); ok('앞부분만 같고 더 긺', m.go([...gt(0, 0).slice(0, -1), 5, 0xF7]), '00000 00011');
    ok('  그 뒤에도 받음', m.go(gt(0, 0)), '00000 00010');
  }
  { // 신호 종류와 채널, 값의 범위
    const m = boot(Engine, [rule(S.CC, {channel: 2, number: 20, low: 64, action: A.ON, key: 4}), rule(S.CC, {channel: 2, number: 20, high: 63, action: A.OFF, key: 4}), rule(S.PC, {channel: 5, low: 3, high: 5, action: A.TOGGLE, page: 1, key: 0}),
      rule(S.NOTE_ON, {number: 60, action: A.ON, page: 1, key: 1}), rule(S.NOTE_OFF, {number: 60, action: A.OFF, page: 1, key: 1}), rule(S.SYSEX, {number: 5, action: A.TOGGLE, page: 1, key: 2}),
      ...Array(14).fill(rule(S.NOTE_ON, {number: 1})), rule(S.SYSEX_VALUE, {number: 20, low: 1, high: 1, action: A.ON, page: 1, key: 4}), rule(S.SYSEX_VALUE, {number: 20, low: 0, high: 0, action: A.OFF, page: 1, key: 4})]);
    ok('CC 켜기', m.go([0xB2, 20, 64]), '10000 00000'); ok('CC 채널이 다름', m.go([0xB3, 20, 0]), '10000 00000'); ok('CC 번호가 다름', m.go([0xB2, 21, 0]), '10000 00000'); ok('CC 끄기', m.go([0xB2, 20, 63]), '00000 00000');
    ok('상태 바이트를 생략한 CC', m.go([0xB2, 20, 127, 20, 0, 20, 100]), '10000 00000'); m.go([20, 0]); ok('  나뉘어 와도 이어짐', m.state(), '00000 00000');
    ok('PC 범위 안', m.go([0xC5, 3]), '00000 00001'); ok('PC 범위 끝', m.go([0xC5, 5]), '00000 00000'); ok('PC 범위 밖', m.go([0xC5, 6, 2]), '00000 00000'); ok('PC 반전 두 번', m.go([0xC5, 4, 4]), '00000 00000');
    ok('Note On', m.go([0x97, 60, 1]), '00000 00010'); ok('세기 0은 Note Off', m.go([0x97, 60, 0]), '00000 00000'); m.go([0x90, 60, 9]); ok('Note Off', m.go([0x80, 60, 9]), '00000 00000');
    ok('SysEx로 반전', m.go(gt(2, 1)), '00000 00100'); ok('SysEx 앞부분과 값 (두 번째 블록의 규칙)', m.go(sx([...on, 1, 9, 9])), '00000 10100'); ok('  값 0', m.go(sx([...on, 0])), '00000 00100'); ok('  범위 밖', m.go(sx([...on, 2])), '00000 00100'); ok('  값이 없음', m.go(sx(on)), '00000 00100');
    ok('쓰지 않는 메시지', m.go([0xA2, 20, 127, 0xE2, 20, 127, 0xD2, 20, 0xF2, 20, 127, 0xF3, 20, 20, 127]), '00000 00100'); ok('보낸 MIDI 없음', m.out.length, 0);
  }
  { // 그룹, 메시지 보내기, 페이지 이동, 없는 자리
    const m = boot(Engine, [rule(S.NOTE_ON, {number: 1, key: 0}), rule(S.NOTE_ON, {number: 2, key: 1}), rule(S.NOTE_ON, {number: 3, key: 2, action: A.ON | A.SEND}), rule(S.NOTE_ON, {number: 4, page: 1, key: 2, action: A.TOGGLE | A.SEND}),
      rule(S.NOTE_ON, {number: 5, page: 1, action: A.PAGE}), rule(S.NOTE_ON, {number: 6, page: 0, action: A.PAGE}), rule(S.NOTE_ON, {number: 7, page: 7, action: A.PAGE}), rule(S.NOTE_ON, {number: 7, page: 7, key: 1}), rule(S.NOTE_ON, {number: 7, key: 8}), rule(S.NOTE_ON, {number: 7, key: 3}),
      rule(S.NOTE_ON, {number: 8, page: 1, action: A.PAGE}), rule(S.NOTE_ON, {number: 8, page: 1, key: 0}), rule(S.NOTE_ON, {number: 9, key: 1, action: A.OFF | A.SEND})]), n = k => m.go([0x90, k, 100]);
    ok('그룹에서 켜기', n(1), '00001 00000'); ok('  다른 것을 켜면 앞의 것은 꺼짐', [n(2), m.out.length], ['00010 00000', 0]);
    const z = boot(Engine, []); z.tap(0); const step = z.tap(2); ok('메시지도 보내면 밟은 것과 같음', [n(3), hex(m.out), m.lit()], [z.state(), step, z.lit()]); ok('  이미 켜져 있으면 안 보냄', [n(3), m.out.length], ['00100 00000', 0]); ok('  꺼져 있는 것 끄기', [n(9), m.out.length], ['00100 00000', 0]);
    ok('다른 페이지의 스위치 메시지', [n(4), hex(m.out)], ['00100 00100', hex(gt(2, 1))]); ok('  반전', [n(4), hex(m.out)], ['00100 00000', hex(gt(2, 0))]);
    const w = boot(Engine, []); w.tap(3); w.run(3); n(5); m.out.length = 0; m.run(3); m.tap(0); w.tap(0); m.run(3); w.run(3); n(2); ok('페이지 이동', [m.b[0x4be9], m.state()], [1, '00010 00001']); ok('  LED가 그 페이지의 것', m.lit(), w.lit()); ok('  화면이 그 페이지의 것', dump(m), dump(w));
    n(6); ok('  돌아오기', m.b[0x4be9], 0); ok('없는 페이지, 없는 스위치, 켜고 끄기가 아닌 스위치', [n(7), m.b[0x4be9]], ['00010 00001', 0]); m.tap(3); m.tap(0); m.tap(3); ok('신호 하나로 두 가지', [n(8), m.b[0x4be9]], ['00010 00001', 1]);
  }
  { // 바쁠 때, 메뉴, 프리셋 변경
    const m = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9}), rule(S.PC, {channel: 0, low: 7, high: 7, page: 0, key: 4})]), many = Array.from({length: 60}, (_, i) => gt(i % 3, i < 30 ? 0 : 1)).flat();
    m.midiIn(many); for (let i = 0; i < 3; i++) m.tap(3); m.run(.5); ok('페이지를 바꾸는 동안 받은 60개', [m.state(), m.lost], ['00000 00111', 0]); m.midiIn(many); m.tap(4); m.run(.5); ok('밟아서 보내는 동안 받은 60개', [m.state().slice(-3), m.lost], ['111', 0]);
    m.midiIn(many); m.tap(4, .6); m.run(.5); ok('누르고 있는 동안', [m.state().slice(-3), m.lost], ['111', 0]);
    // 대기 루프에 끼어든 동안 원본이 쓰던 레지스터와 변수가 그대로인지 본다
    const entry = /^df88 goto 0x([0-9a-f]+)/m.exec(listing), hook = parseInt(entry[1], 16) >> 1, back = 0xdf8c >> 1, saved = () => [...m.w.slice(1, 16), ...m.w.slice(0x50e2 >> 1, 0x5132 >> 1)].join(); let was = '', bad = 0, jobs = 0, head = 0;
    const [enter, leave] = [m.ops[hook], m.ops[back]];
    m.ops[hook] = (...a) => { was = saved(); head = m.w[0x5404 >> 1]; return enter.apply(m, a); }; m.ops[back] = (...a) => { if (was) { if (was !== saved()) bad++; if (head !== m.w[0x5404 >> 1]) jobs++; was = ''; } return leave.apply(m, a); };
    for (const v of [0, 1, 0]) for (const k of [0, 1, 2]) m.go(gt(k, v), .05); ok('레지스터와 변수가 그대로', [bad, jobs], [0, 9]); ok('스택이 제자리', m.w[15] < 0x7c40, true);
  }
  { // 설정 메뉴
    const m = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})]), menu = () => m.w[0x4aea >> 1] >> 8, both = () => { m.press(3, true); m.press(4, true); m.run(.25); m.press(3, false); m.press(4, false); m.run(1); };
    both(); ok('메뉴에 들어감', menu() !== 0); const s = dump(m); m.go(gt(0, 1), .5); ok('메뉴에서는 화면이 그대로', dump(m), s); both(); ok('메뉴에서 나옴', menu(), 0); m.run(1); ok('  메뉴에서 받은 것은 버림', m.state(), '00000 00000'); ok('  나온 뒤에는 받음', m.go(gt(1, 1)), '00000 00010');
  }
  { // 받은 PC로 프리셋을 바꾸고 나서 규칙을 실행한다. Thru는 받은 바이트를 그대로 내보낸다.
    const on = boot(Engine, [rule(S.PC, {channel: 0, low: 7, high: 7, page: 0, key: 4})], b => { b(T.GLOBAL, 0)[1] = 0; }), none = boot(Engine, [], b => { b(T.GLOBAL, 0)[1] = 0; });
    const preset = m => m.w[0x4b78 >> 1]; on.go([0xC0, 7], 1); none.go([0xC0, 7], 1); ok('PC로 프리셋이 바뀜', [preset(on), hex(on.out)], [preset(none), hex(none.out)]); ok('  그 뒤에 규칙대로 켜짐', [on.state().split(' ')[0], none.state().split(' ')[0]], ['10000', '00000']);
    const t = boot(Engine, [rule(S.FOLLOW, {page: 8, key: 9})], b => { b(T.GLOBAL, 0)[2] = 1; }), bytes = [...gt(0, 1), 0xB3, 20, 5, ...gt(1, 1)]; ok('Thru', [t.go(bytes), hex(t.out)], ['00000 00011', hex(bytes)]);
  }
  { // 규칙이 없거나 저장 영역이 비어 있지 않을 때
    for (const [what, fill] of [['0', 0], ['FF', 255], ['의미 없는 값', -1]]) {
      const m = boot(Engine, [], b => { for (const i of [0, 1]) b(T.RULES, i).forEach((_, k, x) => { x[k] = fill < 0 ? k * 37 + i & 255 : fill; }); }); ok('저장 영역이 ' + what, [m.go(gt(0, 1)), m.w[0x540a >> 1]], ['00000 00000', 0]);
    }
  }
  console.log('통과', passed - start, name);
}

// 에디터가 USB로 규칙을 올리고, 다시 읽고, 바로 동작하는지 본다
async function usb(name, Engine) {
  const start = passed, m = boot(Engine, []); let reply = null; m.onHid = p => { reply = p; };
  const link = new Link({send: async p => { m.run(.006); reply = null; m.hid(p); for (let i = 0; i < 400 && !reply; i++) m.run(.005); if (reply) { const r = reply; setImmediate(() => link.receive(r)); } }}, 5000), real = link.reload.bind(link);
  link.reload = () => real(1).then(r => (m.run(2), r));
  const s = new Store(), all = E.keysOf([...E.BASIC, T.RULES]); await link.identify(); ok('규칙 기능이 있다고 답함', link.rules); s.loaded(await E.readKeys(link, all)); ok('처음에는 규칙 없음', s.rules(), []);
  const want = [rule(S.FOLLOW, {page: 8, key: 9}), ...Array.from({length: 16}, (_, n) => rule(S.CC, {number: 100 + n, channel: 3, low: 64, key: 4}))], before = m.ee.slice();
  s.edit('규칙', d => E.putRules(d, want.slice(0, 3))); ok('3개면 블록 하나만 바뀜', s.changedKeys(), [E.keyOf(T.RULES, 0)]); s.edit('규칙', d => E.putRules(d, want)); await E.writeKeys(link, s, s.changedKeys());
  const moved = []; m.ee.forEach((x, i) => { if (x !== before[i]) moved.push(i & ~127); }); ok('규칙 자리만 바뀜', [...new Set(moved)], [0x1fd00, 0x1ff80]);
  const again = new Store(); again.loaded(await E.readKeys(link, all)); ok('다시 읽은 규칙이 같음', again.rules(), want); ok('바뀐 목록이 비어 있음', s.changedKeys(), []); m.run(.5);
  ok('올린 뒤 바로 동작', m.go(gt(0, 1)), '00000 00001'); ok('  두 번째 블록의 규칙', m.go([0xB3, 115, 127]), '10000 00001'); m.power(); m.run(9); ok('껐다 켜도 동작', m.go(gt(2, 1)), '00000 00100');
  s.edit('교환', d => E.swapSwitches(s, d, 4, 9)); ok('스위치를 바꾸면 규칙도 따라감', [s.rules()[0], s.rules()[1].page, s.rules()[1].key], [want[0], 1, 0]); s.edit('지우기', d => E.putRules(d, [])); await E.writeKeys(link, s, s.changedKeys()); m.run(.5); ok('모두 지우면 동작하지 않음', m.go(gt(1, 1)), '00000 00000');
  console.log('통과', passed - start, name);
}
if (require.main === module) (async () => { for (const [name, Engine] of [['시뮬레이터', MTX5], ['기계어 해석기', Raw]]) { suite(name, Engine); await usb(name + ', USB', Engine); } })();
module.exports = {boot, rule, settings, load, gt, dump, original};
