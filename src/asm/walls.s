;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; Patches to walls.  Includes
;;;  1. Crystalis has all elements
;;;  2. Refactor how walls are stored in the spawn tables:
;;;     - Invert wall susceptibility bits [->collision.s]
;;;     - Shooting walls are based on a spawn table bit
;;;     - Decouple element from spawned object
;;;  3. Optionally add an audible element-based 'tink' sound to walls

.segment "1a", "1b", "fe", "ff" ;.bank $34000 $8000:$4000

;;; Crystalis should have all elements, rather than none
;;; Since we now invert the handling for enemy immunity,
;;; this aligns enemies and walls nicely, Crystalis will
;;; also be able to break all walls now, too (if we get
;;; it working outside the tower, that is).
.org $9c6b
  .byte $0f


.ifdef _CUSTOM_SHOOTING_WALLS
;;; This is in object jump 07, replacing the hardcoded location check
.org $a864
  lda $06c0,x
  eor #$ff
  and #$10  ; set Z if the 10 bit was _set_, meaning we should shoot.
  nop
.endif


.segment "fe", "ff"

.org $e2ac ; normally loads object data for wall
  jsr SpawnWall

.reloc
SpawnWall:
  ;; Spawns a breakable wall.  The $2e byte (3rd) determines
  ;; several changes if type:$20 bit is set:
  ;;   id:$30 determines the spawned object, id:$03 is element
  ;;   type:$10 determine if it shoots (stored in $6c0,x)
  ;; Works together with _CUSTOM_SHOOTING_WALLS
  lda $2e
  and #$20
  bne +
   jmp LoadOneObjectDataInternal
  ;; Do extra processing
+ lda $2f
  and #$30
  lsr
  lsr
  lsr
  lsr
  pha
   adc #$d0 ; carry clear
   sta $11
   jsr LoadOneObjectDataInternal
   ;; 6c0,x gets some information about the wall:
   ;;  - the 10 bit indicates it shoots
   ;;  - the 03 bits store the original type/shape:
   ;;    0/1 for a normal wall, 2 for bridge, 3 for iron.
   ;;    We use this for audible tinks.
  pla
  sta $06c0,x
  lda $2e
  and #$fc    ; don't overwrite the type
  ora $06c0,x ; We check the $10 bit later
  sta $06c0,x
  ;; Store the inverse of the element's mask in 500,x
  lda $2f
  and #$03
  tay
  lda WallElements,y
  sta $0500,x
+ rts

.reloc
WallElements:
  .byte $0e,$0d,$0b,$07


;;; ====================================================================
;;; Lazy Off-Screen Wall/Bridge Eviction & Streaming
;;; ====================================================================
;;; Locations with 4+ walls/bridges split them out of the normal $0d..$19
;;; spawn slots and append them immediately after the $ff terminator in
;;; NpcData[$6c], terminated by a second $ff.  Only walls/bridges within
;;; the active 2x2 camera screen window ($03..$03+1, $05..$05+1) are
;;; materialized into dedicated slots $1a..$1d.  Runs ONLY on room load
;;; and camera screen-boundary crossing (5-17 cycles/frame otherwise).

.org $e0bd ; in AnimateBackgroundAndRespawn, replacing `jsr AnimateBackground`
  jsr AnimateBackgroundAndLazyWalls

.reloc
AnimateBackgroundAndLazyWalls:
  jsr AnimateBackground
  jmp MaybeUpdateLazyWalls

.reloc
InitLazyWalls:
  ;; Called from CheckForNpcSpawn when ($10),y == #$ff.
  ;; Check byte after $ff: if != $ff, lazy walls begin at Y+1.
  iny
  lda ($10),y
  cmp #$ff
  beq @None
  sty LazyWallOffset
  lda #$ff
  sta LastWallCamX
  lda #$00
  sta LazyWallSlotIdx+0
  sta LazyWallSlotIdx+1
  sta LazyWallSlotIdx+2
  sta LazyWallSlotIdx+3
  rts
@None:
  lda #$00
  sta LazyWallOffset
  rts

.reloc
MaybeUpdateLazyWalls:
  lda LazyWallOffset
  beq @DoneEarly
  lda $03               ; camera ScreenXHi
  cmp LastWallCamX
  bne @Update
  lda $05               ; camera ScreenYHi
  cmp LastWallCamY
  bne @Update
@DoneEarly:
  rts
@Update:
  lda $03
  sta LastWallCamX
  lda $05
  sta LastWallCamY
  ;; 1. Evict any lazy wall in slots $1a..$1d that is dead or scrolled out of
  ;;    the 2x2 camera screen window [$03..$03+1] x [$05..$05+1].
  ldx #$1a
@EvictLoop:
  lda $04a0,x
  beq @EvictClear
  lda $90,x
  sec
  sbc $03
  cmp #$02
  bcs @EvictDo
  lda $d0,x
  sec
  sbc $05
  cmp #$02
  bcc @EvictNext
@EvictDo:
  lda #$00
  sta $04a0,x
@EvictClear:
  lda #$00
  sta LazyWallSlotIdx-$1a,x
@EvictNext:
  inx
  cpx #$1e
  bne @EvictLoop
  ;; 2. Bank in NpcData (Bank 6) and load NpcData[$6c] pointer into ($10).
  jsr BankSwitch16k_Bank6
  lda CurrentLocation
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
+ lda $11
  bpl @Done
  ;; 3. Scan lazy wall entries starting at LazyWallOffset and spawn any
  ;;    in-range wall not already active in $1a..$1d.
  ldy LazyWallOffset
@ScanLoop:
  lda ($10),y           ; npc[0] = (sy << 4) | yt
  cmp #$ff
  beq @Done
  lsr
  lsr
  lsr
  lsr
  sec
  sbc $05
  cmp #$02
  bcs @Skip4
  iny
  lda ($10),y           ; npc[1] = (sx << 4) | xt
  dey
  lsr
  lsr
  lsr
  lsr
  and #$07
  sec
  sbc $03
  cmp #$02
  bcs @Skip4
  ;; In range: check if already active in $1a..$1d and locate first free slot.
  lda #$ff
  sta $15
  ldx #$1a
@CheckSlot:
  lda $04a0,x
  beq @SlotFree
  tya
  cmp LazyWallSlotIdx-$1a,x
  beq @Skip4
  bne @NextSlot
@SlotFree:
  bit $15
  bpl @NextSlot
  stx $15
@NextSlot:
  inx
  cpx #$1e
  bne @CheckSlot
  ldx $15
  bmi @Skip4            ; all 4 wall slots currently occupied
  tya
  sta LazyWallSlotIdx-$1a,x
  jsr TryNpcSpawn       ; reads 4 bytes at ($10),y and advances Y by 4
  jmp @ScanLoop
@Skip4:
  iny
  iny
  iny
  iny
  jmp @ScanLoop
@Done:
  rts
