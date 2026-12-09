// 에디터가 그린 페이지 화면을 펌웨어가 그린 화면과 비교한다. 사용: node test_lcd.js <listing.txt와 rom.bin이 있는 폴더>
const fs = require('fs'), {MTX5, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js');
(async () => {
  const {drawPage} = await import('../mtx5_editor_app/src/lib/lcd.ts'), dir = process.argv[2];
  const listing = fs.readFileSync(dir + '/listing.txt', 'utf8'), rom = new Uint8Array(fs.readFileSync(dir + '/rom.bin'));
  const put = (e, a, t) => { for (let i = 0; i < 16; i++) e[a + i] = t.charCodeAt(i) || 32; }, pick = n => Array.from({length: n}, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('');
  const cases = [['GT BLOCK', ['COMP', 'DIST 1', 'DELAY 1', 'PAGE+', 'REVERB'], true, 1], ['SCENE', ['CLEAN', 'CRUNCH', 'LEAD', 'PAGE+', 'AMBIENT'], true, 0], ['', ['', '', '', '', ''], true, 0], ['Long Page Name', ['CLEANEST ONE', 'A', 'BB', 'CCC', 'DDDD'], true, 2], ['GT BLOCK', ['COMP', 'X', 'Y', 'Z', 'W'], false, 4]];
  // 2번 이름이 7글자를 넘으면 펌웨어가 3번 칸의 글자 조각을 남길 때가 있어, 긴 2번 이름은 나머지가 짧은 경우만 비교한다.
  for (const n of [8, 10, 11, 16]) cases.push(['P', ['A', 'ABCDEFGHIJKLMNOP'.slice(0, n), 'BB', 'C', 'D'], true, 0]);
  for (let i = 0; i < 25; i++) cases.push([pick(i % 17), [1, 2, 3, 4, 5].map(k => pick(Math.floor(Math.random() * (k === 2 ? 8 : 12)))), i % 5 > 0, i % 8]);
  let bad = 0;
  for (const [name, sw, show, page] of cases) {
    const ee = sampleSettings(); ee[0x1ff00 + 45] = ee[0x1ff00 + 46] = 7; ee[0x1ff00 + 48] = show ? 1 : 0; put(ee, 0x1f780 + 16 * page, name);
    for (let p = 0; p < 8; p++) for (let k = 0; k < 5; k++) { const a = 0x1d380 + (p * 9 + k) * 128; ee.fill(0, a, a + 112); if (k === 4) ee[a] = 6; put(ee, a + 112, p === page ? sw[k] : ''); }
    const m = new MTX5(listing, rom, ee); m.run(9); for (let i = 0; i < page; i++) { m.press(4, true); m.run(.12); m.press(4, false); m.run(.35); } m.run(3);
    const a = m.screen(), b = drawPage({page, name, switches: sw, showSwitches: show}); let d = 0; for (let i = 0; i < 1024; i++) for (let z = 0; z < 8; z++) d += (a[i] ^ b[i]) >> z & 1;
    if (d) { bad++; console.log('다름', d + '점', JSON.stringify([name, sw, show, page])); }
  }
  console.log(cases.length - bad + '/' + cases.length + ' 화면이 같음'); if (bad) process.exitCode = 1;
})();
