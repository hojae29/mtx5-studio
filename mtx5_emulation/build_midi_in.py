"""v3.02에 MIDI IN 규칙과 시뮬레이터 연동 기능(midi_in.s)을 더한 펌웨어 파일을 만든다. 원본은 읽기만 한다.
새 코드는 원본의 마지막 플래시 페이지에 남은 자리(PC 0x1C330~0x1C7FE)에만 넣는다.
사용: python3 build_midi_in.py [시험용 listing.txt와 rom.bin을 저장할 폴더]"""
import os, re, sys
from build_custom import SOURCE, patch
from build_virtual import here, listing, rom

TARGET = os.path.join(here, '..', 'mtx5_firmware', 'MTX5_v302_live.mlf')
START, END = 0x1c330, 0x1c800
# PC 주소 → (원본 명령들, 새 명령들). 새 명령들의 길이는 원본과 같다.
EDITS = {
    0x75e8: (['call 0x0075cc'], ['goto rx']),
    0x7a44: (['bclr.w 0x0088,#0xb', 'mov.w #0x1a,W0'], ['goto rxnext']),
    0xa1bc: (['mov.w 0x50b2,W0', 'clr.b 0x0001'], ['goto init']),
    0xdf88: (['mov.w 0x4dd6,W0', 'clr.b 0x0001'], ['goto hook']),
    0x70b8: (['mov.w 0x4aea,W0', 'lsr.w W0,#0x8,W0', 'cp0.b W0'], ['call gate', 'nop']),
    # 기기 확인 응답의 F7 다음 바이트: 원본 0, 규칙 기능 1, 규칙과 연동 기능 2
    0x7174: (['mov.w 0x4c62,W0', 'mov.b 0xf7,W0', 'mov.w W0,0x4c62'], ['call report', 'nop']),
    0x87dc: (['mov.w #0x0,W4', 'mov.w W4,0x511e'], ['call foot']),
    # 262ms마다 도는 타이머. 원본이 하던 일을 짧게 쓰고, 남은 자리에서 FOOT의 남은 시간을 줄인다.
    0x7d3c: (['mov.w 0x4bf6,W0', 'inc.b W0,W0', 'push 0x4bf6', 'mov.b W0,[W15+-0x2]', 'pop 0x4bf6',
              'mov.w 0x5096,W0', 'clr.b 0x0001', 'cp.b W0,#0x1', 'bra nz,0x007d5e', 'mov.w 0x4bf6,W0', 'clr.b 0x0001', 'cp.b W0,#0xa', 'bra nc,0x007d5e', 'mov.w 0x5096,W0', 'mov.b 0x0,W0', 'mov.w W0,0x5096', 'bset.w 0x0098,#0x3',
              'mov.w 0x50a0,W0', 'clr.b 0x0001', 'cp.b W0,#0x1', 'bra nz,0x007d74', 'mov.w 0x4bf6,W0', 'clr.b 0x0001', 'cp.b W0,#0x6', 'bra nc,0x007d74', 'mov.w 0x50a0,W0', 'mov.b 0x0,W0', 'mov.w W0,0x50a0'],
             ['mov.w 0x4bf6,W0', 'inc.b W0,W0', 'mov.w W0,0x4bf6',
              'mov.w FOOT,W0', 'cp0.b W0', 'bra nz,0x007d4a', 'mov.w #0x1,W0', 'dec.w W0,W0', 'mov.w W0,FOOT',
              'mov.w 0x5096,W0', 'cp.b W0,#0x1', 'bra nz,0x007d62', 'mov.w 0x4bf6,W0', 'cp.b W0,#0xa', 'bra nc,0x007d62', 'mov.w 0x5096,W0', 'mov.b 0x0,W0', 'mov.w W0,0x5096', 'bset.w 0x0098,#0x3',
              'mov.w 0x50a0,W0', 'cp.b W0,#0x1', 'bra nz,0x007d74', 'mov.w 0x4bf6,W0', 'cp.b W0,#0x6', 'bra nc,0x007d74', 'mov.w 0x50a0,W0', 'mov.b 0x0,W0', 'mov.w W0,0x50a0']),
    # 이 두 레지스터는 곧이어 0x80BE, 0x80C0에서 다시 지운다. 그 자리에서 FOOT을 지운다.
    0x19c6a: (['clr.w 0x06b8', 'clr.w 0x06e0'], ['mov.w #0x0,W4', 'mov.w W4,FOOT']),
}
CC = 'ov c z n le lt leu - nov nc nz nn gt ge gtu'.split()
THREE = {'add': 0x40, 'sub': 0x50, 'and': 0x60, 'xor': 0x68, 'ior': 0x70}
LIT10 = {'add': 0xb00000, 'sub': 0xb10000, 'and': 0xb20000, 'xor': 0xb28000, 'ior': 0xb30000}
MODES = [(r'W(\d+)', 0), (r'\[W(\d+)\]', 1), (r'\[W(\d+)--\]', 2), (r'\[W(\d+)\+\+\]', 3), (r'\[--W(\d+)\]', 4), (r'\[\+\+W(\d+)\]', 5)]

def place(x):
    for pat, mode in MODES:
        m = re.fullmatch(pat, x)
        if m: return mode, int(m[1])

def encode(pc, text):
    """명령 하나를 24비트 값들로 바꾼다. 다루지 않는 형식이면 None. 근거: Microchip DS70000157G"""
    op, _, rest = text.partition(' ')
    a = rest.split(',') if rest else []
    o, _, size = op.partition('.')
    B = size == 'b'
    num = lambda x: int(x.lstrip('#'), 16)
    isf = [bool(re.fullmatch(r'0x[0-9a-f]+', x)) for x in a]
    p = [place(x) for x in a]
    reg = [q is not None and q[0] == 0 for q in p]
    lit = [x.startswith('#0x') for x in a]
    if op in ('nop', 'return'): return [{'nop': 0, 'return': 0x060000}[op]]
    if op in ('goto', 'call') and isf[0]: t = num(a[0]); return [(0x040000 if op == 'goto' else 0x020000) | t & 0xfffe, t >> 16]
    if op == 'bra' and isf[-1]:
        cc = CC.index(a[0]) if len(a) == 2 else 7
        off = (num(a[-1]) - pc - 2) // 2
        assert -0x8000 <= off < 0x8000
        return [0x300000 | cc << 16 | off & 0xffff]
    if op == 'repeat' and lit[0] and len(a) == 1: return [0x090000 | num(a[0])]
    move = lambda b, s, d: [0x780000 | b << 14 | d[0] << 11 | d[1] << 7 | s[0] << 4 | s[1]]
    if op in ('push', 'pop'):
        if isf[0]: return [(0xf80000 if op == 'push' else 0xf90000) | num(a[0])]
        if p[0]: return move(0, p[0], (3, 15)) if op == 'push' else move(0, (4, 15), p[0])
        return None
    if o == 'mov' and len(a) == 2:
        if size == 'w' and lit[0] and reg[1]: return [0x200000 | num(a[0]) << 4 | p[1][1]]
        if B and isf[0] and reg[1]: return [0xb3c000 | num(a[0]) << 4 | p[1][1]]
        if size == 'w' and isf[0] and reg[1]: return [0x800000 | num(a[0]) >> 1 << 4 | p[1][1]]
        if size == 'w' and reg[0] and isf[1]: return [0x880000 | num(a[1]) >> 1 << 4 | p[0][1]]
        if p[0] and p[1] and size in 'wb': return move(B, p[0], p[1])
        for i in (0, 1):
            m = re.fullmatch(r'\[W(\d+)\+(-?)0x([0-9a-f]+)\]', a[i])
            if m and reg[1 - i]:
                k = int(m[3], 16) * (-1 if m[2] else 1)
                if not B: k //= 2
                k &= 0x3ff
                base, w, n = int(m[1]), k >> 6 << 15 | (k >> 3 & 7) << 11 | (k & 7) << 4, p[1 - i][1]
                return [0x900000 | B << 14 | w | (n << 7 | base if i == 0 else 0x80000 | base << 7 | n)]
        return None
    if o in THREE and size:
        if len(a) == 2 and lit[0] and reg[1]: return [LIT10[o] | B << 14 | num(a[0]) << 4 | p[1][1]]
        if len(a) == 3 and reg[0] and p[2]:
            y = 0x60 | num(a[1]) if lit[1] else p[1] and p[1][0] << 4 | p[1][1]
            if y is not None: return [THREE[o] << 16 | p[0][1] << 15 | B << 14 | p[2][0] << 11 | p[2][1] << 7 | y]
        return None
    if o == 'cp' and len(a) == 2 and reg[0]:
        y = 0x60 | num(a[1]) if lit[1] else p[1] and p[1][0] << 4 | p[1][1]
        if y is not None: return [0xe10000 | p[0][1] << 11 | B << 10 | y]
    if o == 'cp0' and p[0]: return [0xe00000 | B << 10 | p[0][0] << 4 | p[0][1]]
    if o in ('inc', 'dec') and len(a) == 2 and p[0] and p[1]: return [(0xe80000 if o == 'inc' else 0xe90000) | B << 14 | p[1][0] << 11 | p[1][1] << 7 | p[0][0] << 4 | p[0][1]]
    if o in ('sl', 'lsr') and len(a) == 3 and reg[0] and reg[2]:
        return [(0xdd0000 if o == 'sl' else 0xde0000) | p[0][1] << 11 | p[2][1] << 7 | (0x40 | num(a[1]) if lit[1] else p[1][1])]
    if op == 'ze' and p[0] and reg[1]: return [0xfb8000 | p[1][1] << 7 | p[0][0] << 4 | p[0][1]]
    if op == 'mul.uu' and reg[0] and reg[2]: return [0xb80000 | p[0][1] << 11 | p[2][1] << 7 | (0x60 | num(a[1]) if lit[1] else p[1][0] << 4 | p[1][1])]
    if op == 'clr.b' and isf[0]: return [0xef6000 | num(a[0])]
    if op == 'clr.b' and p[0]: return [0xeb4000 | p[0][0] << 11 | p[0][1] << 7]
    if o in ('bset', 'bclr', 'btss', 'btsc') and len(a) == 2 and lit[1]:
        b = num(a[1])
        if isf[0]: return [{'bset': 0xa80000, 'bclr': 0xa90000, 'btss': 0xae0000, 'btsc': 0xaf0000}[o] | (b & 7) << 13 | num(a[0]) + (b >> 3)]
        if reg[0] and size == 'w' and o[0] == 'b' and o[:2] != 'bt': return [(0xa00000 if o == 'bset' else 0xa10000) | b << 12 | p[0][1]]
        if reg[0] and o[:2] == 'bt': return [(0xa60000 if o == 'btss' else 0xa70000) | b << 12 | p[0][1]]

def word(mem, pc): return int.from_bytes(mem[pc * 2:pc * 2 + 3], 'little')

def check(mem, text):
    """원본 명령을 다시 변환해 원본 값과 비교한다. 다룰 수 있는 명령 형식이 모두 맞아야 한다."""
    n, seen = 0, set()
    for l in text.split('\n'):
        pc, t = l.split(' ', 1); pc = int(pc, 16)
        w = encode(pc, t)
        # 원본은 pop W0을 "주소 0으로 꺼내기"로, bset/bclr W를 "레지스터 주소의 비트 바꾸기"로도 쓴다. 뜻은 같다.
        if w is None or t == 'pop W0' and word(mem, pc) == 0xf90000 or re.match(r'b(set|clr)\.w W', t) and word(mem, pc) >> 16 in (0xa8, 0xa9): continue
        assert all(word(mem, pc + 2 * i) == x for i, x in enumerate(w)), (hex(pc), t, [hex(x) for x in w], hex(word(mem, pc)))
        n += 1; seen.add(shape(t))
    return n, seen

def shape(t): return re.sub(r'W\d+', 'W', re.sub(r'-?0x[0-9a-f]+', '0', re.sub(r'bra \w+,', 'bra cc,', t)))

def assemble():
    """(PC, 명령 글자) 목록과 이름표의 주소. 이름표와 상수를 숫자로 바꾼 뒤의 글자이다."""
    names, lines, pc = {}, [], START
    for l in open(os.path.join(here, 'midi_in.s')):
        l = l.split(';')[0].strip()
        m = re.fullmatch(r'(\w+)\s*=\s*(0x[0-9a-f]+)', l)
        if m: names[m[1]] = m[2]; continue
        m = re.match(r'(\w+):\s*(.*)', l)
        if m: names[m[1]] = '0x%06x' % pc; l = m[2]
        if not l: continue
        lines.append((pc, l)); pc += 4 if l.split()[0] in ('goto', 'call') else 2
    assert pc <= END, hex(pc)
    return [(at, resolve(l, names)) for at, l in lines], names, pc

def resolve(l, names):
    op, _, rest = l.partition(' ')
    return (op + ' ' + ','.join(re.sub(r'^(#?)([A-Za-z_]\w*)$', lambda m: m[1] + names.get(m[2], m[2]), x) if x not in CC else x for x in rest.strip().split(','))).strip()

def build():
    """새 파일의 내용, 시뮬레이터용 명령 글자, 주소표"""
    mem, text = rom(SOURCE), listing()
    count, seen = check(mem, text)
    lines, names, end = assemble()
    code = {}
    todo = {}
    rows = dict((int(a, 16), t) for a, t in (l.split(' ', 1) for l in text.split('\n')))
    def put(pc, t, into):
        w = encode(pc, t)
        assert w is not None, t
        for i, x in enumerate(w): into[pc + 2 * i] = x
        return pc + 2 * len(w)
    for at, t in lines:
        put(at, t, code); rows[at] = t
    fresh = sorted({shape(t) for _, t in lines} - seen)
    for at, (old, new) in EDITS.items():
        pc = at
        for t in old: assert rows.pop(pc) == t; pc += 4 if t[:4] in ('call', 'goto') else 2
        stop, pc, into = pc, at, {}
        for t in new: t = resolve(t, names); rows[pc] = t; pc = put(pc, t, into)
        assert pc == stop
        for a, x in into.items():
            for i in range(3):
                if word(mem, a) >> 8 * i & 255 != x >> 8 * i & 255: todo[a * 2 + i] = (word(mem, a) >> 8 * i & 255, x >> 8 * i & 255)
    raw = patch(open(SOURCE, 'rb').read(), todo)
    # 마지막 줄은 명령 3개짜리이다. 한 개를 채우고 16바이트 줄을 이어 붙인다.
    tail = re.search(rb'\xf6\x0c(0C865000[0-9A-F]{24})[0-9A-F]{2}\xf7\xf6\x0c00000001FF\xf7$', raw)
    last = bytes.fromhex(tail[1].decode())[4:] + bytes(4)
    first = START - 8
    assert first * 2 == 0x38650
    while end % 8: code[end] = 0; end += 2
    body = last + b''.join(code[a].to_bytes(4, 'little') for a in range(START, end, 2))
    assert len(body) % 16 == 0
    out = b''
    for i in range(0, len(body), 16):
        r = bytes([16]) + (first * 2 + i & 0xffff).to_bytes(2, 'big') + b'\0' + body[i:i + 16]
        out += b'\xf6\x0c' + (r + bytes([-sum(r) % 256])).hex().upper().encode() + b'\xf7'
    raw = raw[:tail.start()] + out + b'\xf6\x0c00000001FF\xf7'
    rows[START - 2] = 'nop'
    return raw, '\n'.join('%x %s' % (a, rows[a]) for a in sorted(rows)), names, (count, fresh, end)

if __name__ == '__main__':
    raw, text, names, (count, fresh, end) = build()
    os.makedirs(os.path.dirname(TARGET), exist_ok=True)
    open(TARGET, 'wb').write(raw)
    print('원본 명령 %d개를 다시 변환한 값이 모두 같음. 원본에 없던 형식: %s' % (count, fresh or '없음'))
    print(os.path.normpath(TARGET), len(raw), '새 코드 %s~%s' % (hex(START), hex(end - 2)))
    if len(sys.argv) > 1:
        open(os.path.join(sys.argv[1], 'listing.txt'), 'w').write(text); open(os.path.join(sys.argv[1], 'rom.bin'), 'wb').write(rom(TARGET))
