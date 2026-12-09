"""MTX-5 시뮬레이터가 실행할 펌웨어 데이터를 ../mtx5_editor_app/src/virtual/firmware.json으로 만든다.
화면을 고칠 때는 필요 없다. mtx5_editor_app에서 npm run build를 실행하면 ../mtx5_simulator.html이 만들어진다.
시뮬레이터는 MIDI IN 규칙 기능을 더한 펌웨어(build_midi_in.py)를 실행한다. 폴더를 주면 원본 v3.02의 시험용 데이터를 그 폴더에 저장한다.
사용: python3 build_virtual.py [폴더]   (disassembly.tsv와 ../backup/MTX-5_F302/MTX5_v302.mlf를 읽는다)"""
import base64, gzip, json, os, re, sys
here = os.path.dirname(os.path.abspath(__file__))

def listing():
    out = []
    for l in open(os.path.join(here, 'disassembly.tsv')):
        p = l.rstrip('\n').split('\t')
        if p[0].startswith('rom:') and '.' not in p[0]: out.append('%x %s' % (int(p[0][4:], 16), p[1].strip()))
    return '\n'.join(out)

def rom(path=os.path.join(here, '..', 'backup', 'MTX-5_F302', 'MTX5_v302.mlf')):
    raw = open(path, 'rb').read()
    mem, base = bytearray(b'\xff' * 0x40000), 0
    for l in re.findall(rb'\xf6\x0c([0-9A-Fa-f]+)\xf7', raw):
        r = bytes.fromhex(l.decode())
        assert sum(r) % 256 == 0
        if r[3] == 4: base = int.from_bytes(r[4:6], 'big') << 16
        elif r[3] == 0:
            a = base + int.from_bytes(r[1:3], 'big')
            if a + r[0] <= len(mem): mem[a:a+r[0]] = r[4:4+r[0]]
    return bytes(mem)

if __name__ == '__main__':
    if len(sys.argv) > 1:                      # 시험용: 데이터를 파일로 내보낸다
        open(os.path.join(sys.argv[1], 'listing.txt'), 'w').write(listing()); open(os.path.join(sys.argv[1], 'rom.bin'), 'wb').write(rom()); sys.exit()
    import build_midi_in
    text = build_midi_in.build()[1]
    pack = lambda b: base64.b64encode(gzip.compress(b, 9, mtime=0)).decode()
    out = os.path.join(here, '..', 'mtx5_editor_app', 'src', 'virtual', 'firmware.json')
    json.dump({'listing': pack(text.encode()), 'rom': pack(rom(build_midi_in.TARGET))}, open(out, 'w')); print(os.path.getsize(out))
