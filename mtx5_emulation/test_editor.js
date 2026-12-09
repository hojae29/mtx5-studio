// 에디터의 데이터 처리와 전송을 MTX-5 시뮬레이터로 시험한다. 사용: node test_editor.js <listing.txt와 rom.bin이 있는 폴더>
const fs = require('fs'), {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js'), E = require('../mtx5_editor_app/src/lib/mtx5.js'), {T, Store, Link} = E;
const dir = process.argv[2], listing = fs.readFileSync(dir + '/listing.txt', 'utf8'), rom = new Uint8Array(fs.readFileSync(dir + '/rom.bin'));
const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join(' ').toUpperCase();
const ok = (name, got, want = true) => { const good = JSON.stringify(got) === JSON.stringify(want); console.log(good ? '통과' : '실패', name, good ? '' : JSON.stringify(got) + ' / 기대 ' + JSON.stringify(want)); if (!good) process.exitCode = 1; };
const fails = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const at = (t, i) => LAYOUT[t][0] + LAYOUT[t][1] * i;

function rig(ee = sampleSettings(), drop = () => false) {
  const m = new MTX5(listing, rom, ee), sent = []; let reply = null, midi = [], last = performance.now();
  m.onHid = p => { reply = p; }; m.onMidi = v => midi.push(v); m.run(9);
  const link = new Link({send: async p => {
    m.run(Math.min(.02, (performance.now() - last) / 1000)); sent.push(p); reply = null; m.hid(p);
    for (let i = 0; i < 400 && !reply; i++) m.run(.005);
    last = performance.now();
    if (reply && !drop(p, sent.length)) { const r = reply; setImmediate(() => link.receive(r)); }
  }}, 60);
  const real = link.reload.bind(link); link.reload = () => real(1).then(r => (m.run(2), r));
  const tap = k => { midi = []; m.press(k, true); m.run(.12); m.press(k, false); m.run(.4); return hex(midi); };
  return {m, ee, link, sent, tap};
}

(async () => {
  let {m, ee, link, sent, tap} = rig(), s = new Store(), start = ee.slice();
  ok('기기 확인', (await link.identify()).length, 8);
  s.loaded(await E.readKeys(link, E.keysOf(E.BASIC)));
  ok('불러온 블록 수', s.blocks.size, 87);
  ok('불러온 값이 저장 데이터와 같음', [...s.blocks].every(([k, v]) => { const [t, i] = E.parseKey(k); return E.same(v, ee.slice(at(t, i), at(t, i) + v.length)); }));
  ok('읽기만으로는 바뀌지 않음', Buffer.compare(start, ee), 0); ok('바뀐 목록이 비어 있음', s.changes(), []);

  s.edit('이름', d => E.setText(d(T.SWITCH, 9), 112, 'BOOST'));
  s.edit('리버브를 FX 1로', d => { const b = d(T.SWITCH, 13); b[8 + 2] = s.ensureGt(d, [0x10, 0, 0x23, 0], 1); b[8 + 3] = s.ensureGt(d, [0x10, 0, 0x23, 0], 0); });
  s.edit('밝기', d => { d(T.GLOBAL, 0)[49] = 7; });
  ok('바뀐 블록', s.changedKeys(), ['5:1', '3:9', '3:13', '8:0']);
  ok('설명', s.changes().flatMap(c => c.lines.map(l => c.title + ' | ' + l.label + ' | ' + l.from + ' → ' + l.to)), [
    'SysEx 9~16 | SysEx 9 | 없음 → FX 1 ON [41 10 00 00 00 4F 12 10 00 23 00 01 4C]', 'SysEx 9~16 | SysEx 10 | 없음 → FX 1 OFF [41 10 00 00 00 4F 12 10 00 23 00 00 4D]',
    '2페이지 1번 스위치 BOOST | 이름 | COMP → BOOST', '2페이지 5번 스위치 REVERB | 밟았을 때 메시지 1 | SysEx 7 리버브 ON / 8 리버브 OFF → SysEx 9 FX 1 ON / 10 FX 1 OFF', '전체 설정 | 화면 밝기 | 5 → 7']);
  { const t = new Store(); t.loaded(s.base); for (const n of ['A', 'AB', 'ABC']) t.edit('이름', d => E.setText(d(T.SWITCH, 0), 112, n)); t.mergeLast(); t.mergeLast(); ok('이어 쓴 글자는 한 번에 취소', [t.undoList.length, (t.undo(), t.changedKeys()), (t.redo(), t.switchName(0, 0))], [1, [], 'ABC']); }
  s.undo(); s.undo(); ok('실행 취소', s.changedKeys(), ['3:9']); s.redo(); s.redo(); ok('다시 실행', s.changedKeys().length, 4);
  ok('없는 블록은 고칠 수 없음', await fails(() => s.edit('x', d => d(T.PRESET, 3))) !== ''); ok('한글 이름 거부', await fails(() => s.edit('x', d => E.setText(d(T.SWITCH, 0), 112, '클린'))) !== '');

  ee[at(8, 0) + 57] = 0x55;                                    // 불러온 뒤 기기에서 페달 보정이 바뀐 상황
  ok('기기에서 바뀐 값 발견', s.rebase(await E.readKeys(link, s.changedKeys())), ['8:0']);
  const before = ee.slice(), keys = s.changedKeys(); sent.length = 0;
  await E.writeKeys(link, s, keys);
  const want = before.slice(); for (const k of keys) { const [t, i] = E.parseKey(k); want.set(s.blocks.get(k), at(t, i)); }
  ok('바뀐 블록만 저장됨', [...ee].reduce((n, v, i) => n + (v !== want[i]), 0), 0);
  ok('기기에서 바뀐 값은 그대로', [ee[at(8, 0) + 57], ee[at(8, 0) + 49]], [0x55, 7]);
  ok('쓰기 명령 수', sent.filter((p, i) => p[0] === 0xF3 && p[1] === 0x0C).length, 4); ok('올린 뒤 바뀐 목록이 빔', s.changedKeys(), []);
  while (m.b[0x4be9] !== 1) tap(3);
  ok('올린 설정으로 동작', tap(4), 'F0 41 10 00 00 00 4F 12 10 00 23 00 01 4C F7');

  const file = JSON.parse(JSON.stringify(s.toFile())), s2 = new Store(); s2.openFile(file);
  ok('파일로 저장했다 열기', [...s.blocks].every(([k, v]) => E.same(v, s2.blocks.get(k))));
  s2.loaded(await E.readKeys(link, E.keysOf(E.BASIC)), true); ok('파일과 기기가 같으면 올릴 것이 없음', s2.changedKeys(), []);
  ok('망가진 파일 거부', await fails(() => new Store().openFile({...file, blocks: {3: {0: 'zz'}}})) !== ''); ok('일련번호는 파일에서 읽지 않음', E.readFile({...file, blocks: {...file.blocks, 9: ['00'.repeat(64)]}}).blocks.has('9:0'), false);
  ok('일련번호 쓰기 거부', await fails(() => link.write(9, 0, new Uint8Array(64))) !== ''); ok('빈 블록 쓰기 거부', await fails(() => link.write(5, 10, new Uint8Array(128))) !== ''); ok('거부한 쓰기는 중단 상태가 아님', link.midWrite, false);

  const p = E.keysOf([T.PRESET, T.SONG, T.SET], 0, 2); s.loaded(await E.readKeys(link, p), true);
  s.edit('기록', d => E.setText(d(T.SWITCH, 0), 112, 'X')); const n0 = s.undoList.length; s.loaded(await E.readKeys(link, E.keysOf([T.PRESET], 5, 6)), true); ok('프리셋을 더 불러와도 실행 취소가 남음', s.undoList.length, n0); s.undo();
  s.edit('프리셋', d => { const b = d(T.PRESET, 1); E.setText(b, 78, 'Solo'); b[76] = 120; b.set([0x20, 7, 100], 16); }); s.edit('송', d => { d(T.SONG, 0)[2] = 90; }); s.edit('셋', d => { d(T.SET, 1)[1] = 5; });
  console.log('   ', s.changes().flatMap(c => c.lines.map(l => c.title + ' ' + l.label + ': ' + l.from + ' → ' + l.to)).join('\n     '));
  const b2 = ee.slice(), k2 = s.changedKeys(); await E.writeKeys(link, s, k2); for (const k of k2) { const [t, i] = E.parseKey(k); b2.set(s.blocks.get(k), at(t, i)); }
  ok('프리셋, 송, 셋리스트 저장', [...ee].reduce((n, v, i) => n + (v !== b2[i]), 0), 0);

  // 응답이 사라지는 상황. 쓰기 중이면 그 뒤로 아무것도 보내지 않아야 한다.
  for (const stage of [0, 1, 2]) {
    let n = -1; const r = rig(sampleSettings(), q => { if (q[0] === 0xF3 && q[1] === 0x0C && n < 0) n = 0; else if (n >= 0) n++; return n === stage; });
    const x = new Store(); x.loaded(await E.readKeys(r.link, E.keysOf([T.SWITCH], 0, 1))); const old = r.ee.slice(); x.edit('a', d => E.setText(d(T.SWITCH, 0), 112, 'AAAA')); x.edit('b', d => E.setText(d(T.SWITCH, 1), 112, 'BBBB'));
    r.sent.length = 0; const err = await fails(() => E.writeKeys(r.link, x, x.changedKeys()));
    ok('쓰기 응답 유실 ' + (stage + 1) + ': 멈추고 더 보내지 않음', [err !== '', r.link.midWrite, r.sent.length, x.changedKeys().length], [true, true, stage + 2, 2]);
    r.m.power(); r.m.run(9); const now = E.getText(r.ee, at(3, 0) + 112), rest = [...r.ee].reduce((c, v, i) => c + (v !== old[i] && (i < at(3, 0) + 112 || i >= at(3, 1))), 0);
    ok('  전원을 껐다 켜면 예전 값이나 새 값 중 하나 (' + now + ')', [['CLEAN', 'AAAA'].includes(now), rest], [true, 0]);
  }
  { // 튜너와 루퍼 템플릿: 스위치에 넣어 올리면 Tone Studio와 같은 메시지를 보내는지
    const r = rig(), t = new Store(); t.loaded(await E.readKeys(r.link, E.keysOf(E.BASIC)));
    t.edit('튜너와 루퍼', d => [[0, '튜너'], [1, '루퍼']].forEach(([k, name]) => { const c = E.GT.find(c => c.name === name), b = d(T.SWITCH, k); b.fill(0, 8, 56); b[1] = 0; b.set([0x60, 0, t.ensureGt(d, c.address, 1), t.ensureGt(d, c.address, 0)], 8); }));
    await E.writeKeys(r.link, t, t.changedKeys()); r.m.run(3); const sent = [0, 0, 1, 1].map(k => String(r.tap(k)).replace(/[^0-9a-f]/gi, '').toLowerCase());
    ok('튜너와 루퍼 템플릿', sent, ['7f000002017e', '7f000002007f', '7f0007050174', '7f0007050075'].map(x => 'f0411000000' + '04f12' + x + 'f7'));
  }
  { // 페이지 교환: 교환한 뒤의 1페이지가 예전 2페이지와 똑같이 동작해야 한다
    const go = ee => { ee.set([5, 1], at(3, 2 * 9) + 56); ee.set([5, 2], at(3, 3)); ee.set([2, 0, 9, 0], at(0, 4)); return ee; }, r = rig(go(sampleSettings())), t = new Store();
    r.m.run(.5); const tabs = [0, 1, 2, 4], first = tabs.map(r.tap); t.loaded(await E.readKeys(r.link, E.keysOf([...E.BASIC, T.PRESET], 0, 80)));
    const page = p => [0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => hex(t.get(T.SWITCH, p * 9 + k).slice(112))).join() + t.pageName(p), was = [0, 1].map(page);
    t.edit('페이지 교환', d => E.swapPages(t, d, 0, 1)); ok('페이지 교환: 이름과 스위치', [0, 1].map(page), [was[1], was[0]]);
    ok('  정한 페이지로 가는 스위치가 따라감', [[...t.get(T.SWITCH, 18).slice(56, 58)], [...t.get(T.SWITCH, 9 + 3).slice(0, 2)]], [[5, 0], [5, 2]]);
    ok('  불러온 프리셋의 스위치 상태가 따라감', [...t.get(T.PRESET, 4).slice(0, 4)], [9, 0, 2, 0]);
    await E.writeKeys(r.link, t, t.changedKeys()); r.m.run(3); const now = tabs.map(r.tap); ok('  업로드 뒤 1페이지가 예전 1페이지와 다르게 동작', String(now) !== String(first) && now.some(x => x));
    const before = [...t.blocks].map(([k, v]) => k + hex(v)).join(); t.edit('다시', d => E.swapPages(t, d, 0, 1)); t.undo(); ok('  실행 취소 한 번으로 되돌아감', [...t.blocks].map(([k, v]) => k + hex(v)).join() === before);
    t.undo(); ok('  처음 교환도 되돌아감', [0, 1].map(page), was); t.redo(); t.edit('다시', d => E.swapPages(t, d, 0, 1)); ok('  두 번 교환하면 처음과 같음', [0, 1].map(page), was);
  }
  { // SysEx 번호 교환: 번호가 바뀌어도 스위치, 프리셋, 규칙이 보내고 받는 내용은 그대로여야 한다
    const r = rig(), t = new Store(); r.m.run(.5); while (r.m.b[0x4be9] !== 1) r.tap(3);
    const keys = [0, 1, 2, 4], first = keys.flatMap(k => [r.tap(k), r.tap(k)]); await r.link.identify(); t.loaded(await E.readKeys(r.link, E.keysOf([...E.BASIC, ...(r.link.rules ? [T.RULES] : []), T.PRESET], 0, 80)));
    t.edit('프리셋', d => d(T.PRESET, 2).set([0x60, 1, 0], 16)); if (r.link.rules) t.edit('규칙', d => E.putRules(d, [{signal: 5, channel: 16, number: 1, low: 0, high: 0, action: 1, page: 0, key: 0}]));
    const was = [0, 40].map(n => hex(t.sysex(n))); t.edit('교환', d => { E.swapSysex(t, d, 0, 40); E.swapSysex(t, d, 1, 2); });
    ok('SysEx 번호 교환: 내용과 프리셋', [[0, 40].map(n => hex(t.sysex(n))), t.get(T.PRESET, 2)[17]], [[was[1], was[0]], 41]); if (r.link.rules) ok('  규칙의 번호도 따라감', t.rules()[0].number, 41);
    ok('  바뀐 목록의 이전 이름', t.changes().find(c => c.key === '3:9').lines[0], {label: '밟았을 때 메시지 1', from: 'SysEx 1 컴프 ON / 2 컴프 OFF', to: 'SysEx 41 컴프 ON / 3 컴프 OFF'});
    ok('  바뀐 스위치가 있음', t.changedKeys().some(k => E.parseKey(k)[0] === T.SWITCH)); await E.writeKeys(r.link, t, t.changedKeys()); r.m.run(3); while (r.m.b[0x4be9] !== 1) r.tap(3);
    ok('  업로드 뒤에도 같은 SysEx를 보냄', [keys.flatMap(k => [r.tap(k), r.tap(k)]), first.every(x => x.startsWith('F0'))], [first, true]);
  }
  { // GT 상태 요청과 PC로 패치 이동
    const r = rig(), t = new Store(); r.m.run(.5); await r.link.identify(); t.loaded(await E.readKeys(r.link, E.keysOf(E.BASIC))); const at = {};
    t.edit('요청', d => { at.chorus = t.ensureGt(d, [0x10, 0, 0x22, 0], null); at.again = t.ensureGt(d, [0x10, 0, 0x22, 0], null); at.version = t.ensureGt(d, [0x7F, 0, 0, 0], null); });
    ok('GT 상태 요청과 버전 요청', [at.chorus, at.version].map(n => hex(t.sysex(n - 1)).toLowerCase().replace(/ /g, '')), ['41100000004f1110002200000000014d', '41100000004f117f0000000000000100']); ok('  같은 요청은 한 칸만 사용', at.chorus, at.again);
    t.edit('패치', d => [0x81, 0x82].forEach((v, k) => { const b = d(T.SWITCH, k); b.fill(0, 0, 112); b.set([2, 4, 0, 1], 0); b.set([0x10, 0, v, v], 8); }));
    await E.writeKeys(r.link, t, t.changedKeys()); r.m.run(3); while (r.m.b[0x4be9] !== 0) r.tap(3); const pc = k => parseInt(r.tap(k).split(' ').pop(), 16), a = [pc(0), pc(0), pc(0), pc(1)];
    ok('  PC Inc+와 Dec-는 밟을 때마다 하나씩', [a[1] - a[0], a[2] - a[1], a[3] - a[2]], [1, 1, -1]);
  }
  { let n = 0; const r = rig(sampleSettings(), q => q[0] === 0xF2 && ++n === 5); ok('읽기 응답 유실: 오류', await fails(() => E.readKeys(r.link, E.keysOf([T.SWITCH]))) !== ''); ok('  세션은 끝남', r.m.b[0x4dd6], 0); }
  { // 시뮬레이터에서 불러와 고친 설정을 다른 기기에 업로드한다
    const other = sampleSettings(); other[at(T.GLOBAL, 0) + 60] = 0x5a; other[at(T.GLOBAL, 0) + 49] = 2; E.setText(other.subarray(at(T.SWITCH, 5), at(T.SWITCH, 5) + 128), 112, 'OTHER');
    const a = rig(), b = rig(other), s = new Store(); await a.link.identify(); s.loaded(await E.readKeys(a.link, E.keysOf(E.BASIC)));
    s.edit('이름', d => E.setText(d(T.SWITCH, 0), 112, 'MINE')); await E.writeKeys(a.link, s, s.changedKeys()); ok('첫 기기에 업로드', s.changedKeys(), []);
    await b.link.identify(); const kept = s.get(T.SWITCH, 0); s.adopt(await E.readKeys(b.link, [...s.blocks.keys()]));
    ok('다른 기기와 다른 것만 남음', s.changedKeys(), [E.keyOf(T.SWITCH, 0), E.keyOf(T.SWITCH, 5), E.keyOf(T.GLOBAL, 0)]); ok('편집 중인 값은 그대로', s.get(T.SWITCH, 0) === kept);
    await E.writeKeys(b.link, s, s.changedKeys()); ok('다른 기기에도 같은 설정', [E.getText(other, at(T.SWITCH, 0) + 112), E.getText(other, at(T.SWITCH, 5) + 112) !== 'OTHER', other[at(T.GLOBAL, 0) + 49] === a.ee[at(T.GLOBAL, 0) + 49]], ['MINE', true, true]);
    ok('에디터가 다루지 않는 값은 그 기기의 것', other[at(T.GLOBAL, 0) + 60], 0x5a);
  }
})();
