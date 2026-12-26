;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; Expanded 32-direction x 16-frame x 32-speed movement engine + Palette Cache.
;;;
;;; - Even/odd PRG banks $3a (speeds $00..$0f: 0.25..4.00) and $3b (speeds $10..$1f: 4.25..8.00),
;;;   16,384 bytes exact emitted by src/js/rom/speeds.ts:
;;;     $a000..$afff: dy for 16 speeds x 16 half-circle dirs x 16 frames
;;;     $b000..$bfff: dx for 16 speeds x 16 half-circle dirs x 16 frames
;;; - Directions 16..31 use exact half-circle negation (-dy, -dx) in the same bank.
;;; - 1 KB Atan2_32 table at 1a:$8700..$8aff extends VectorBetweenObjectsXY to output
;;;   the exact 32-direction angle (0..31) in VectorDir32 ($61eb).
;;; - $0340,x = RRRRSSSS (4-bit recoil/iframes, low 4 bits of 5-bit speed 0..31).
;;; - $0360,x = KKKDDDDD (3-bit 8-dir knockback, 5-bit 32-dir movement direction).
;;; - ObjectDirMode ($61a0,x): bits 7..6 = dirMode ($00=8-dir, $40=16-dir, $80=32-dir),
;;;   bit 0 = speed_hi bank select (0=$3a, 1=$3b).
;;; - _3cccc skips empty slots and redundant BankSwitch16k calls, and routes action $10
;;;   projectiles directly into bank $1a with the speed bank kept mapped in $a000.
;;; - LoadPalettesForCustomLocation caches the 32-byte staged palette ($61c0..$61df)
;;;   keyed by ($07e0..$07e8, $11), saving ~2,400 cycles/frame when unchanged.

.ifdef _EXPAND_SPEEDS

;;; ================================================================
;;; Bank $1a ($8000..$9fff): VectorBetweenObjectsXY 32-dir hook,
;;; ComputeDisplacementVector, 32 stubs, KnockbackObject,
;;; ObjectActionJump_10_1a, Palette Cache, and Player Speed hooks
;;; ================================================================
.segment "1a", "fe", "ff"

;;; Reserve $8700..$8aff for page-aligned 1 KB Atan2_32_Table (emitted by speeds.ts).
FREE "1a" [$8480, $8700)
FREE "1a" [$8b00, $8b7f)

;;; Hook end of VectorBetweenObjectsXY ($8477..$847d) to also store exact 32-dir angle
;;; in VectorDir32 ($61eb) using Atan2_32_Table at $8700..$8aff.
.org $8477
        jmp VectorSave32Dir
        nop
        nop
        nop
        nop
.assert * = $847e

.reloc
VectorSave32Dir:
        lsr
        lsr
        lsr
        lsr
        sta $21
        lda $11
        clc
        adc #$07                ; $8000..$83ff -> $8700..$8aff (Atan2_32_Table)
        sta $11
        lda ($10),y
        sta VectorDir32
        rts

.org $8480
OVERRIDE
ComputeDisplacementVector:
;;; Inputs:
;;;   A         - direction (KKKDDDDD, 0000DDDD, or 00000DDD depending on ObjectDirMode,x)
;;;   X         - object slot (preserved)
;;;   $0340,x   - lower nibble = speed[3:0] (0..15)
;;;   $61a0,x   - ObjectDirMode (bits 7..6 = dirMode, bit 0 = speed[4])
;;;   $0380,x   - bit 6 = slow terrain
;;;   $0480,x   - ObjectTimer (lower 4 bits = 16-frame step counter)
;;; Outputs:
;;;   $30 = dx (signed byte), $31 = dy (signed byte)
        ldy ObjectDirMode,x     ; 4 cyc ($80=32-dir, $40=16-dir, $00=8-dir; bit 0=speed_hi)
        bmi @dir32              ; 3 cyc (bit 7 = 32-dir!)
        cpy #$40                ; 2 cyc (bit 6 = 16-dir? safe when bit 0 is set)
        bcs @dir16              ; 3 cyc (taken for 16-dir)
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
        ;; Target bank: $3a (speeds 0..15) or $3b (speeds 16..31)
        tya                     ; 2
        and #$01                ; 2
        ora #$3a                ; 2
        sta $14                 ; 3   $14 = target speed bank ($3a or $3b)
        ;; Read speed[3:0] and adjust for slow terrain (-2, borrowing across $3b->$3a).
        lda $0340,x             ; 4
        and #$0f                ; 2
        tay                     ; 2
        lda $0380,x             ; 4
        asl                     ; 2
        bpl @spdDone            ; 3 (normal)
          dey
          dey
          bpl @spdDone
            lda $14
            cmp #$3b
            bne @clampZero
              dec $14           ; borrow: $3b -> $3a
              tya
              and #$0f          ; -1 -> $0f, -2 -> $0e
              tay
              bpl @spdDone      ; always taken
@clampZero:
            ldy #$00
@spdDone:
        tya                     ; 2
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
        ;; Fast path if target speed bank ($14) is already mapped in $a000
        lda $6f                 ; 3
        cmp $14                 ; 3
        bne @swapBank           ; 2 (not taken on fast path)
        jmp ($0010)             ; 5 -> stub (20 pos / 28 neg) -> rts
@swapBank:
        ;; Inline IRQ-safe $a000 bank switch to $14 and restore caller's $6f.
        sta $13                 ; 3   save caller's $a000 bank
        lda #$07                ; 2
        sta $50                 ; 3
        sta $8000               ; 4
        lda $14                 ; 3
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
        jmp ($0010)

;;; 16 positive half-circle stubs (dirs 0..15): 11 bytes, 20 cycles each
SpeedStubPos_00:
        lda $a000,y
        sta $31
        lda $b000,y
        sta $30
        rts
SpeedStubPos_01:
        lda $a100,y
        sta $31
        lda $b100,y
        sta $30
        rts
SpeedStubPos_02:
        lda $a200,y
        sta $31
        lda $b200,y
        sta $30
        rts
SpeedStubPos_03:
        lda $a300,y
        sta $31
        lda $b300,y
        sta $30
        rts
SpeedStubPos_04:
        lda $a400,y
        sta $31
        lda $b400,y
        sta $30
        rts
SpeedStubPos_05:
        lda $a500,y
        sta $31
        lda $b500,y
        sta $30
        rts
SpeedStubPos_06:
        lda $a600,y
        sta $31
        lda $b600,y
        sta $30
        rts
SpeedStubPos_07:
        lda $a700,y
        sta $31
        lda $b700,y
        sta $30
        rts
SpeedStubPos_08:
        lda $a800,y
        sta $31
        lda $b800,y
        sta $30
        rts
SpeedStubPos_09:
        lda $a900,y
        sta $31
        lda $b900,y
        sta $30
        rts
SpeedStubPos_0a:
        lda $aa00,y
        sta $31
        lda $ba00,y
        sta $30
        rts
SpeedStubPos_0b:
        lda $ab00,y
        sta $31
        lda $bb00,y
        sta $30
        rts
SpeedStubPos_0c:
        lda $ac00,y
        sta $31
        lda $bc00,y
        sta $30
        rts
SpeedStubPos_0d:
        lda $ad00,y
        sta $31
        lda $bd00,y
        sta $30
        rts
SpeedStubPos_0e:
        lda $ae00,y
        sta $31
        lda $be00,y
        sta $30
        rts
SpeedStubPos_0f:
        lda $af00,y
        sta $31
        lda $bf00,y
        sta $30
        rts

;;; 16 negative half-circle stubs (dirs 16..31): 17 bytes, 28 cycles each
SpeedStubNeg_00:
        lda #$00
        sec
        sbc $a000,y
        sta $31
        lda #$00
        sec
        sbc $b000,y
        sta $30
        rts
SpeedStubNeg_01:
        lda #$00
        sec
        sbc $a100,y
        sta $31
        lda #$00
        sec
        sbc $b100,y
        sta $30
        rts
SpeedStubNeg_02:
        lda #$00
        sec
        sbc $a200,y
        sta $31
        lda #$00
        sec
        sbc $b200,y
        sta $30
        rts
SpeedStubNeg_03:
        lda #$00
        sec
        sbc $a300,y
        sta $31
        lda #$00
        sec
        sbc $b300,y
        sta $30
        rts
SpeedStubNeg_04:
        lda #$00
        sec
        sbc $a400,y
        sta $31
        lda #$00
        sec
        sbc $b400,y
        sta $30
        rts
SpeedStubNeg_05:
        lda #$00
        sec
        sbc $a500,y
        sta $31
        lda #$00
        sec
        sbc $b500,y
        sta $30
        rts
SpeedStubNeg_06:
        lda #$00
        sec
        sbc $a600,y
        sta $31
        lda #$00
        sec
        sbc $b600,y
        sta $30
        rts
SpeedStubNeg_07:
        lda #$00
        sec
        sbc $a700,y
        sta $31
        lda #$00
        sec
        sbc $b700,y
        sta $30
        rts
SpeedStubNeg_08:
        lda #$00
        sec
        sbc $a800,y
        sta $31
        lda #$00
        sec
        sbc $b800,y
        sta $30
        rts
SpeedStubNeg_09:
        lda #$00
        sec
        sbc $a900,y
        sta $31
        lda #$00
        sec
        sbc $b900,y
        sta $30
        rts
SpeedStubNeg_0a:
        lda #$00
        sec
        sbc $aa00,y
        sta $31
        lda #$00
        sec
        sbc $ba00,y
        sta $30
        rts
SpeedStubNeg_0b:
        lda #$00
        sec
        sbc $ab00,y
        sta $31
        lda #$00
        sec
        sbc $bb00,y
        sta $30
        rts
SpeedStubNeg_0c:
        lda #$00
        sec
        sbc $ac00,y
        sta $31
        lda #$00
        sec
        sbc $bc00,y
        sta $30
        rts
SpeedStubNeg_0d:
        lda #$00
        sec
        sbc $ad00,y
        sta $31
        lda #$00
        sec
        sbc $bd00,y
        sta $30
        rts
SpeedStubNeg_0e:
        lda #$00
        sec
        sbc $ae00,y
        sta $31
        lda #$00
        sec
        sbc $be00,y
        sta $30
        rts
SpeedStubNeg_0f:
        lda #$00
        sec
        sbc $af00,y
        sta $31
        lda #$00
        sec
        sbc $bf00,y
        sta $30
        rts
.assert * <= $8700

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
;;; so projectiles execute with their speed bank ($3a/$3b) kept mapped in $a000.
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

;;; Palette Staging Cache: hook LoadPalettesForCustomLocation ($8c12..$8c16).
;;; Caches the 32-byte staged palette ($6140..$615f) in PaletteCacheData ($61c0..$61df)
;;; keyed by ($07e0..$07e8, $11). On hit, copies 32 bytes in ~330 cycles with 0 bank switches!
.org $8c12
        jmp CachedLoadPalettes
        nop
        nop
.assert * = $8c17

.reloc
CachedLoadPalettes:
        lda PaletteCacheValid
        cmp #$5a
        bne @miss
        lda $11
        cmp PaletteCacheKey+9
        bne @miss
        ldy #$08
-         lda $07e0,y
          cmp PaletteCacheKey,y
          bne @miss
          dey
        bpl -
        ;; Cache HIT: 4x unrolled copy PaletteCacheData -> $6140..$615f (preserves X!)
        ldy #$07
-         lda PaletteCacheData,y
          sta $6140,y
          lda PaletteCacheData+8,y
          sta $6148,y
          lda PaletteCacheData+16,y
          sta $6150,y
          lda PaletteCacheData+24,y
          sta $6158,y
          dey
        bpl -
        rts
@miss:
        ;; Invalidate OAM delta-clear on any palette/fade/menu/room change
        lda #$00
        sta PrevOamEnd
        ;; Update cache key ($07e0..$07e8 + $11) and mark valid
        ldy #$08
-         lda $07e0,y
          sta PaletteCacheKey,y
          dey
        bpl -
        lda $11
        sta PaletteCacheKey+9
        lda #$5a
        sta PaletteCacheValid
        ;; Run vanilla LoadPalettesForCustomLocation
        lda $6f
        pha
         txa
         pha
          lda $07e8
          sta $1d
          ldx #$00
-          txa
           lsr
           lsr
           tay
           lda $07e0,y
           jsr PreparePaletteData
           cpx #$20
          bne -
          ;; Snapshot freshly staged $6140..$615f -> PaletteCacheData
          ldy #$07
-           lda $6140,y
            sta PaletteCacheData,y
            lda $6148,y
            sta PaletteCacheData+8,y
            lda $6150,y
            sta PaletteCacheData+16,y
            lda $6158,y
            sta PaletteCacheData+24,y
            dey
          bpl -
         pla
         tax
        pla
        jmp BankSwitch8k_a000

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
        cmp #$40                ; $40 = 16-dir -> asl x4 (safe when bit 0 is set)
        bcs @k16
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

;;; Remap player special speeds passed to SetPlayer340Lower ($9bf6):
;;;   Mutated slime ($9b72): vanilla $02 (1.00) -> $03
;;;   Dolphin riding ($9b83): vanilla $09 (6.50) -> $19 (bank $3b!)
;;;   Changed ($9bee): vanilla $05 (1.75) -> $06
.org $9b72
        .byte $03
.org $9b83
        .byte $19
.org $9bee
        .byte $06

;;; Upgrade SetPlayer340Lower ($9bf6) to accept a 5-bit speed ($00..$1f) in A,
;;; unpacking bit 4 into ObjectDirMode ($61a0) bit 0 and bits 3..0 into $0340.
.org $9bf6
        jmp SetPlayer340Lower32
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
.assert * = $9c04

.reloc
SetPlayer340Lower32:
        sta $10
        and #$10
        beq +
          lda #$01
+       sta ObjectDirMode       ; player (slot 0) is always 8-dir ($00 or $01)
        lda $10
        and #$0f
        sta $10
        lda $0340
        and #$f0
        ora $10
        sta $0340
        rts

;;; ================================================================
;;; Bank $fe (fixed $c000..$dfff): LoadOneObjectData hooks,
;;; SetObjectSpeed5Bit helper, fast _3cccc, and child follower speed
;;; ================================================================
.segment "fe", "ff"

;;; Hook LoadOneObjectData: default ObjectDirMode,x = $00 (8-dir, bank $3a) before zeroing loop,
;;; and unpack ObjectDirMode (bits 7..6 + bit 4 -> bit 0) + ObjectSpeed (bits 3..0).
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
          and #$c0              ; dirMode in bits 7..6
          sta ObjectDirMode,x
        pla
        pha
          and #$10              ; speed_hi in bit 4 -> bit 0
          beq +
            inc ObjectDirMode,x
+       pla
        and #$0f                ; speed_lo in bits 3..0
        sta $0340,x
        rts

;;; Shared helper for any bank to write a 5-bit speed ($00..$1f) in A to slot X
;;; (updating ObjectDirMode,x bit 0 and $0340,x low nibble, preserving $0340,x iframes).
.reloc
SetObjectSpeed5Bit:
        sta $10
        lda ObjectDirMode,x
        and #$fe
        pha
          lda $10
          and #$10
          beq +
            pla
            ora #$01
            pha
+       pla
        sta ObjectDirMode,x
        lda $10
        and #$0f
        sta $10
        lda $0340,x
        and #$f0
        ora $10
        sta $0340,x
        rts

;;; Optimized per-frame object update loop (_3cccc):
;;; - Maps $1a/$1b ONCE before the loop instead of 31x BankSwitch16k/frame.
;;; - Skips empty slots immediately.
;;; - Routes action $10 projectiles directly into bank $1a with speed bank ($3a/$3b) in $a000.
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
          jsr _3cd8a
          lda #$0d
          jsr BankSwitch16k
          jmp @next
+       cmp #$10                ; Fast path for action $10 projectiles (Sabera fireballs, etc.)
        bne @tableDispatch
          lda $6e
          cmp #$1a
          beq +
            lda #$1a
            jsr BankSwitch8k_8000
+         lda ObjectDirMode,x
          and #$01
          ora #$3a              ; $3a (speeds 0..15) or $3b (speeds 16..31)
          cmp $6f
          beq +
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
            lda #$01            ; 8-dir + bank $3b (speed $13 = 5.00 px/fr)
            sta ObjectDirMode,x
            lda #$03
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

;;; Child follower init speed ($e80e: vanilla $03 = 1.25 -> $04)
.org $e80e
        .byte $04

;;; ================================================================
;;; Bank $0f ($a000..$bfff): Boss speed remaps + Sabera & Mado 32-dir
;;; ================================================================
.segment "0f", "fe", "ff"

;;; Sabera HP speed table (vanilla $0e,$0d,$0f,$0c -> 3.0, 2.5, 2.0, 1.75)
.org $ad82
        .byte $0b,$09,$07,$06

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

;;; Mado 1 & 2 shuriken aim (BossPatternJump_1f at $aee0): store exact 32-dir angle in $0640,x
.org $aee0
        lda VectorDir32
        sta $0640,x
.assert * = $aee6

;;; Mado 1 & 2 shuriken mask (BossPatternJump_20 at $af0c): mask to 32-dir ($1f)
.org $af0c
        .byte $1f

;;; Mado 1 & 2 32-dir cannonball wall-bounce table (DataTable_1ef28 at $af28)
.org $af28
        ;; Top wall (downward, centered around dir 16 = $10)
        .byte $0a,$0c,$0e,$0f,$11,$12,$14,$16
        ;; Right wall (leftward, centered around dir 24 = $18)
        .byte $12,$14,$16,$17,$19,$1a,$1c,$1e
        ;; Bottom wall (upward, centered around dir 0 = $00)
        .byte $1a,$1c,$1e,$1f,$01,$02,$04,$06
        ;; Left wall (rightward, centered around dir 8 = $08)
        .byte $02,$04,$06,$07,$09,$0a,$0c,$0e

;;; Karmine speed ($0d -> $09 = 2.50)
.org $af99
        .byte $09

;;; Draygon 1 & 2 hardcoded speeds ($04->05 [1.50], $08->13 [5.00], $02->03 [1.00], $01->02 [0.75])
;;; Note: $b1b9/$b221/$b26d are hooked by SetObjectSpeedPreserveIframes in bosses.s (when enabled)
;;; or handled here via SetObjectSpeed5Bit when _FIX_DRAYGON_IFRAMES is off.
.org $b1b8
        .byte $05
.org $b220
        .byte $13
.org $b26c
        .byte $03
.org $b3bd
        .byte $02
.ifndef _FIX_DRAYGON_IFRAMES
.org $b1b9
        jsr SetObjectSpeed5Bit
.org $b221
        jsr SetObjectSpeed5Bit
.org $b26d
        jsr SetObjectSpeed5Bit
.endif

;;; Draygon 2 @Speeds table ($0d,$0e,$0f,$0c -> $09,$0b,$07,$06)
.org $b4c4
        .byte $09,$0b,$07,$06

;;; ================================================================
;;; Bank $1b ($a000..$bfff): Mob/flyer/helper speed patches
;;; ================================================================
.segment "1b", "fe", "ff"

;;; Scripted NPC walk-off ($a6b7: vanilla $07 = 2.50 -> $09)
.org $a6b7
        .byte $09

;;; ObjectActionJump_54 follower ($a824/$a82c/$a833: 1.75/2.50/5.00 -> $06/$09/$13)
.org $a824
        .byte $06
.org $a82c
        .byte $09
.org $a833
        .byte $13
        jsr SetObjectSpeed5Bit

;;; CheckMovementInDirection ($ab0e..$ab15): probe 8.00 px ($1f) with bank $3b, preserving ObjectDirMode,x
.org $ab0e
        jsr CheckMoveProbe8px
        nop
        nop
        nop
        nop
        nop
.assert * = $ab16

.reloc
CheckMoveProbe8px:
        lda ObjectDirMode,x
        pha
          lda #$01              ; 8-dir + bank $3b (speed $1f = 8.00 px/fr)
          sta ObjectDirMode,x
          lda #$0f
          sta $0340,x
          jsr MoveObjectWithSpeedAndDirection
        pla
        sta ObjectDirMode,x
        rts

;;; ObjectActionJump_40 (Blue Bat / Moth): $0c (1.75) -> $06, $0e (3.00) -> $0b
.org $b3f5
        .byte $06
.org $b42f
        .byte $0b

;;; Tomato speeds ($01->02, $06->07)
.org $b4b2
        .byte $02,$02,$02,$07,$02,$07,$02,$02

;;; BasicFlyer speeds ($0e,$0f,$0d,$0c -> $0b,$07,$09,$06)
.org $b54c
        .byte $0b,$07,$09,$06

;;; ================================================================
;;; Bank $1c ($8000..$9fff): Fast OAM delta-clear & DrawMetasprite
;;; ================================================================
.segment "1c"

;;; Fast OAM clear (_380a5 at $80a5..$80b3):
;;; Only clears from current OAM end ($10) up to previous frame's OAM end (PrevOamEnd),
;;; plus always clears the 8 sword-charge sparkle slots ($02e0..$02fc) when $10 <= $e0.
.org $80a5
        jsr FastClearUnusedOam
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
.assert * = $80b4

.reloc
FastClearUnusedOam:
        ldx $10
        beq @fullOam            ; $10 == 0 means all 64 sprites written this frame
        ;; If DrawAllObjectSpritesInternal didn't run in the last 1-2 frames
        ;; (e.g. death/continue, pause/inventory menu, shop, transition), do a full OAM clear.
        lda GlobalCounter
        sec
        sbc PrevOamFrame
        cmp #$03
        bcs @doFullClear
        lda #$f0
        ;; Always clear the 8 sword-charge sparkle slots $e0..$fc if $10 <= $e0
        cpx #$e1
        bcs @checkDelta
          sta $02e0
          sta $02e4
          sta $02e8
          sta $02ec
          sta $02f0
          sta $02f4
          sta $02f8
          sta $02fc
@checkDelta:
        ldy PrevOamEnd
        beq @clearToEnd         ; PrevOamEnd == 0 means clear all the way to $100
        sty $1d                 ; target end offset
        cpx $1d
        bcs @saveEnd            ; current >= prev: nothing to clear!
-         sta $0200,x
          inx
          inx
          inx
          inx
          cpx $1d
        bcc -
        bcs @saveEnd            ; always taken
@doFullClear:
        lda #$f0
@clearToEnd:
-         sta $0200,x
          inx
          inx
          inx
          inx
        bne -
@saveEnd:
        lda $10
        sta PrevOamEnd
        lda GlobalCounter
        sta PrevOamFrame
        rts
@fullOam:
        lda #$00
        sta PrevOamEnd
        lda GlobalCounter
        sta PrevOamFrame
        rts

;;; Fast DrawMetasprite inner loops ($832d..$83d7):
;;; - Uses `cpy $17` ($17 = tileCount * 4) instead of `dec $17` (-2 cyc/tile).
;;; - Dedicated fast path when not mirrored, not in slow terrain ($18 >= 0),
;;;   not behind BG ($19 == 0), and no pattern offset ($1a == 0): saves 14 cyc/tile!
.org $832d
DrawMetaspriteInner:
        bit $1c
        bpl +
          jmp FastDrawMirrored
+       lda $18
        bmi @slowEntry          ; in slow terrain/water -> need water-clip check
        lda $19
        ora $1a
        bne @slowEntry          ; behind BG or pattern offset -> general loop
        ;; ---- FAST INNER LOOP (most combat sprites: player, bosses, fireballs!) ----
@fastLoop:
        lda ($15),y             ; dx
        cmp #$80
        beq @fastExit
        clc
        adc $12
        sta $0203,x
        ror
        eor ($15),y
        bmi @fastSkip
        iny
        lda ($15),y             ; dy
        clc
        adc $13
        sta $0200,x
        iny
        lda ($15),y             ; attr ($19 == 0, no water clip)
        sta $0202,x
        iny
        lda ($15),y             ; pattern ($1a == 0)
        sta $0201,x
        iny
        inx
        inx
        inx
        inx
        beq @fastExit
        cpy $17
        bne @fastLoop
@fastExit:
        stx $10
        rts
@fastSkip:
        iny
        iny
        iny
        iny
        cpy $17
        bne @fastLoop
        stx $10
        rts
@slowEntry:
        jmp FastDrawGeneral
FREE_UNTIL $83d8

.reloc
FastDrawGeneral:
@loop:  lda ($15),y
        cmp #$80
        beq @exit
        clc
        adc $12
        sta $0203,x
        ror
        eor ($15),y
        bmi @skip
        iny
        lda ($15),y
        clc
        adc $13
        sta $0200,x
        iny
        lda ($15),y
        iny
        ora $19
        sta $0202,x
        and #$04
        bne @waterClip
@pat:   lda ($15),y
        clc
        adc $1a
        sta $0201,x
        iny
        inx
        inx
        inx
        inx
        beq @exit
        cpy $17
        bne @loop
@exit:  stx $10
        rts
@skip:  iny
        iny
        iny
        iny
        cpy $17
        bne @loop
        stx $10
        rts
@waterClip:
        bit $18
        bpl @pat
        stx $10
        rts

.reloc
FastDrawMirrored:
@loop:  lda ($15),y
        cmp #$80
        beq @exit
        eor #$ff
        sec
        sbc #$08
        sta $1c
        clc
        adc $12
        sta $0203,x
        ror
        eor $1c
        bmi @skip
        iny
        lda ($15),y
        clc
        adc $13
        sta $0200,x
        iny
        lda ($15),y
        iny
        ora $19
        eor #$40
        sta $0202,x
        and #$04
        bne @waterClip
@pat:   lda ($15),y
        clc
        adc $1a
        sta $0201,x
        iny
        inx
        inx
        inx
        inx
        beq @exit
        cpy $17
        bne @loop
@exit:  stx $10
        rts
@skip:  iny
        iny
        iny
        iny
        cpy $17
        bne @loop
        stx $10
        rts
@waterClip:
        bit $18
        bpl @pat
        stx $10
        rts

.endif ; _EXPAND_SPEEDS
