;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; Expanded 32-direction x 16-frame x 16-speed movement engine.
;;;
;;; - Bank $39 ($a000..$bfff, 8,192 bytes exact, emitted by src/js/rom/speeds.ts):
;;;     $a000..$afff: dy for speeds 0..15, half-circle dirs 0..15, frames 0..15
;;;     $b000..$bfff: dx for speeds 0..15, half-circle dirs 0..15, frames 0..15
;;; - Directions 16..31 use exact half-circle negation (-dy, -dx) in the same bank.
;;; - $0340,x = RRRRSSSS (4-bit recoil/iframes, 4-bit smooth speed 0..15).
;;; - $0360,x = KKKDDDDD (3-bit 8-dir knockback, 5-bit 32-dir movement direction).
;;; - ObjectDirMode ($61a0,x): $00 = 8-dir (default), $40 = 16-dir, $80 = 32-dir.
;;; - _3cccc skips empty slots and redundant BankSwitch16k calls, and routes action $10
;;;   projectiles directly into bank $1a with bank $39 kept mapped in $a000.

.ifdef _EXPAND_SPEEDS

;;; ================================================================
;;; Bank $1a ($8000..$9fff): ComputeDisplacementVector, stubs,
;;; KnockbackObject, and fast-path ObjectActionJump_10_1a
;;; ================================================================
.segment "1a", "fe", "ff"

FREE "1a" [$8480, $8b7f)

.org $8480
OVERRIDE
ComputeDisplacementVector:
;;; Inputs:
;;;   A         - direction (KKKDDDDD, 0000DDDD, or 00000DDD depending on ObjectDirMode,x)
;;;   X         - object slot (preserved)
;;;   $0340,x   - lower nibble = speed index 0..15
;;;   $0380,x   - bit 6 = slow terrain
;;;   $0480,x   - ObjectTimer (lower 4 bits = 16-frame step counter)
;;; Outputs:
;;;   $30 = dx (signed byte), $31 = dy (signed byte)
        ldy ObjectDirMode,x     ; 4 cyc ($80=32-dir, $40=16-dir, $00=8-dir)
        bmi @dir32              ; 3 cyc (taken for 32-dir!)
        bne @dir16              ; 3 cyc (taken for 16-dir!)
          asl                   ; 2 cyc (8-dir -> 16-dir)
@dir16:
          asl                   ; 2 cyc (16-dir -> 32-dir)
@dir32:
        ;; Shift 4x left: drops 3 knockback bits KKK, puts d4 in Carry,
        ;; and puts (dir & $0f) << 4 in A.
        asl                     ; 2
        asl                     ; 2
        asl                     ; 2
        asl                     ; 2
        sta $12                 ; 3   $12 = (dir & $0f) << 4
        ;; Stash half-circle sign bit (Carry -> $00 pos / $10 neg) in $13.
        lda #$00                ; 2
        bcc +                   ; 3 (pos) / 4 (neg)
          lda #$10
+       sta $13                 ; 3
        ;; Read speed 0..15 and adjust for slow terrain (-2, clamped at 0).
        lda $0340,x             ; 4
        and #$0f                ; 2
        tay                     ; 2
        lda $0380,x             ; 4
        asl                     ; 2
        bpl +                   ; 3 (normal)
          dey
          dey
          bpl +
            ldy #$00
+       tya                     ; 2
        ora $13                 ; 3   0..15 (pos) or 16..31 (neg)
        tay                     ; 2
        lda SpeedStubLo,y       ; 4
        sta $10                 ; 3
        lda SpeedStubHi,y       ; 4
        sta $11                 ; 3
        ;; 256-byte page index Y = ((dir & $0f) << 4) | (ObjectTimer,x & $0f)
        lda ObjectTimer,x       ; 4
        and #$0f                ; 2
        ora $12                 ; 3
        tay                     ; 2
        ;; Fast path if bank $39 is already mapped in $a000 (e.g. projectiles)
        lda $6f                 ; 3
        cmp #$39                ; 2
        bne @swapBank           ; 2 (not taken on fast path)
        jmp ($0010)             ; 5 -> stub (20 pos / 28 neg) -> rts
@swapBank:
        ;; Inline IRQ-safe $a000 bank switch to $39 and restore caller's $6f.
        sta $13                 ; 3   save caller's $a000 bank
        lda #$07                ; 2
        sta $50                 ; 3
        sta $8000               ; 4
        lda #$39                ; 2
        sta $6f                 ; 3
        sta $8001               ; 4
        jsr @callStub           ; 6 + 5 + 20/28
        lda #$07                ; 2
        sta $50                 ; 3
        sta $8000               ; 4
        lda $13                 ; 3
        sta $6f                 ; 3
        sta $8001               ; 4
        rts                     ; 6
@callStub:
        jmp ($0010)             ; 5

;;; 16 positive stubs (dirs 0..15, 20 cyc) + 16 negative stubs (dirs 16..31, 28 cyc)
.macro SPEED_STUB_POS n
        lda $a000 + (n * $100),y
        sta $31
        lda $b000 + (n * $100),y
        sta $30
        rts
.endmacro

.macro SPEED_STUB_NEG n
        lda #$00
        sec
        sbc $a000 + (n * $100),y
        sta $31
        lda #$00
        sec
        sbc $b000 + (n * $100),y
        sta $30
        rts
.endmacro

.reloc
SpeedStubPos_00: SPEED_STUB_POS 0
SpeedStubPos_01: SPEED_STUB_POS 1
SpeedStubPos_02: SPEED_STUB_POS 2
SpeedStubPos_03: SPEED_STUB_POS 3
SpeedStubPos_04: SPEED_STUB_POS 4
SpeedStubPos_05: SPEED_STUB_POS 5
SpeedStubPos_06: SPEED_STUB_POS 6
SpeedStubPos_07: SPEED_STUB_POS 7
SpeedStubPos_08: SPEED_STUB_POS 8
SpeedStubPos_09: SPEED_STUB_POS 9
SpeedStubPos_0a: SPEED_STUB_POS 10
SpeedStubPos_0b: SPEED_STUB_POS 11
SpeedStubPos_0c: SPEED_STUB_POS 12
SpeedStubPos_0d: SPEED_STUB_POS 13
SpeedStubPos_0e: SPEED_STUB_POS 14
SpeedStubPos_0f: SPEED_STUB_POS 15

SpeedStubNeg_00: SPEED_STUB_NEG 0
SpeedStubNeg_01: SPEED_STUB_NEG 1
SpeedStubNeg_02: SPEED_STUB_NEG 2
SpeedStubNeg_03: SPEED_STUB_NEG 3
SpeedStubNeg_04: SPEED_STUB_NEG 4
SpeedStubNeg_05: SPEED_STUB_NEG 5
SpeedStubNeg_06: SPEED_STUB_NEG 6
SpeedStubNeg_07: SPEED_STUB_NEG 7
SpeedStubNeg_08: SPEED_STUB_NEG 8
SpeedStubNeg_09: SPEED_STUB_NEG 9
SpeedStubNeg_0a: SPEED_STUB_NEG 10
SpeedStubNeg_0b: SPEED_STUB_NEG 11
SpeedStubNeg_0c: SPEED_STUB_NEG 12
SpeedStubNeg_0d: SPEED_STUB_NEG 13
SpeedStubNeg_0e: SPEED_STUB_NEG 14
SpeedStubNeg_0f: SPEED_STUB_NEG 15

.reloc
SpeedStubLo:
        .byte <SpeedStubPos_00,<SpeedStubPos_01,<SpeedStubPos_02,<SpeedStubPos_03
        .byte <SpeedStubPos_04,<SpeedStubPos_05,<SpeedStubPos_06,<SpeedStubPos_07
        .byte <SpeedStubPos_08,<SpeedStubPos_09,<SpeedStubPos_0a,<SpeedStubPos_0b
        .byte <SpeedStubPos_0c,<SpeedStubPos_0d,<SpeedStubPos_0e,<SpeedStubPos_0f
        .byte <SpeedStubNeg_00,<SpeedStubNeg_01,<SpeedStubNeg_02,<SpeedStubNeg_03
        .byte <SpeedStubNeg_04,<SpeedStubNeg_05,<SpeedStubNeg_06,<SpeedStubNeg_07
        .byte <SpeedStubNeg_08,<SpeedStubNeg_09,<SpeedStubNeg_0a,<SpeedStubNeg_0b
        .byte <SpeedStubNeg_0c,<SpeedStubNeg_0d,<SpeedStubNeg_0e,<SpeedStubNeg_0f

.reloc
SpeedStubHi:
        .byte >SpeedStubPos_00,>SpeedStubPos_01,>SpeedStubPos_02,>SpeedStubPos_03
        .byte >SpeedStubPos_04,>SpeedStubPos_05,>SpeedStubPos_06,>SpeedStubPos_07
        .byte >SpeedStubPos_08,>SpeedStubPos_09,>SpeedStubPos_0a,>SpeedStubPos_0b
        .byte >SpeedStubPos_0c,>SpeedStubPos_0d,>SpeedStubPos_0e,>SpeedStubPos_0f
        .byte >SpeedStubNeg_00,>SpeedStubNeg_01,>SpeedStubNeg_02,>SpeedStubNeg_03
        .byte >SpeedStubNeg_04,>SpeedStubNeg_05,>SpeedStubNeg_06,>SpeedStubNeg_07
        .byte >SpeedStubNeg_08,>SpeedStubNeg_09,>SpeedStubNeg_0a,>SpeedStubNeg_0b
        .byte >SpeedStubNeg_0c,>SpeedStubNeg_0d,>SpeedStubNeg_0e,>SpeedStubNeg_0f

;;; Fast-path copy of ObjectActionJump_10 / ObjectActionJump_57 in bank $1a
;;; so projectiles execute with bank $39 kept mapped in $a000 (0 bank switches!).
.reloc
ObjectActionJump_10_1a:
        lda $04e0,x
        sec
        sbc #$04
        sta $04e0,x
ObjectActionJump_57_1a:
        lda $0380,x
        bpl +
          jmp ClearSpawnSlot
+       dec ObjectTimer,x
        bne +
          jmp SpawnDeathReplacement
+       jsr ReadObjectCoordinatesInto_34_37
        lda ObjectDirection,x
        jsr ComputeDisplacementVector
        jsr AddDisplacementVectorShort
        lda ObjectTerrainSusceptibility,x
        bne +
          jmp WriteObjectCoordinatesFrom_34_37
+       lda #$c0
        jsr CheckTerrainUnderObject
        lda $20
        and $0460,x
        and #$06
        beq +
          jmp SpawnDeathReplacement
+       jmp WriteObjectCoordinatesFrom_34_37

;;; Update KnockbackObject ($95d4..$95ee) for KKKDDDDD (3-bit knockback in bits 7..5,
;;; 5-bit direction in bits 4..0) using ObjectDirMode,x.
.org $95d4
        jsr KnockbackEncodeDir
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
        nop
.assert * = $95ee

.reloc
KnockbackEncodeDir:
        ;; X = attacker, Y = target.
        ;; Convert attacker's direction to 3-bit 8-dir in bits 7..5 (KKK00000).
        lda ObjectDirection,x
        sta $10
        lda ObjectDirMode,x
        bmi @k32                ; $80 = 32-dir -> asl x3
        bne @k16                ; $40 = 16-dir -> asl x4
          asl $10               ; $00 = 8-dir  -> asl x5
@k16:     asl $10
@k32:   lda $10
        asl
        asl
        asl
        and #$e0
        sta $10
        lda ObjectDirection,y
        and #$1f
        ora $10
        sta ObjectDirection,y
        rts

;;; ================================================================
;;; Bank $fe (fixed $c000..$dfff): LoadOneObjectData hooks & fast _3cccc
;;; ================================================================
.segment "fe", "ff"

;;; Hook LoadOneObjectData: default ObjectDirMode,x = $00 (8-dir) before zeroing loop,
;;; and unpack ObjectDirMode (bits 7..6) + ObjectSpeed (bits 3..0) when speed is present.
.org $c290
        jsr InitObjectDirMode
        nop
        nop
.assert * = $c295

.org $c2d3
        jsr LoadObjectSpeedAndDirMode
        nop
        nop
.assert * = $c2d8

.reloc
InitObjectDirMode:
        ldx $10
        lda #$00
        sta ObjectDirMode,x
        ldy #$01
        clc
        rts

.reloc
LoadObjectSpeedAndDirMode:
        lda ($12),y
        pha
        and #$c0
        sta ObjectDirMode,x
        pla
        and #$0f
        sta $0340,x
        rts

;;; Optimized per-frame object update loop (_3cccc):
;;; - Maps $1a/$1b ONCE before the loop instead of 31x BankSwitch16k/frame.
;;; - Skips empty slots immediately.
;;; - Routes action $10 projectiles directly into bank $1a with bank $39 in $a000.
;;; - Uses KKKDDDDD 3-bit knockback extraction in recoil handler.
FREE "fe" [$cccc, $cd7f)

.reloc
OVERRIDE
_3cccc:
        lda #$0d                ; map $1a at $8000, $1b at $a000 once
        jsr BankSwitch16k
        ldx #$00
        stx $04bf
@loop:
        lda $0340,x
        and #$f0
        beq @active
          jmp @recoil
@active:
        ;; Skip completely empty slots with zero bank switching!
        lda $05a0,x
        bne @paralysis
        lda $04a0,x
        bne @dispatch
          jmp @next
@paralysis:
        dec $05a0,x
        beq +
          jmp @next
+       lda $0540,x
        cmp #$01                ; OBJTYPE_PERSON
        bne @checkAction
          lda #$00
          sta $12
          lda $0560,x
          sta $13
          jsr SetOrClearParalysisFlag
@checkAction:
        lda $04a0,x
        beq @next
@dispatch:
        and #$7f
        cmp #$1a
        bne +
          jmp _3cd7f
+       cmp #$10                ; Fast path for action $10 projectiles (Sabera fireballs, swords, etc.)
        bne @tableDispatch
          lda $6e
          cmp #$1a
          beq +
            lda #$1a
            jsr BankSwitch8k_8000
+         lda $6f
          cmp #$39
          beq +
            lda #$39
            jsr BankSwitch8k_a000
+         jsr ObjectActionJump_10_1a
          jmp @next
@tableDispatch:
        ;; Ensure $8000 = $1a and $a000 = $1b to read ObjectActionJumpTable.
        sta $13
        lda $6e
        cmp #$1a
        beq +
          lda #$1a
          jsr BankSwitch8k_8000
+       lda $6f
        cmp #$1b
        beq +
          lda #$1b
          jsr BankSwitch8k_a000
+       lda $13
        asl
        tay
        lda #OP_JMP_ABS
        sta $10
        lda ObjectActionJumpTable,y
        sta $11
        lda ObjectActionJumpTable+1,y
        sta $12
        ora $11
        beq @next
          lda $04a0,x
          and #$70
          cmp #$60
          bne +
            lda #$0f
            jsr BankSwitch8k_a000
+         jsr $0010
@next:
        inx
        cpx #$1f
        beq +
          jmp @loop
+       rts
@recoil:
        lda $0340,x
        clc
        adc #$10
        sta $0340,x
        and #$f0
        beq @clearKnockback
        cpx #$01
        bne +
          jmp @active
+       lda $04a0,x
        bmi @clearKnockback
          lda $0340,x
          pha
          lda $0360,x
          pha
          lda ObjectDirMode,x
          pha
            ;; Extract 3-bit 8-dir knockback (KKK----- -> 00000KKK) and temporarily use 8-dir mode.
            lda $0360,x
            lsr
            lsr
            lsr
            lsr
            lsr
            sta $0360,x
            lda #$00
            sta ObjectDirMode,x
            lda #$0c            ; knockback speed = 5.0 (vanilla $08 -> expanded $0c)
            sta $0340,x
            lda $6e
            cmp #$1a
            beq +
              lda #$1a
              jsr BankSwitch8k_8000
+           jsr MoveObjectWithSpeedAndDirection
            dec ObjectTimer,x
          pla
          sta ObjectDirMode,x
          pla
          sta $0360,x
          pla
          sta $0340,x
          jmp @next
@clearKnockback:
        lda $0360,x
        and #$1f
        sta $0360,x
        jmp @active

;;; ================================================================
;;; Bank $0f ($a000..$bfff): Boss speed remaps + Sabera 32-dir fireballs
;;; ================================================================
.segment "0f", "fe", "ff"

;;; Sabera HP speed table (vanilla $0e,$0d,$0f,$0c -> 3.0, 2.5, 2.0, 1.75)
.org $ad82
        .byte $09,$08,$07,$06

;;; Upgrade Sabera 1 & 2 fireball fan (_1ed96 at $adbd) to 9 distinct 32-dir angles
;;; (11.25 deg spacing instead of pairs of identical 16-dir angles!).
.org $adbd
        jmp SaberaFire32Dir

.reloc
SaberaFire32Dir:
        lda $0360,x
        asl                     ; Sabera's 16-dir aim -> 32-dir
        sta $10
        lda $0620,x             ; $48,$40,$38,$30,$28,$20,$18,$10,$08
        lsr
        lsr
        lsr                     ; 9, 8, 7, 6, 5, 4, 3, 2, 1
        sec
        sbc #$05                ; +4,+3,+2,+1,0,-1,-2,-3,-4 (11.25 deg fan!)
        clc
        adc $10
        and #$1f
        tay
        lda $0440,x
        jmp AdHocSpawnObject

;;; Karmine speed ($0d -> $08 = 2.5)
.org $af99
        .byte $08

;;; Draygon 1 & 2 hardcoded speeds ($04->05, $08->0c, $02->03, $01->02)
.org $b1b8
        .byte $05
.org $b220
        .byte $0c
.org $b26c
        .byte $03
.org $b3bd
        .byte $02

;;; Draygon 2 @Speeds table ($0d,$0e,$0f,$0c -> $08,$09,$07,$06)
.org $b4c4
        .byte $08,$09,$07,$06

;;; ================================================================
;;; Bank $1b ($a000..$bfff): Mob/flyer speed tables
;;; ================================================================
.segment "1b", "fe", "ff"

;;; Tomato speeds ($01->02, $06->07)
.org $b4b2
        .byte $02,$02,$02,$07,$02,$07,$02,$02

;;; BasicFlyer speeds ($0e,$0f,$0d,$0c -> $09,$07,$08,$06)
.org $b54c
        .byte $09,$07,$08,$06

.endif ; _EXPAND_SPEEDS
