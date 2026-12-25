;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; FamiTracker custom music engine hooks and Crystalis audio wrapper.
;;;
;;; Adapted from CrystalisMusicRandomizer (crystalisft512kb) by therealquantam,
;;; interfacing with the FamiTracker / Dn-FamiTracker 6502 NES driver (jsr et al.).
;;;
;;; SRAM used by FT driver & wrapper: $6a60..$6b7c, $6ba0..$6cdf, $6ce0..$6ced
;;; (sits cleanly between EnemyHPRamStart $6a10..$6a4c and StatTrackingBase $7010+).

.ifdef _CUSTOM_MUSIC

;;; ============================================================================
;;; Bank $0f: Boss music triggers (7 slots) & post-boss area music restore
;;; ============================================================================
.segment "0f"

.org $a4b7
  lda #$00
  jsr FtPlayBossMusic

.org $a68f
  lda #$01
  jsr FtPlayBossMusic

.org $a99a
  lda #$02
  jsr FtPlayBossMusic

.org $acb0
  lda #$03
  jsr FtPlayBossMusic

.org $ae0e
  lda #$04
  jsr FtPlayBossMusic

.org $af82
  lda #$05
  jsr FtPlayBossMusic

.org $b186
  lda #$06
  jsr FtPlayBossMusic

.org $b770
  ldy #$00
  sty $0102
  ldy $6c             ; CurrentLocation (must be 2-byte ZP)
  jsr FtPlayAreaMusicFrom0f
  nop
.assert * = $b77b

;;; ============================================================================
;;; Bank $18: Vanilla audio engine hooks ($8000..$9fff)
;;; ============================================================================
.segment "18"

.org $8094
  tax
  lda #$0c
  jsr BankSwitch8k_a000
  txa
  jmp $809e

.org $81db
  jsr FtResumeBgmHelper

.org $8230
  jsr FtLoadTrackHelper

.org $8258
  lda #$0c
  jsr BankSwitch8k_a000
  jmp $8262
  .byte $00, $00

.org $8c0c
FtResumeBgmHelper:
  lda $6ce2
  jsr BankSwitch8k_a000
  jmp ResumeBgm

FtLoadTrackHelper:
  asl a
  tax
  jsr FtSwitchToBank19
  lda $a021,x
  bmi @notNative
  lda $a0c0,x
  sta $f5
  lda $a0c1,x
  sta $f6
  ora $f5
  beq @done
  lda $a020,x
  bmi @notNative
  sta $6ce2
  jsr BankSwitch8k_a000
  lda #$ff
  rts
@notNative:
  lda #$00
@done:
  rts

FtStartBgmHelper:
  lda $6ce2
  jsr BankSwitch8k_a000
  jsr $80ed
  jmp FtSwitchToBank19

;;; ============================================================================
;;; Bank $19: Jump table ($a000) and FT/Native audio wrapper ($a280..$a4c9)
;;; (Tables FtSongMap $a020, FtSongModAddrTbl $a0c0, FtAreaMusicTable $a160,
;;;  FtBossMusicTable $a260 are emitted dynamically by crystalis_music.ts.)
;;; ============================================================================
.segment "19"

.org $a000
FtJumpAudioTick:
  jmp FtAudioTick
FtJumpPlayAreaMusic:
  jmp FtPlayAreaMusic
FtJumpPlayAreaMusicFrom0f:
  jmp FtPlayAreaMusic0f
FtJumpPlayBossMusic:
  jmp FtPlayBossMusic19
  .res $14, $00

.org $a280
FtPlayAreaMusic:
  lda $a160,y
FtPlaySongId:
  cmp #$20
  bcc @send
  adc #$ae
@send:
  jsr StartAudioTrack
  rts

FtPlayAreaMusic0f:
  jsr FtJumpPlayAreaMusic
  lda #$0f
  jmp BankSwitch8k_a000

FtPlayBossMusic19:
  sty $010f
  tay
  lda $a260,y
  ldy $010f
  jsr FtPlaySongId
  lda #$0f
  jmp BankSwitch8k_a000

FtAudioTick:
  lda $07d4
  bne @initialized
  jsr FtInitState
@initialized:
  lda #$18
  jsr BankSwitch8k_8000
  jsr FtProcessQueue
  jsr FtCallResumeAudio
  lda #^FtDriverStart
  jsr BankSwitch8k_8000
  jsr FtDriverUpdate
  lda $6e
  jsr BankSwitch8k_8000
  rts

FtInitState:
  lda #$00
  sta $6ce5
  sta $6ce0
  sta $6ce1
  sta $fb
  lda #$ff
  sta $6ce0
  sta $6ce3
  sta $6ce4
  sta $6ce8
  sta $6cec
  sta $07d4
  rts

FtProcessQueue:
  lda $0102
  bpl @checkPending
  lda $fe
  bpl @checkNativeIdle
  lda $6ce5
  bne @checkPending
  lda $0168
  ora $0169
  ora $016a
  ora $016b
  and #$0f
  bne @checkPending
  beq @startQueuedBgm
@checkNativeIdle:
  lda $0111
  cmp #$ff
  bne @checkPending
  lda $6ce3
  bmi @startQueuedBgm
  lda $6ce5
  bne @checkPending
@startQueuedBgm:
  lda $0102
  and #$7f
  sta $0102
  cmp #$20
  bcc @storeBgm
  clc
  adc #$af
@storeBgm:
  sta $0110
  jsr FtDispatchCommand
  rts

@checkPending:
  lda $6ce0
  bpl @runDeferred
  lda $0101
  bne @ret
  ldy $0100
  beq @ret
  lda $0103
  sta $0110
  jsr FtDispatchCommand
  ldy #$00
@shiftQueue:
  lda $0104,y
  sta $0103,y
  iny
  cpy #$06
  bne @shiftQueue
  dec $0100
@ret:
  rts

@runDeferred:
  sta $0110
  jsr FtDispatchCommand
  lda #$ff
  sta $6ce0
  rts

FtDispatchCommand:
  lda $0110
  bmi @controlOrExt
  cmp #$20
  bcc @playTrack
  jsr FtCallStartAudio
  rts
@playTrack:
  jsr FtStartTrack
  rts
@controlOrExt:
  cmp #$fe
  bcs @stopOrPause
  and #$7f
  cmp #$4f
  bcc @playTrack
  sbc #$2f
  bcs @playTrack
@stopOrPause:
  cmp #$ff
  bcs @pauseCmd
  jmp FtStopMusic
@pauseCmd:
  ldx $6ce5
  beq @nativeSfx
  lda #$00
  sta $6ce7
  rts
@nativeSfx:
  jsr FtCallStartAudio
  rts

FtStopMusic:
  lda $6ce3
  bmi @done
  lda $6ce5
  bne @stopFt
  lda #$fe
  sta $0110
  sta $6ce3
  jsr FtCallStartAudio
  lda #$ff
  sta $0111
  rts
@stopFt:
  lda $fb
  sta $4015
  lda #$ff
  sta $6ce3
@done:
  rts

FtStartTrack:
  pha
  asl a
  tax
  lda $a021,x
  bpl @validEntry
  jsr FtStopMusic
  pla
  rts
@validEntry:
  tay
  lda $a0c0,x
  sta $f5
  sta $6cea
  lda $a0c1,x
  sta $f6
  sta $6ceb
  ora $f5
  beq @popRet
  lda $a020,x
  bmi @startFtTrack
  ;; Native Crystalis track
  sta $6ce2
  lda $fb
  sta $4015
  lda $f0
  ora #$01
  sta $f0
  jsr FtStartBgmHelper
  lda $f0
  and #$fe
  sta $f0
  pla
  sta $6ce3
  lda #$00
  sta $6ce5
  rts
@popRet:
  pla
  rts

@startFtTrack:
  eor #$ff
  sta $6ce9
  sty $6ce8
  lda #$fe
  sta $0110
  jsr FtCallStartAudio
  lda #$ff
  sta $0111
  pla
  cmp $0102
  bne @newTrack
  cmp $6ce4
  beq @resumeCurrent
  cmp $6cec
  beq @swapSaved
@newTrack:
  ldy $6ce4
  bmi @setCurrent
  pha
  jsr FtSaveState
  pla
@setCurrent:
  sta $6ce4
  sta $6ce3
  rts
@resumeCurrent:
  sta $6ce3
@markResume:
  lda #$8f
  sta $6ce8
  sta $6ce5
  sta $6ce1
  rts
@swapSaved:
  jsr FtSwapState
  jmp @markResume

FtSaveState:
  ldx #$00
@loop1:
  dex
  lda $6a60,x
  sta $6ba0,x
  txa
  bne @loop1
  ldx #$40
@loop2:
  dex
  lda $6b60,x
  sta $6ca0,x
  txa
  bne @loop2
  lda $6ce4
  sta $6cec
  lda $6ce6
  sta $6ced
  rts

FtSwapState:
  ldx #$00
@loop1:
  dex
  lda $6a60,x
  ldy $6ba0,x
  sta $6ba0,x
  tya
  sta $6a60,x
  txa
  bne @loop1
  ldx #$40
@loop2:
  dex
  lda $6b60,x
  ldy $6ca0,x
  sta $6ca0,x
  tya
  sta $6b60,x
  txa
  bne @loop2
  lda $6ce4
  ldy $6cec
  sta $6cec
  sty $6ce3
  sty $6ce4
  lda $6ce6
  ldy $6ced
  sta $6ced
  sty $6ce6
  rts

FtCallStartAudio:
  lda #>(FtSwitchToBank19 - 1)
  pha
  lda #<(FtSwitchToBank19 - 1)
  pha
  jmp StartAudio

FtCallResumeAudio:
  lda #>(FtSwitchToBank19 - 1)
  pha
  lda #<(FtSwitchToBank19 - 1)
  pha
  jmp ResumeAudio

;;; ============================================================================
;;; Fixed Bank $fe ($c000..$dfff): StartAudioTrack hook
;;; ============================================================================
.segment "fe"

.org $c125
  pha
  jsr FtDecodeTrackId
  bcs @notBgm
  cmp $0102
  bne @storeBgm
  pla
  rts
  .byte $00, $00, $00, $00, $00, $00
@storeBgm:
  sta $0102
@notBgm:
  pla
  sty $010f

;;; ============================================================================
;;; Fixed Bank $ff ($e000..$ffff): Area music load, NMI/IRQ hooks, MaybeUpdateMusic
;;; ============================================================================
.segment "ff"

.org $e628
  lda #$19
  jsr BankSwitch8k_a000
  ldy $6c             ; CurrentLocation (must be 2-byte ZP; $e637 is `ldy #$01`!)
  jsr FtJumpPlayAreaMusic
  lda #$00
  jsr $c7a5
.assert * = $e637

.org $f3ba
  tya
  pha
  txa
  pha
  lda $60
  beq $f3cc
  jmp $f419
FtNmiPpuHelper:
  sta $2001
  jsr $f6ad
  rts

.org $f414
  jsr FtNmiPpuHelper
  inc $09
  jsr MaybeUpdateMusic

;;; Redirect IRQ music updates to rts (NMI handles FT audio update once/frame)
.org $f4d0
  .word FtNopRts
.org $f6dd
  .word FtNopRts
.org $f76c
  .word FtNopRts
.org $f780
  .word FtNopRts

;;; Replaces MaybeUpdateMusic ($f7fe..$f884) and preserves $50/$8000 restoration
;;; (replacing irq.s's $f882 patch; irq.s still frees through $f8cb for SelectCHRRomBanks).
.org $f7fe
OVERRIDE
MaybeUpdateMusic:
  lda $50
  pha
  lda $6f
  pha
  lda $6e
  pha
  cli
  lda #$19
  jsr BankSwitch8k_a000
  jsr FtJumpAudioTick
  pla
  jsr BankSwitch8k_8000
  pla
  jsr BankSwitch8k_a000
  pla
  sta $50
  sta $9ffc
  rts

FtDecodeTrackId:
  cmp #$20
  bcs @checkExt
  rts
@checkExt:
  sbc #$cf
  bcc @notTrack
  cmp #$2f
  bcs @ret
  adc #$20
  rts
@notTrack:
  sec
@ret:
  rts

FtSwitchToBank19:
  lda #$19
  jmp BankSwitch8k_a000

FtNopRts:
  rts

FtPlayAreaMusicFrom0f:
  jsr FtPushBank19
  jmp FtJumpPlayAreaMusicFrom0f

FtPlayBossMusic:
  jsr FtPushBank19
  jmp FtJumpPlayBossMusic

FtPushBank19:
  pha
  lda #$19
  jsr BankSwitch8k_a000
  pla
  rts

FREE_UNTIL $f8cb

.endif
