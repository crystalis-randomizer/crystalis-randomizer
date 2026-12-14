;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; Patches to object spawn routines
;;;  1. White robots appear immediately outside the tower, rather than
;;;     waiting for brown robots to die (or randomly waiting for player
;;;     to walk on top of their spawn point).
;;;  2. Free some space in NpcDataJump_4 (fixed bank, may be related to
;;;     walls.s?)
;;;  3. Change spawn handling to repurpose $fe or $fd in the first byte
;;;  4. Allow randomizing flyer spawn positions (for rage skip)
;;;  5. Handled renormalized/scaled enemy stats


.segment "1a", "1b", "fe", "ff" ;.bank $34000 $8000:$4000

;;; Make white robots appear immediately outside tower.
.org $b5f3                 ; $375f3 is action script for waiting white robots
  jsr ReleaseWhiteRobots

.reloc
ReleaseWhiteRobots:
  lda $6c
  and #$f8
  cmp #$58
  bne +
   txa
   asl
   asl
   rts
+ pla
  pla
  jmp $b61b


.segment "fe", "ff"

;;; Free a few bytes in NpcDataJump_4 by jumping earlier to avoid duplication.
.org $e22c
  jmp NpcDataJump_SpawnObjectA ; $e284
  FREE_UNTIL $e239
;; .org $e2a8  ; NOTE: This is no good because we use SpawnWall instead!
;;   jmp $e284
;;   FREE_UNTIL $e2b5
.org $e3b8 ; NpcData_LoadTrigger
  lda #$0e
  jmp NpcDataJump_SpawnObjectA ; $e284
  FREE_UNTIL $e3c7


;;; Vanilla returns out of timer spawns when it sees a "commented" spawn
;;; (anything matching $fx).  We want to repurpose $fe, so change this to
;;; check instead for specifically $ff; $fe will never be a timer (this
;;; is guaranteed by Spawn's [Symbol.iterator] method).
.org $e0ff
  nop
  nop
  cmp #$ff
.assert * = $e103


.ifdef _RANDOM_FLYER_SPAWNS

.org $e1c9 ; In middle of TryNpcSpawn, replacing {iny; lda $2c}
  jsr RandomizeFlyerSpawnPosition

.reloc
;;; When spawning an NPC, if the first two bytes are $fd,$ff then pick
;;; a random location instead.
RandomizeFlyerSpawnPosition:
  lda $2c
  eor #$02 ; $fd -> ff
  and $2d
  eor #$ff
   bne @done
  ;; Read the low 4 bits of $32 (random step counter)
  ;; for 16 possible spawn positions: each of X and Y
  ;; can be one of 4 values: 0, max, half-max, or player.
  txa
  pha
   ;; 62fc,62fd is w,h of map - use that?
   lda #$00
   sta $2c
   sta $2d
   lda $32
   lsr
   bcc +
    ldx $62fd ; map height
    stx $2c
+  lsr
   bcc +
    ldx $62dc ; map width
    stx $2d
+  lsr
   pha
    bcc +
     lsr $2c  ; half height
     bne +
      ;; player y
      lda $d0
      sta $2c
+  pla
   lsr
    bcc +
     lsr $2d  ; half width
     bne +
      ;; player x
      lda $90
      sta $2d
+  ldx #$04
-   asl $2c
    asl $2d
    dex
   bne -
  pla
  tax

  ;; Note: We could possibly shorten this routine if needed by
  ;; instead making it a +/-2 screen (in each direction) delta from
  ;; the player's current position, regardless of map size (it's
  ;; fine to spawn off the map).  This would make the bombardment
  ;; a little more relentless, since the bird wouldn't need to
  ;; traverse a potentially large map to get to the player, but
  ;; would always spawn no more than 2 screens away.
  ;; ;;     lda $32
  ;; ;;     ldx #$04
  ;; ;; -    asl
  ;; ;;      ror $2c
  ;; ;;      asl
  ;; ;;      ror $2d
  ;; ;;      dex
  ;; ;;     bne -
  ;; ;;    pla
  ;; ;;    tax

@done:
  iny      ; Replace 3 bytes at 3e1c9
  lda $2c
  rts

.endif


.ifdef _SHUFFLE_NPCS
.import NpcPlaceholderMetasprite, NpcGonePlaceholderMetasprite

.segment "0e", "0f"
.org $80d0 ; CheckNpcSpawnCondition when a flag doesn't match
  jmp NpcSpawnConditionFailed

.reloc
NpcSpawnConditionFailed:
  ;; $20 is still nonzero, and :20 is set if the flag was negated.
  lda $26
  and #$20
  ora #$01
  sta $20
  rts

.segment "fe", "ff"
.org $e357 ; LoadPersonObjectData when the spawn condition fails
  jmp NpcSpawnFailed
FREE_UNTIL $e35c

.reloc
NpcSpawnFailed:
  lda $20
  and #$20
  bne @Gone
  lda $2e
  and #$08
  beq @Despawn
  lda #NpcPlaceholderMetasprite
  sta $0580,x
  jmp @Draw
@Gone:
  lda $2e
  and #$10
  beq @Despawn
  lda #NpcGonePlaceholderMetasprite
  sta $0580,x
@Draw:
  ;; The statue action never walks, turns, or starts a dialog.
  lda #$31
  sta ObjectActionScript,x
  ;; Draw from the extended metasprite table, at the id in $0580,x. The
  ;; statue action copies ObjectDirMetaspriteBase into ObjectMetasprite
  ;; every frame.
  lda #$ff
  sta ObjectMetasprite,x
  sta ObjectDirMetaspriteBase,x
  lda #$00
  sta ObjectDeathChain,x ; no pattern offset
  sta ObjectDirection,x
  sta ObjectShootMetaspriteBase,x ; not animated
  lda ObjectHitbox,x
  and #$0f
  sta ObjectHitbox,x
  lda ObjectOnScreen,x
  and #$dd
  ora #$01
  sta ObjectOnScreen,x
  jmp NpcDataJump_Finish
@Despawn:
  lda #$00
  sta ObjectActionScript,x
  jmp NpcDataJump_Finish

.endif


;;; ================================================================
;;; The following code does all the enemy stats rescaling at spawn time.
;;; The stats ar stored in the spawn table as normalized numbers, but
;;; when the enemy spawns, the current difficulty level affects the
;;; rescaled numbers that are actually written to the object RAM.

.segment "0d", "fe", "ff" ; object data

.org $c409
  jmp ComputeEnemyStats

.import DiffAtk, DiffDef, DiffHP, DiffExp

;; ;;; TODO - use a label: .org EndOfCompressedMonsterData
;; .org $bd00  ; This should leave some space after compression
;; DiffAtk:   ; PAtk*8
;; .org * + SCALING_LEVELS
;; DiffDef:   ; PDef * 4
;; .org * + SCALING_LEVELS
;; DiffHP:    ; PHP (0..$26)
;; .org * + SCALING_LEVELS
;; DiffExp:   ; ExpBase * 4, encoded in standard EXP encoding
;; .org * + SCALING_LEVELS

.reloc
;;; Inputs:
;;;   $11 - original object ID (i.e. $50 for slime, etc)
;;;   X   - spawn slot ($0d..$1e)
;;;   Y   - scaling level (0..47 or more)
;;; Constraints:
;;;   $12 and $13 are used as temporary space
ComputeEnemyStats:
.ifdef _ENEMY_HP
  ; Don't write any enemy data to the HP bar if its below the first enemy slot
  cpx #$0d
  bmi +
   ;; preload the enemy data here. Later the HP lo/hi will be fixed up if the
   ;; enemy has scaling.
   lda $11
   sta ObjectNameId,x
   lda ObjectHP,x
   sta ObjectMaxHPLo,x
   lda #0
   sta ObjectMaxHPHi,x
   ;; If respawning something in the currently-displayed slot then
   ;; clear it out.
   cpx CurrentEnemySlot
   bne +
    ;; The enemy displayed in the HP slot is now removed,
    ; so clear the display.
    jsr ClearCurrentEnemyHPSlot

.endif ; _ENEMY_HP
+ lda ObjectRecoil,x
  bmi +
   jmp LoadOneObjectData_BailOut ; $c2af - exit point
+ and #$7f
  sta ObjectRecoil,x
  ;; We're gonna do the rescaling - figure out the actual difficulty
.ifdef _MAX_SCALING_IN_TOWER
  lda $6c
  and #$f8
  cmp #$58
  bne +
-  lda #(SCALING_LEVELS-1)
   bne ++
+   lda Difficulty
    cmp #(SCALING_LEVELS-1)
    bcs -
.else
   lda Difficulty
   cmp #(SCALING_LEVELS-1)
   bcc ++
    lda #(SCALING_LEVELS-1)
.endif
++ tay
   sta $63
@RescaleDefAndHP:
   ;; HP = max(PAtk + SWRD - DEF, 1) * HITS - 1
   ;; DiffAtk = 8 * PAtk
   ;; DEF = (8 * PAtk) * SDEF / 64   (alt, SDEF = 8 * DEF / PAtk)
   lda ObjectHP,x
   bne +
    jmp @RescaleAtk
   ;; Start by computing 8*DEF, but don't write it to DEF yet.
+  lda ObjectDef,x
   pha
    and #$0f
    sta $62 ; SDEF
   pla
   and #$f0
   lsr
   sta $12 ; 8*SWRD (Note: we could store this on the stack)
   lda DiffAtk,y
   sta $61 ; 8 * PAtk
   jsr Multiply16Bit  ; $61$62 <- 64*DEF
   ;; Multiply by 4 and read off the high byte.
   lda $62
   asl $61
   rol
   asl $61
   rol
   sta ObjectDef,x
   ;; Now compute 8*PAtk + 8*SWRD - 8*DEF
   asl
   bcs +
    asl
    bcs +
     asl
     bcc ++
+     lda #$ff        ; overflow, so just use $ff.
++ sta $61            ; $61 <- 8*DEF
   ;; Subtract from 8*PAtk.  This may go negative, in which case
   ;; we store the #$ff in $62.  We start with 1 and unconditionally
   ;; decrement at the end so that we can check its zeroness and sign
   ;; without destroying the accumulator.
   lda #$01
   sta $62
   lda DiffAtk,y
   sec
   sbc $61
   bcs +
    dec $62
   ;; Now add 8*SWRD, again carrying into $62.
+  clc
   adc $12
   bcc +
    inc $62
+  dec $62
   ;; Check for overflow - if $62 == 1 then set A <- $ff
   beq ++
    bpl +
     lda #$ff
     bmi ++
+   lda #$00
++ sta $61
   ;; Now check if A is zero, in which case we need to increment it.
   ora #$0
   bne +
    inc $61
   ;; Multiply by hits, then divide by 8
   ;; $1bc3c:
+  lda ObjectHP,x
   sta $62
   lda $6c
   and #$f8
   cmp #$58
   bne +
    asl $62
    bcc +
     lda #$ff
     sta $62
+  jsr Multiply16Bit
   ;; Subtract 1
   lda $61
   sec
   sbc #$01
   bcs +
    dec $62
   ;; Divide by 8
+  lsr $62
   ror
   lsr $62
   ror
   lsr $62
   ror                ; A is low byte of HP, $62 is high byte.
   ;; Check the high part of HP.  One bit will be rotated into the DEF byte.
   lsr $62
   ;; If there's anything left in $62 then we've overflowed.
   beq +
    lda #$ff
    sec
+  rol ObjectDef,x
   sta ObjectHP,x
   sta ObjectMaxHPLo,x
   lda ObjectDef,x
   and #$01
   sta ObjectMaxHPHi,x
@RescaleAtk:   ; $1bc63
  ;; DiffDef = 4 * PDef
  ;; DiffHP = PHP
  ;; ATK = (4 * PDef + PHP * SAtk / 32) / 4
  lda ObjectAtk,x
   beq @RescaleGold
  sta $61
  lda DiffHP,y
  sta $62
  jsr Multiply16Bit
  lda $61
  lsr $62
  ror
  lsr $62
  ror
  lsr $62
  ror
  lsr $62
  ror
  lsr $62
  ror
  clc
  adc DiffDef,y
  sta $61
  lda $62
  adc #$00
  lsr
  ror $61
  lsr
  lda $61
  ror
  sta ObjectAtk,x
@RescaleGold:   ; $1bc98
  ;; GOLD = min(15, (8 * DGLD + 3 * DIFF) / 16)
  lda $6c
  and #$f8
  cmp #$58
  bne +
   ;; Zero out gold (and exp if _NO_EXP_IN_TOWER) in Tower ($58..$5f)
   lda ObjectGold,x
   and #$0f
   sta ObjectGold,x
.ifdef _NO_EXP_IN_TOWER
   lda #$00
   sta ObjectExp,x
   beq @RescaleDone ; unconditional
.else
   jmp @RescaleExp
.endif
   ;; ------------
+ lda ObjectGold,x
  and #$f0
   beq @RescaleExp
  lsr
  sta $61
  lda $63 ; difficulty
  asl
  adc $63 ; difficulty
  adc $61
  bcc +
   lda #$f0
+ and #$f0
  sta $61
  lda ObjectGold,x
  and #$0f
  ora $61
  sta ObjectGold,x
@RescaleExp:   ; $1bcbd
  ;; EXP = min(2032, DiffExp * SEXP)
  ;; NOTE: SEXP is compressed for values > $7f.
  lda ObjectExp,x
   beq @RescaleDone
  sta $61
  lda DiffExp,y
  php ; keep track of whether we were compressed or not.
   and #$7f
   sta $62
   jsr Multiply16Bit  
   lda $62
  plp
  bmi ++
    ;; No scaling previously.  $61$62 is 128*EXP.
    ;; If EXP >= 128 then 128*EXP >= #$4000
    cmp #$40
    bcc +
     ;; $62 >= #$40 - need scaling now.
     ;; EXP/16 = ($80*EXP)/$800
     lsr
     lsr
     lsr
     ora #$80
     bne +++ ; uncond
    ;; No rescaling needed, rotate left one.
+   asl $61
    rol
    ;; Now A is EXP, A<128 guaranteed.  Make sure it's not zero.
    bne +++
    lda #$01
    bne +++ ; uncond
   ;; Was previously scaled - just re-add and carry.
++ asl $61
   rol
   bcs +
    adc #$80
    bcc +++
+    lda #$ff
+++ sta ObjectExp,x
@RescaleDone:
+  jmp $c2af

; .assert * <= $c000
;.assert < $1bff0

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;;; 
;;; Reassemble code from page 1a.  We're not moving it to a different page, but
;;; we do want to reassemble it so that it can be defrag'd and hacked more
;;; easily.
;;; 
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

;;; --------------------------------
;;; Input: A - the index of the ad-hoc spawn in $29c00 (up to $5e or so)
;;;        X - index of the originating object
;;;        Y - direction of spawned object (0..7 or 0..f)
;;; The spawn table holds quads, which end up in $21,$22,$11,$20.
;;; The $11 is passed to LoadOneObjectData as the objid to load.
;;; $23 is temporarily init to 0.
;;; Output: C   - set if successful
;;;         $10 - object index, if successful

.segment "1a"

FREE "1a" [$972d,$97d7)

.reloc                          ; smudge from $3572d to $357d7
OVERRIDE
AdHocSpawnObject:
        <@3572d@>
        <@3572f@>
        <@35730@>
        <@35731@>
        <@35732@>
        <@35734@>
         <@35735@> ; A000 -> 28000
         <@35737 BankSwitch8k_a000@>
         <@3573a@>
         <@3573c@>
         <@3573e AdHocSpawns@>
         <@35741@>
         <@35743 AdHocSpawns+1@>
         <@35746@>
         <@35748 AdHocSpawns+2@>
         <@3574b@>
         <@3574d AdHocSpawns+3@>
         <@35750@>
         <@35752 +@> ; $35768
          <@35754 AdHocSpawnsPart2@>
          <@35757@>
          <@35759 AdHocSpawnsPart2+1@>
          <@3575c@>
          <@3575e AdHocSpawnsPart2+2@>
          <@35761@>
          <@35763 AdHocSpawnsPart2+3@>
          <@35766@>
+        <@35768@>
         <@3576a@>
        ;; a few entries in 29c00 have #$ff for $21 -> return right away
         <@3576b @loop@>
        <@3576d@>
        <@3576e BankSwitch8k_a000@>
        <@35771@>
        <@35772@>
        ;; ----
        ;; Actually spawn something.  Check slots [$21,$22) for empty.
@loop:   <@35773@>
         <@35775@>
         <@35777@>
         <@35779 FindEmptySpawnSlot@>
         <@3577c @quit@> ; restore bank, return
         <@3577e@>   ; load into the empty slot
         <@35780 LoadOneObjectData@>
        ;; Save X on stack - will soon point to new object
         <@35783@>
         <@35784@>
          <@35785 ReadObjectCoordinatesInto_34_37@>
          <@35788 ObjectTerrain@>
          <@3578b@> ; $12 <- parent's terrain
          <@3578d@>
          <@3578f@>
        ;; Now X points to the new object, rather than the old one.
          <@35791 ObjectTerrain@>
          <@35794 ObjectTerrain@>
          <@35797@>
          <@35799@>
          <@3579b +@>
           <@3579d@>
+         <@3579f@> ; $31 <- 2 if origin slow else 0
          <@357a1@> ; direction
          <@357a3 ObjectDirection@>
          <@357a6@>
          <@357a7@>
          <@357a9@>
          <@357ab@>
          <@357ae@>
          <@357af@>
          <@357b0@>
          <@357b1@>
          <@357b2@>
          <@357b4@>
        ;; Y looks like %aaaa_ddd0 where aaaa is the low nibble of
        ;; the spawned object's $6e0, and xddd is the direction (ignoring
        ;; any upper bit)
          <@357b5 AdHocSpawnDisplacements@>
          <@357b8@>
          <@357ba AdHocSpawnDisplacements+1@>
          <@357bd@>
          <@357be@>
          <@357c0@>
          <@357c2 AddDisplacementVectorLong@>
          <@357c5 WriteObjectCoordinatesFrom_34_37@>
          <@357c8@> ; $23 will have sign bit -> asl sets carry
         <@357ca@>
         <@357cb@>
         <@357cc@>
         <@357ce @loop@>
@quit:  <@357d0@>
        <@357d1 BankSwitch8k_a000@>
        <@357d4@>
        <@357d6@>

FREE "1a" [$98b9, $98d7)

;;; --------------------------------
;;; Increment 'y' until either finding an empty spawn slot, or
;;; else reaching $10, exclusive (e.g. $1f).  Returns carry set
;;; and 'y' pointing to an empty slot if it was successful.
.reloc                          ; smudge from $358b9 to $358c7
OVERRIDE
FindEmptySpawnSlot:
-        <@358b9 ObjectActionScript@>
         <@358bc +@> ; > sec, then rts
         <@358be@>
         <@358bf@>
        <@358c1 -@> ; $358b9
        <@358c3@>
        <@358c4@>
        ;; ----
+       <@358c5@>
        <@358c6@>

;;; --------------------------------
.reloc                          ; smudge from $358c7 to $358cd
OVERRIDE
ClearSpawnSlot:
        <@358c7@>
        <@358c9@>
        <@358cc@>

;;; --------------------------------
.reloc                          ; smudge from $358cd to $358d7
OVERRIDE
SpawnDeathReplacement:
        <@358cd@>
        <@358d0@>
        <@358d2@>
        <@358d4 LoadOneObjectData@>         ; ... and restore banks afterward
