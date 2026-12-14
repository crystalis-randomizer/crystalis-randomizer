;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

.ifdef _CROWD_CONTROL

.segment "fe", "ff"

; Exported by rom/messages.ts
.import LevelDownMessagePart, LevelDownMessageId

.ifndef _STATS_TRACKING
.org $f36d
  jmp ClearCrowdControlOnReset
FREE_UNTIL $f374

.reloc
ClearCrowdControlOnReset:
  lda $0184
  cmp #$4f
  bne ClearCrowdControlFlagsOnColdBoot
  jmp HandleWarmBoot
.endif

.reloc
ClearCrowdControlFlagsOnColdBoot:
  lda #$00
  sta CrowdControlFlag
  sta CrowdControlQueue
  jmp HandleColdBoot

;;; Hooked from MainGameModeJump_08_Normal in main.s (replaces CheckPassiveFrameEffects call).
.reloc
HandleCrowdControl:
  lda CrowdControlFlag
  ; check if there's anything in the queue
  beq @continue
    lda CrowdControlQueue
    ldx #$08 ; pre-decrement so start at 8
@loop:
      dex
      bmi @finalize
      asl
      bcc @loop
  pha
    txa
    pha
      jsr RTSJumpSubroutine
    pla
    tax
  pla
  bne @loop
@finalize:
  ldx CrowdControlFlag
  lda #$00
  sta CrowdControlFlag
  sta CrowdControlQueue
  txa
  ; if bit 7 is set (e.g. wild warp) double-return instead of continuing
  bpl @continue
    pla
    pla
    rts
@continue:
  jmp CheckPassiveFrameEffects

.reloc
RTSJumpSubroutine:
  asl
  tay
  lda CrowdControlMainOpRTSTable+1,y
  pha
  lda CrowdControlMainOpRTSTable,y
  pha
  rts

CrowdControlMainOpRTSTable:
  .word (CC_UpdateStatusBar-1)
  .word (CC_DoWildWarpToFirstLocation-1)
  .word (CC_ForcePlayerLevelUp-1)
  .word (CC_ForcePlayerLevelDown-1)

.reloc
CC_ForcePlayerLevelUp:
  lda PlayerLevel
  and #$f0
  beq +
    rts ; already max level
+
  inc PlayerLevel
  jmp CC_UpdateEXPAfterForcedLevel

.reloc
CC_ForcePlayerLevelDown:
  lda PlayerLevel
  cmp #$01
  bne +
    rts ; already level 1
+
  dec PlayerLevel
  jsr CC_UpdateEXPAfterForcedLevel

  ; cap player HP/MP to max
  lda PlayerMaxHP
  cmp PlayerHP
  bpl +
    sta PlayerHP
+ lda PlayerMaxMP
  cmp PlayerMP
  bpl +
    sta PlayerMP
+
  lda #LevelDownMessageId
  sta $06c3
  lda #LevelDownMessagePart
  sta $06e3
  rts

.reloc
CC_UpdateEXPAfterForcedLevel:
  lda $6e
  pha
    lda $6f
    pha
      lda #$3c
      jsr BankSwitch8k_8000
      lda #$1b
      jsr BankSwitch8k_a000
      lda PlayerLevel
      asl  ; clears carry
      tay
      lda NextLevelExpByLevel-1,y
      sta PlayerExp
      lda NextLevelExpByLevel,y
      sta PlayerExp+1
      jsr CC_UpdateStatsAfterLevelChange
  jmp RestoreBanks

.reloc
CC_UpdateStatusBar:
  lda $6e
  pha
    lda $6f
    pha
      lda #$1a
      jsr BankSwitch8k_8000
      lda #$1b
      jsr BankSwitch8k_a000
      lda #%01011111 ; update all status displays (including difficulty)
      jsr UpdateStatusBarDisplays
      jsr UpdateHPDisplay
      jmp RestoreBanks

.reloc
CC_DoWildWarpToFirstLocation:
  lda CrowdControlFlag
  ora #%10000000
  sta CrowdControlFlag
  ldy #$00
  lda WildWarpLocations,y
  sta CurrentLocation
  lda #$00
  sta CurrentEntrance
  lda #GAME_MODE_CHANGE_LOCATION
  sta GameMode
  rts

.endif ; _CROWD_CONTROL
