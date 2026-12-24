import { describe, it, expect } from 'bun:test';
import { assemble, Cpu, link } from 'js65';
import { FtmBinary } from '../../src/js/music/ftm_binary';
import {
  decodeBase64,
  deflateRaw,
  encodeBase64,
  inflateRaw,
  LibraryParseError,
  parseFtLibrary,
  parseJson5,
  wrapBinAsLibraryJson,
} from '../../src/js/music/library';
import {
  emitCrystalisMusicAsm,
  getBuiltinSongs,
  selectCrystalisSongs,
  VALID_USES,
} from '../../src/js/music/crystalis_music';
import { Random } from '../../src/js/random';

// Minimal valid 5-channel FTM binary (matches FtRandoLib LibraryTests.cs test vector)
const MINIMAL_FTM_B64 = 'EAAPAA8ADwAPAAAQDrgLABIAGgABQAaWAAAcACYAKgAqACoAKgCIAAA/AD8=';

describe('music/library JSON5 & deflate', () => {
  it('parses JSON5 with comments, unquoted keys, trailing commas, hex numbers', () => {
    const obj = parseJson5(`{
      // line comment
      single: [
        {
          title: 'Test',
          /* block comment */
          start_addr: 0x8000,
          enabled: true,
        },
      ],
    }`) as any;
    expect(obj.single).toHaveLength(1);
    expect(obj.single[0].title).toBe('Test');
    expect(obj.single[0].start_addr).toBe(0x8000);
  });

  it('round-trips raw deflate', async () => {
    const raw = decodeBase64(MINIMAL_FTM_B64);
    const comp = await deflateRaw(raw);
    const decomp = await inflateRaw(comp);
    expect(decomp).toEqual(raw);
  });

  it('parses single and grouped libraries with tag inheritance and deflate: data', async () => {
    const raw = decodeBase64(MINIMAL_FTM_B64);
    const deflated = `deflate:${encodeBase64(await deflateRaw(raw))}`;
    const songs = await parseFtLibrary(`{
      single: [
        {
          title: "Solo",
          author: "Tester",
          uses: ["Overworld", "Dungeon"],
          tags: ["diverse"],
          data: "${deflated}",
        },
      ],
      groups: [
        {
          title: "Album",
          author: "Composer",
          tags: ["tagA", "tagB"],
          items: [
            {
              title: "Track 1",
              tags: ["-tagA", "+tagC"],
              primary_square_chan: 1,
              uses: ["Boss"],
              data: "${MINIMAL_FTM_B64}",
            },
          ],
        },
      ],
    }`, {validUses: VALID_USES});

    expect(songs).toHaveLength(2);
    expect(songs[0].title).toBe('Solo');
    expect(songs[0].tags.has('diverse')).toBe(true);
    expect(songs[0].module!.data).toEqual(raw);

    expect(songs[1].title).toBe('Album - Track 1');
    expect(songs[1].author).toBe('Composer');
    expect(songs[1].primarySquareChan).toBe(1);
    expect(songs[1].tags.has('taga')).toBe(false);
    expect(songs[1].tags.has('tagb')).toBe(true);
    expect(songs[1].tags.has('tagc')).toBe(true);
  });

  it('rejects missing data, extra fields, and invalid usages', async () => {
    await expect(parseFtLibrary(`{single: [{title: "NoData"}]}`)).rejects.toBeInstanceOf(LibraryParseError);
    await expect(parseFtLibrary(`{single: [{title: "Extra", data: "${MINIMAL_FTM_B64}", goat: true}]}`)).rejects.toBeInstanceOf(LibraryParseError);
    await expect(parseFtLibrary(`{single: [{title: "BadUse", uses: ["InvalidUse"], data: "${MINIMAL_FTM_B64}"}]}`, {validUses: VALID_USES})).rejects.toBeInstanceOf(LibraryParseError);
  });
});

describe('music/ftm_binary rebase, square swap & js65 relocation', () => {
  it('rebases and matches js65 assembled output byte-for-byte', () => {
    const raw = decodeBase64(MINIMAL_FTM_B64);
    const ftmRebased = new FtmBinary(raw, 0, 5);
    ftmRebased.rebase(0xa000);

    const ftmForAsm = new FtmBinary(raw, 0, 5);
    const asmSrc = [
      `.macpack common`,
      `.segment "39" :bank $39 :size $2000 :off $0000 :mem $a000`,
      `FREE "39" [$a000, $c000)`,
      ftmForAsm.emitJs65('FtMod_0', ['39']),
    ].join('\n');

    const assembled = assemble([{type: 'source', name: 'test.s', code: asmSrc}], {});
    if (!assembled.success) console.error('asmSrc errors:', assembled.messages);
    expect(assembled.success).toBe(true);
    const linked = link(assembled.modules, {baseRom: new Uint8Array(0x2000)}, 'binary');
    expect(linked.success).toBe(true);
    expect(linked.data.subarray(0, raw.length)).toEqual(ftmRebased.data);
  });

  it('swaps square channels cleanly', () => {
    const raw = decodeBase64(MINIMAL_FTM_B64);
    const ftm = new FtmBinary(raw, 0, 5);
    const before0 = ftm.songs[0].framePatAddrs[0][0];
    const before1 = ftm.songs[0].framePatAddrs[0][1];
    ftm.swapSquareChans(0);
    expect(ftm.songs[0].framePatAddrs[0][0]).toBe(before1);
    expect(ftm.songs[0].framePatAddrs[0][1]).toBe(before0);
  });
});

describe('music/crystalis_music selection & js65 emission', () => {
  it('selects songs including unified Shyron town region and emits linkable js65', async () => {
    const raw = decodeBase64(MINIMAL_FTM_B64);
    const libJson = await wrapBinAsLibraryJson('Custom Track', raw, {uses: ['Town', 'Dungeon', 'Boss']});
    const customSongs = await parseFtLibrary(libJson, {validUses: VALID_USES});
    const pool = [...getBuiltinSongs(), ...customSongs];

    const plan = selectCrystalisSongs(pool, new Random(42));
    expect(plan.songMap.size).toBeGreaterThan(10);
    // Shyron is region index 20 and should be assigned a Town song
    expect(plan.regionSongs.has(20)).toBe(true);

    const baseArea = new Uint8Array(0x100);
    const nativeAddrs = new Array<number>(32).fill(0x8c4c);
    const musicAsm = emitCrystalisMusicAsm(plan, baseArea, nativeAddrs, ['39', '3b']);

    const fullAsm = [
      `.macpack common`,
      `.segment "19" :bank $19 :size $2000 :off $0000 :mem $a000`,
      `.segment "39" :bank $39 :size $2000 :off $2000 :mem $a000`,
      `.segment "3b" :bank $3b :size $2000 :off $4000 :mem $a000`,
      `FREE "39" [$a000, $c000)`,
      `FREE "3b" [$a000, $c000)`,
      musicAsm,
    ].join('\n');

    const assembled = assemble([{type: 'source', name: 'music.s', code: fullAsm}], {});
    if (!assembled.success) console.error('fullAsm errors:', assembled.messages);
    expect(assembled.success).toBe(true);
    const linked = link(assembled.modules, {baseRom: new Uint8Array(0x6000)}, 'binary');
    if (!linked.success) console.error('link errors:', linked.messages);
    expect(linked.success).toBe(true);
  });
});
