;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

.ifdef _ARCHIPELAGO

.segment "fe", "ff"

StatusWildWarp = $cbd3

.reloc
GetStatusJumpTableLo:
  .byte <StatusWildWarp, <ApplyParalysisStatus, <ApplyStoneStatus, <ApplyPoisonStatus, <PlayerHit_Curse
GetStatusJumpTableHi:
  .byte >StatusWildWarp, >ApplyParalysisStatus, >ApplyStoneStatus, >ApplyPoisonStatus, >PlayerHit_Curse

.reloc
ClearArchipelagoFlagsOnColdBoot:
  lda #0
  sta ArchipelagoStatusFlag
  sta ArchipelagoItemGet
  sta ArchipelagoItemMetaData
  jmp HandleColdBoot
  ; implicit rts

.reloc
.define MIMIC_DISPLACEMENT $18

;;; Called from MainGameModeJump_08_Normal in main.s in place of CheckPassiveFrameEffects.
HandleArchipelago:
  lda ArchipelagoStatusFlag
  ; check for an incoming item
  bne @AP_HasItem
  jmp CheckPassiveFrameEffects
@AP_HasItem:
    lda #$02
    sta ArchipelagoStatusFlag
    lda ArchipelagoItemGet
    cmp #$70
    bne +
      lda $0623
      pha
        jsr FindEmptyOrMonsterSlot
        bne @AP_Finish_Mimic ; if A != 0 coming out, no slot found
        stx $0623
        lda $70
        sta $70,x
        lda $90
        sta $90,x
        clc
        lda $b0
        sbc #MIMIC_DISPLACEMENT
        sta $b0,x
        lda $d0
        sbc #$00 ; bring in the carry bit
        sta $d0,x
        jsr SpawnMimic
@AP_Finish_Mimic:
      pla
      sta $0623
      jmp +++ ; unconditional
+   cmp #$ff ; check for status effect
    bne ++
      lda ArchipelagoItemMetaData
      cmp #$03 ; poison, need to apply Battle Armor immunity before jumping
      bne @ApplyStatus
        lda $0713 ; Equipped Armor
        cmp #$07 ; Battle Armor
        beq +++ ; if Battle Armor is equipped, immune to poison
        lda ArchipelagoItemMetaData
@ApplyStatus:
      tax
      lda #^ApplyParalysisStatus ; bank $3c (defend.s)
      jsr BankSwitch8k_8000
      jsr ArchipelagoStatusJumpHandler
      jmp +++
++  sta $23
    jsr GrantItemInRegisterA
+++ lda #$00
    sta ArchipelagoItemGet
    sta ArchipelagoStatusFlag
    sta ArchipelagoItemMetaData
    jmp CheckPassiveFrameEffects

.reloc
ArchipelagoStatusJumpHandler:
      ; Strategy: read table, jump to code, code uses rts to come back here
      lda GetStatusJumpTableLo,x
      sta $10
      lda GetStatusJumpTableHi,x
      sta $11
      ; WildWarp pops an extra layer of stack, so push an extra layer first
      txa
      bne @jmp
        jsr @jmp
@jmp:
      jmp ($0010)

.reloc
FindEmptyOrMonsterSlot:
  jsr BankSwitch16k_Bank6
  lda $6c
  asl
  tay
  lda NpcData,y
  sta $10
  lda NpcData+1,y
  sta $11
  bcc +
  lda NpcDataPart2,y
   sta $10
   lda NpcDataPart2+1,y
   sta $11
  ;; At this point, ($10),y == NpcData[$6c][y]
+ lda $11
  bpl ++ ; e.g. if NpcData[$6c] is $0000
  ;; Start at byte 5, slot $d, look for an empty or enemy slot to spawn in.
  ldy #$05
  ldx #$0d
-  lda ($10),y
   eor #$f0
   and #$f0
   beq ++ ; $fx in slot => slot not used
   iny
   iny ; y now at 3rd byte of slot data
   lda ($10),y
   and #$07 ; last three bits are spawn type
   beq ++ ; spawn type 0 is enemy, ok to replace
   iny
   iny
   inx
   cpx #$1d
   bne -
   lda #$ff
++ rts

.endif ; _ARCHIPELAGO
