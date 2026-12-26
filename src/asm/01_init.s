;;; smudge sha1 fd0dcde4f1708b30d5c3de1e463f1dde89c5cb64
;;; smudge off

;;; Initialization. This must come before all other modules.

;;; Provides OVERRIDE, FREE, FREE_UNTIL, RELOCATE, UPDATE_REFS, FALLTHROUGH
.macpack common

;;; Jumps to the given address on a different page.  When the
;;; jumped-to routine returns, it will continue with restoring the
;;; banks to their current contents, and then return back out to the
;;; caller.  Note that this costs 23 bytes.
;;;
;;; Restrictions:
;;;   - A and F will be wrecked before the jump completes
;;;   - A and F will be wrecked after the routine returns
;;;   - Double-returns are not allowed in the routine
;;; 
;;; Usage:
;;;   Label_3c:
;;;     FAR_JUMP Label
.macro FAR_JUMP_LO addr
        .assert addr < $a000
        ;; Set up the stack for multiple uses of the "rts trick".
        ;; The top of the stack will be the 1a address we want,
        ;; so that the call to BankSwich8k_8000 returns to there.
        ;; When that routine returns, it will jump into RestoreBanks,
        ;; which expects two banks to be at the top of the stack
        ;; (pulled from 6e and 6f).  Once that's done, 
        lda $6e
        pha
        lda $6f
        pha
        lda #>(RestoreBanks-1)
        pha
        lda #<(RestoreBanks-1)
        pha
        lda #>(addr-1)
        pha
        lda #<(addr-1)
        pha
        lda #^addr
        jmp BankSwitch8k_8000
.endmacro


;;; TODO - this macro is currently broken!
;; .macro MOVE bytes, segment, source
;;   .local S
;;   .pushseg segment
;;   .org source
;;   S = *
;;   .popseg
;;   .move bytes, S
;; .endmacro

.segment "00"   :bank $00 :size $2000 :off $00000 :mem $8000 :dedupe
.segment "01"   :bank $01 :size $2000 :off $02000 :mem $a000 :dedupe
.segment "02"   :bank $02 :size $2000 :off $04000 :mem $8000 :dedupe
.segment "03"   :bank $03 :size $2000 :off $06000 :mem $a000 :dedupe
.segment "04"   :bank $04 :size $2000 :off $08000 :mem $8000 :dedupe
.segment "05"   :bank $05 :size $2000 :off $0a000 :mem $a000 :dedupe
.segment "06"   :bank $06 :size $2000 :off $0c000 :mem $8000 :dedupe
.segment "07"   :bank $07 :size $2000 :off $0e000 :mem $a000 :dedupe
.segment "08"   :bank $08 :size $2000 :off $10000 :mem $8000 :dedupe
.segment "09"   :bank $09 :size $2000 :off $12000 :mem $a000 :dedupe
.segment "0a"   :bank $0a :size $2000 :off $14000 :mem $8000 :dedupe
.segment "0b"   :bank $0b :size $2000 :off $16000 :mem $a000 :dedupe
.segment "0c"   :bank $0c :size $2000 :off $18000 :mem $8000 :dedupe
.segment "0d"   :bank $0d :size $2000 :off $1a000 :mem $a000 :dedupe
.segment "0e"   :bank $0e :size $2000 :off $1c000 :mem $8000 :dedupe
.segment "0f"   :bank $0f :size $2000 :off $1e000 :mem $a000 :dedupe
.segment "10"   :bank $10 :size $2000 :off $20000 :mem $8000 :dedupe
.segment "11"   :bank $11 :size $2000 :off $22000 :mem $a000 :dedupe
.segment "12"   :bank $12 :size $2000 :off $24000 :mem $8000 :dedupe
.segment "13"   :bank $13 :size $2000 :off $26000 :mem $a000 :dedupe
.segment "14"   :bank $14 :size $2000 :off $28000 :mem $8000 :dedupe
.segment "14:a" :bank $14 :size $2000 :off $28000 :mem $a000 :dedupe
.segment "15"   :bank $15 :size $2000 :off $2a000 :mem $a000 :dedupe
.segment "16"   :bank $16 :size $2000 :off $2c000 :mem $8000 :dedupe
;;; 15..17 store messages, all accessed via the a000 slot
.segment "16:a" :bank $16 :size $2000 :off $2c000 :mem $a000 :dedupe
.segment "17"   :bank $17 :size $2000 :off $2e000 :mem $a000 :dedupe
.segment "18"   :bank $18 :size $2000 :off $30000 :mem $8000 :dedupe
.segment "19"   :bank $19 :size $2000 :off $32000 :mem $a000 :dedupe
.segment "1a"   :bank $1a :size $2000 :off $34000 :mem $8000 :dedupe
.segment "1b"   :bank $1b :size $2000 :off $36000 :mem $a000 :dedupe
.segment "1c"   :bank $1c :size $2000 :off $38000 :mem $8000 :dedupe
.segment "1d"   :bank $1d :size $2000 :off $3a000 :mem $a000 :dedupe
.segment "1e"   :bank $1e :size $2000 :off $3c000 :mem $c000 :dedupe
.segment "1f"   :bank $1f :size $2000 :off $3e000 :mem $e000 :dedupe

;;; Expanded rom segments??? consider doing these programmatically?
;;; Plane 4 - reserved for map data
.segment "20"   :bank $20 :size $2000 :off $40000 :mem $8000 :dedupe
.segment "21"   :bank $21 :size $2000 :off $42000 :mem $a000 :dedupe
.segment "22"   :bank $22 :size $2000 :off $44000 :mem $8000 :dedupe
.segment "23"   :bank $23 :size $2000 :off $46000 :mem $a000 :dedupe
.segment "24"   :bank $24 :size $2000 :off $48000 :mem $8000 :dedupe
.segment "24:a" :bank $24 :size $2000 :off $48000 :mem $a000 :dedupe
.segment "25"   :bank $25 :size $2000 :off $4a000 :mem $a000 :dedupe
.segment "26"   :bank $26 :size $2000 :off $4c000 :mem $8000 :dedupe
.segment "26:a" :bank $26 :size $2000 :off $4c000 :mem $a000 :dedupe
.segment "27"   :bank $27 :size $2000 :off $4e000 :mem $a000 :dedupe
;;; Plane 5 - reserved for map data
.segment "28"   :bank $28 :size $2000 :off $50000 :mem $8000 :dedupe
.segment "29"   :bank $29 :size $2000 :off $52000 :mem $a000 :dedupe
.segment "2a"   :bank $2a :size $2000 :off $54000 :mem $8000 :dedupe
.segment "2b"   :bank $2b :size $2000 :off $56000 :mem $a000 :dedupe
.segment "2c"   :bank $2c :size $2000 :off $58000 :mem $8000 :dedupe
.segment "2c:a" :bank $2c :size $2000 :off $58000 :mem $a000 :dedupe
.segment "2d"   :bank $2d :size $2000 :off $5a000 :mem $a000 :dedupe
.segment "2e"   :bank $2e :size $2000 :off $5c000 :mem $8000 :dedupe
.segment "2e:a" :bank $2e :size $2000 :off $5c000 :mem $a000 :dedupe
.segment "2f"   :bank $2f :size $2000 :off $5e000 :mem $a000 :dedupe
;;; Plane 6 - currently unused
.segment "30"   :bank $30 :size $2000 :off $60000 :mem $8000 :dedupe
.segment "31"   :bank $31 :size $2000 :off $62000 :mem $a000 :dedupe
.segment "32"   :bank $32 :size $2000 :off $64000 :mem $8000 :dedupe
.segment "33"   :bank $33 :size $2000 :off $66000 :mem $a000 :dedupe
.segment "34"   :bank $34 :size $2000 :off $68000 :mem $8000 :dedupe
.segment "34:a" :bank $34 :size $2000 :off $68000 :mem $a000 :dedupe
.segment "35"   :bank $35 :size $2000 :off $6a000 :mem $a000 :dedupe
.segment "36"   :bank $36 :size $2000 :off $6c000 :mem $8000 :dedupe
.segment "36:a" :bank $36 :size $2000 :off $6c000 :mem $a000 :dedupe
.segment "37"   :bank $37 :size $2000 :off $6e000 :mem $a000 :dedupe
;;; Plane 7 - available for code/data
;;;  - we move parts out of higher-value pages into here.
.segment "38"   :bank $38 :size $2000 :off $70000 :mem $8000 :dedupe
.segment "39"   :bank $39 :size $2000 :off $72000 :mem $a000 :dedupe
.segment "3a"   :bank $3a :size $2000 :off $74000 :mem $8000 :dedupe
.segment "3a:a" :bank $3a :size $2000 :off $74000 :mem $a000 :dedupe
.segment "3b"   :bank $3b :size $2000 :off $76000 :mem $a000 :dedupe
.segment "3c"   :bank $3c :size $2000 :off $78000 :mem $8000 :dedupe
.segment "3d"   :bank $3d :size $2000 :off $7a000 :mem $a000 :dedupe

;;; Note: we moved these when we expanded the rom.
.segment "fe"   :bank $1e :size $2000 :off $7c000 :mem $c000 :dedupe
.segment "ff"   :bank $1f :size $2000 :off $7e000 :mem $e000 :dedupe

.ifndef _CUSTOM_MUSIC
FREE "38" [$8000, $a000)
.else
FREE "38" [$9d54, $a000)
.endif
FREE "39" [$a000, $c000)
.ifndef _EXPAND_SPEEDS
FREE "3a" [$8000, $a000)
FREE "3b" [$a000, $c000)
.endif
FREE "3c" [$8000, $a000)
FREE "3d" [$a000, $c000)

;;; These are the fixed pages and should not be used!
;; .segment "3e"   :bank $3e :size $2000 :off $7c000 :mem $8000
;; .segment "3f"   :bank $3f :size $2000 :off $7e000 :mem $a000

;;; NOTE: These were used by the cleanup.s code to try to fix NMI.
;; .define NmiDisable $06 ; Set to 1 to disable NMI processing
;; .define NmiSkipped $07 ; Set to $06 if NMI was skipped
;; .define OamDisable $09 ; Set to $00 to have OAM run

PpuCtrlShadow := $00
PpuMaskShadow := $01

ScreenXLo   := $02
ScreenXHi   := $03
ScreenYLo   := $04
ScreenYHi   := $05

NmtBufReadOffset  := $0a
NmtBufWriteOffset := $0b
NmtBufTempValue   := $0c

GameMode         := $41
BankSelectShadow := $50
ScreenMode       := $51
CurrentLocation  := $6c
PrgBank8000      := $6e
PrgBankA000      := $6f

ObjectRecoil = $340
ObjectAtk = $3e0
PlayerAtk = $3e1
ObjectDef = $400
ObjectGold = $500
ObjectExp = $520
; PlayerExp - 16bit number (includes $705). This value was changed so that instead of
; starting at zero and counting up to ExpToNextLevel, it will start at ExpToNextLevel
; and count down.
PlayerMaxExp = $706 ; unused

ObjectDirMode = $61a0           ; added in rando (32 bytes $61a0..$61bf: bits 7..6 = dirMode, bit 0 = speed_hi bank)
PaletteCacheData = $61c0        ; added in rando (32 bytes $61c0..$61df: cached $6140..$615f)
PaletteCacheKey = $61e0         ; added in rando (10 bytes $61e0..$61e9: $07e0..$07e8 + $11)
PaletteCacheValid = $61ea       ; added in rando ($5a when cache valid)
VectorDir32 = $61eb             ; added in rando (32-dir angle output from VectorBetweenObjectsXY)
PrevOamEnd = $61ec              ; added in rando (previous frame OAM end offset for delta clear)
PrevOamFrame = $61ed            ; added in rando (GlobalCounter of previous OAM frame)
LazyWallOffset = $61ef          ; added in rando (0=none, else NpcData byte offset)
LastWallCamX = $61f0            ; added in rando (cached camera ScreenXHi, $ff=dirty)
LastWallCamY = $61f1            ; added in rando (cached camera ScreenYHi)
LazyWallSlotIdx = $61f2         ; added in rando (4 bytes $61f2..$61f5 for slots $1a..$1d)
PlayerPrevLocation = $61f6      ; added in rando (location of stashed position)
PlayerPrevXLo = $61f7           ; added in rando (previous-frame player position)
PlayerPrevXHi = $61f8           ; added in rando
PlayerPrevYLo = $61f9           ; added in rando
PlayerPrevYHi = $61fa           ; added in rando
WarriorRingStabCounter = $61fb  ; added in rando
PlayerStandingTimer = $61fc     ; added in rando
InvSwords = $6430
InvConsumables = $6440
InvPassive = $6448
InvQuest = $6450
InvMagic = $6458
SlotFlagsStart = $64a0
ItemFlagsStart = $64c0
Difficulty = $648f         ; requires defrag! (flags 078 .. 07f)

; 0000 0eed - Bit pattern for flags
;       ||^-- Redisplay difficulty
;       |^--- Update Enemy HP stats
;       ^---- If 1 draw the data, if 0 clear the field.
ShouldRedisplayUI = $61ff
UPDATE_DIFFICULTY = %000000001
DRAW_ENEMY_STATS  = %000000010

SelectedConsumableIndex = $642c
SelectedQuestItemIndex  = $642e

EnemyHPRamStart     = $6a10
; These are offset by $0d since enemy objects only load from $0d - $1f
ObjectNameId        = $6a10 - $0d ; 18 bytes from $10 - $22 used to look up this object's name.
ObjectMaxHPLo       = $6a22 - $0d ; 18 bytes from $22 - $34
ObjectMaxHPHi       = $6a34 - $0d ; 18 bytes from $34 - $46
CurrentEnemySlot    = $6a46 ; 1 byte. Stores the most recent attacked enemy (or zero if we need to clear)
PreviousEnemySlot   = $6a47 ; 1 byte. Stores the previous attacked slot (to determine if the )
RecentEnemyObjectId = $6a48 ; 1 byte. Used to determine if the name has changed since the previous enemy.
RecentEnemyMaxHP    = $6a49 ; 2 bytes 49-4a
RecentEnemyMaxHPLo  = RecentEnemyMaxHP
RecentEnemyMaxHPHi  = RecentEnemyMaxHP+1
RecentEnemyCurrHP   = $6a4b ; 2 bytes 4b-4c
RecentEnemyCurrHPLo = RecentEnemyCurrHP
RecentEnemyCurrHPHi = RecentEnemyCurrHP+1
EnemyHPRamEnd       = RecentEnemyCurrHP+2
EnemyHPRamLen       = EnemyHPRamEnd - EnemyHPRamStart

; Constants used in DisplayNumberInternal for the NumericDisplays LUT
; These are including the overrides done in the randomizer
DISPLAY_NUMBER_LEVEL1   = $00 ; Level in Status Bar
DISPLAY_NUMBER_MONEY    = $01
DISPLAY_NUMBER_EXP      = $02
DISPLAY_NUMBER_MAXMP    = $03 ; Replaces ExpLeft
DISPLAY_NUMBER_MP       = $04
DISPLAY_NUMBER_ENEMYHP  = $05 ; Replaces MaxMP
DISPLAY_NUMBER_SCALING  = $06 ; Replaces Level (Menu)
DISPLAY_NUMBER_HP       = $07
DISPLAY_NUMBER_MAXHP    = $08
DISPLAY_NUMBER_ATTACK   = $09
DISPLAY_NUMBER_DEF1     = $0a
DISPLAY_NUMBER_BUYCOST  = $0b
DISPLAY_NUMBER_INNCOST  = $0c
DISPLAY_NUMBER_PAWNVAL  = $0d
DISPLAY_NUMBER_LEVEL2   = $0e ; Level in Menu replaces Unused
DISPLAY_NUMBER_ENEMYMAX = $0f ; Replaces Unused
DISPLAY_NUMBER_DEF2     = $10

SHOP_COUNT        = 11
SCALING_LEVELS    = 48

.ifdef _UNIDENTIFIED_ITEMS
SORT_START_ROW    = 3
.else
SORT_START_ROW    = 2
.endif

.ifdef _STATS_TRACKING
;;;-------------
; layout of the stats SRAM is as follows

;; The follow stats are NOT checkpointed because they persist between reloads
StatTrackingBase  = $7010

StatTimer   = StatTrackingBase
StatTimerLo = StatTimer
StatTimerMd = StatTimer + 1
StatTimerHi = StatTimer + 2
; number of deaths
StatsDeaths = StatTimer + 3
; number of soft resets
StatsResets = StatsDeaths + 1

;; marks the start of the data that should be checkpointed
;; Anything below will be copied into a duplicate when a checkpoint is made
;; and loaded from the duplicate when the game is reloaded from checkpoint
CheckpointBase    = StatsResets + 1
; number of event timestamps
TimestampCount    = CheckpointBase
; array of each event ordered by when they happen
TimestampTypeList = TimestampCount + 1
TimestampTypeListEnd = TimestampTypeList + TS_COUNT
; Timestamp of each event, this is indexed by the order of events above
TimestampList     = TimestampTypeListEnd + 1
TimestampListEnd  = TimestampList + TS_COUNT * 3
; number of checks made
StatsChecks = TimestampListEnd + 1
; bit mask of each mimic encountered
StatsMimics   = StatsChecks + 1
StatsMimicsLo = StatsMimics
StatsMimicsHi = StatsMimicsLo + 1
CheckpointEnd = StatsMimicsHi + 1

PERMANENT_LENGTH  = CheckpointBase - StatTrackingBase
CHECKPOINT_LENGTH = (CheckpointEnd - CheckpointBase)
CHECKPOINT = CHECKPOINT_LENGTH

; All Timestamp types listed below for reference
; Bosses
; TsVamp1        = $00
; TsInsect       = $01
TsKelbesque1   = $02
TsSabera1      = $04
TsMado1        = $05
TsKelbesque2   = $06
TsSabera2      = $07
TsMado2        = $08
TsKarmine      = $09
TsDraygon1     = $0a
TsDraygon2     = $0b
; TsVampire2     = $0c
; TsDyna         = $0d
; Items
TsFlight       = $03 ; replaces unused Rage slot
TsBowMoon      = $00 ; replaces Vamp1
TsBowSun       = $01 ; replaces Insect
TsBowTruth     = $0c ; replaces Vamp2
TsWindSword    = $0e
TsFireSword    = $0f
TsWaterSword   = $10
TsThunderSword = $11
TsCrystalis    = $12
; Other
TsComplete     = $0d ; replaces DYNA
TS_COUNT       = $13

.endif

.ifdef _ARCHIPELAGO
; Archipelago <-> BizHawkClient communication RAM (inside save-copied $64e0..$657f;
; note $657f is used by Stom fight).
ArchipelagoItemMetaData              = $657a
ArchipelagoStatusFlag                = $657b
ArchipelagoItemGet                   = $657c
ArchipelagoConsumablesReceivedIdx    = $657d
ArchipelagoNonConsumablesReceivedIdx = $657e
.endif ; _ARCHIPELAGO

.ifdef _CROWD_CONTROL
CrowdControlFlag              = $6220
CrowdControlQueue             = $6221
CrowdControlStatusBarUpdate   = $6222
.endif ; _CROWD_CONTROL

;;; see http://www.6502.org/tutorials/6502opcodes.html#BIT
;;; note: this is dangerous if it would result in a register read
.define SKIP_TWO_BYTES .byte $2c

;;; Various free sections

;;; another 256 free in map space
FREE "0b" [$bf00, $c000)        ; 17f00 .. 18000
;;; ~80 bytes free in middle of SFX data that could be used on npc data page?
FREE "0c" [$83fc, $844d)        ; 183fc .. 1844d
;;; empty space at end of npcdata
FREE "0d" [$aba3, $ac00)        ; 1aba3 .. 1ac00
;;; empty space at end of objectdata (but mapdata 0 is still after in segment)
FREE "0d" [$be91, $bff0)        ; 1aba3 .. 1ac00

;;; 58 bytes of free/unused space at start of itemuse jump
FREE "0e" [$8399, $83d3)
;;; 16 bytes of free/unused space in middle of itemuse jump
FREE "0e" [$83eb, $83fb)
;;; 30 bytes of free/unused space at end of itemuse jump
FREE "0e" [$841b, $8439)

;;; TODO - move these into ROM - as we discover they're unused,
;;; free them directly there... (could allow for defragging).
;;; Free space in middle of spawn condition table (lots of unused IDs)
FREE "0e" [$86f2, $86fc)
FREE "0e" [$86fe, $8760)

;;; Free bytes in middle of dialog table
FREE "0e" [$8a6f, $8a79)
FREE "0e" [$8a7b, $8ae3)

;;; TreasureChestSpawnTable no longer needed

;;; Also frees the first HALF of the ItemGetTable, which is identity
;;; This leads to some tricky business, since we end up indexing into
;;; the table only starting at index $49, so that $9d66 is the base,
;;; even though that's inside the freed section.
FREE "0e" [$9c82, $9daf)

;;; Treasure chest spawn flags also unneeded
FREE "0f" [$a106, $a17a)
;;; Free space at end of trigger data
FREE "0f" [$a3c0, $a3f0)

;;; Debug mode (note: requires patch at 1fde4)
FREE "0f" [$bf46, $c000)

;;; Unused subroutine
FREE "10" [$8a37, $8a5a)
;;; Unused space at end of item name table 21471
FREE "10" [$9471, $9500)

;;; Unused subroutine
FREE "13" [$a4b3, $a4bf)
;;; Unused bytes after some of the intro menu graphics
FREE "13" [$b88d, $b900)
;;; A few unused bytes at the end of the page
FREE "13" [$bff2, $c000)

;;; Random unused data table
FREE "14" [$8520, $8528)

;;; NOTE: there's space here, but we glob it into the space
;;; recovered from defragging MapData... if we want it back
;;; we'll need to change the "end" address there.
;.org $17cfa
;;; just over 256 bytes free in map space
;.assert < $17e00

;;; DMC changes, remove unused DMC configurations.
FREE "18" [$8be0, $8c0c)

;;; Some unused bytes
FREE "1a" [$8b7c, $8b7f)

FREE "1b" [$a086, $a0a3)


FREE "fe" [$c446, $c482)
;;; Random uncovered 6 bytes between dialog actions
FREE "fe" [$d196, $d19c)
;;; Recovered from item/trigger jump 08 (get paralysis)
FREE "fe" [$d654, $d659)
;;; Recovered from other item/trigger jumps (06/11, 0b, 0c, 0d, 0e, 0f,
FREE "fe" [$d6d5, $d746)

FREE "ff" [$f9ba, $fa00) ; first byte of DMC sample actually matters
FREE "ff" [$fa01, $fe00) ; rts at 3fe00 is important
FREE "ff" [$fe01, $fe16)
FREE "ff" [$fe18, $fe78) ;; NOTE: 3fe2e might be safer than 3fe18
FREE "ff" [$ff44, $ff80)
FREE "ff" [$ffe3, $fffa)

;;; Patch the DMC Sample to start with FF to eliminate the buzz
.segment "ff"
.org $fa00
  .byte $ff

;;; Explicitly declare some addresses we're writing directly.
;;; NOTE: Many of these could be made .reloc and then just export
;;; the address?

;;; Map screens
.macro RESERVE_MAPS
  .repeat 64, I
  .org ($8000+(I<<8))
    .res $f0
  .endrep
.endmacro

.segment "00","01"
RESERVE_MAPS
.segment "02","03"
RESERVE_MAPS
.segment "04","05"
RESERVE_MAPS
.segment "06","07"
RESERVE_MAPS
.delmacro RESERVE_MAPS

;;; NPC data
.segment "04","05"
.repeat 64, I
.org ($8000 + (I<<8) + $f0)
  .res 16
.endrep

;;; Tileset
.segment "08","09"
.org $8000
  .res $2000
.org $a000
  .res $2000

;;; MapData index table (and shop screens)
.segment "0a"
.org $8000 
  .res $300 ; Shop screens
.org $8300
  .res $200 ; MapData

;;; Spawn tables
.segment "0c"
.org $9201
  .res $200

;;; Object data table index
.segment "0d"
.org $ac00
  .res $200

.segment "0e"

;;; ItemUseJump (this is a mess because we free chunks of it)
.org $83d3
  .res ($83eb - *)
.org $83fb
  .res ($841b - *)

;;; NPC spawn conditions
.org $85e0
  .res $112 ; NOTE: gap between 86f2..86fc repurposed
.org $86fc
  .res 2    ; Mesia
.org $8760
  .res 26   ; Boss spawns
.org $895d
  .res ($8ae5 - *)  ; Dialog

;;; Telepathy
.org $8213
  .res 7            ; Required level
.org $822f
  .res $40          ; Result table (i.e. the RNG)
.org $98f4
  .res $100         ; Location table
  .res ($9b00 - *)  ; Main table

;;; Item tables
.org $9b00
  .res ($9be2 - *)  ; Item Get indirection
  .res ($9c82 - *)  ; Item Use indirection
  ;; NOTE: [9c82 .. 9daf] is freed above (made more efficient in asm)
.org $9daf
  .res ($9de6 - *)  ; get-to-item table
  ;; NOTE: [9de6 .. a106] is freed in item.ts

;;; Triggers (main table)
.segment "0f"
.org $a17a
  .res $100

;;; Boss kills
.segment "0f"
.org $b7c1
  .res 14 * 5 ; graphics restore table
.org $b95d
  .res 14 ; location indexes for 14 bosses
.org $b96b
  .res 28 ; pointers for 14 bosses (actual data is reloc)

;;; Inventory item data
.segment "10"
.org $8ff0
  .res $4b ; bitmap data about droppability, palette, etc
  .res $4b ; equipped item id
  .res $4a * 2 ; menu name addresses

;;; Ad hoc spawn table
.segment "14"
.org $9c00
  .res $60 * 4

;;; Checkpoint locations table
.segment "17"
.org $bf00
  .res $100

;;; Attack/defese/misc data
.segment "1a"
.org $8bc0
  .res 9 ; armor defense
.org $8bc9
  .res 9 ; shield defense
.org $9691
  .res 24 * 4 ; hitboxes
.org $97e4
  .res 64 ; RNG table
FREE "1a" [$8f6e, $972d) ; Moved to 3c in collision.s and others

;;; Metasprite rendering code + data
.segment "1c","1d"
.org $845c ; Old MetaspriteTable (relocated to $bd00..$beff)
FREE_UNTIL $bd00
.org $bd00
  .res $200
FREE_UNTIL $c000

;;; New extended map screens
.segment "20","21"
.org $8000
  .res $2000
.org $a000
  .res $2000
.segment "22","23"
.org $8000
  .res $2000
.org $a000
  .res $2000
.ifndef _CUSTOM_MUSIC
.segment "24","25"
.org $8000
  .res $2000
.org $a000
  .res $2000
.segment "26","27"
.org $8000
  .res $2000
.org $a000
  .res $2000
.endif
.segment "28","29"
.org $8000
  .res $2000
.org $a000
  .res $2000
.segment "2a","2b"
.org $8000
  .res $2000
.ifndef _CUSTOM_MUSIC
.org $a000
  .res $2000
.segment "2c","2d"
.org $8000
  .res $2000
.org $a000
  .res $2000
.segment "2e","2f"
.org $8000
  .res $2000
.org $a000
  .res $2000
.endif

;;; Moved collision routines (collision.s)
.segment "3c"
        ;; Nothing to reserve

;;; Enemy names index table (for HUD) and extended metasprite table
.segment "3d"
.org $a000
  .res $200
.org $bd00
  .res $200

.segment "fe"
;;; Wild warp table
.org $cbec
  .res 16
;;; Town warp table
.org $dc58
  .res 12


;;; Rewrite the page boundary to avoid code crossing it.
;;; This is equivalent to the original, but 6 bytes shorter
;;; and doesn't cross the boundary (TODO - why did we care
;;; about that??? maybe it was something about a limitation
;;; in how the assembler handles cross-segment chunks?)
.segment "12", "13"
.org $9fef
  ;; Need to fit this in 17 bytes
  sta $09     ; 85 09
  ldy #$03    ; a0 04
- sta $06f0,y ; 99 f0 06
  sta $0002,y ; 99 02 00
  dey         ; 88
  bpl -       ; 10 f7
  jmp $a005   ; 4c 05 a0
FREE_UNTIL $a000
.org $a000
FREE_UNTIL $a005

;;; This makes an easy way to insert a breakpoint anywhere.
;;; Just break at 7fff0 (or 7fff1, etc)
.segment "ff"
.define DEBUGGER jsr Debugger
.define DEBUGGER1 jsr Debugger+1
.define DEBUGGER2 jsr Debugger+2
.org $fff0
Debugger:
  .repeat 10
    rts
  .endrepeat
