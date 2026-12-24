/**
 * FamiTracker binary module (.bin) parser, square-channel swapper, rebaser,
 * and js65 relocatable assembly emitter.
 *
 * Adapted from FtRandoLib (Utility/FtmBinary.cs) by therealquantam,
 * targeting the FamiTracker / Dn-FamiTracker 6502 NES driver binary format.
 */

export interface FtmInstrument {
  flags: number;
  seqAddrs: Array<number | null>;
}

export interface FtmSong {
  baseAddr: number;
  frameListAddr: number;
  patternLength: number;
  speed: number;
  tempo: number;
  groovePos: number;
  initialBank: number;
  frameAddrs: number[];
  framePatAddrs: number[][];
}

function readU16LE(buf: Uint8Array, pos: number): number {
  if (pos < 0 || pos + 2 > buf.length) {
    throw new RangeError(`FtmBinary read out of bounds at offset 0x${pos.toString(16)} (len=0x${buf.length.toString(16)})`);
  }
  return buf[pos] | (buf[pos + 1] << 8);
}

function writeU16LE(buf: Uint8Array, pos: number, val: number): void {
  if (pos < 0 || pos + 2 > buf.length) {
    throw new RangeError(`FtmBinary write out of bounds at offset 0x${pos.toString(16)} (len=0x${buf.length.toString(16)})`);
  }
  buf[pos] = val & 0xff;
  buf[pos + 1] = (val >> 8) & 0xff;
}

export class FtmBinary {
  readonly data: Uint8Array;
  baseAddr: number;
  readonly numChans: number;

  songListAddr: number;
  instrListAddr: number;
  sampleMapAddr: number;
  samplesAddr: number;
  groovesAddr: number;

  readonly flags: number;
  readonly ntscSpeed: number;
  readonly palSpeed: number;

  readonly songAddrs: number[] = [];
  readonly instrAddrs: number[] = [];
  readonly songs: FtmSong[] = [];
  readonly instrs: FtmInstrument[] = [];

  constructor(data: Uint8Array, baseAddr = 0, numChans = 5) {
    if (data.length < 15) {
      throw new Error(`FTM binary too short (${data.length} bytes)`);
    }
    this.data = data.slice();
    this.baseAddr = baseAddr;
    this.numChans = numChans;

    this.songListAddr = readU16LE(this.data, 0);
    this.instrListAddr = readU16LE(this.data, 2);
    this.sampleMapAddr = readU16LE(this.data, 4);
    this.samplesAddr = readU16LE(this.data, 6);
    this.groovesAddr = readU16LE(this.data, 8);
    this.flags = this.data[10];
    this.ntscSpeed = readU16LE(this.data, 11);
    this.palSpeed = readU16LE(this.data, 13);

    // Parse instruments
    if (this.instrListAddr !== this.sampleMapAddr) {
      let pos = this.instrListAddr - baseAddr;
      const firstInstrAddr = readU16LE(this.data, pos);
      const numInstrs = (firstInstrAddr - this.instrListAddr) >> 1;
      if (numInstrs < 0 || numInstrs > 64) {
        throw new Error(`Invalid FTM instrument count: ${numInstrs}`);
      }
      for (let i = 0; i < numInstrs; i++) {
        this.instrAddrs.push(readU16LE(this.data, pos + i * 2));
      }
      for (const instrAddr of this.instrAddrs) {
        let ip = instrAddr - baseAddr;
        const flags = this.data[ip++];
        let chanMask = this.data[ip++];
        const seqAddrs: Array<number | null> = [];
        for (let c = 0; c < 5; c++) {
          if ((chanMask & 1) !== 0) {
            seqAddrs.push(readU16LE(this.data, ip));
            ip += 2;
          } else {
            seqAddrs.push(null);
          }
          chanMask >>= 1;
        }
        this.instrs.push({flags, seqAddrs});
      }
    }

    // Parse songs
    if (this.songListAddr !== this.instrListAddr) {
      const pos = this.songListAddr - baseAddr;
      const firstSongAddr = readU16LE(this.data, pos);
      const numSongs = (firstSongAddr - this.songListAddr) >> 1;
      if (numSongs < 0 || numSongs > 64) {
        throw new Error(`Invalid FTM song count: ${numSongs}`);
      }
      for (let i = 0; i < numSongs; i++) {
        this.songAddrs.push(readU16LE(this.data, pos + i * 2));
      }
      for (const songAddr of this.songAddrs) {
        let sp = songAddr - baseAddr;
        const frameListAddr = readU16LE(this.data, sp); sp += 2;
        const numFrames = this.data[sp++];
        const patternLength = this.data[sp++];
        const speed = this.data[sp++];
        const tempo = this.data[sp++];
        const groovePos = this.data[sp++];
        const initialBank = this.data[sp++];

        const frameAddrs: number[] = [];
        const flPos = frameListAddr - baseAddr;
        for (let f = 0; f < numFrames; f++) {
          frameAddrs.push(readU16LE(this.data, flPos + f * 2));
        }

        const framePatAddrs: number[][] = [];
        for (const frameAddr of frameAddrs) {
          const fp = frameAddr - baseAddr;
          const pats: number[] = [];
          for (let c = 0; c < numChans; c++) {
            pats.push(readU16LE(this.data, fp + c * 2));
          }
          framePatAddrs.push(pats);
        }

        this.songs.push({
          baseAddr,
          frameListAddr,
          patternLength,
          speed,
          tempo,
          groovePos,
          initialBank,
          frameAddrs,
          framePatAddrs,
        });
      }
    }
  }

  /** Returns true if the module contains DPCM sample data (which NES APU can only read from $c000..$ffff). */
  hasDpcmSamples(): boolean {
    return this.samplesAddr !== this.groovesAddr || this.sampleMapAddr !== this.samplesAddr;
  }

  /** Swap square 1 and square 2 pattern pointers for the specified song index. */
  swapSquareChans(songIdx: number): void {
    const song = this.songs[songIdx];
    if (!song) throw new RangeError(`Song index ${songIdx} out of range (songs=${this.songs.length})`);
    const doneFrameAddrs = new Set<number>();
    for (let f = 0; f < song.frameAddrs.length; f++) {
      const frameAddr = song.frameAddrs[f];
      if (doneFrameAddrs.has(frameAddr)) continue;
      doneFrameAddrs.add(frameAddr);
      const frame = song.framePatAddrs[f];
      const tmp = frame[0];
      frame[0] = frame[1];
      frame[1] = tmp;
      const fp = frameAddr - this.baseAddr;
      writeU16LE(this.data, fp, frame[0]);
      writeU16LE(this.data, fp + 2, frame[1]);
    }
  }

  /** Relocate all internal 16-bit LE pointers to a new CPU base address. */
  rebase(newAddr: number): void {
    const delta = newAddr - this.baseAddr;
    if (delta === 0) return;

    // Instruments
    for (let i = 0; i < this.instrAddrs.length; i++) {
      let ip = this.instrAddrs[i] + 2 - this.baseAddr;
      const seqAddrs = this.instrs[i].seqAddrs;
      for (let s = 0; s < seqAddrs.length; s++) {
        const seqAddr = seqAddrs[s];
        if (seqAddr != null) {
          const updated = (seqAddr + delta) & 0xffff;
          seqAddrs[s] = updated;
          writeU16LE(this.data, ip, updated);
          ip += 2;
        }
      }
      this.instrAddrs[i] = (this.instrAddrs[i] + delta) & 0xffff;
    }
    if (this.instrAddrs.length > 0) {
      const pos = this.instrListAddr - this.baseAddr;
      for (let i = 0; i < this.instrAddrs.length; i++) {
        writeU16LE(this.data, pos + i * 2, this.instrAddrs[i]);
      }
    }

    // Songs
    for (let s = 0; s < this.songAddrs.length; s++) {
      const songAddr = this.songAddrs[s];
      const song = this.songs[s];
      const doneFrames = new Set<number>();
      for (let f = 0; f < song.frameAddrs.length; f++) {
        const frameAddr = song.frameAddrs[f];
        const patAddrs = song.framePatAddrs[f];
        if (!doneFrames.has(frameAddr)) {
          doneFrames.add(frameAddr);
          const fp = frameAddr - this.baseAddr;
          for (let c = 0; c < patAddrs.length; c++) {
            patAddrs[c] = (patAddrs[c] + delta) & 0xffff;
            writeU16LE(this.data, fp + c * 2, patAddrs[c]);
          }
        } else {
          for (let c = 0; c < patAddrs.length; c++) {
            patAddrs[c] = (patAddrs[c] + delta) & 0xffff;
          }
        }
        song.frameAddrs[f] = (frameAddr + delta) & 0xffff;
      }

      const flPos = song.frameListAddr - this.baseAddr;
      for (let f = 0; f < song.frameAddrs.length; f++) {
        writeU16LE(this.data, flPos + f * 2, song.frameAddrs[f]);
      }

      song.frameListAddr = (song.frameListAddr + delta) & 0xffff;
      writeU16LE(this.data, songAddr - this.baseAddr, song.frameListAddr);
      song.baseAddr = (song.baseAddr + delta) & 0xffff;
      this.songAddrs[s] = (songAddr + delta) & 0xffff;
    }
    if (this.songAddrs.length > 0) {
      const pos = this.songListAddr - this.baseAddr;
      for (let s = 0; s < this.songAddrs.length; s++) {
        writeU16LE(this.data, pos + s * 2, this.songAddrs[s]);
      }
    }

    // Header
    this.songListAddr = (this.songListAddr + delta) & 0xffff;
    this.instrListAddr = (this.instrListAddr + delta) & 0xffff;
    this.sampleMapAddr = (this.sampleMapAddr + delta) & 0xffff;
    this.samplesAddr = (this.samplesAddr + delta) & 0xffff;
    this.groovesAddr = (this.groovesAddr + delta) & 0xffff;

    writeU16LE(this.data, 0, this.songListAddr);
    writeU16LE(this.data, 2, this.instrListAddr);
    writeU16LE(this.data, 4, this.sampleMapAddr);
    writeU16LE(this.data, 6, this.samplesAddr);
    writeU16LE(this.data, 8, this.groovesAddr);

    this.baseAddr = newAddr;
  }

  /**
   * Returns a map from byte offset -> relative offset (targetAddr - baseAddr)
   * for every internal 16-bit LE pointer inside the module.
   */
  collectPointerOffsets(): Map<number, number> {
    const ptrs = new Map<number, number>();
    const addPtr = (off: number) => {
      const val = readU16LE(this.data, off);
      ptrs.set(off, (val - this.baseAddr) & 0xffff);
    };

    // 5 header pointers
    for (let off = 0; off < 10; off += 2) addPtr(off);

    // Instrument list + instrument sequence pointers
    if (this.instrAddrs.length > 0) {
      const ilPos = this.instrListAddr - this.baseAddr;
      for (let i = 0; i < this.instrAddrs.length; i++) {
        addPtr(ilPos + i * 2);
        let ip = this.instrAddrs[i] + 2 - this.baseAddr;
        for (const seqAddr of this.instrs[i].seqAddrs) {
          if (seqAddr != null) {
            addPtr(ip);
            ip += 2;
          }
        }
      }
    }

    // Song list + frame list + frame pattern pointers
    if (this.songAddrs.length > 0) {
      const slPos = this.songListAddr - this.baseAddr;
      for (let s = 0; s < this.songAddrs.length; s++) {
        addPtr(slPos + s * 2);
        const songAddr = this.songAddrs[s];
        const song = this.songs[s];
        addPtr(songAddr - this.baseAddr); // frameListAddr
        const flPos = song.frameListAddr - this.baseAddr;
        for (let f = 0; f < song.frameAddrs.length; f++) {
          addPtr(flPos + f * 2);
          const fp = song.frameAddrs[f] - this.baseAddr;
          for (let c = 0; c < this.numChans; c++) {
            addPtr(fp + c * 2);
          }
        }
      }
    }

    return ptrs;
  }

  /**
   * Emits this FTM binary as a relocatable js65 assembly chunk so js65 handles
   * both bin-packing across segments and exact 16-bit pointer relocation.
   */
  emitJs65(label: string, segments: readonly string[]): string {
    const ptrs = this.collectPointerOffsets();
    const segList = segments.map(s => `"${s}"`).join(', ');
    const lines: string[] = [
      `.segment ${segList}`,
      `.reloc`,
      `${label}:`,
    ];

    let i = 0;
    const n = this.data.length;
    while (i < n) {
      if (ptrs.has(i)) {
        const words: string[] = [];
        while (i < n && ptrs.has(i) && words.length < 8) {
          const rel = ptrs.get(i)!;
          words.push(rel === 0 ? label : `${label} + $${rel.toString(16)}`);
          i += 2;
        }
        lines.push(`  .word ${words.join(', ')}`);
      } else {
        const bytes: string[] = [];
        while (i < n && !ptrs.has(i) && bytes.length < 16) {
          bytes.push(`$${this.data[i].toString(16).padStart(2, '0')}`);
          i++;
        }
        lines.push(`  .byte ${bytes.join(', ')}`);
      }
    }

    return lines.join('\n') + '\n';
  }
}
