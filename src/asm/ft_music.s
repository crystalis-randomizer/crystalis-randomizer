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
;;; Named ZP, RAM, SRAM, Hardware & Vanilla Routine Symbols
;;; ============================================================================

;; Zero-page symbols (:= ensures 2-byte ZP addressing in js65)
NmiFrameCounter  := $09
NmiReentrantFlag := $60
AudioFlags       := $f0
AudioPtrLo       := $f5
AudioPtrHi       := $f6
ApuChannelMask   := $fb
AudioBgmTimer    := $fe

;; Vanilla audio RAM ($0100..$016b) & FT init latch ($07d4)
AudioQueueLen    = $0100
AudioQueueLock   = $0101
AudioCurrentBgm  = $0102
AudioQueueBuf    = $0103
AudioSavedY      = $010f
AudioCmd         = $0110
AudioBgmState    = $0111
AudioSfxChans    = $0168
FtInitFlag       = $07d4

;; Hardware registers
PpuMask          = $2001
ApuStatus        = $4015
Mmc3BankSelect   = $9ffc

;; FT driver state & saved-track swap buffers in SRAM ($6a60..$6ced)
FtDriverRamA     = $6a60
FtDriverRamAHi   = $6b60
FtDriverRamB     = $6ba0
FtDriverRamBHi   = $6ca0
FtPendingCmd     = $6ce0
FtResumeFlag     = $6ce1
FtNativeBank     = $6ce2
FtPlayingTrack   = $6ce3
FtCurrentFtTrack = $6ce4
FtEngineActive   = $6ce5
FtTrackState     = $6ce6
FtPauseFlag      = $6ce7
FtInitSongIdx    = $6ce8
FtModuleBank     = $6ce9
FtModuleAddrLo   = $6cea
FtModuleAddrHi   = $6ceb
FtSavedFtTrack   = $6cec
FtSavedState     = $6ced

;; Vanilla continuation entry points (unlabeled mid-routine offsets in vanilla ROM)
VanillaStartSfxBody    = $809e
VanillaStartBgmBody    = $80ed
VanillaSfxTableBody    = $8262
VanillaLoadMapPtr      = $c7a5
VanillaNmiBody         = $f3cc
VanillaNmiSkipFrame    = $f419
VanillaUpdatePpuScroll = $f6ad

;;; ============================================================================
;;; Bank $0f: Boss music triggers (7 slots) & post-boss area music restore
;;; ============================================================================
.segment "0f"

.org $a4b7
  lda #$00
  jsr FtPlayBossMusic
.assert * = $a4bc

.org $a68f
  lda #$01
  jsr FtPlayBossMusic
.assert * = $a694

.org $a99a
  lda #$02
  jsr FtPlayBossMusic
.assert * = $a99f

.org $acb0
  lda #$03
  jsr FtPlayBossMusic
.assert * = $acb5

.org $ae0e
  lda #$04
  jsr FtPlayBossMusic
.assert * = $ae13

.org $af82
  lda #$05
  jsr FtPlayBossMusic
.assert * = $af87

.org $b186
  lda #$06
  jsr FtPlayBossMusic
.assert * = $b18b

.org $b770
  ldy #$00
  sty AudioCurrentBgm
  ldy CurrentLocation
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
  jmp VanillaStartSfxBody
.assert * = $809e

.org $81db
  jsr FtResumeBgmHelper
.assert * = $81de

.org $8230
  jsr FtLoadTrackHelper
.assert * = $8233

.org $8258
  lda #$0c
  jsr BankSwitch8k_a000
  jmp VanillaSfxTableBody
  .byte $00, $00
.assert * = $8262

.org $8c0c
FtResumeBgmHelper:
  lda FtNativeBank
  jsr BankSwitch8k_a000
  jmp ResumeBgm

FtLoadTrackHelper:
  asl a
  tax
  jsr FtSwitchToBank19
  lda FtSongMap+1,x
  bmi @notNative
  lda FtSongModAddrTbl,x
  sta AudioPtrLo
  lda FtSongModAddrTbl+1,x
  sta AudioPtrHi
  ora AudioPtrLo
  beq @done
  lda FtSongMap,x
  bmi @notNative
  sta FtNativeBank
  jsr BankSwitch8k_a000
  lda #$ff
  rts
@notNative:
  lda #$00
@done:
  rts

FtStartBgmHelper:
  lda FtNativeBank
  jsr BankSwitch8k_a000
  jsr VanillaStartBgmBody
  jmp FtSwitchToBank19
.assert * <= $8c4c

;;; ============================================================================
;;; Bank $19: Jump table ($a000) and FT/Native audio wrapper ($a280..$a4ff)
;;; (Tables FtSongMap, FtSongModAddrTbl, FtAreaMusicTable, FtBossMusicTable
;;;  are emitted dynamically by crystalis_music.ts.)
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
.assert * = $a020

.org $a280
FtPlayAreaMusic:
  lda FtAreaMusicTable,y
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
  sty AudioSavedY
  tay
  lda FtBossMusicTable,y
  ldy AudioSavedY
  jsr FtPlaySongId
  lda #$0f
  jmp BankSwitch8k_a000

FtAudioTick:
  lda FtInitFlag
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
  lda PrgBank8000
  jsr BankSwitch8k_8000
  rts

FtInitState:
  lda #$00
  sta FtEngineActive
  sta FtPendingCmd
  sta FtResumeFlag
  sta ApuChannelMask
  lda #$ff
  sta FtPendingCmd
  sta FtPlayingTrack
  sta FtCurrentFtTrack
  sta FtInitSongIdx
  sta FtSavedFtTrack
  sta FtInitFlag
  rts

FtProcessQueue:
  lda AudioCurrentBgm
  bpl @checkPending
  lda AudioBgmTimer
  bpl @checkNativeIdle
  lda FtEngineActive
  bne @checkPending
  lda AudioSfxChans
  ora AudioSfxChans+1
  ora AudioSfxChans+2
  ora AudioSfxChans+3
  and #$0f
  bne @checkPending
  beq @startQueuedBgm
@checkNativeIdle:
  lda AudioBgmState
  cmp #$ff
  bne @checkPending
  lda FtPlayingTrack
  bmi @startQueuedBgm
  lda FtEngineActive
  bne @checkPending
@startQueuedBgm:
  lda AudioCurrentBgm
  and #$7f
  sta AudioCurrentBgm
  cmp #$20
  bcc @storeBgm
  clc
  adc #$af
@storeBgm:
  sta AudioCmd
  jsr FtDispatchCommand
  rts

@checkPending:
  lda FtPendingCmd
  bpl @runDeferred
  lda AudioQueueLock
  bne @ret
  ldy AudioQueueLen
  beq @ret
  lda AudioQueueBuf
  sta AudioCmd
  jsr FtDispatchCommand
  ldy #$00
@shiftQueue:
  lda AudioQueueBuf+1,y
  sta AudioQueueBuf,y
  iny
  cpy #$06
  bne @shiftQueue
  dec AudioQueueLen
@ret:
  rts

@runDeferred:
  sta AudioCmd
  jsr FtDispatchCommand
  lda #$ff
  sta FtPendingCmd
  rts

FtDispatchCommand:
  lda AudioCmd
  bmi @controlOrExt
  cmp #$20
  bcc @playTrack
@callNative:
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
  ldx FtEngineActive
  beq @callNative
  lda #$00
  sta FtPauseFlag
  rts

FtStopMusic:
  lda FtPlayingTrack
  bmi @done
  lda FtEngineActive
  bne @stopFt
  lda #$fe
  sta AudioCmd
  sta FtPlayingTrack
  jsr FtCallStartAudio
  lda #$ff
  sta AudioBgmState
  rts
@stopFt:
  lda ApuChannelMask
  sta ApuStatus
  lda #$ff
  sta FtPlayingTrack
@done:
  rts

FtStartTrack:
  pha
  asl a
  tax
  lda FtSongMap+1,x
  bpl @validEntry
  jsr FtStopMusic
@popRet:
  pla
  rts
@validEntry:
  tay
  lda FtSongModAddrTbl,x
  sta AudioPtrLo
  sta FtModuleAddrLo
  lda FtSongModAddrTbl+1,x
  sta AudioPtrHi
  sta FtModuleAddrHi
  ora AudioPtrLo
  beq @popRet
  lda FtSongMap,x
  bmi @startFtTrack
  ;; Native Crystalis track
  sta FtNativeBank
  lda ApuChannelMask
  sta ApuStatus
  lda AudioFlags
  ora #$01
  sta AudioFlags
  jsr FtStartBgmHelper
  lda AudioFlags
  and #$fe
  sta AudioFlags
  pla
  sta FtPlayingTrack
  lda #$00
  sta FtEngineActive
  rts

@startFtTrack:
  eor #$ff
  sta FtModuleBank
  sty FtInitSongIdx
  lda #$fe
  sta AudioCmd
  jsr FtCallStartAudio
  lda #$ff
  sta AudioBgmState
  pla
  cmp AudioCurrentBgm
  bne @newTrack
  cmp FtCurrentFtTrack
  beq @resumeCurrent
  cmp FtSavedFtTrack
  beq @swapSaved
@newTrack:
  ldy FtCurrentFtTrack
  bmi @setCurrent
  pha
  jsr FtSaveState
  pla
@setCurrent:
  sta FtCurrentFtTrack
  sta FtPlayingTrack
  rts
@resumeCurrent:
  sta FtPlayingTrack
@markResume:
  lda #$8f
  sta FtInitSongIdx
  sta FtEngineActive
  sta FtResumeFlag
  rts
@swapSaved:
  jsr FtSwapState
  jmp @markResume

FtSaveState:
  ldx #$00
@loop1:
  dex
  lda FtDriverRamA,x
  sta FtDriverRamB,x
  txa
  bne @loop1
  ldx #$40
@loop2:
  dex
  lda FtDriverRamAHi,x
  sta FtDriverRamBHi,x
  txa
  bne @loop2
  lda FtCurrentFtTrack
  sta FtSavedFtTrack
  lda FtTrackState
  sta FtSavedState
  rts

FtSwapState:
  ldx #$00
@loop1:
  dex
  lda FtDriverRamA,x
  ldy FtDriverRamB,x
  sta FtDriverRamB,x
  tya
  sta FtDriverRamA,x
  txa
  bne @loop1
  ldx #$40
@loop2:
  dex
  lda FtDriverRamAHi,x
  ldy FtDriverRamBHi,x
  sta FtDriverRamBHi,x
  tya
  sta FtDriverRamAHi,x
  txa
  bne @loop2
  lda FtCurrentFtTrack
  ldy FtSavedFtTrack
  sta FtSavedFtTrack
  sty FtPlayingTrack
  sty FtCurrentFtTrack
  lda FtTrackState
  ldy FtSavedState
  sta FtSavedState
  sty FtTrackState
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
.assert * = $a4c9

;;; ============================================================================
;;; Fixed Bank $fe ($c000..$dfff): StartAudioTrack hook
;;; ============================================================================
.segment "fe"

.org $c125
  pha
  jsr FtDecodeTrackId
  bcs @notBgm
  cmp AudioCurrentBgm
  bne @storeBgm
  pla
  rts
  .byte $00, $00, $00, $00, $00, $00
@storeBgm:
  sta AudioCurrentBgm
@notBgm:
  pla
  sty AudioSavedY
.assert * = $c13f

;;; ============================================================================
;;; Fixed Bank $ff ($e000..$ffff): Area music load, NMI/IRQ hooks, MaybeUpdateMusic
;;; ============================================================================
.segment "ff"

.org $e628
  lda #$19
  jsr BankSwitch8k_a000
  ldy CurrentLocation
  jsr FtJumpPlayAreaMusic
  lda #$00
  jsr VanillaLoadMapPtr
.assert * = $e637

.org $f3ba
  tya
  pha
  txa
  pha
  lda NmiReentrantFlag
  beq VanillaNmiBody
  jmp VanillaNmiSkipFrame
FtNmiPpuHelper:
  sta PpuMask
  jsr VanillaUpdatePpuScroll
  rts
.assert * = $f3cc

.org $f414
  jsr FtNmiPpuHelper
  inc NmiFrameCounter
  jsr MaybeUpdateMusic
.assert * = $f41c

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
  lda BankSelectShadow
  pha
  lda PrgBankA000
  pha
  lda PrgBank8000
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
  sta BankSelectShadow
  sta Mmc3BankSelect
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
.assert * = $f84b

FREE_UNTIL $f8cb

.endif
