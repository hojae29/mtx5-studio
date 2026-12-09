// 연동 화면이 기기의 화면과 같아질 때까지 걸리는 왕복 횟수를 잰다. 사용: node test_live_speed.mjs <펌웨어 폴더> <설정 파일>
import fs from 'node:fs'; import {createRequire} from 'node:module'; import {Screens} from '../mtx5_editor_app/src/virtual/screens.ts';
const require = createRequire(import.meta.url), {MTX5, LAYOUT, sampleSettings} = require('../mtx5_editor_app/src/virtual/core.js'), E = require('../mtx5_editor_app/src/lib/mtx5.js');
const [,, dir, file] = process.argv, ee = sampleSettings(), st = new E.Store(); st.openFile(JSON.parse(fs.readFileSync(file)));
for (const [k, v] of st.blocks) { const [t, i] = E.parseKey(k); ee.set(v, LAYOUT[t][0] + LAYOUT[t][1] * i); }
const PART = 50, PARTS = 21, TRIP = .015, hex = a => Buffer.from(a.slice(0, 1024)).toString('hex');
class Plain { pixels = new Uint8Array(PART * PARTS); put(n, b) { this.pixels.set(b, n * PART); } }
function play(View, step) {
  const m = new MTX5(fs.readFileSync(dir + '/listing.txt', 'utf8'), new Uint8Array(fs.readFileSync(dir + '/rom.bin')), ee.slice()); m.run(9);
  let reply, held = 0, part = 0, trips = 0; m.onHid = p => { reply = p; }; const v = new View(PART, PARTS), out = [];
  const ask = a => { reply = null; m.hid([0xF1, 0, 0xF7, held, a & 255, a >> 8]); m.run(TRIP); if (!reply) throw Error('답이 없음'); trips++; return reply.slice(14); };
  let bad = 0; const turn = until => { ask(0x4dd6); ask(0x68c); for (let n = 0; n < 4; n++) { v.put(part, ask(0x1220 + part * PART)); part = (part + step) % PARTS; if (until()) return true; } };
  const same = () => hex(v.pixels) === hex(m.screen());
  for (let i = 0; i < 12; i++) turn(() => false);
  for (let i = 0; i < 24; i++) {
    const was = hex(m.screen()); held = 8; let t = trips; while (trips < t + 8) turn(() => false); held = 0;      // 4번을 밟으면 다음 페이지
    // 화면이 바뀐 때부터 센다
    let left = 200; while (hex(m.screen()) === was && left--) ask(0x4dd6);
    t = trips; while (!same() && trips < t + 400) turn(same); out.push(trips - t); if (!same()) bad++;
    for (let k = 0; k < 14; k++) turn(() => false); if (!same()) bad++;
  }
  const avg = a => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1); return {first: avg(out.slice(0, 4)), later: avg(out.slice(4)), worst: Math.max(...out.slice(4)), bad};
}
for (const [name, V, step] of [['지금 방식', Plain, 1], ['기억, 순서대로', Screens, 1], ['기억, 8칸씩', Screens, 8], ['기억, 5칸씩', Screens, 5]]) console.log(name, play(V, step));
