window.global = window;
const upload = document.getElementById('pick-file');

const MAGIC = [0x43, 0x52, 0x59, 0x52, 0x32, 0x57, 0x4d, 0x00]; // "CRYR2WM\0"

const inesExpectedSize = (rom) => {
  if (
    rom.length < 16 ||
    rom[0] !== 0x4e || rom[1] !== 0x45 ||
    rom[2] !== 0x53 || rom[3] !== 0x1a
  ) {
    return null;
  }
  return 16 + (rom[6] & 4 ? 512 : 0) + (rom[4] << 14) + (rom[5] << 13);
};

const matchMagic = (buf, offset) => {
  if (offset < 0 || offset + MAGIC.length + 2 > buf.length) return false;
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[offset + i] !== MAGIC[i]) return false;
  }
  return true;
};

const tryReadV2At = (buf, offset) => {
  if (!matchMagic(buf, offset)) return null;
  const len = (buf[offset + MAGIC.length] << 8) | buf[offset + MAGIC.length + 1];
  if (len <= 0 || offset + MAGIC.length + 2 + len > buf.length) return null;
  try {
    const json = new TextDecoder().decode(
      buf.subarray(offset + MAGIC.length + 2, offset + MAGIC.length + 2 + len),
    );
    const parsed = JSON.parse(json);
    if (typeof parsed?.cfg !== 'string' || typeof parsed?.seed !== 'string') return null;
    return {
      format: 'v2',
      version: String(parsed.v ?? ''),
      seed: String(parsed.seed ?? '').toLowerCase(),
      crc: String(parsed.crc ?? '').toLowerCase(),
      cfg: String(parsed.cfg),
      cfgHash: String(parsed.cfgHash ?? '').toLowerCase(),
      name: typeof parsed.name === 'string' && parsed.name ? parsed.name : '',
    };
  } catch {
    return null;
  }
};

const read = (arr, index, len) => {
  const chars = [];
  for (let i = 0; i < len; i++) {
    chars.push(String.fromCharCode(arr[index + 2 * i]));
  }
  return chars.join('');
};

const readWatermark = (bytes) => {
  const expected = inesExpectedSize(bytes);
  if (expected != null && bytes.length > expected) {
    const trailing = tryReadV2At(bytes, expected);
    if (trailing) return trailing;
  }
  const scanLimit = bytes.length - (MAGIC.length + 2);
  for (let off = 0; off <= scanLimit; off++) {
    if (bytes[off] === MAGIC[0] && bytes[off + 1] === MAGIC[1]) {
      const found = tryReadV2At(bytes, off);
      if (found) return found;
    }
  }
  // Legacy v1 fallback: read interleaved Name-Entry computer text at $277d4..$2788d.
  const rom = expected != null ? bytes.subarray(16) : bytes;
  const version = read(rom, 0x277d4, 12).replace(/\s+$/, '').toLowerCase();
  const seed = read(rom, 0x277ec, 8).trim().toLowerCase();
  let flags = read(rom, 0x277ff, 23) + read(rom, 0x27800, 23);
  if (read(rom, 0x2782f, 23).trim()) {
    flags += read(rom, 0x2782f, 23) + read(rom, 0x27830, 23);
  }
  const crc = (read(rom, 0x27885, 4) + read(rom, 0x27886, 4)).toLowerCase();
  return {format: 'v1', version, seed, flags: flags.trim(), crc};
};

upload.addEventListener('change', () => {
  const file = upload.files[0];
  const reader = new FileReader();
  reader.addEventListener('loadend', () => {
    const bytes = new Uint8Array(/** @type {!ArrayBuffer} */ (reader.result));
    const wm = readWatermark(bytes);
    document.getElementById('filename').textContent = file.name;
    document.getElementById('hash').textContent = wm.version;
    document.getElementById('seed').textContent = wm.seed;
    document.getElementById('checksum').textContent = wm.crc;
    const sha = /\./.test(wm.version) ? wm.version : `sha/${wm.version}`;
    let query;
    let rerollQuery;
    if (wm.format === 'v2') {
      const label = wm.name ? `${wm.name} [${wm.cfgHash}]` : `[${wm.cfgHash}]`;
      document.getElementById('flags').textContent = `${label} ${wm.cfg}`;
      const baseParts = [`cfg=${wm.cfg}`];
      if (wm.name) baseParts.push(`name=${encodeURIComponent(wm.name)}`);
      rerollQuery = baseParts.join('&');
      query = [...baseParts, `seed=${wm.seed}`, `crc=${wm.crc}`].join('&');
    } else {
      document.getElementById('flags').textContent = wm.flags;
      rerollQuery = `flags=${wm.flags.replace(/ /g, '')}`;
      query = `${rerollQuery}&seed=${wm.seed}&crc=${wm.crc}`;
    }
    document.getElementById('query').textContent = query;
    const permalink = `https://crystalisrandomizer.com/${sha}/#${query}`;
    const link = document.getElementById('permalink');
    link.href = permalink;
    link.textContent = permalink;
    const rerollLink = `https://crystalisrandomizer.com/${sha}/#${rerollQuery}`;
    const reroll = document.getElementById('reroll');
    if (reroll) {
      reroll.href = rerollLink;
      reroll.textContent = rerollLink;
    }
  });
  reader.readAsArrayBuffer(file);
});
