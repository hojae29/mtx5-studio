"""원본 펌웨어에서 설정 메뉴의 제목 'SETUP'만 'SETUP MOD'로 바꾼 시험용 파일을 만든다. 실행 명령은 바꾸지 않는다.
개조 파일이 기기에 설치되는지 보는 용도다. 원본(../backup/MTX-5_F302/MTX5_v302.mlf)은 읽기만 한다.
사용: python3 build_custom.py [시뮬레이터용 rom.bin을 저장할 경로]"""
import os, re, sys
from build_virtual import here, rom

SOURCE = os.path.join(here, '..', 'backup', 'MTX-5_F302', 'MTX5_v302.mlf')
TARGET = os.path.join(here, '..', 'mtx5_firmware', 'MTX5_v302_setup_mod.mlf')
TEXTS = [(0x46c4, b'SETUP     ', b'SETUP MOD ')]          # PC 주소, 원본, 바꿀 글자

def changes(texts=TEXTS):
    """파일 주소 → (원본 값, 새 값). 글자는 명령어 하나(4바이트)의 아래 2바이트에 두 개씩 들어 있다."""
    out = {}
    for pc, old, new in texts:
        assert len(old) == len(new) and pc % 2 == 0
        for i, (a, b) in enumerate(zip(old, new)):
            if a != b: out[(pc + i // 2 * 2) * 2 + i % 2] = (a, b)
    return out

def patch(raw, todo):
    todo, base = dict(todo), 0
    def line(m):
        nonlocal base
        r = bytearray.fromhex(m.group(1).decode())
        assert sum(r) % 256 == 0 and len(r) == r[0] + 5
        if r[3] == 4: base = int.from_bytes(r[4:6], 'big') << 16
        if r[3]: return m.group(0)
        start, hit = base + int.from_bytes(r[1:3], 'big'), False
        for i in range(r[0]):
            if start + i in todo:
                old, new = todo.pop(start + i)
                assert r[4 + i] == old
                r[4 + i], hit = new, True
        if not hit: return m.group(0)
        r[-1] = -sum(r[:-1]) % 256
        return b'\xf6\x0c' + r.hex().upper().encode() + b'\xf7'
    out = re.sub(rb'\xf6\x0c([0-9A-Fa-f]+)\xf7', line, raw)
    assert not todo and len(out) == len(raw)
    return out

if __name__ == '__main__':
    out = patch(open(SOURCE, 'rb').read(), changes())
    os.makedirs(os.path.dirname(TARGET), exist_ok=True)
    open(TARGET, 'wb').write(out)
    print(os.path.normpath(TARGET), len(out))
    if len(sys.argv) > 1: open(sys.argv[1], 'wb').write(rom(TARGET))
