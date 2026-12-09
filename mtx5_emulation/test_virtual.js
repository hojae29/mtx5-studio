// MTX-5 시뮬레이터 엔진 시험. 사용: node test_virtual.js <listing.txt와 rom.bin이 있는 폴더> [show]
const fs = require('fs'), assert = require('assert'), {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js');
const dir = process.argv[2], listing = fs.readFileSync(dir + '/listing.txt', 'utf8'), rom = new Uint8Array(fs.readFileSync(dir + '/rom.bin'));
const show = m => { if (process.argv[3]) for (let y = 0, s = m.screen(); y < 64; y += 2) { let l = ''; for (let x = 0; x < 128; x++) l += ' ▀▄█'[s[(y >> 3) * 128 + x] >> (y & 7) & 1 | (s[(y + 1 >> 3) * 128 + x] >> (y + 1 & 7) & 1) << 1]; console.log(l.trimEnd()); } };
const ee = sampleSettings(), start = ee.slice(), m = new MTX5(listing, rom, ee);
let midi = [], replies = []; m.onMidi = v => midi.push(v); m.onHid = p => replies.push(p);
const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join(' ').toUpperCase();
const tap = (...k) => { midi = []; k.forEach(x => m.press(x, true)); m.run(.12); k.forEach(x => m.press(x, false)); m.run(.4); return hex(midi); };
const lit = () => m.leds().map(x => x[0] + 2 * x[1]).join('');
const ok = (name, got, want) => { console.log(got === want ? '통과' : '실패', name, got === want ? '' : got + ' / 기대 ' + want); if (got !== want) process.exitCode = 1; };
const ask = (...b) => { replies = []; m.hid(b); for (let i = 0; i < 200 && !replies.length; i++) m.run(.001); return replies[0] || []; };
const read = (t, i) => { let d = [...ask(0xf2, 0x0c, t, i >> 8, i & 255, 0xf7)]; if (t !== 1 && t < 8) d = d.concat([...ask(0xf2, 6, 0xf7)]); return d.slice(0, LAYOUT[t][2]); };

m.run(9); show(m); ok('부팅 중 MIDI 없음', hex(midi), '');
ok('1번: 그룹 ON', tap(0), 'B0 14 7F B0 15 00 B0 16 00 B0 17 00'); ok('1번 LED', lit()[0], '2');
console.log('  2번 누름:', tap(1), 'LED', lit()); show(m);
ok('5번: AMBIENT', tap(4), 'B0 14 00 B0 15 00 B0 16 00 B0 17 7F');
const page = () => (tap(3), m.b[0x4be9] + 1);
ok('4번: 2페이지, 1페이지, 2페이지', [page(), page(), page()].join(), '2,1,2'); ok('4번은 MIDI를 보내지 않음', hex(midi), ''); show(m);
ok('2페이지 5번: REVERB ON', tap(4), 'F0 41 10 00 00 00 4F 12 10 00 74 00 01 7B F7'); tap(4);
ok('COMP ON', tap(0), 'F0 41 10 00 00 00 4F 12 10 00 12 00 01 5D F7'); ok('COMP LED', lit()[0], '1');
ok('COMP OFF', tap(0), 'F0 41 10 00 00 00 4F 12 10 00 12 00 00 5E F7'); ok('COMP LED 꺼짐', lit()[0], '0');
tap(0); const before = lit();
midi = []; m.midiIn([0xf0, 0x41, 0x10, 0, 0, 0, 0x4f, 0x12, 0x10, 0, 0x12, 0, 0, 0x5e, 0xf7]); m.run(.3);
ok('순정 펌웨어는 받은 SysEx로 LED를 바꾸지 않음', lit(), before);
ok('기기 확인', hex(ask(0xf1, 0, 0xf7).slice(0, 3)), 'F0 0C 01'); ok('세션 시작', hex(ask(0xf1, 0x0a, 0xf7).slice(0, 3)), 'F0 06 F7');
let same = 0, all = 0; for (let t = 0; t < 10; t++) for (let i = 0; i < LAYOUT[t][3]; i++) { const [a, s, n] = LAYOUT[t]; all++; same += hex(read(t, i)) === hex(ee.subarray(a + s * i, a + s * i + n)); }
ok('USB로 읽은 블록', same + '/' + all, all + '/' + all); ok('읽은 뒤 저장 데이터 그대로', Buffer.compare(ee, start), 0);
const s = read(3, 9); 'BOOST'.padEnd(16).split('').forEach((c, i) => s[112 + i] = c.charCodeAt());
ok('쓰기 응답', [ask(0xf3, 0x0c, 3, 0, 9, 0xf7), ask(...s.slice(0, 64)), ask(...s.slice(64))].map(r => hex(r.slice(0, 3))).join('|'), 'F3 06 F7|F3 06 F7|F3 06 F7');
ok('저장됨', Buffer.from(ee.subarray(0x1d380 + 9 * 128 + 112, 0x1d380 + 9 * 128 + 117)).toString(), 'BOOST');
ok('바뀐 바이트는 이름뿐', ee.reduce((c, v, i) => c + (v !== start[i] && (i < 0x1d380 + 9 * 128 + 112 || i >= 0x1d380 + 10 * 128)), 0), 0);
m.hid([0xf1, 0x7f, 0xf7]); m.run(8); ask(0xf1, 0x0b, 0xf7); m.run(1); show(m);
console.log('  반영 뒤 페이지', m.b[0x4be9] + 1, 'LED', lit()); tap(3); show(m); ok('반영 뒤 스위치 동작', tap(0), 'F0 41 10 00 00 00 4F 12 10 00 12 00 01 5D F7');
tap(3); tap(3, 4); m.run(1); ok('1페이지에서 4+5번: 설정 메뉴', m.b[0x4aeb], 1); show(m);
