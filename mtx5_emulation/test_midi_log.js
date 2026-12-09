// 받은 MIDI 읽기를 시험한다. 시뮬레이터의 MIDI IN에 넣은 메시지를 에디터 코드로 읽어, 넣은 것과 같은지 본다.
// 사용: node test_midi_log.js <build_midi_in.py로 만든 폴더>
const fs = require('fs'), dir = process.argv[2], {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js'), E = require('../mtx5_editor_app/src/lib/mtx5.js');
const files = [fs.readFileSync(dir + '/listing.txt', 'utf8'), new Uint8Array(fs.readFileSync(dir + '/rom.bin'))];
let passed = 0; const ok = (name, got, want = true) => { const good = JSON.stringify(got) === JSON.stringify(want); if (good) passed++; else { console.log('실패', name, JSON.stringify(got), '/ 기대', JSON.stringify(want)); process.exitCode = 1; } };
const rule = {signal: E.SIGNAL.CC, channel: 16, number: 99, low: 0, high: 127, action: E.ACTION.ON, page: 0, key: 0};
function boot(rules = [rule]) {
  const ee = sampleSettings(), block = (t, i) => ee.subarray(LAYOUT[t][0] + LAYOUT[t][1] * i, LAYOUT[t][0] + LAYOUT[t][1] * i + E.TYPES[t].size);
  E.putRules(block, rules); const m = new MTX5(...files, ee); m.run(9); return m;
}
// 명령을 보낼 때마다 펌웨어를 응답이 올 때까지 실행한다. each는 명령 직전에 부른다.
async function watch(m, {each = () => {}, until, timeout = 60}) {
  const got = [], link = new E.Link({send: async p => { each(link); let r = null; m.onHid = x => { r = x; }; m.hid(p); for (let i = 0; i < 50 && !r; i++) m.run(.002); if (r) link.receive(r); }}, timeout);
  let ready = false, missed = false, error = '', asks = 0; const ask = link.ask.bind(link); link.ask = b => { asks++; return ask(b); };
  try { await E.watchMidi(link, {listen: 0, running: () => !until(got, asks), ready: () => { ready = true; }, add: (list, gap) => { got.push(...list); missed ||= gap; }}); } catch (e) { error = e.message; }
  return {got, ready, missed, error};
}
(async () => {
  const gt = [0xF0, ...E.gtBody([0x10, 0, 0x12, 0], 1), 0xF7], long = [0xF0, ...Array(40).fill(0x11), 0xF7];
  const list = [[0xC0, 5], [0xB0, 7, 100], [0x91, 60, 90], [0x81, 60, 0], gt, long, [0xF0, 0x7E, 0xF7]], want = [...list.slice(0, 5), [0xF0, ...Array(30).fill(0x11)], list[6]];
  let m = boot(), n = 0; m.midiIn([0xC0, 1]); m.run(.1);
  let r = await watch(m, {each: () => { if (++n === 8) m.midiIn(list.flat()); }, until: (g, a) => g.length >= 7 || a > 400});
  ok('받은 순서와 내용, 연결 전의 것은 빼기', r, {got: want, ready: true, missed: false, error: ''});
  ok('설명', want.map(E.midiText), ['PC 6 (채널 1)', 'CC 7, 값 100 (채널 1)', 'Note On 60, 값 90 (채널 2)', 'Note Off 60, 값 0 (채널 2)', E.gtInfo(Uint8Array.from(gt.slice(1, -1))).name, 'SysEx', 'SysEx']);

  m = boot(); n = 0; const many = Array.from({length: 400}, (_, i) => [0xB0, i % 90, i & 127]);      // 128칸을 세 번 넘게 돈다
  r = await watch(m, {each: () => { if (++n > 7 && n % 2 && n < 408 * 2) { const x = many[(n - 9) / 2]; if (x) m.midiIn(x); } }, until: (g, a) => g.length >= 400 || a > 6000});
  ok('이어서 400개', [r.got.length, JSON.stringify(r.got) === JSON.stringify(many), r.missed, r.error], [400, true, false, '']);

  m = boot(); const before = JSON.stringify([m.leds(), Array.from(m.screen()), Array.from(m.ee)]); r = await watch(m, {until: (g, a) => a > 300});
  ok('읽기만 할 때 화면, LED, 설정은 그대로', [r.error, JSON.stringify([m.leds(), Array.from(m.screen()), Array.from(m.ee)]) === before], ['', true]);

  r = await watch(boot([]), {until: (g, a) => a > 300}); ok('규칙이 없으면 알림', [r.ready, /규칙이 없어/.test(r.error)], [false, true]);
  n = 0; r = await watch(boot(), {each: l => { if (++n === 12) l.stray = true; }, until: (g, a) => a > 300}); ok('묻지 않은 응답이 오면 멈춤', /다른 프로그램/.test(r.error));
  m = boot(); n = 0; r = await watch(m, {each: () => { if (++n === 12) { m.hid([0xF1, 0x0A, 0xF7]); m.run(.05); } }, until: (g, a) => a > 300}); ok('다른 프로그램이 설정을 다루면 멈춤', /다른 프로그램/.test(r.error));

  m = boot(); n = 0; const menu = () => { m.press(3, true); m.press(4, true); m.run(.3); m.press(3, false); m.press(4, false); m.run(1); };
  r = await watch(m, {each: () => { if (++n === 12) menu(); }, until: (g, a) => a > 300}); ok('설정 메뉴에 있으면 알림', /설정 메뉴/.test(r.error));
  console.log(process.exitCode ? '실패가 있음' : '모두 통과', passed);
})();
