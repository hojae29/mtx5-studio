# mtx5-studio

MusicomLAB MTX-5 MIDI 컨트롤러의 LED와 스위치 상태를 BOSS GT-1000CORE(이하 GT)와 맞추는 개조 펌웨어, 그리고 MTX-5용 웹 에디터, 시뮬레이터, MIDI 모니터입니다.

GT 본체에서 이펙트를 켜면 MTX-5의 LED도 켜지고, 그 스위치를 다음에 밟으면 끄는 신호가 전송됩니다.

![MTX-5 시뮬레이터에서 2번 스위치를 밟은 화면](docs/images/simulator.png)

## 순정 MTX-5의 문제

1. **GT의 상태를 알 수 없습니다.**<br>
   순정 펌웨어는 MIDI IN으로 받은 SysEx를 버립니다. GT 본체에서 이펙트를 켜거나 씬을 변경하면 MTX-5의 LED가 실제 상태와 달라집니다.
2. **설정을 수정하기 번거롭습니다.**<br>
   기존 MTX-5 에디터는 항상 설정 전체를 읽고, 사용자는 SysEx를 번호로만 선택해야 합니다.

## 해결 방법

1. **개조 펌웨어**<br>
   "이 신호를 받으면 이 스위치를 켠다"와 같은 MIDI IN 규칙을 30개까지 저장하고 실행합니다.
2. **에디터**<br>
   변경된 부분만 업로드할 수 있고, SysEx에 이름을 붙일 수 있습니다.
3. **시뮬레이터**<br>
   개조 펌웨어를 브라우저에서 그대로 실행합니다. 설정을 기기에 업로드하기 전에 화면, LED, 전송되는 MIDI를 확인할 수 있습니다.
4. **MIDI 모니터**<br>
   MTX-5가 MIDI IN으로 받은 메시지를 USB로 읽어 표시합니다. GT가 어떤 신호를 보내는지 확인하고 MIDI IN 규칙을 만들 때 씁니다.

## 연결

```text
MTX-5 OUT ──────▶ GT IN
GT OUT ─────────▶ ToneX One+ IN
ToneX One+ OUT ─▶ MTX-5 IN
```

ToneX One+의 `MIDI Thru`는 `Thru`로 설정하고, **MTX-5의 Thru는 끕니다.**

## 사용 방법

### 실행

Node.js 22.12 이상과 Chrome이 필요합니다.

```bash
cd mtx5_editor_app
npm ci
npm run dev
```

- 에디터: http://localhost:5173/mtx5_editor.html
- 시뮬레이터, 에디터, MIDI 모니터: http://localhost:5173 ([펌웨어 빌드](#펌웨어-빌드) 필요)

### 설정 편집

![스위치가 보낼 메시지를 수정하는 에디터 화면](docs/images/editor.png)

1. 기존 MTX-5 에디터를 종료하고 MTX-5를 USB로 연결합니다.
2. 설정을 불러와 스위치, SysEx, MIDI IN 규칙을 수정합니다.
3. **업로드**를 누르고 변경되는 내용을 확인한 뒤 기기로 보냅니다.

MIDI IN 규칙은 개조 펌웨어에서만 동작합니다. 한 줄에 규칙 하나씩, 받을 신호와 실행할 동작을 정합니다.

![받을 신호와 켤 스위치를 정하는 MIDI IN 규칙 화면](docs/images/midi-in-rules.png)

### 받은 MIDI 확인

1. 기존 MTX-5 에디터를 종료하고 MTX-5를 USB로 연결합니다.
2. http://localhost:5173 의 **MIDI 모니터** 탭에서 **기기 연결**을 누릅니다.
3. MTX-5가 MIDI IN으로 받은 메시지가 최신순으로 표시됩니다. 에디터에서 SysEx에 이름을 붙여 두었다면 그 이름으로 표시됩니다.

- 개조 펌웨어를 설치하고 MIDI IN 규칙을 하나 이상 업로드해야 합니다. 규칙이 없으면 받은 메시지를 기록하지 않습니다.
- 보는 동안에도 풋스위치와 기기 화면은 평소처럼 동작합니다.
- 다른 탭으로 이동하면 연결이 끊깁니다. 에디터가 기기와 통신할 수 있게 하기 위해서입니다.
- 30바이트가 넘는 SysEx는 앞부분만 표시하고, MIDI 클록, 애프터터치, 피치 벤드는 표시하지 않습니다.
- MTX-5가 설정 메뉴에 있는 동안에는 읽을 수 없습니다.

### 개조 펌웨어 설치

> [!WARNING]
> 설치가 중간에 실패하면 복구하지 못할 수 있습니다. 설치 전에 [백업 화면](backup/mtx5_backup.html)으로 설정을 백업해 주세요. 개조 펌웨어는 v3.02를 바탕으로 하므로, 3.03을 쓰던 기기는 공개된 3.03 파일이 없어 3.03으로 되돌릴 수 없습니다.

1. [개조 펌웨어를 빌드합니다.](#펌웨어-빌드)
2. MTX-5의 P1, P2, P3을 함께 누른 채 USB를 연결합니다.
3. 기존 MTX-5 에디터에 `Update Mode`가 표시되면, 펌웨어 업데이트에서 `mtx5_firmware/MTX5_v302_midi_in.mlf`를 선택합니다.

## 동작 원리

### GT의 상태 받기

MTX-5가 공식 문서에 없는 스트리밍 모드를 켜면 GT는 이펙트 상태가 변경될 때마다 SysEx를 보냅니다. MTX-5는 이 신호를 MIDI IN 규칙과 비교해 스위치를 켜거나 끕니다.

```text
스트리밍 ON   F0 41 10 00 00 00 4F 12 7F 00 00 01 01 7F F7
스트리밍 OFF  F0 41 10 00 00 00 4F 12 7F 00 00 01 00 00 F7
코러스 ON     F0 41 10 00 00 00 4F 12 10 00 22 00 01 4D F7
```

### 스트리밍과 ToneX One+를 함께 쓰기

스트리밍을 켠 동안에는 GT가 어사인으로 ToneX One+에 PC를 전송하지 않습니다. 그래서 MTX-5는 씬을 변경할 때만 스트리밍을 잠시 끄고, 다시 켠 뒤 이펙트 상태를 한 번 요청합니다.

```mermaid
sequenceDiagram
    participant M as MTX-5
    participant G as GT
    participant T as ToneX One+
    M->>G: 스트리밍 OFF, 씬 CC, GT 버전 요청
    G->>T: 어사인에 따른 PC
    G-->>M: GT 버전 응답
    Note over M: MIDI IN 규칙이 응답을 확인하고 99ms 딜레이
    M->>G: 스트리밍 ON, 이펙트 상태 요청
    G-->>M: 이펙트 상태
    Note over M: LED 갱신
```

`config` 폴더의 설정 파일은 이 방식으로 구성되어 있습니다. 씬은 CC 20~23으로 변경하며, GT의 어사인도 이 CC 번호에 맞게 설정해야 합니다.

설정 파일의 5페이지 1번에 있는 `STREAM`은 직접 밟는 스위치가 아닙니다. GT 버전 응답을 받으면 MTX-5가 자동으로 보낼 메시지(99ms 딜레이, 스트리밍 ON, 이펙트 상태 요청)를 저장해 둔 것이므로 삭제하지 않아야 합니다.

## 펌웨어 빌드

순정 펌웨어는 MusicomLAB의 저작물이므로 저장소에 없습니다. 다음 두 파일을 직접 준비해야 합니다.

| 파일 | 내용 |
|---|---|
| `backup/MTX-5_F302/MTX5_v302.mlf` | 제조사가 배포하는 v3.02 펌웨어 |
| `mtx5_emulation/disassembly.tsv` | 위 펌웨어를 Ghidra로 역어셈블한 결과. 한 줄에 `rom:주소`와 명령을 탭으로 구분해 저장 |

Python 3으로 개조 펌웨어와 시뮬레이터용 데이터를 차례로 만듭니다.

```bash
cd mtx5_emulation
python3 build_midi_in.py
python3 build_virtual.py
```

추가한 기능의 소스 코드는 [midi_in.s](mtx5_emulation/midi_in.s)에 있습니다.

## 참고

- [분석 기록](docs/MTX5_firmware_facts.md): USB 명령, 설정 저장 구조, 펌웨어 분석
- [esp32-gt1000core-sysex-controller](https://github.com/mhl6829/esp32-gt1000core-sysex-controller): GT의 스트리밍 모드를 공개한 프로젝트
- [GT-1000 MIDI Implementation](https://static.roland.com/assets/media/pdf/GT-1000_GT-1000CORE_MIDI_Imple_eng11_W.pdf): GT의 공식 MIDI 문서

MusicomLAB, BOSS, IK Multimedia와 관계없는 비공식 개인 프로젝트입니다.
