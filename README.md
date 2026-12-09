# mtx5-studio

MusicomLAB MTX-5 MIDI 컨트롤러의 LED와 스위치 상태를 BOSS GT-1000CORE와 맞추는 개조 펌웨어, 그리고 이를 설정하고 시험하는 웹 에디터와 시뮬레이터입니다.

GT-1000CORE 본체에서 이펙트를 켜면 MTX-5의 LED도 켜지고, 그 스위치를 다음에 밟으면 끄는 신호가 전송됩니다.

![MTX-5 시뮬레이터에서 2번 스위치를 밟은 화면](docs/images/simulator.png)

> MusicomLAB, BOSS, IK Multimedia와 관계없는 비공식 개인 프로젝트입니다. 아래에서는 GT-1000CORE를 GT로 줄여 씁니다.

## 순정 MTX-5의 문제

1. **GT의 상태를 알 수 없습니다.**<br>
   순정 펌웨어 v3.02는 MIDI IN으로 받은 SysEx를 버립니다. GT 본체에서 이펙트를 켜거나 씬이 변경되면 MTX-5의 LED가 실제 상태와 달라집니다.
2. **설정을 고치기 번거롭습니다.**<br>
   기존 에디터는 항상 설정 전체를 읽고, 하나만 고쳐도 묶음 단위로 보냅니다. SysEx에는 이름이 없어 번호로만 골라야 합니다.

## 해결 방법

1. **MIDI IN 규칙을 더한 펌웨어**<br>
   "이 신호를 받으면 이 스위치를 켠다"와 같은 규칙을 30개까지 저장하고 실행합니다. LED만 변경하는 것이 아니라 스위치의 ON/OFF 상태를 변경합니다.
2. **새 에디터**<br>
   변경된 부분만 업로드하고, 업로드하기 전에 변경되는 내용을 보여 줍니다. SysEx에 이름을 붙일 수 있습니다.
3. **시뮬레이터**<br>
   실제 펌웨어의 명령을 브라우저에서 실행합니다. 설정을 기기에 업로드하기 전에 화면, LED, 전송되는 MIDI를 확인할 수 있습니다.

## 구성

### 하드웨어

- MusicomLAB MTX-5
- BOSS GT-1000CORE
- IK Multimedia ToneX One+

```text
MTX-5 OUT ──▶ GT IN
GT OUT ─────▶ ToneX One+ IN
ToneX OUT ──▶ MTX-5 IN
```

GT가 보낸 신호는 ToneX One+를 거쳐 MTX-5로 돌아옵니다. ToneX One+의 `MIDI Thru`는 `Thru`로 설정하고, **MTX-5의 Thru는 끕니다.** 켜면 신호가 계속 순환하거나, 전송 중인 SysEx에 다른 신호가 끼어들어 손상될 수 있습니다.

### 소프트웨어

- 에디터와 시뮬레이터: React, TypeScript, Vite, Tailwind CSS, shadcn/ui
- 기기 연결: WebHID (Chrome)
- 펌웨어: 어셈블리어, Python으로 만든 전용 어셈블러

### 폴더

| 폴더 | 내용 |
|---|---|
| `mtx5_editor_app` | 에디터와 시뮬레이터 |
| `mtx5_emulation` | 개조 펌웨어의 소스 코드, 빌드 스크립트, 시험 |
| `mtx5_firmware` | 빌드한 개조 펌웨어 (저장소에는 없음) |
| `config` | 에디터에서 여는 설정 파일 |
| `backup` | 기기 전체를 백업하는 화면, 원본 펌웨어를 넣는 곳 |
| `docs` | 분석 기록 |

## 사용 방법

### 에디터와 시뮬레이터 실행

Node.js 22.18 이상과 Chrome이 필요합니다.

```bash
cd mtx5_editor_app
npm ci
npm run dev
```

| 주소 | 화면 | 펌웨어 데이터 |
|---|---|---|
| http://localhost:5173/mtx5_editor.html | 에디터 | 필요 없음 |
| http://localhost:5173 | 시뮬레이터와 에디터 | 필요함 |

시뮬레이터는 MTX-5가 없어도 쓸 수 있지만, 먼저 [펌웨어 데이터](#펌웨어-데이터-준비)를 준비해야 합니다.

![스위치가 보낼 메시지를 고치는 에디터 화면](docs/images/editor.png)

1. 에디터에서 기기나 시뮬레이터의 설정을 불러오거나 파일을 엽니다.
2. 스위치, SysEx, MIDI IN 규칙을 고칩니다.
3. **업로드**를 누르고 변경되는 내용을 확인한 뒤 보냅니다.

기기를 연결할 때는 기존 MTX-5 에디터를 끄고, MTX-5를 설정 메뉴가 아닌 평소 화면에 둡니다.

### 개조 펌웨어 설치

> [!WARNING]
> 펌웨어 설치가 중간에 실패했을 때 복구되는지는 확인하지 못했습니다. 설치 전에 [백업 화면](backup/mtx5_backup.html)으로 설정을 백업해 주세요. 버전 3.03을 쓰던 기기에 개조 펌웨어를 설치하면, 공개된 3.03 파일이 없어 3.03으로 되돌릴 수 없습니다.

1. MTX-5의 P1, P2, P3을 함께 누른 채 USB를 연결합니다.
2. 기존 MTX-5 에디터에 `Update Mode`가 표시되는지 확인합니다.
3. 기존 에디터의 펌웨어 업데이트에서 [직접 빌드한](#펌웨어-빌드) `mtx5_firmware/MTX5_v302_live.mlf`를 선택합니다.

개조 펌웨어는 v3.02를 바탕으로 하므로, 설치한 뒤 기기는 버전을 3.02로 표시합니다. 에디터의 기본 기능은 순정 펌웨어에서도 쓸 수 있지만, MIDI IN 규칙과 기기 연동에는 개조 펌웨어가 필요합니다.

## 기술 설명

### GT의 상태 받기

GT의 공식 문서([GT-1000 MIDI Implementation](https://static.roland.com/assets/media/pdf/GT-1000_GT-1000CORE_MIDI_Imple_eng11_W.pdf))에는 값을 쓰는 방법(DT1)과 묻는 방법(RQ1)이 있습니다. 본체에서 변경한 값을 자동으로 받으려면 문서에 없는 스트리밍 모드를 켜야 합니다. 이 명령은 [esp32-gt1000core-sysex-controller](https://github.com/mhl6829/esp32-gt1000core-sysex-controller)에 공개되어 있습니다.

```text
스트리밍 ON   F0 41 10 00 00 00 4F 12 7F 00 00 01 01 7F F7
스트리밍 OFF  F0 41 10 00 00 00 4F 12 7F 00 00 01 00 00 F7
```

스트리밍을 켜면 GT는 이펙트 상태가 변경될 때마다 SysEx를 보냅니다. 예를 들어 코러스를 켜면 다음 신호가 옵니다.

```text
F0 41 10 00 00 00 4F 12 10 00 22 00 01 4D F7
```

| 바이트 | 뜻 |
|---|---|
| `F0` … `F7` | SysEx의 시작과 끝 |
| `41 10 00 00 00 4F` | 제조사(Roland), 기기 번호, 모델 |
| `12` | 값을 쓰는 명령(DT1) |
| `10 00 22 00` | 주소(현재 패치의 코러스 ON/OFF) |
| `01` | 값(`01` ON, `00` OFF) |
| `4D` | 체크섬 |

### MIDI IN 규칙

에디터의 MIDI IN 탭에서 받은 신호와 할 동작을 한 줄씩 정합니다.

![받은 신호와 켤 스위치를 정하는 MIDI IN 규칙 화면](docs/images/midi-in-rules.png)

| 항목 | 고를 수 있는 것 |
|---|---|
| 받은 신호 | PC, CC, Note On, Note Off, SysEx |
| 동작 | 스위치 켜기, 끄기, 반전, 페이지 이동 |
| 스위치 메시지 전송 | 켜면 스위치에 저장된 메시지도 함께 보냄 |

### 스트리밍과 ToneX를 함께 쓰기

MTX-5가 스트리밍을 켠 동안에는 GT 어사인으로 ToneX에 보내던 PC가 전송되지 않았습니다. 그래서 씬을 변경할 때만 스트리밍을 잠시 끕니다.

```mermaid
sequenceDiagram
    participant M as MTX-5
    participant G as GT
    participant T as ToneX One+
    M->>G: 스트리밍 OFF
    M->>G: 씬 CC
    M->>G: GT 버전 요청
    G->>T: 어사인의 PC
    G-->>M: GT 버전 응답
    Note over M: MIDI IN 규칙이 STREAM 스위치를 실행하고 99ms 딜레이
    M->>G: 스트리밍 ON
    M->>G: 이펙트 5개의 상태 요청
    G-->>M: 이펙트 상태
    Note over M: LED 갱신
```

스트리밍이 꺼진 동안 변경된 상태는 알 수 없으므로, 다시 켠 뒤 한 번 요청합니다. 계속 요청하는 방식(폴링)은 쓰지 않습니다.

`config`의 설정 파일은 이 방식으로 구성되어 있습니다. 씬은 CC 20~23으로 변경하며, GT의 어사인도 이 번호에 맞춰야 합니다.

### 펌웨어 개조

원본 소스 코드가 없어, v3.02 업데이트 파일을 역어셈블해 분석했습니다. 새 기능은 원본의 빈 자리에 넣고, 원본의 9곳을 고쳐 그 코드로 연결했습니다.

```text
[MIDI IN] ─▶ 수신 인터럽트 ─▶ 메시지 버퍼 ─▶ 규칙 비교 ─▶ 스위치 상태, LED, 페이지
```

- **`midi_in.s`**: 추가한 기능의 어셈블리어 코드입니다. 명령 616개를 넣을 수 있는 영역 중 612개를 사용합니다.
- **`build_midi_in.py`**: 이 코드를 기계어로 변환해 설치 파일을 만듭니다. 빌드할 때마다 원본 명령 42,930개를 다시 변환해 원본과 같은지 확인합니다.

### 시뮬레이터

시뮬레이터는 MTX-5의 동작을 따로 구현하지 않고, 개조 펌웨어의 명령을 부팅부터 그대로 실행합니다. LCD, LED, 스위치, EEPROM, MIDI, USB처럼 칩 바깥에 있는 부분만 모사합니다.

개조 펌웨어가 설치된 MTX-5를 연결하고 **기기와 연동**을 누르면 기기의 화면과 LED가 시뮬레이터에 나타나고, 시뮬레이터에서 기기의 스위치를 밟을 수 있습니다.

## 개발

### 펌웨어 데이터 준비

MTX-5의 원본 펌웨어는 MusicomLAB의 저작물이므로, 원본과 그 내용이 들어 있는 파일은 저장소에 없습니다. 시뮬레이터와 펌웨어 빌드를 사용하려면 다음 두 파일을 직접 준비해야 합니다.

| 파일 | 내용 |
|---|---|
| `backup/MTX-5_F302/MTX5_v302.mlf` | 제조사가 배포하는 v3.02 펌웨어 |
| `mtx5_emulation/disassembly.tsv` | 위 펌웨어를 Ghidra로 역어셈블한 결과. 한 줄에 `rom:주소`와 명령을 탭으로 구분해 저장 |

`disassembly.tsv`를 자동으로 만드는 스크립트는 아직 없습니다.

### 펌웨어 빌드

Python 3이 필요합니다. 결과는 `mtx5_firmware/MTX5_v302_live.mlf`에 저장됩니다.

```bash
cd mtx5_emulation
mkdir -p /tmp/mtx5
python3 build_midi_in.py /tmp/mtx5
```

시뮬레이터에서 실행할 데이터를 만듭니다. 처음 한 번, 그리고 펌웨어를 고칠 때마다 실행합니다.

```bash
python3 build_virtual.py
```

### 시험

위에서 만든 `/tmp/mtx5`를 사용하며, 실제 기기에는 연결하지 않습니다.

```bash
node test_virtual.js /tmp/mtx5
node test_editor.js /tmp/mtx5
node test_lcd.js /tmp/mtx5
node test_midi_in.js /tmp/mtx5
```

| 파일 | 확인하는 것 |
|---|---|
| `test_virtual.js` | 시뮬레이터의 기본 동작 |
| `test_editor.js` | 설정 불러오기와 업로드 |
| `test_lcd.js` | 에디터가 그린 화면과 펌웨어가 그린 화면의 비교 |
| `test_midi_in.js` | MIDI IN 규칙 (몇 분 걸림) |

## 확인된 것과 남은 것

실제 기기에서 확인했습니다.

- 개조 펌웨어 설치
- GT 본체 조작과 씬 변경에 따른 LED 갱신, 다음에 밟을 때 전송되는 반대 신호
- 씬 변경에 따른 ToneX 프리셋 변경
- 에디터의 불러오기와 업로드, 시뮬레이터와 기기의 연동

아직 확인하지 못했습니다.

- 개선한 뒤의 기기 연동 화면 속도
- 순정 v3.02로 되돌리기

기존 에디터의 설정 파일(`.mld`)은 아직 열 수 없습니다.

## 참고

- [분석 기록](docs/MTX5_firmware_facts.md): USB 명령, 설정 저장 구조, 펌웨어 분석, 실기기 시험 결과
- [esp32-gt1000core-sysex-controller](https://github.com/mhl6829/esp32-gt1000core-sysex-controller): GT의 스트리밍 모드를 분석한 ESP32 컨트롤러 프로젝트
