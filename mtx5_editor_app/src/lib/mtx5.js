// MTX-5 에디터의 데이터 처리와 전송. 화면은 src/의 다른 파일에 있다. 시험: node ../mtx5_emulation/test_editor.js
// 저장값의 뜻은 v3.02 펌웨어의 설정 메뉴를 MTX-5 시뮬레이터에서 조작해 확인했다 (MTX5_firmware_facts.md).
const TYPES = [
  {name: '프리셋', n: 871, size: 94}, {name: '송', n: 871, size: 34}, {name: '셋리스트', n: 64, size: 128},
  {name: '스위치', n: 72, size: 128}, {name: '페이지 이름', n: 1, size: 128}, {name: 'SysEx', n: 10, size: 128},
  {name: 'MIDI 기기 이름', n: 2, size: 128}, {name: 'MIDI 기기 설정', n: 1, size: 128}, {name: '전체 설정', n: 1, size: 64}];
const T = {PRESET: 0, SONG: 1, SET: 2, SWITCH: 3, PAGES: 4, SYSEX: 5, DEVNAME: 6, DEVSET: 7, GLOBAL: 8, RULES: 10};   // 9는 일련번호라 다루지 않는다
// MIDI IN 규칙. 원본이 쓰지 않는 EEPROM 두 블록이며, USB 명령에서는 SysEx 종류의 10번과 15번 자리에 해당한다.
TYPES[T.RULES] = {name: 'MIDI IN 규칙', n: 2, size: 128};
const wire = (t, i) => t === T.RULES ? [T.SYSEX, i ? 15 : 10] : [t, i];
const BASIC = [8, 7, 6, 4, 5, 3];                    // '설정 불러오기'가 읽는 종류
const WRITE_ORDER = [5, 7, 6, 4, 3, 10, 0, 1, 2, 8];     // SysEx를 먼저 써야 스위치가 빈 칸을 가리키지 않는다
const NONE = 0x80;

const SWITCH_TYPES = ['없음', '프리셋 호출', '켜고 끄기', '탭 템포', '켠 상태 저장', '정한 페이지로 이동', '다음 페이지', '이전 페이지', '다음 뱅크', '이전 뱅크', '다음 프리셋', '이전 프리셋', 'BPM 올리기', 'BPM 내리기'];
const HOLD_TYPES = [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];   // 길게 누름에는 Preset, IA, Tap Tempo를 고를 수 없다
const LED = ['꺼짐', '파랑', '빨강', '보라'];
const MSG = ['없음', 'PC', 'CC', 'Note On', 'Note Off', 'SysRT', 'SysEx', 'Delay'];
const SYSRT = ['없음', 'Start', 'Continue', 'Stop'];
/** @type {Record<number, string>} */
const PC_SPECIAL = {0x80: '안 보냄', 0x81: 'Inc+', 0x82: 'Dec-', 0x83: 'Same'};
const PORTS = ['MIDI OUT', 'USB'];
// GT-1000 계열에 보내는 명령. 주소는 Roland의 GT-1000/GT-1000CORE MIDI Implementation(2026-03-01)을 따랐고, GT-1000CORE에 없는 항목(*)은 뺐다.
// 값은 [보낼 값, 이름]이며 켤 때 쓸 값을 먼저 적는다.
const ON_OFF = [[1, 'ON'], [0, 'OFF']], LEVELS = [[0, 'LOW'], [1, 'MIDDLE'], [2, 'HIGH']];
/** @type {{group: string, name: string, address: number[], values: [number, string][]}[]} */
const GT = [
  ['모드', [['매뉴얼 모드', '00 00 10 36']]],
  // 공식 문서에 없는 주소. BOSS TONE STUDIO for GT-1000 4.1.1이 쓰는 값이며(RUNNING_MODE, LOOPER_CONTROL), 실제 기기에서는 아직 확인하지 않았다.
  // 7F로 시작하는 주소에는 공장 초기화(7F 02 00 7C)와 패치 저장(7F 00 01 04)도 있으니 숫자를 짐작해서 넣지 않는다.
  ['튜너와 루퍼', [['튜너', '7F 00 00 02'], ['루퍼', '7F 00 07 05']]],
  ['블록 ON/OFF', ['컴프', '디스토션 1', '디스토션 2', '프리앰프 1', '프리앰프 2', '노이즈 서프레서 1', '노이즈 서프레서 2', 'EQ 1', 'EQ 2', 'EQ 3', 'EQ 4', '딜레이 1', '딜레이 2', '딜레이 3', '딜레이 4', '마스터 딜레이', '코러스', 'FX 1']
    .map((name, i) => [name, '10 00 ' + (0x12 + i).toString(16) + ' 00']).concat([['FX 2', '10 00 3E 00'], ['FX 3', '10 00 59 00'], ['리버브', '10 00 74 00'], ['페달 FX', '10 00 75 00']])],
  ['솔로와 게인', [['디스토션 1 솔로', '10 00 13 07'], ['디스토션 2 솔로', '10 00 14 07'], ['프리앰프 1 솔로', '10 00 15 0C'], ['프리앰프 2 솔로', '10 00 16 0C'],
    ['프리앰프 1 게인', '10 00 15 0B', LEVELS], ['프리앰프 2 게인', '10 00 16 0B', LEVELS]]],
  ['신호 경로', [...['0E', '1B', '28'].map((a, i) => [`디바이더 ${i + 1} 채널`, '10 00 10 ' + a, [[1, 'B'], [0, 'A']]]), ['센드/리턴 1', '10 00 10 35'], ['센드/리턴 2', '10 00 10 3C']]],
  ['트리거와 속도', [['마스터 딜레이 트리거', '10 00 21 24'], ...[0, 1, 2].flatMap(n => [['피드백커 트리거', 0x2B, '01'], ['사운드 홀드 트리거', 0x39, '00'], ['S-BEND 트리거', 0x3A, '00'], ['로터리 속도', 0x35, '00', [[1, 'FAST'], [0, 'SLOW']]]]
    .map(([name, block, at, values]) => [`FX ${n + 1} ${name}`, `10 00 ${(+block + 27 * n).toString(16)} ${at}`, values]))]],
  ['기타', [['앰프 컨트롤 1', '10 00 10 66'], ['앰프 컨트롤 2', '10 00 10 67'], ['캐리오버', '10 00 11 19']]],
  // 켜면 GT가 바뀐 값을 MIDI OUT으로 알린다. 켜져 있는 동안에는 GT 어사인의 PC가 나가지 않는다(실제 기기에서 확인).
  ['스트리밍', [['스트리밍', '7F 00 00 01']]],
].flatMap(([group, items]) => /** @type {any[]} */ (items).map(([name, address, values = ON_OFF]) => ({group: String(group), name, address: address.split(' ').map(x => parseInt(x, 16)), values})));

// GT에 지금 값을 묻는 명령. 블록의 상태 요청과 버전 요청에 GT가 답하는 것은 실제 기기에서 확인했다. 트리거처럼 남는 값이 없는 것은 뺐다.
/** @type {{name: string, address: number[]}[]} */
const GT_REQUESTS = [...GT.filter(c => c.address[0] !== 0x7F && !c.name.includes('트리거')).map(c => ({name: c.name + ' 상태 요청', address: c.address})), {name: 'GT 버전 요청', address: [0x7F, 0, 0, 0]}];

const toHex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const fromHex = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const FIRMWARES = ['3.02', '3.03'];                      // 3.03은 실제 기기의 백업 전체로 저장 구조가 같은지 확인했다
const same = (a, b) => !!a && !!b && (a === b || a.length === b.length && a.every((v, i) => v === b[i]));
const keyOf = (t, i) => t + ':' + i;
const parseKey = k => k.split(':').map(Number);
const getText = (b, at) => Array.from(b.subarray(at, at + 16), c => c >= 32 && c < 127 ? String.fromCharCode(c) : ' ').join('').trimEnd();
function setText(b, at, text) {
  if (text.length > 16) throw new Error('이름은 16글자까지 입력할 수 있습니다.');
  if (!/^[ -z]*$/.test(text)) throw new Error('이름에는 영문, 숫자, 기호만 입력할 수 있습니다. MTX-5 화면에 한글 글꼴이 없습니다.');
  for (let i = 0; i < 16; i++) b[at + i] = i < text.length ? text.charCodeAt(i) : 32;
}
const bpmText = v => v === 39 ? '전체 BPM' : v === 211 ? '그대로 두기' : String(v);

// ── SysEx ──
const sysexSlot = (block, n) => block.subarray((n & 7) * 16, (n & 7) * 16 + 16);      // n은 0~79
const sysexBody = slot => Uint8Array.from(slot).filter(x => x < 0x80);                // 0x80 이상은 빈 자리
const gtSum = d => (128 - d.slice(7, -1).reduce((a, x) => a + x, 0) % 128) % 128;
// GT-1000 계열의 읽기·쓰기 명령이면 맞는 체크섬을, 아니면 null을 돌려준다.
const checksumOf = d => d.length > 12 && d[0] === 0x41 && !d[2] && !d[3] && !d[4] && d[5] === 0x4F && (d[6] === 0x11 || d[6] === 0x12) ? gtSum(d) : null;
function gtBody(address, value, device = 0x10) {
  const d = [0x41, device, 0, 0, 0, 0x4F, 0x12, ...address, value, 0];
  d[12] = gtSum(d); return Uint8Array.from(d);
}
/** 1바이트를 묻는 명령 */
function gtRequest(address, device = 0x10) {
  const d = [0x41, device, 0, 0, 0, 0x4F, 0x11, ...address, 0, 0, 0, 1, 0];
  d[15] = gtSum(d); return Uint8Array.from(d);
}
function gtInfo(d) {
  if (d.length === 16 && d[6] === 0x11 && checksumOf(d) !== null && !d[11] && !d[12] && !d[13] && d[14] === 1) {
    const q = GT_REQUESTS.find(c => c.address.every((x, i) => x === d[7 + i]));
    return q ? {valid: gtSum(d) === d[15], name: q.name} : null;
  }
  if (d.length !== 13 || d[6] !== 0x12 || checksumOf(d) === null) return null;
  const c = GT.find(c => c.address.every((x, i) => x === d[7 + i])), v = c && c.values.find(v => v[0] === d[11]);
  return c && v ? {valid: gtSum(d) === d[12], name: c.name + ' ' + v[1]} : null;
}
function parseSysex(text) {
  const h = text.replace(/0x/gi, '').replace(/[\s,]+/g, ' ').trim();
  if (!h) return new Uint8Array(0);
  const parts = h.includes(' ') ? h.split(' ') : h.match(/..?/g);
  if (parts.some(p => !/^[0-9a-f]{1,2}$/i.test(p))) throw new Error('숫자와 A~F로 된 값만 입력할 수 있습니다.');
  if (!h.includes(' ') && h.length > 2 && h.length % 2) throw new Error('글자 수가 홀수입니다. 빠진 글자가 있는지 확인하세요.');
  let d = parts.map(p => parseInt(p, 16));
  if (d[0] === 0xF0) d = d.slice(1);
  if (d[d.length - 1] === 0xF7) d = d.slice(0, -1);
  if (d.some(x => x > 0x7F)) throw new Error('F0과 F7을 뺀 값은 7F를 넘을 수 없습니다.');
  if (d.length > 16) throw new Error('F0과 F7을 빼고 16바이트까지 입력할 수 있습니다. 지금은 ' + d.length + '바이트입니다.');
  return Uint8Array.from(d);
}

// ── MIDI IN 규칙 ── 펌웨어(../mtx5_emulation/midi_in.s)와 같은 저장 형식이다. 블록마다 "MIN1", 빈 4바이트, 8바이트짜리 규칙 15개.
const SIGNAL = {PC: 1, CC: 2, NOTE_ON: 3, NOTE_OFF: 4, SYSEX: 5, SYSEX_VALUE: 6, FOLLOW: 7};
const ACTION = {ON: 1, OFF: 2, TOGGLE: 3, SEND: 4, PAGE: 8};      // SEND는 켜기, 끄기, 반전에 더한다
const ANY_CHANNEL = 16, ALL_PAGES = 8, ALL_SWITCHES = 9, MAX_RULES = 30, RULE_HEAD = [0x4D, 0x49, 0x4E, 0x31, 0, 0, 0, 0];
const RULE_FIELDS = ['signal', 'channel', 'number', 'low', 'high', 'action', 'page', 'key'];
/** @typedef {{signal: number, channel: number, number: number, low: number, high: number, action: number, page: number, key: number}} Rule */
/** @returns {Rule[]} */
function rulesIn(b) {
  if (!b || RULE_HEAD.slice(0, 4).some((x, i) => b[i] !== x)) return [];
  return Array.from({length: 15}, (_, n) => /** @type {any} */ (Object.fromEntries(RULE_FIELDS.map((f, i) => [f, b[8 + n * 8 + i]])))).filter(r => r.signal);
}
/** @param {Rule[]} rules */
function putRules(draft, rules) {
  if (rules.length > MAX_RULES) throw new Error('규칙은 ' + MAX_RULES + '개까지 추가할 수 있습니다.');
  for (const i of [0, 1]) {
    const b = draft(T.RULES, i), part = rules.slice(i * 15, i * 15 + 15);
    if (!part.length && !rulesIn(b).length) continue;      // 규칙이 없던 블록은 그대로 둔다
    b.fill(0); b.set(RULE_HEAD); part.forEach((r, n) => b.set(RULE_FIELDS.map(f => r[f]), 8 + n * 8));
  }
}

// ── 편집 중인 설정 ──
class Store {
  constructor() {
    /** @type {Map<string, Uint8Array>} 편집 중인 값 */ this.blocks = new Map();
    /** @type {Map<string, Uint8Array>} MTX-5에 있는 값 */ this.base = new Map();
    /** @type {Record<string, string>} SysEx 내용(16진수) → 이름 */ this.names = {};
    /** @type {any[]} */ this.undoList = [];
    /** @type {any[]} */ this.redoList = [];
  }
  /** @returns {Uint8Array} */
  get(t, i) { return this.blocks.get(keyOf(t, i)); }
  has(t, i = 0) { return this.blocks.has(keyOf(t, i)); }

  // fn(draft)에서 draft(t, i)로 받은 사본을 고친다. 예외가 나면 아무것도 바뀌지 않는다.
  edit(label, fn) {
    const copies = new Map(), before = this.names; let names = null;
    const draft = (t, i) => {
      const k = keyOf(t, i);
      if (!copies.has(k)) { if (!this.blocks.has(k)) throw new Error('아직 불러오지 않은 항목입니다.'); copies.set(k, this.blocks.get(k).slice()); }
      return copies.get(k);
    };
    draft.names = () => names || (names = {...before});
    const result = fn(draft);
    const changes = [...copies].filter(([k, v]) => !same(v, this.blocks.get(k))).map(([k, v]) => [k, this.blocks.get(k), v]);
    if (names && JSON.stringify(names) === JSON.stringify(before)) names = null;
    if (changes.length || names) { this.push({label, changes, names: names && [before, names]}); }
    return result;
  }
  push(step) { this.apply(step, 2, 1); this.undoList.push(step); if (this.undoList.length > 300) this.undoList.shift(); this.redoList = []; }
  // 글자를 한 자씩 넣을 때처럼 이어진 두 기록을 하나로 합친다.
  mergeLast() {
    const b = this.undoList.pop(), a = this.undoList.pop(), was = new Map(a.changes.map(c => [c[0], c[1]]));
    const changes = [...a.changes.filter(c => !b.changes.some(d => d[0] === c[0])), ...b.changes.map(c => [c[0], was.has(c[0]) ? was.get(c[0]) : c[1], c[2]])];
    const names = a.names || b.names ? [(a.names || b.names)[0], (b.names || a.names)[1]] : null;
    this.undoList.push({label: b.label, changes, names});
  }
  apply(step, at, nameAt) {
    for (const c of step.changes) if (c[at]) this.blocks.set(c[0], c[at]); else this.blocks.delete(c[0]);
    if (step.names) this.names = step.names[nameAt];
  }
  undo() { const s = this.undoList.pop(); if (s) { this.apply(s, 1, 0); this.redoList.push(s); } return s; }
  redo() { const s = this.redoList.pop(); if (s) { this.apply(s, 2, 1); this.undoList.push(s); } return s; }

  // 기기에서 읽은 값을 받는다. keepEdits면 고친 블록은 남긴다.
  loaded(fresh, keepEdits) {
    let replaced = false;
    for (const [k, v] of fresh) {
      const edited = this.blocks.has(k) && !same(this.blocks.get(k), this.base.get(k));
      this.base.set(k, v);
      if (keepEdits && edited) continue;
      if (this.blocks.has(k) && !same(this.blocks.get(k), v)) replaced = true;
      this.blocks.set(k, v);
    }
    if (replaced) { this.undoList = []; this.redoList = []; }      // 이전 기록은 다른 값을 기준으로 한다
  }
  // 편집 중인 값은 그대로 두고, 비교할 기준만 다른 기기의 값으로 바꾼다. 전체 설정에서 에디터가 다루지 않는 바이트(페달 보정 등)는 그 기기의 값을 쓴다.
  adopt(fresh) {
    const editable = new Set(GLOBAL.flatMap(g => [g.at, g.high])); let changed = false;
    this.base.clear();
    for (const [k, v] of fresh) {
      const [t] = parseKey(k), mine = this.blocks.get(k); this.base.set(k, v);
      const next = !mine || (t === T.RULES && !rulesIn(mine).length && !rulesIn(v).length) ? v : t === T.GLOBAL ? v.map((x, i) => editable.has(i) ? mine[i] : x) : mine;
      if (!same(next, mine)) { this.blocks.set(k, next); changed = true; }
    }
    if (changed) { this.undoList = []; this.redoList = []; }
  }
  reset() { this.blocks.clear(); this.base.clear(); this.undoList = []; this.redoList = []; }
  // 업로드 직전에 읽은 값을 기준으로 삼는다. 전체 설정은 내가 고친 바이트만 남긴다.
  // 기기가 스스로 바꾸는 값(페달 보정 등)을 되돌리지 않기 위해서다.
  rebase(fresh) {
    const moved = [];
    for (const [k, v] of fresh) {
      const old = this.base.get(k), mine = this.blocks.get(k);
      if (old && !same(old, v)) {
        moved.push(k);
        if (parseKey(k)[0] === T.GLOBAL) this.blocks.set(k, mine.map((x, i) => x === old[i] ? v[i] : x));
      }
      this.base.set(k, v);
    }
    if (moved.length) { this.undoList = []; this.redoList = []; }
    return moved;
  }
  changedKeys() {
    const out = [];
    for (const [k, v] of this.blocks) if (!same(v, this.base.get(k))) out.push(k);
    const rank = k => { const [t, i] = parseKey(k); return WRITE_ORDER.indexOf(t) * 1000 + i; };
    return out.sort((a, b) => rank(a) - rank(b));
  }

  // ── 파일 ──
  toFile(which = this.blocks) {
    const blocks = {};
    for (const [k, v] of which) { const [t, i] = parseKey(k); (blocks[t] = blocks[t] || {})[i] = toHex(v); }
    return {format: 'mtx5-editor', version: 1, createdAt: new Date().toISOString(), firmware: '3.02', blocks, names: this.names};
  }
  openFile(json) {
    const {blocks, names} = readFile(json), changes = [];
    for (const [k, v] of blocks) if (!same(v, this.blocks.get(k))) changes.push([k, this.blocks.get(k), v]);
    const merged = {...this.names, ...names};
    if (changes.length || Object.keys(names).length) this.push({label: '파일 열기', changes, names: [this.names, merged]});
    return changes.length;
  }

  // ── 이름과 번호 ──
  sysex(n) { const b = this.get(T.SYSEX, n >> 3); return b ? sysexBody(sysexSlot(b, n)) : new Uint8Array(0); }
  sysexName(n) { const d = this.sysex(n); if (!d.length) return ''; const g = gtInfo(d); return this.names[toHex(d)] || (g ? g.name : ''); }
  sysexLabel(v) {                                     // v는 메시지에 저장되는 1~80, 0은 없음
    if (!v) return '없음'; if (v > 80) return '알 수 없는 번호 ' + v;
    return v + ' ' + (this.sysexName(v - 1) || (this.sysex(v - 1).length ? '이름 없음' : '비어 있음'));
  }
  deviceName(n) { const b = this.get(T.DEVNAME, n >> 3); return (b && getText(b, (n & 7) * 16)) || 'Device.' + String(n + 1).padStart(2, '0'); }
  pcOffset(n) { const b = this.get(T.DEVSET, 0); return b ? (b[n * 8 + 2] ? 1 : 0) : 1; }
  switchName(page, k) { const b = this.get(T.SWITCH, page * 9 + k); return b ? getText(b, 112) : ''; }
  pageName(p) { const b = this.get(T.PAGES, 0); return b ? getText(b, p * 16) : ''; }
  presetName(n) { const b = this.get(T.PRESET, n); return b ? getText(b, 78) : ''; }
  songName(n) { const b = this.get(T.SONG, n); return b ? getText(b, 18) : ''; }

  // 메시지 한 줄의 설명. onOnly면 ON 값만 적는다.
  message(m, onOnly) {
    const type = m[0] >> 4, dev = m[0] & 15, preset = m.length === 3, show = f => preset ? f(m[1]) : onOnly ? f(m[2]) : f(m[2]) + ' / ' + f(m[3]);
    const value = v => v === NONE ? '안 보냄' : String(v), where = ' (' + this.deviceName(dev) + ')';
    if (type === 0) return '';
    if (type === 1) return 'PC ' + show(v => PC_SPECIAL[v] || String(v + this.pcOffset(dev))) + where;
    if (type === 2) return 'CC ' + m[1] + ' = ' + (preset ? value(m[2]) : show(value)) + where;
    if (type === 3 || type === 4) return MSG[type] + ' ' + m[1] + ' = ' + (preset ? value(m[2]) : show(value)) + where;
    if (type === 5) return 'SysRT ' + show(v => SYSRT[v] || String(v)) + ' (' + (PORTS[dev] || dev) + ')';
    if (type === 6) return 'SysEx ' + show(v => this.sysexLabel(v));
    if (type === 7) return '딜레이 ' + show(v => v + 'ms');
    return '알 수 없는 메시지';
  }
  /** @returns {Rule[]} */
  rules() { return [0, 1].flatMap(i => rulesIn(this.get(T.RULES, i))); }
  switchLabel(page, k) { return (page + 1) + '페이지 ' + (k + 1) + '번' + (this.switchName(page, k) ? ' ' + this.switchName(page, k) : ''); }
  signalText(r) {
    const range = r.low === r.high ? String(r.low) : r.low + '~' + r.high, where = r.channel > 15 ? '' : ', 채널 ' + (r.channel + 1);
    if (r.signal === SIGNAL.PC) return 'PC ' + (r.low === r.high ? r.low + 1 : (r.low + 1) + '~' + (r.high + 1)) + where;
    if (r.signal === SIGNAL.CC) return 'CC ' + r.number + ' = ' + range + where;
    if (r.signal === SIGNAL.NOTE_ON || r.signal === SIGNAL.NOTE_OFF) return MSG[r.signal] + ' ' + r.number + where;
    if (r.signal === SIGNAL.SYSEX) return 'SysEx ' + this.sysexLabel(r.number) + ' 전체 일치';
    if (r.signal === SIGNAL.SYSEX_VALUE) return 'SysEx ' + this.sysexLabel(r.number) + ' 앞부분 일치, 값 ' + range;
    return '스위치 ON/OFF 알림';
  }
  actionText(r) {
    if (r.signal === SIGNAL.FOLLOW) return (r.page === ALL_PAGES ? '모든 스위치' : r.key === ALL_SWITCHES ? (r.page + 1) + '페이지 모든 스위치' : this.switchLabel(r.page, r.key)) + ' LED 받은 대로';
    if (r.action === ACTION.PAGE) return (r.page + 1) + '페이지로 이동';
    return this.switchLabel(r.page, r.key) + ' LED ' + (['', '켜기', '끄기', '반전'][r.action & 3] || '알 수 없음') + (r.action & ACTION.SEND ? ', 스위치 메시지 전송' : '');
  }
  // SysEx 번호를 쓰는 스위치, 프리셋, MIDI IN 규칙
  sysexUses(n) {
    const out = this.rules().flatMap((r, i) => (r.signal === SIGNAL.SYSEX || r.signal === SIGNAL.SYSEX_VALUE) && r.number === n + 1 ? ['MIDI IN 규칙 ' + (i + 1)] : []);
    for (let i = 0; i < 72; i++) {
      const b = this.get(T.SWITCH, i); if (!b) continue;
      for (const side of [0, 56]) for (let m = 0; m < 12; m++) {
        const o = side + 8 + m * 4;
        if (b[side] && b[o] >> 4 === 6 && (b[o + 2] === n + 1 || b[o + 3] === n + 1)) { out.push((i / 9 | 0) + 1 + '페이지 ' + (i % 9 + 1) + '번 ' + getText(b, 112)); m = 12; }
      }
    }
    for (let i = 0; i < 871; i++) { const b = this.get(T.PRESET, i); if (b) for (let o = 16; o < 64; o += 3) if (b[o] >> 4 === 6 && b[o + 1] === n + 1) { out.push(blockTitle(T.PRESET, i)); break; } }
    return [...new Set(out)];
  }
  // GT-1000 계열 명령이 이미 있으면 그 번호를, 없으면 빈 칸에 넣고 번호(1~80)를 돌려준다. value가 null이면 값을 묻는 명령이다.
  ensureGt(draft, address, value) {
    let free = -1, device = 0x10;
    const all = Array.from({length: 80}, (_, n) => sysexBody(sysexSlot(draft(T.SYSEX, n >> 3), n)));
    for (const d of all) if (gtInfo(d)) { device = d[1]; break; }
    const body = value === null ? gtRequest(address, device) : gtBody(address, value, device);
    for (let n = 0; n < 80; n++) { if (same(all[n], body)) return n + 1; if (free < 0 && !all[n].length) free = n; }
    if (free < 0) throw new Error('SysEx 80칸이 모두 사용 중입니다. 사용하지 않는 SysEx를 삭제하세요.');
    const slot = sysexSlot(draft(T.SYSEX, free >> 3), free); slot.fill(NONE); slot.set(body);
    return free + 1;
  }

  // ── 바뀐 내용 ──
  changes() {
    const old = Object.create(this); old.get = (t, i) => this.base.get(keyOf(t, i)) || this.get(t, i);      // 바꾸기 전 값의 이름은 바꾸기 전 SysEx에서 찾는다
    return this.changedKeys().map(k => {
      const [t, i] = parseKey(k), now = this.blocks.get(k), was = this.base.get(k);
      if (!was) return {key: k, title: blockTitle(t, i), lines: [{label: '', from: '', to: '업로드할 때 MTX-5의 값과 비교합니다.'}]};
      const a = this.fields(t, i, was), b = this.fields(t, i, now), before = old.fields(t, i, was), lines = [];
      for (const label of new Set([...a.keys(), ...b.keys()])) { const x = a.get(label) || '없음', y = b.get(label) || '없음'; if (x !== y) lines.push({label, from: before.get(label) || '없음', to: y}); }
      if (!lines.length) lines.push({label: '그 밖의 값', from: '', to: '수정됨'});
      return {key: k, title: blockTitle(t, i, now), lines};
    });
  }
  fields(t, i, b) {
    const f = new Map();
    if (t === T.SWITCH) {
      f.set('이름', getText(b, 112));
      for (const [side, tag] of [[0, '밟았을 때'], [56, '길게 밟았을 때']]) {
        const type = b[side], h = b[side + 1];
        f.set(tag + ' 기능', (SWITCH_TYPES[type] || '알 수 없음 ' + type) + (type === 1 ? ' (' + (h + 1) + '번)' : type === 5 ? ' (' + (h + 1) + '페이지)' : ''));
        f.set(tag + ' LED 색', LED[b[side + 3]] || String(b[side + 3]));
        if (type === 2) {
          f.set(tag + ' 밟는 방식', h & 1 ? '모멘터리' : '토글'); f.set(tag + ' 프리셋이 변경되면', ['프리셋에 저장된 상태로', '끄기', '그대로 두기'][h >> 1 & 3] || '알 수 없음');
          f.set(tag + ' 그룹', h >> 5 & 3 ? String(h >> 5 & 3) : '없음');
        }
        for (let d = 0; d < 4; d++) { const v = b[side + 4 + d]; f.set(tag + ' 화면 표시 위치 ' + (d + 1), v & 127 ? (v & 127) + '번 위치' + (v & 128 ? ', 꺼졌을 때 표시' : '') : ''); }
        for (let m = 0; m < 12; m++) f.set(tag + ' 메시지 ' + (m + 1), this.message(b.subarray(side + 8 + m * 4, side + 12 + m * 4), type !== 2));
      }
    } else if (t === T.RULES) rulesIn(b).forEach((r, n) => f.set('규칙 ' + (i * 15 + n + 1), this.signalText(r) + ' 받으면 ' + this.actionText(r)));
    else if (t === T.PAGES) for (let p = 0; p < 8; p++) f.set(p + 1 + '페이지', getText(b, p * 16));
    else if (t === T.SYSEX) for (let n = 0; n < 8; n++) { const d = sysexBody(sysexSlot(b, n)), g = gtInfo(d); f.set('SysEx ' + (i * 8 + n + 1), d.length ? (this.names[toHex(d)] || (g ? g.name : '')) + ' [' + spaced(d) + ']' : ''); }
    else if (t === T.DEVNAME) for (let n = 0; n < 8; n++) f.set('MIDI 기기 ' + (i * 8 + n + 1), getText(b, n * 16));
    else if (t === T.DEVSET) for (let n = 0; n < 16; n++) {
      const d = b.subarray(n * 8, n * 8 + 8), tag = this.deviceName(n) + ' ';
      f.set(tag + '단자', PORTS[d[0]] || String(d[0])); f.set(tag + '채널', d[1] > 15 ? '없음' : String(d[1] + 1)); f.set(tag + 'PC 시작 번호', d[2] ? '1부터' : '0부터'); f.set(tag + '마지막 PC', String(d[3] + 1));
    } else if (t === T.GLOBAL) for (const g of GLOBAL) f.set(g.ko, globalText(this, g, b));
    else if (t === T.PRESET) {
      f.set('이름', getText(b, 78)); f.set('BPM', bpmText(b[76]));
      for (let m = 0; m < 16; m++) f.set('메시지 ' + (m + 1), this.message(b.subarray(16 + m * 3, 19 + m * 3)));
      for (const p of [0, 1]) { const x = b.subarray(64 + p * 6, 70 + p * 6), v = n => n === NONE ? '안 보냄' : n; f.set('페달 ' + (p + 1), x[0] ? this.deviceName(x[1]) + ', CC ' + v(x[2]) + ', 최솟값 ' + x[4] + ', 최댓값 ' + x[3] + ', 처음 보낼 값 ' + v(x[5]) : '전체 설정대로'); }
      for (let p = 0; p < 8; p++) f.set(p + 1 + '페이지에서 켤 스위치', [0, 1, 2, 3, 4].filter(k => b[p * 2] >> k & 1).map(k => k + 1 + '번').join(', '));
    } else if (t === T.SONG) {
      f.set('이름', getText(b, 18));
      for (let n = 0; n < 6; n++) f.set('P' + (n + 1), presetTitle(b[n * 3] << 8 | b[n * 3 + 1]) + ', BPM ' + bpmText(b[n * 3 + 2]));
    } else if (t === T.SET) { f.set('이름', getText(b, 112)); for (let n = 0; n < 56; n++) f.set(n + 1 + '번째', 'S' + String((b[n * 2] << 8 | b[n * 2 + 1]) + 1).padStart(3, '0')); }
    return f;
  }
}
const spaced = d => toHex(d).toUpperCase().replace(/..(?=.)/g, '$& ');
const presetTitle = i => i === 870 ? '글로벌' : 'P' + String(i + 1).padStart(3, '0');
function blockTitle(t, i, b) {
  if (t === T.SWITCH) return (i / 9 | 0) + 1 + '페이지 ' + (i % 9 + 1) + '번 스위치' + (b ? ' ' + getText(b, 112) : '');
  if (t === T.PRESET) return i === 870 ? '글로벌 프리셋' : '프리셋 ' + presetTitle(i); if (t === T.SONG) return '송 S' + String(i + 1).padStart(3, '0'); if (t === T.SET) return '셋리스트 ' + (i + 1);
  if (t === T.SYSEX) return 'SysEx ' + (i * 8 + 1) + '~' + (i * 8 + 8);
  if (t === T.RULES) return 'MIDI IN 규칙 ' + (i * 15 + 1) + '~' + (i * 15 + 15);
  return TYPES[t].name;
}

// 두 페이지의 스위치 9개와 이름을 통째로 서로 바꾼다. '정한 페이지로 이동' 가는 스위치와, 불러온 프리셋에 저장된 페이지별 스위치 상태도 내용을 따라간다.
function swapPages(store, draft, a, b) {
  const swap = (x, i, y, j, n) => { const keep = x.slice(i, i + n); x.set(y.slice(j, j + n), i); y.set(keep, j); };
  for (let k = 0; k < 9; k++) swap(draft(T.SWITCH, a * 9 + k), 0, draft(T.SWITCH, b * 9 + k), 0, 128);
  swap(draft(T.PAGES, 0), a * 16, draft(T.PAGES, 0), b * 16, 16);
  for (let i = 0; i < 72; i++) { const s = draft(T.SWITCH, i); for (const side of [0, 56]) if (s[side] === 5) s[side + 1] = s[side + 1] === a ? b : s[side + 1] === b ? a : s[side + 1]; }
  if (store.rules().length) putRules(draft, store.rules().map(r => ({...r, page: r.page === a ? b : r.page === b ? a : r.page})));
  for (let i = 0; i < 871; i++) if (store.has(T.PRESET, i)) swap(draft(T.PRESET, i), a * 2, draft(T.PRESET, i), b * 2, 2);
}

// 두 스위치를 통째로 서로 바꾼다. 번호는 페이지 × 9 + 스위치이다. MIDI IN 규칙도 내용을 따라간다.
function swapSwitches(store, draft, a, b) {
  const x = draft(T.SWITCH, a), y = draft(T.SWITCH, b), keep = x.slice(); x.set(y); y.set(keep);
  if (store.rules().length) putRules(draft, store.rules().map(r => {
    const at = r.page * 9 + r.key, to = at === a ? b : b === at ? a : at;
    return r.action === ACTION.PAGE || r.page === ALL_PAGES || r.key === ALL_SWITCHES ? r : {...r, page: to / 9 | 0, key: to % 9};
  }));
}

// SysEx 두 칸의 내용을 서로 바꾼다(0~79). 스위치, 프리셋, MIDI IN 규칙에 저장된 번호도 따라가므로 보내는 내용은 그대로이다.
function swapSysex(store, draft, a, b) {
  const x = sysexSlot(draft(T.SYSEX, a >> 3), a), y = sysexSlot(draft(T.SYSEX, b >> 3), b), keep = x.slice(); x.set(y); y.set(keep);
  const moved = v => v === a + 1 ? b + 1 : v === b + 1 ? a + 1 : v;
  for (let i = 0; i < 72; i++) { const s = draft(T.SWITCH, i); for (const side of [8, 64]) for (let o = side; o < side + 48; o += 4) if (s[o] >> 4 === 6) { s[o + 2] = moved(s[o + 2]); s[o + 3] = moved(s[o + 3]); } }
  for (let i = 0; i < 871; i++) if (store.has(T.PRESET, i)) { const p = draft(T.PRESET, i); for (let o = 16; o < 64; o += 3) if (p[o] >> 4 === 6) p[o + 1] = moved(p[o + 1]); }
  if (store.rules().length) putRules(draft, [0, 1].flatMap(i => rulesIn(draft(T.RULES, i))).map(r => r.signal === SIGNAL.SYSEX || r.signal === SIGNAL.SYSEX_VALUE ? {...r, number: moved(r.number)} : r));
}

function readFile(json) {
  const bad = new Error('MTX-5 에디터나 백업 페이지에서 저장한 파일이 아닙니다.');
  if (!json || !['mtx5-editor', 'mtx5-backup'].includes(json.format) || json.version !== 1 || typeof json.blocks !== 'object' || !json.blocks) throw bad;
  if (!FIRMWARES.includes(json.firmware)) throw new Error('파일의 펌웨어가 ' + json.firmware + '입니다. 이 에디터는 ' + FIRMWARES.join('와 ') + ' 파일만 열 수 있습니다.');
  const blocks = new Map(), names = {};
  TYPES.forEach((type, t) => {                        // 일련번호(종류 9)는 읽지 않는다
    for (const [i, h] of Object.entries(json.blocks[t] || {})) {
      if (!/^\d+$/.test(i) || +i >= type.n || typeof h !== 'string' || h.length !== type.size * 2 || /[^0-9a-f]/i.test(h)) throw new Error('파일에 잘못된 값이 있어 열지 않았습니다 (' + type.name + ' ' + i + ').');
      blocks.set(keyOf(t, +i), fromHex(h));
    }
  });
  if (!blocks.size) throw bad;
  for (const [k, v] of Object.entries(json.names || {})) if (/^([0-7][0-9a-f]){1,16}$/.test(k) && typeof v === 'string') names[k] = v.slice(0, 40);
  return {blocks, names};
}

// ── 전체 설정 항목 ── ko: 화면에 쓰는 이름, label: MTX-5 메뉴의 이름, at: 바이트 위치, opts: 선택지, min~max: 숫자, add: 화면에 보일 때 더하는 값
/** @type {any[]} */
const GLOBAL = [
  {group: 'MIDI 입출력', ko: '받는 단자', label: 'In Port', at: 0, opts: ['MIDI In', 'USB']},
  {group: 'MIDI 입출력', ko: '받는 채널', label: 'In Channel', at: 1, channel: true, help: '이 채널로 PC가 들어오면 프리셋을 호출합니다.'},
  {group: 'MIDI 입출력', ko: 'MIDI OUT 방식', label: 'Out/Thru', at: 2, opts: ['Out', 'Thru'], help: 'Thru는 받은 MIDI도 내보냅니다. SysEx를 보내는 중에 다른 신호가 들어오면 SysEx가 올바르게 전달되지 않을 수 있습니다.'},
  {group: 'MIDI 입출력', ko: '같은 PC가 이어질 때', label: 'Duplicated PC', at: 3, opts: ['Send', 'Skip']},
  {group: '클록과 템포', ko: '클록 보내기', label: 'Time Clock Send', at: 4, opts: ['Disabled', 'MIDI Out', 'USB']},
  {group: '클록과 템포', ko: '클록 받기', label: 'Time Clock Receive', at: 5, opts: ['Disabled', 'Enabled']},
  {group: '클록과 템포', ko: '템포를 보낼 MIDI 기기', label: 'Tempo CC Device', at: 6, device: true},
  {group: '클록과 템포', ko: '템포 CC 번호', label: 'Tempo CC#', at: 7, min: 0, max: 127, none: true},
  {group: '클록과 템포', ko: '템포 CC 켤 때 값', label: 'Tempo CC On.Value', at: 8, min: 0, max: 127, none: true},
  {group: '클록과 템포', ko: '템포 CC 끌 때 값', label: 'Tempo CC Off.Value', at: 9, min: 0, max: 127, none: true},
  ...[1, 2].flatMap(n => [
    {group: '외부 페달', ko: '페달 ' + n + ' 종류', label: 'XPDL.' + n + ' Source', at: 7 + n * 3, opts: ['Expression', 'Switches-NO', 'Switches-NC', 'Disabled']},
    {group: '외부 페달', ko: '페달 ' + n + ' 보낼 MIDI 기기', label: 'XPDL.' + n + ' Device', at: 8 + n * 3, device: true, when: b => b[7 + n * 3] === 0},
    {group: '외부 페달', ko: '페달 ' + n + ' CC 번호', label: 'XPDL.' + n + ' CC#', at: 9 + n * 3, min: 0, max: 127, none: true, when: b => b[7 + n * 3] === 0}]),
  {group: '외부 페달', ko: '페달 전송 간격', label: 'XPDL Rate', at: 16, min: 0, max: 99, unit: 'ms', help: '페달 보정은 MTX-5의 설정 메뉴에서 하세요.'},
  {group: '페이지와 뱅크', ko: 'Page+/-로 이동하는 페이지 수', label: 'Max.Page Scrl', at: 45, min: 1, max: 8, add: 1},
  {group: '페이지와 뱅크', ko: '사용 페이지 수', label: 'Max.Page Exct', at: 46, min: 1, max: 8, add: 1, help: '이 수를 넘는 페이지는 MTX-5에서 열리지 않습니다.'},
  {group: '페이지와 뱅크', ko: '동작 방식', label: 'Op.Mode', at: 40, opts: ['Preset', ...Array.from({length: 64}, (_, i) => 'Setlist.' + String(i + 1).padStart(2, '0'))]},
  {group: '페이지와 뱅크', ko: '뱅크당 프리셋 수', label: 'Pst/BankSong', at: 43, opts: {3: '3', 4: '4', 5: '5', 6: '6'}},
  {group: '페이지와 뱅크', ko: '뱅크 수', label: 'Max.Bank', at: 44, high: 39, min: 1, max: b => Math.floor(870 / (b[43] || 3)), add: 1},
  {group: '페이지와 뱅크', ko: '켜진 프리셋을 다시 밟았을 때', label: 'Pst 2nd Press', at: 41, opts: ['None', 'Glb.Pst']},
  {group: '페이지와 뱅크', ko: '함께 밟아 뱅크 변경', label: 'Sw1-2-3 Bank', at: 42, opts: ['None', 'Page.1', 'All.Page'], help: '1번과 2번, 2번과 3번을 함께 밟아 뱅크를 변경할 페이지입니다.'},
  {group: '화면과 밟는 시간', ko: '화면에 스위치 이름 표시', label: 'Sw Display', at: 48, opts: ['Disabled', 'Enabled']},
  {group: '화면과 밟는 시간', ko: '화면에 페이지 표시', label: 'Page Display', at: 47, opts: ['Disabled', 'Enabled']},
  {group: '화면과 밟는 시간', ko: '화면 밝기', label: 'LCD Bright', at: 49, min: 0, max: 9},
  {group: '화면과 밟는 시간', ko: '길게 밟는 시간', label: 'Hold Sw Time', at: 50, opts: Array.from({length: 21}, (_, i) => 1000 + i * 100 + 'ms')},
  {group: '화면과 밟는 시간', ko: '길게 밟아 계속 넘기기', label: 'Hold Sw Scrl', at: 51, opts: ['Enabled', 'Disabled']}];
const globalValue = (g, b) => (g.high === undefined ? b[g.at] : b[g.high] << 8 | b[g.at]);
const OPTION_KO = { Disabled: '끔', Enabled: '켬', None: '안 함', Send: '다시 보내기', Skip: '한 번만 보내기', 'MIDI In': 'MIDI IN', 'MIDI Out': 'MIDI OUT', 'Glb.Pst': '글로벌 프리셋 호출', 'Page.1': '1페이지만', 'All.Page': '모든 페이지', Expression: '익스프레션 페달', 'Switches-NO': '풋스위치 (NO)', 'Switches-NC': '풋스위치 (NC)', Preset: '프리셋' };
const optionText = text => OPTION_KO[text] ?? text.replace('Setlist.', '셋리스트 ');
function globalText(store, g, b) {
  const v = globalValue(g, b);
  if (g.when && !g.when(b)) return '';
  if (g.channel) return v > 15 ? '없음' : String(v + 1);
  if (g.device) return store.deviceName(v & 15);
  if (g.opts) return g.opts[v] ? optionText(g.opts[v]) : '알 수 없음 ' + v;
  return g.none && v === NONE ? '안 보냄' : v + (g.add || 0) + (g.unit || '');
}

// ── USB 전송 ── port.send(Uint8Array 64)로 보내고, 받은 패킷은 link.receive()로 넣는다.
class Link {
  constructor(port, timeout = 2000) { this.port = port; this.timeout = timeout; this.waiting = null; this.midWrite = this.rules = this.log = this.stray = false; }
  receive(packet) { if (!this.waiting) { this.stray = true; return; } const w = this.waiting; this.waiting = null; clearTimeout(w.timer); w.resolve(packet); }
  fail(message, silent = false) { if (!this.waiting) return; const w = this.waiting; this.waiting = null; clearTimeout(w.timer); w.reject(Object.assign(new Error(message), {silent})); }

  ask(bytes) {
    const packet = new Uint8Array(64); packet.set(bytes);
    const reply = new Promise((resolve, reject) => { this.waiting = {resolve, reject, timer: setTimeout(() => this.fail('MTX-5가 응답하지 않습니다. MTX-5가 설정 메뉴에 있거나 기존 에디터가 켜져 있는지 확인하세요.', true), this.timeout)}; });
    reply.catch(() => {});
    Promise.resolve().then(() => this.port.send(packet)).catch(() => this.fail('MTX-5로 명령을 보내지 못했습니다. USB 연결을 확인하세요.'));
    return reply;
  }
  async expect(bytes, head) {
    const r = await this.ask(bytes);
    if (r[0] !== head || r[1] !== 0x06 || r[2] !== 0xF7) throw new Error('예상과 다른 응답을 받아 중단했습니다.');
    if (head === 0xF3) await pause(5);               // 쓰기 응답 직후의 명령은 펌웨어가 놓칠 수 있다
  }
  async identify() {
    const r = await this.ask([0xF1, 0x00, 0xF7]);
    if (r[0] !== 0xF0 || r[1] !== 0x0C || r[2] !== 0x01) throw new Error('MTX-5가 평소 화면이 아닙니다. 전원을 껐다 켠 뒤 다시 시도하세요.');
    const firmware = r[7] + '.' + String(r[8]).padStart(2, '0');
    if (!FIRMWARES.includes(firmware)) throw new Error('펌웨어가 ' + firmware + '입니다. 이 에디터는 ' + FIRMWARES.join('와 ') + '에서만 확인했기 때문에 작업을 중단했습니다.');
    this.rules = r[12] === 0xF7 && r[13] >= 1;      // F7 다음 바이트: 원본 0, MIDI IN 규칙 기능 1, 받은 MIDI 읽기까지 있으면 2
    this.log = this.rules && r[13] >= 2;
    return toHex(r.slice(3, 7));
  }
  // 램 50바이트를 읽는다. 세션을 열지 않아 풋스위치와 화면이 멈추지 않는다.
  async peek(address) {
    const r = await this.ask([0xF1, 0x00, 0xF7, 0, address & 255, address >> 8]);
    if (r[0] !== 0xF0 || r[1] !== 0x0C || r[2] !== 1 || r[12] !== 0xF7 || r[13] < 2) throw new Error(OTHER_PROGRAM);
    return r.slice(14);
  }
  check(t, i) {
    if (!TYPES[t] || !Number.isInteger(i) || i < 0 || i >= TYPES[t].n) throw new Error('다룰 수 없는 위치라서 보내지 않았습니다.');
    if (t === T.RULES && !this.rules) throw new Error('이 MTX-5의 펌웨어에는 MIDI IN 규칙 기능이 없습니다.');
    return wire(t, i);
  }

  async read(t, i) {
    const [type, at] = this.check(t, i), {size} = TYPES[t], all = new Uint8Array(128), first = await this.ask([0xF2, 0x0C, type, at >> 8, at & 255, 0xF7]);
    if (first.length !== 64) throw new Error('예상과 다른 크기의 응답을 받았습니다.');
    all.set(first);
    if (size > 64) { const second = await this.ask([0xF2, 0x06, 0xF7]); if (second.length !== 64) throw new Error('예상과 다른 크기의 응답을 받았습니다.'); all.set(second, 64); }
    return all.slice(0, size);
  }
  // 쓰기 명령 뒤의 패킷은 무엇이든 설정값으로 저장된다. 그래서 중간에 실패하면 midWrite를 켜 둔 채 멈추고 아무것도 더 보내지 않는다.
  async write(t, i, data) {
    const [type, at] = this.check(t, i);
    if (data.length !== TYPES[t].size) throw new Error('크기가 맞지 않아 보내지 않았습니다.');
    for (let attempt = 0; attempt < 2; attempt++) {
      this.midWrite = true;
      await this.expect([0xF3, 0x0C, type, at >> 8, at & 255, 0xF7], 0xF3);
      await this.expect(data.subarray(0, 64), 0xF3);
      if (data.length > 64) await this.expect(data.subarray(64), 0xF3);
      this.midWrite = false;
      if (same(await this.read(t, i), data)) return;
    }
    throw new Error('저장한 값을 다시 읽은 결과 보낸 값과 다릅니다 (' + blockTitle(t, i) + '). USB 케이블을 교체한 뒤 다시 시도하세요.');
  }
  async session(work) {
    let started = false;
    try { started = true; await this.expect([0xF1, 0x0A, 0xF7], 0xF0); return await work(); }
    finally {
      if (started && !this.midWrite) {
        try { await this.expect([0xF1, 0x0B, 0xF7], 0xF0); }
        catch (e) { await pause(Math.min(500, this.timeout)); try { await this.expect([0xF1, 0x0B, 0xF7], 0xF0); } catch (e2) { this.stuck = true; } }
      }
    }
  }
  // 저장된 설정을 다시 읽게 한다. 응답이 없는 명령이라 기다렸다가 기기 확인으로 살아 있는지 본다.
  async reload(wait = 1500) { const p = new Uint8Array(64); p.set([0xF1, 0x7F, 0xF7]); await this.port.send(p); await pause(wait); return this.identify(); }
}
const pause = ms => new Promise(r => setTimeout(r, ms));

// ── 받은 MIDI ── 펌웨어(../mtx5_emulation/midi_in.s)는 받은 메시지를 램의 128칸에 차례로 넣는다. 읽기만 한다.
const OTHER_PROGRAM = '다른 프로그램도 MTX-5를 사용하고 있어 중단했습니다. 기존 에디터를 종료한 뒤 다시 연결하세요.';
const BUSY = 0x4DD6, LOG_STATE = 0x5400, LOG = 0x5800, SLOTS = 128, SLOT = 32;
/** 한 칸의 메시지. 30바이트가 넘는 SysEx는 앞부분만 있고 F7로 끝나지 않는다. 메시지의 끝이 d 안에 없으면 null이다. */
function slotMessage(d) {
  if (d[0] & 0x80) { const n = (d[0] & 0xF0) === 0xC0 ? 2 : 3; return d.length < n ? null : Array.from(d.slice(0, n)); }
  const end = d.findIndex(v => v & 0x80);
  return end < 0 ? null : [0xF0, ...d.slice(0, d[end] === 0xF7 ? end + 1 : end)];
}
/** running()이 참인 동안 새로 받은 메시지를 add로 넘긴다. missed는 그 앞에 읽지 못한 메시지가 있을 수 있다는 뜻이다.
 * @param {Link} link @param {{running: () => boolean, ready: () => void, add: (messages: number[][], missed: boolean) => void, listen?: number}} on */
async function watchMidi(link, {running, ready, add, listen = 1500}) {
  await link.identify();
  if (!link.log) throw new Error('이 MTX-5에 설치된 펌웨어로는 받은 MIDI를 확인할 수 없습니다. MTX5_v302_midi_in.mlf 펌웨어를 설치하세요.');
  link.timeout = Math.min(500, link.timeout);
  // 응답에는 어느 명령의 것인지 표시가 없다. 묻지 않은 응답이 오면 다른 프로그램의 것이므로 멈춘다.
  const peek = async address => {
    for (let n = 0; ; n++) {
      if (link.stray) throw new Error(OTHER_PROGRAM);
      try { return await link.peek(address); }
      catch (e) { if (!e.silent || n === 4 || !running()) throw e; await pause(100); link.stray = false; }
    }
  };
  const once = async () => { const r = await peek(LOG_STATE); return {head: r[2] | r[3] << 8, on: r[10] | r[11] << 8}; };
  const state = async () => {                         // 두 번 읽어 이어지는 값일 때만 믿는다
    for (let n = 0, a = await once(); n < 20; n++) {
      const b = await once();
      if (a.head < SLOTS && b.head < SLOTS && a.on === b.on && (b.head - a.head & SLOTS - 1) < 16) return b;
      a = b;
    }
    throw new Error(OTHER_PROGRAM);
  };
  await pause(listen);                                // 다른 프로그램이 쓰고 있는지 먼저 듣는다
  const first = await state();
  if (!first.on) throw new Error('MTX-5에 MIDI IN 규칙이 없어 받은 MIDI를 확인할 수 없습니다. 에디터의 MIDI IN 탭에서 규칙을 추가하고 업로드하세요.');
  if (running()) ready();
  for (let next = first.head; running(); await pause(5)) {
    if ((await peek(BUSY))[0]) throw new Error(OTHER_PROGRAM); // 다른 프로그램이 설정을 쓰는 중에 명령을 보내면 설정값으로 저장된다
    const {head} = await state(), found = [];
    let left = head - next & SLOTS - 1;
    const missed = left > 100;
    while (left > 0) {                                // 50바이트에는 한 칸 전부와 다음 칸의 앞 18바이트가 들어 있다
      const r = await peek(LOG + next * SLOT), second = left > 1 && next < SLOTS - 1 ? slotMessage(r.slice(SLOT)) : null;
      for (const m of second ? [slotMessage(r.slice(0, SLOT)), second] : [slotMessage(r.slice(0, SLOT))]) { if (m) found.push(m); next = next + 1 & SLOTS - 1; left--; }
    }
    if (found.length) add(found, missed);
  }
}
/** 메시지 하나의 설명 */
function midiText(m) {
  const channel = '채널 ' + ((m[0] & 15) + 1), name = {0x80: 'Note Off', 0x90: 'Note On', 0xB0: 'CC'}[m[0] & 0xF0];
  if (m[0] === 0xF0) return gtInfo(Uint8Array.from(m.slice(1, -1)))?.name ?? 'SysEx';
  if (name) return name + ' ' + m[1] + ', 값 ' + m[2] + ' (' + channel + ')';
  if ((m[0] & 0xF0) === 0xC0) return 'PC ' + (m[1] + 1) + ' (' + channel + ')';
  return {0xFA: 'Start', 0xFB: 'Continue', 0xFC: 'Stop'}[m[0]] ?? '그 밖의 신호';
}

// keys를 읽어 Map으로 돌려준다. step(끝난 수, 전체)이 예외를 던지면 멈춘다.
async function readKeys(link, keys, step = (done, total) => {}) {
  const out = new Map();
  await link.session(async () => { for (const k of keys) { step(out.size, keys.length); out.set(k, await link.read(...parseKey(k))); } step(out.size, keys.length); });
  return out;
}
// 바뀐 블록만 쓰고 확인한 것부터 기준값을 옮긴다. 중간에 실패해도 남은 것은 바뀐 목록에 그대로 있다.
async function writeKeys(link, store, keys, step = (done, total) => {}) {
  let done = 0;
  await link.session(async () => { for (const k of keys) { step(done, keys.length); const v = store.blocks.get(k); await link.write(...parseKey(k), v); store.base.set(k, v); done++; } });
  step(done, keys.length);
  try { await link.reload(); }
  catch (e) { throw new Error('모두 업로드했지만, MTX-5가 새 설정으로 동작하는지 확인하지 못했습니다. 전원을 껐다 켜세요.'); }
}
const keysOf = (types, from = 0, to = Infinity) => types.flatMap(t => Array.from({length: TYPES[t].n}, (_, i) => i).filter(i => i >= from && i <= to).map(i => keyOf(t, i)));

export {swapSwitches, SIGNAL, ACTION, ANY_CHANNEL, ALL_PAGES, ALL_SWITCHES, MAX_RULES, rulesIn, putRules, wire, TYPES, T, BASIC, GLOBAL, GT, GT_REQUESTS, NONE, SWITCH_TYPES, HOLD_TYPES, LED, MSG, SYSRT, PC_SPECIAL, PORTS, Store, Link, watchMidi, midiText, readKeys, writeKeys, keysOf, keyOf, parseKey, toHex, fromHex, same, getText, setText,
  parseSysex, gtBody, gtInfo, checksumOf, sysexSlot, sysexBody, swapPages, swapSysex, readFile, blockTitle, presetTitle, spaced, globalText, globalValue, optionText};
