; MIDI IN 규칙: 받은 신호를 EEPROM에 저장된 규칙과 비교해 스위치 상태, LED, 페이지를 바꾼다.
; 연동: 기기 확인 명령으로 화면과 LED를 읽고, 풋스위치를 밟은 것처럼 만든다. 맨 아래에 있다.
; 명령 표기는 disassembly.tsv와 같다. "mov.b 0x3,W0"은 숫자 3을 넣는 명령이다. build_midi_in.py가 기계어로 바꾼다.
;
; 저장: 블록 0x3FA, 0x3FF. 각각 "MIN1" 4바이트, 빈 4바이트, 규칙 15개. 규칙은 8바이트이다.
;   0 신호: 1 PC, 2 CC, 3 Note On, 4 Note Off, 5 SysEx 전체가 같음, 6 SysEx 앞부분이 같고 다음 바이트가 범위 안, 7 스위치 자신의 ON/OFF SysEx
;   1 채널(0~15, 16은 전체)   2 CC·노트 번호 또는 SysEx 번호(1~80)   3, 4 값의 범위
;   5 동작: 1 켜기, 2 끄기, 3 반전, 5~7은 같은 동작에 스위치의 메시지 보내기를 더한 것, 8 페이지 이동
;   6 페이지(0~7)   7 스위치(0~8).  신호 7에서는 페이지 8이 전체, 스위치 9가 전체이다.
N     = 0x5400        ; 모으는 중인 SysEx의 길이. 0xffff는 SysEx가 아닌 상태, 0x1f는 30바이트를 넘은 것
HEAD  = 0x5402        ; 다음에 채울 칸 (인터럽트가 바꾼다)
TAIL  = 0x5404        ; 다음에 처리할 칸 (본 프로그램이 바꾼다)
RS    = 0x5406        ; 채널 메시지의 상태 바이트
D     = 0x5408        ; 먼저 받은 데이터 바이트. 0xffff는 없음
ON    = 0x540a        ; 규칙이 하나라도 있으면 0이 아니다
FLAG  = 0x540c        ; 1 스위치 상태가 바뀜, 2 페이지가 바뀜
MASK  = 0x540e
DID   = 0x5410
DEST  = 0x5412
FOOT  = 0x5414        ; 위 8비트는 USB로 밟은 스위치, 아래 8비트는 남은 시간(262ms 단위). 전원을 켤 때 0x19C6A에서, 시간이 지나면 0x7D42에서 지운다
RULES = 0x5500        ; 규칙 30개
RING  = 0x5800        ; 받은 메시지 128칸, 한 칸 32바이트. 끝에 0xf7, 잘린 SysEx는 0xff

; ── 수신 인터럽트. 0x75E8에서 온다. 표시를 먼저 지우고 버퍼가 빌 때까지 읽는다.
rx:     bclr.w 0x0088,#0xb
rxnext: btss.b 0x039a,#0x0
        bra rxend
        push 0x039a
        pop 0x08b0
        mov.w 0x039e,W0
        mov.w ON,W3
        cp0.w W3
        bra z,pass                  ; 규칙이 없으면 원본과 같다
        mov.w #0xf8,W3
        cp.b W0,W3
        bra c,pass                  ; 클록 등은 다른 메시지 중간에도 온다
        btsc.w W0,#0x7
        bra status
        mov.w N,W1
        mov.w #0xffff,W3
        cp.w W1,W3
        bra z,chdata
        mov.w #0x1e,W3
        cp.w W1,W3
        bra nc,sxput
        mov.w #0x1f,W1
        mov.w W1,N
        bra pass
sxput:  mov.w HEAD,W2
        sl W2,#0x5,W2
        mov.w #RING,W3
        add.w W2,W3,W2
        add.w W2,W1,W2
        mov.b W0,[W2]
        inc.w W1,W1
        mov.w W1,N
pass:   goto 0x0075ec               ; 원래 처리(Thru, 클록, PC)로 간다

chdata: mov.w RS,W1
        cp0.w W1
        bra z,pass
        mov.w W1,W4
        and.w #0xf0,W4
        mov.w #0xc0,W3
        ze W0,W5
        mov.w #0x0,W6
        cp.w W4,W3
        bra z,chput
        mov.w D,W2
        mov.w #0xffff,W3
        cp.w W2,W3
        bra nz,second
        mov.w W5,D
        bra pass
second: mov.w W3,D
        mov.w W5,W6
        mov.w W2,W5
chput:  mov.w HEAD,W2
        sl W2,#0x5,W2
        mov.w #RING,W3
        add.w W2,W3,W2
        mov.b W1,[W2]
        inc.w W2,W2
        mov.b W5,[W2]
        inc.w W2,W2
        mov.b W6,[W2]
commit: mov.w HEAD,W2
        inc.w W2,W2
        and.w #0x7f,W2
        mov.w TAIL,W3
        cp.w W2,W3
        bra z,pass                  ; 128칸이 차면 버린다
        mov.w W2,HEAD
        bra pass

status: mov.w #0xffff,W2
        mov.w W2,D
        mov.w #0xf0,W3
        cp.b W0,W3
        bra z,sxbeg
        mov.w #0xf7,W3
        cp.b W0,W3
        bra z,sxend
        mov.w W2,N
        ze W0,W1
        mov.w W1,W4
        and.w #0xf0,W4
        mov.w #0xa0,W3
        cp.w W4,W3
        bra z,nors
        mov.w #0xd0,W3
        cp.w W4,W3
        bra nc,setrs
nors:   mov.w #0x0,W1
setrs:  mov.w W1,RS
        bra pass
sxbeg:  mov.w #0x0,W1
        mov.w W1,N
        mov.w W1,RS
        mov.w W1,0x4c06             ; 원래 처리가 SysEx의 내용을 앞선 CC의 값으로 읽지 않게 한다
        bra pass
sxend:  mov.w N,W1
        cp.w W1,W2
        bra z,pass
        mov.w W2,N
        cp0.w W1
        bra z,pass
        mov.w #0xf7,W4
        mov.w #0x1f,W3
        cp.w W1,W3
        bra nz,mark
        mov.w #0xff,W4
        mov.w #0x1e,W1
mark:   mov.w HEAD,W2
        sl W2,#0x5,W2
        mov.w #RING,W3
        add.w W2,W3,W2
        add.w W2,W1,W2
        mov.b W4,[W2]
        bra commit

rxend:  btss.b 0x039a,#0x1          ; 넘침: 빠진 바이트가 있으니 모으던 것을 버린다
        bra rxout
        bclr.w 0x039a,#0x1
        mov.w #0xffff,W0
        mov.w W0,N
        mov.w W0,D
        mov.w #0x0,W0
        mov.w W0,RS
        mov.w W0,0x4c06
        bra rxnext
rxout:  mov.w #0x1a,W0
        goto 0x007a48

; ── 부팅할 때와 설정을 다시 읽을 때. 0xA1BC에서 온다.
init:   mov.w #0x0,W0
        mov.w W0,ON
        mov.w W0,HEAD
        mov.w W0,TAIL
        mov.w W0,RS
        mov.w W0,FLAG
        mov.w #0xffff,W0
        mov.w W0,N
        mov.w W0,D
        mov.w #0x3fa,W0
        mov.w #RULES,W1
        call load
        mov.w #0x3ff,W0
        mov.w #0x5578,W1
        call load
        mov.w #RULES,W1
        mov.w #0x1e,W2
        mov.w #0x0,W0
any:    ior.b W0,[W1],W0
        add.w #0x8,W1
        dec.w W2,W2
        bra nz,any
        ze W0,W0
        mov.w W0,ON
        mov.w 0x50b2,W0
        clr.b 0x0001
        goto 0x00a1c0
load:   mov.w W1,DEST
        mov.w W0,0x5142
        mov.w 0x5144,W0
        mov.b 0x3,W0
        mov.w W0,0x5144
        call 0x008956
        mov.w DEST,W1
        mov.w 0x4aec,W0
        mov.w #0x494d,W2            ; "MI"
        cp.w W0,W2
        bra nz,blank
        mov.w 0x4aee,W0
        mov.w #0x314e,W2            ; "N1"
        cp.w W0,W2
        bra nz,blank
        mov.w #0x4af4,W0
        repeat #0x3b
        mov.w [W0++],[W1++]
        return
blank:  repeat #0x77
        clr.b [W1++]
        return

; ── 입력 대기 루프. 0xDF88에서 온다.
hook:   push W1
        push W2
        mov.w 0x4dd6,W0
        clr.b 0x0001
        cp0.b W0
        bra nz,hback                ; USB 작업 중
        mov.w HEAD,W1
        mov.w TAIL,W2
        cp.w W1,W2
        bra z,hback
        mov.w 0x4aea,W2
        lsr.w W2,#0x8,W2
        bra z,hwork
        mov.w W1,TAIL               ; 설정 메뉴에서는 버린다. 나올 때 상태를 다시 읽는다.
        bra hback
hwork:  mov.w 0x50ac,W2
        and.w #0xff,W2
        cp.w W2,#0x1
        bra z,hback                 ; 받은 PC로 프리셋을 바꾸는 일이 먼저다
        call work
        mov.w 0x4dd6,W0
        clr.b 0x0001
hback:  pop W2
        pop W1
        goto 0x00df8c

; 레지스터와, 원본 함수들이 쓰는 고정 주소 변수(0x50E2~0x5131)를 보존한다.
work:   push W0
        mov.w #0x2,W0
        repeat #0xc
        push [W0++]
        mov.w #0x50e2,W0
        repeat #0x27
        push [W0++]
wnext:  mov.w HEAD,W1
        mov.w TAIL,W2
        cp.w W1,W2
        bra z,wdone
        sl W2,#0x5,W2
        mov.w #RING,W3
        add.w W2,W3,W12             ; W12 받은 메시지
        mov.w #RULES,W11            ; W11 규칙
        mov.w #0x1e,W10
wrule:  mov.b [W11],W0
        ze W0,W0
        bra z,wskip
        cp.w W0,#0x7
        bra nz,wtest
        call follow
        bra wskip
wtest:  call match
        cp0.w W0
        bra z,wskip
        call action
wskip:  add.w #0x8,W11
        dec.w W10,W10
        bra nz,wrule
        mov.w TAIL,W2
        inc.w W2,W2
        and.w #0x7f,W2
        mov.w W2,TAIL
        bra wnext

wdone:  mov.w FLAG,W0
        cp0.w W0
        bra z,wout
        call 0x014842               ; 프리셋과 달라졌다는 표시
        mov.w FLAG,W0
        btsc.w W0,#0x1
        bra wpage
        mov.w #0x0,W0
        mov.w W0,0x50e2
        mov.w W0,0x50e6
        mov.w #0x2,W0
        bra wled
wpage:  mov.w 0x4b78,W0             ; 원래 페이지 이동(0x1A944)과 같은 값
        mov.w W0,0x50e2
        mov.w #0x1,W1
        mov.w 0x50a4,W0
        lsr.w W0,#0x8,W0
        cp.w W0,#0x1
        bra nz,wpg2
        mov.w #0x0,W1
wpg2:   mov.w W1,0x50e6
        mov.w #0x3,W0
wled:   mov.w W0,0x50e4
        call 0x014456               ; LED 계산
        mov.w #0x0,W0
        mov.w W0,FLAG
        mov.w #0x1,W0               ; LCD와 LED 출력은 대기 루프의 원래 코드(0xE562, 0xE5BE)에 맡긴다
        mov.w #0x5092,W1
        mov.b W0,[W1]
        inc.w W1,W1
        mov.b W0,[W1]
        mov.w #0x508f,W1
        mov.b W0,[W1]
wout:   mov.w #0x5130,W0
        repeat #0x27
        pop [W0--]
        mov.w #0x1a,W0
        repeat #0xc
        pop [W0--]
        pop W0
        return

; 규칙 W11이 메시지 W12와 맞으면 W0 = 1
match:  mov.b [W12],W1
        ze W1,W1
        cp.w W0,#0x5
        bra c,msysex
        btss.w W1,#0x7
        bra mno
        mov.b [W12+0x1],W2
        ze W2,W2
        mov.b [W12+0x2],W3
        ze W3,W3
        mov.w W1,W4
        and.w #0xf0,W4              ; W4 종류
        and.w #0xf,W1               ; W1 채널
        mov.w #0x90,W5
        cp.w W4,W5
        bra nz,mkind
        cp0.w W3
        bra nz,mkind
        mov.w #0x80,W4              ; 세기가 0인 Note On은 Note Off이다
mkind:  mov.w #0xc0,W5
        cp.w W0,#0x1
        bra z,mtype
        mov.w #0xb0,W5
        cp.w W0,#0x2
        bra z,mtype
        mov.w #0x90,W5
        cp.w W0,#0x3
        bra z,mtype
        mov.w #0x80,W5
mtype:  cp.w W4,W5
        bra nz,mno
        mov.b [W11+0x1],W5
        ze W5,W5
        btsc.w W5,#0x4
        bra mnum
        cp.w W1,W5
        bra nz,mno
mnum:   cp.w W0,#0x1
        bra z,mrange                ; PC는 번호가 곧 값이다
        mov.b [W11+0x2],W5
        ze W5,W5
        cp.w W2,W5
        bra nz,mno
        mov.w W3,W2
mrange: mov.b [W11+0x3],W5
        ze W5,W5
        cp.w W2,W5
        bra nc,mno
        mov.b [W11+0x4],W5
        ze W5,W5
        cp.w W5,W2
        bra nc,mno
myes:   mov.w #0x1,W0
        return
mno:    mov.w #0x0,W0
        return
msysex: btsc.w W1,#0x7
        bra mno
        mov.w W0,W8
        mov.b [W11+0x2],W0
        ze W0,W0
        call slot
        cp0.w W0
        bra z,mno
        cp.w W8,#0x6
        bra z,mrange
        bra whole

; SysEx 번호 W0의 내용이 메시지 W12의 앞부분과 같으면 W0 = 1, W2 = 그다음 바이트
slot:   dec.w W0,W0
        mov.w #0x4f,W3
        cp.w W3,W0
        bra nc,mno
        sl W0,#0x4,W0
        mov.w #0x1620,W3
        add.w W0,W3,W3
        mov.w W12,W4
        mov.w #0x10,W5
sloop:  mov.b [W3],W6
        btsc.w W6,#0x7
        bra sskip                   ; 0x80 이상은 빈 자리
        mov.b [W4],W7
        cp.b W6,W7
        bra nz,mno
        inc.w W4,W4
sskip:  inc.w W3,W3
        dec.w W5,W5
        bra nz,sloop
        cp.w W4,W12
        bra z,mno
        mov.b [W4],W2
        ze W2,W2
        bra myes
; 메시지가 거기서 끝나야 W0 = 1
whole:  mov.w #0xf7,W3
        cp.w W2,W3
        bra nz,mno
        bra myes
exact:  call slot
        cp0.w W0
        bra z,mno
        bra whole

; 페이지 W8, 스위치 W9가 있으면 W13 = 기본 데이터의 주소, 없으면 W13 = 0
find:   mov.w #0x0,W13
        mov.w 0x4e4a,W0
        cp.w W0,W8
        bra nc,fret
        cp.w W8,#0x7
        bra gtu,fret
        mov.w 0x4b74,W0
        and.w #0xff,W0
        cp.w W0,W9
        bra nc,fret
        cp.w W9,#0x8
        bra gtu,fret
        mov.w #0x24,W2
        mul.uu W8,W2,W0
        sl W9,#0x2,W2
        add.w W0,W2,W0
        mov.w #0x1b20,W2
        add.w W0,W2,W13
fret:   return

; 페이지 W8, 스위치 W9의 상태를 W0(1 또는 0)으로 바꾼다. 달라졌으면 LCD 표시 값도 바꾼다. MIDI는 보내지 않는다.
set:    sl W8,#0x1,W1
        mov.w #0x5022,W2
        add.w W1,W2,W1
        mov.w #0x1,W2
        sl W2,W9,W2
        mov.w [W1],W3
        ior.w W3,W2,W4              ; 켠 값
        cp0.w W0
        bra nz,setw
        xor.w W4,W2,W4              ; 끈 값
setw:   cp.w W3,W4
        bra z,setr
        mov.w W4,[W1]
        mov.w FLAG,W0
        ior.w #0x1,W0
        mov.w W0,FLAG
        mov.w W0,DID
        add.w W8,#0x1,W0
        mov.w W0,0x50e6
        mov.w W9,0x50e8
        goto 0x00f4fe
setr:   return

; 규칙 W11의 동작
action: mov.b [W11+0x6],W8
        ze W8,W8
        mov.b [W11+0x7],W9
        ze W9,W9
        mov.b [W11+0x5],W7
        ze W7,W7                    ; W7 동작
        cp.w W7,#0x8
        bra nz,aswitch
        mov.w 0x4e4a,W0
        cp.w W0,W8
        bra nc,aret
        mov.w 0x4be8,W0
        lsr.w W0,#0x8,W0
        cp.w W0,W8
        bra z,aret
        mov.w #0x4be9,W1
        mov.b W8,[W1]
        mov.w FLAG,W0
        ior.w #0x2,W0
        mov.w W0,FLAG
aret:   return
aswitch: call find
        cp0.w W13
        bra z,aret
        mov.b [W13],W0
        cp.b W0,#0x2
        bra nz,aret                 ; 켜고 끄기 스위치만
        mov.w #0x0,W0
        mov.w W0,DID
        mov.w #0x1,W2
        sl W2,W9,W2
        mov.w W2,MASK
        mov.w W7,W6
        and.w #0x3,W6
        cp.w W6,#0x3
        bra nz,aplain
        sl W8,#0x1,W1               ; 반전
        mov.w #0x5022,W3
        add.w W1,W3,W1
        mov.w [W1],W3
        and.w W3,W2,W3
        bra z,aon
        bra aoff
aplain: cp.w W6,#0x1
        bra z,aon
aoff:   mov.w #0x0,W0
        call set
        bra asend
aon:    mov.b [W13+0x1],W6
        ze W6,W6
        lsr.w W6,#0x5,W6            ; W6 그룹
        bra z,asolo
        push W12                    ; 같은 그룹의 다른 스위치는 끈다
        push W9
        mov.w W9,W12
        mov.w #0x0,W9
agroup: call find
        cp0.w W13
        bra z,agend
        mov.b [W13+0x1],W0
        ze W0,W0
        lsr.w W0,#0x5,W0
        cp.w W0,W6
        bra nz,agnext
        mov.w #0x1,W2
        sl W2,W9,W2
        mov.w MASK,W0
        ior.w W0,W2,W0
        mov.w W0,MASK
        cp.w W9,W12
        bra z,agnext
        mov.w #0x0,W0
        call set
agnext: inc.w W9,W9
        bra agroup
agend:  pop W9
        pop W12
asolo:  mov.w #0x1,W0
        call set
asend:  btss.w W7,#0x2
        return
        mov.w DID,W0
        cp0.w W0
        bra z,aret                  ; 이미 그 상태였으면 보내지 않는다
        mov.w MASK,W0
        mov.w W0,0x50e2
        mov.w #0x0,W0
        mov.w W0,0x50e4
        mov.w W0,0x50e6
        mov.w W8,0x50e8
        goto 0x00f096

; 신호 7: 스위치의 첫 SysEx 메시지와 비교해 ON이면 켜고 OFF이면 끈다. 켜고 끄기 스위치 중 토글만, 그룹은 서로 건드리지 않는다.
follow: mov.b [W12],W1
        btsc.w W1,#0x7
        return
        mov.w #0x0,W8
fpage:  mov.b [W11+0x6],W0
        ze W0,W0
        btsc.w W0,#0x3
        bra fp1
        cp.w W0,W8
        bra nz,fpnext
fp1:    mov.w #0x0,W9
fsw:    call find
        cp0.w W13
        bra z,fpnext
        mov.b [W11+0x7],W0
        ze W0,W0
        cp.w W0,#0x9
        bra z,fs1
        cp.w W0,W9
        bra nz,fsnext
fs1:    mov.b [W13],W0
        cp.b W0,#0x2
        bra nz,fsnext
        mov.b [W13+0x1],W0
        btsc.w W0,#0x0
        bra fsnext                  ; 모멘터리
        mov.w #0x1b20,W2
        sub.w W13,W2,W2
        mul.uu W2,#0xf,W0
        mov.w #0x200c,W2
        add.w W0,W2,W13             ; 메시지 12개
        mov.w #0xc,W2
fmsg:   mov.b [W13],W0
        cp.b W0,#0x6
        bra z,fhit
        add.w #0x5,W13
        dec.w W2,W2
        bra nz,fmsg
        bra fsnext
fhit:   mov.b [W13+0x3],W0
        ze W0,W0
        call exact
        push W0
        mov.b [W13+0x4],W0
        ze W0,W0
        call exact
        pop W1
        cp.w W0,W1
        bra z,fsnext                ; 둘 다 다르거나, ON과 OFF의 내용이 같다
        mov.w W1,W0
        call set
fsnext: inc.w W9,W9
        bra fsw
fpnext: inc.w W8,W8
        cp.w W8,#0x8
        bra nz,fpage
        return

; ── 연동. 보내는 패킷: F1 00 F7, 밟고 있는 스위치(비트 0~4), 읽을 램 주소(아래, 위)
; 0x70B8에서 온다. 원본은 설정 메뉴에서 모든 명령을 무시한다. 기기 확인만 받게 한다. 결과가 0이 아니면 무시한다.
gate:   mov.w 0x4aea,W0
        lsr.w W0,#0x8,W0
        bra z,gret
        mov.w 0x4c16,W0
        mov.w #0xf1,W4
        cp.w W0,W4
gret:   return
; 0x7174에서 온다. 응답의 F7 다음에 2를 넣고, 14번째 바이트부터 램 50바이트를 붙인다.
report: mov.w #0x2f7,W0
        mov.w W0,0x4c62
        mov.w 0x4c1a,W0
        bclr.w W0,#0xf              ; 램과 레지스터만. 0x8000부터는 프로그램이 보이는 창이다
        mov.w #0x4c64,W4
        repeat #0x18
        mov.w [W0++],[W4++]
        mov.w 0x4c18,W0
        mov.b 0x2,W0                ; 0.5~0.8초 동안 새 명령이 없으면 뗀 것으로 본다
        mov.w W0,FOOT
        return
; 풋스위치를 읽는 함수의 0x87DC에서 온다. USB로 밟은 것을 더한다.
foot:   mov.w FOOT,W4
        lsr.w W4,#0x8,W4
        mov.w W4,0x511e
        return
