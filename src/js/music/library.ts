/**
 * JSON5 music library parser and FamiTracker track metadata model.
 *
 * Adapted from FtRandoLib (Library/SoundTrack.cs, Importer/Song.cs, Importer/Importer.cs)
 * by therealquantam.
 */

export interface LibraryParserOptions {
  enabledOnly?: boolean;
  safeOnly?: boolean;
  ignoreExtraFields?: boolean;
  validUses?: ReadonlySet<string>;
  defaultUses?: readonly string[];
  defaultPrimarySquareChan?: number;
  defaultStreamingSafe?: boolean;
  defaultStartAddr?: number;
  maxModuleSize?: number;
}

export interface FtModule {
  readonly engine: 'ft';
  readonly title: string;
  readonly startAddr: number;
  readonly data: Uint8Array;
}

export interface MusicSong {
  readonly engine: 'native' | 'ft';
  readonly number: number;
  readonly title: string;
  readonly group?: string;
  readonly author?: string;
  readonly tags: Set<string>;
  readonly enabled: boolean;
  readonly uses: Set<string>;
  readonly primarySquareChan: number;
  readonly streamingSafe: boolean;
  readonly module: FtModule | null;
}

export class LibraryParseError extends Error {
  constructor(message: string, readonly path?: string) {
    super(path ? `${message} (at ${path})` : message);
    this.name = 'LibraryParseError';
  }
}

/** Decode standard base64 into Uint8Array (works in both browser and Bun/Node). */
export function decodeBase64(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new LibraryParseError('Invalid Base-64 string');
  }
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode Uint8Array to standard base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(bin);
}

/** Raw-deflate decompress using Web DecompressionStream (supported in modern browsers and Bun). */
export async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressed as BufferSource).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    await writePromise;
  } catch (err: any) {
    throw new LibraryParseError(`Failed to decompress deflate data: ${err?.message || err}`);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Raw-deflate compress using Web CompressionStream (supported in modern browsers and Bun). */
export async function deflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(raw as BufferSource).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Lightweight, zero-dependency JSON5 parser supporting comments, unquoted keys,
 * single-quoted strings, trailing commas, hex numbers, and line continuations.
 */
export function parseJson5(source: string): unknown {
  let i = 0;
  const n = source.length;
  let line = 1;
  let col = 1;

  function fail(msg: string): never {
    throw new LibraryParseError(`${msg} on line ${line}, position ${col}`);
  }

  const peek = () => (i < n ? source[i] : '');
  const next = () => {
    const ch = source[i++];
    if (ch === '\n') { line++; col = 1; } else { col++; }
    return ch;
  };

  const skipWs = () => {
    while (i < n) {
      const ch = source[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v' || ch === '\ufeff') {
        next();
      } else if (ch === '/' && source[i + 1] === '/') {
        next(); next();
        while (i < n && source[i] !== '\n') next();
      } else if (ch === '/' && source[i + 1] === '*') {
        next(); next();
        let closed = false;
        while (i < n) {
          if (source[i] === '*' && source[i + 1] === '/') {
            next(); next();
            closed = true;
            break;
          }
          next();
        }
        if (!closed) fail('Unterminated block comment');
      } else {
        break;
      }
    }
  };

  const parseString = (quote: string): string => {
    next(); // opening quote
    let out = '';
    while (i < n) {
      const ch = next();
      if (ch === quote) return out;
      if (ch === '\\') {
        if (i >= n) fail('Unexpected end of string');
        const esc = next();
        switch (esc) {
          case '\n': break;
          case '\r': if (peek() === '\n') next(); break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'v': out += '\v'; break;
          case '0': out += '\0'; break;
          case 'x': {
            const hex = source.slice(i, i + 2);
            if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail('Invalid \\x escape');
            next(); next();
            out += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          case 'u': {
            const hex = source.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid \\u escape');
            for (let k = 0; k < 4; k++) next();
            out += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          default: out += esc; break;
        }
      } else if (ch === '\n' || ch === '\r') {
        fail('Unescaped newline in string');
      } else {
        out += ch;
      }
    }
    fail('Unterminated string');
  };

  const parseIdent = (): string => {
    let out = '';
    while (i < n && /[A-Za-z0-9_$]/.test(source[i])) out += next();
    if (!out) fail(`Unexpected character '${peek()}'`);
    return out;
  };

  const parseNumber = (): number => {
    let raw = '';
    if (peek() === '+' || peek() === '-') raw += next();
    if (source[i] === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
      raw += next() + next();
      let digits = '';
      while (i < n && /[0-9a-fA-F]/.test(source[i])) digits += next();
      if (!digits) fail('Invalid hex literal');
      const val = parseInt(digits, 16);
      return raw.startsWith('-') ? -val : val;
    }
    while (i < n && /[0-9]/.test(source[i])) raw += next();
    if (peek() === '.') {
      raw += next();
      while (i < n && /[0-9]/.test(source[i])) raw += next();
    }
    if (peek() === 'e' || peek() === 'E') {
      raw += next();
      if (peek() === '+' || peek() === '-') raw += next();
      while (i < n && /[0-9]/.test(source[i])) raw += next();
    }
    const num = Number(raw);
    if (Number.isNaN(num)) fail(`Invalid number '${raw}'`);
    return num;
  };

  const parseValue = (): unknown => {
    skipWs();
    if (i >= n) fail('Unexpected end of input');
    const ch = peek();
    if (ch === '{') return parseObject();
    if (ch === '[') return parseArray();
    if (ch === '"' || ch === "'") return parseString(ch);
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) return parseNumber();
    const id = parseIdent();
    if (id === 'true') return true;
    if (id === 'false') return false;
    if (id === 'null') return null;
    if (id === 'Infinity') return Infinity;
    if (id === 'NaN') return NaN;
    fail(`Unexpected token '${id}'`);
  };

  const parseObject = (): Record<string, unknown> => {
    next(); // '{'
    const obj: Record<string, unknown> = {};
    skipWs();
    if (peek() === '}') { next(); return obj; }
    while (true) {
      skipWs();
      if (peek() === '}') { next(); return obj; }
      if (i >= n) fail("Unexpected end of input, expected '}'");
      const ch = peek();
      const key = (ch === '"' || ch === "'") ? parseString(ch) : parseIdent();
      skipWs();
      if (peek() !== ':') fail(`Expected ':' after key '${key}'`);
      next();
      obj[key] = parseValue();
      skipWs();
      if (peek() === ',') {
        next();
      } else if (peek() === '}') {
        next();
        return obj;
      } else {
        fail(`Unexpected character '${peek() || 'EOF'}' in object`);
      }
    }
  };

  const parseArray = (): unknown[] => {
    next(); // '['
    const arr: unknown[] = [];
    skipWs();
    if (peek() === ']') { next(); return arr; }
    while (true) {
      skipWs();
      if (peek() === ']') { next(); return arr; }
      if (i >= n) fail("Unexpected end of input, expected ']'");
      arr.push(parseValue());
      skipWs();
      if (peek() === ',') {
        next();
      } else if (peek() === ']') {
        next();
        return arr;
      } else {
        fail(`Unexpected character '${peek() || 'EOF'}' in array`);
      }
    }
  };

  const result = parseValue();
  skipWs();
  if (i < n) fail(`Additional text encountered after finished reading JSON content: '${peek()}'`);
  return result;
}

const MUSIC_INFO_KEYS = new Set([
  'enabled', 'title', 'author', 'tags', 'streaming_safe', 'primary_square_chan', 'uses',
]);
const MODULE_KEYS = new Set([...MUSIC_INFO_KEYS, 'start_addr', 'data', 'songs']);
const SONG_KEYS = new Set([...MUSIC_INFO_KEYS, 'number']);
const GROUP_KEYS = new Set([...MUSIC_INFO_KEYS, 'items']);
const LIB_KEYS = new Set(['single', 'groups']);

function checkExtraKeys(obj: Record<string, unknown>, allowed: Set<string>, path: string, ignoreExtra: boolean): void {
  if (ignoreExtra) return;
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      throw new LibraryParseError(`Could not find member '${k}'`, path);
    }
  }
}

function mergeTags(...lists: Array<string[] | undefined>): Set<string> {
  const tags = new Map<string, string>(); // lower -> canonical
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      if (!raw) continue;
      if (raw.startsWith('-')) {
        tags.delete(raw.slice(1).toLowerCase());
      } else {
        const clean = raw.startsWith('+') ? raw.slice(1) : raw;
        tags.set(clean.toLowerCase(), clean);
      }
    }
  }
  return new Set(tags.keys());
}

function parseStartAddr(val: unknown, path: string): number | undefined {
  if (val == null) return undefined;
  if (typeof val === 'number') return val | 0;
  if (typeof val === 'string') {
    const parsed = parseInt(val, 16);
    if (Number.isNaN(parsed)) throw new LibraryParseError(`Invalid hex value '${val}'`, path);
    return parsed;
  }
  throw new LibraryParseError('Invalid start_addr', path);
}

async function decodeModuleData(rawData: string, path: string): Promise<Uint8Array> {
  const DEFLATE_HDR = 'deflate:';
  try {
    if (rawData.startsWith(DEFLATE_HDR)) {
      const compressed = decodeBase64(rawData.slice(DEFLATE_HDR.length));
      return await inflateRaw(compressed);
    }
    return decodeBase64(rawData);
  } catch (err: any) {
    throw new LibraryParseError(`Error decoding 'data': ${err?.message || err}`, path);
  }
}

/**
 * Parse an FtRandoLib-compatible JSON5/JSON music library into FtSong entries.
 */
export async function parseFtLibrary(
  json5Text: string,
  opts: LibraryParserOptions = {},
): Promise<MusicSong[]> {
  const enabledOnly = opts.enabledOnly ?? true;
  const safeOnly = opts.safeOnly ?? false;
  const ignoreExtra = opts.ignoreExtraFields ?? false;
  const defaultUses = opts.defaultUses ?? ['Dungeon'];
  const defaultPrimarySq = opts.defaultPrimarySquareChan ?? 0;
  const defaultSafe = opts.defaultStreamingSafe ?? true;
  const defaultStartAddr = opts.defaultStartAddr ?? 0;
  const maxModSize = opts.maxModuleSize ?? 0x2000;

  const validUsesLower = opts.validUses
    ? new Map([...opts.validUses].map(u => [u.toLowerCase(), u]))
    : null;

  const root = parseJson5(json5Text);
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new LibraryParseError('Library root must be a JSON object');
  }
  const libObj = root as Record<string, unknown>;
  checkExtraKeys(libObj, LIB_KEYS, '', ignoreExtra);

  const songs: MusicSong[] = [];

  const loadModule = async (
    modRaw: unknown,
    grp: Record<string, unknown> | null,
    path: string,
  ): Promise<void> => {
    if (!modRaw || typeof modRaw !== 'object' || Array.isArray(modRaw)) {
      throw new LibraryParseError('Module entry must be an object', path);
    }
    const mod = modRaw as Record<string, unknown>;
    checkExtraKeys(mod, MODULE_KEYS, path, ignoreExtra);

    if (typeof mod.title !== 'string' || !mod.title) {
      throw new LibraryParseError("Required property 'title' not found", path);
    }
    const titlePath = `${path} (title '${mod.title}')`;
    if (typeof mod.data !== 'string') {
      throw new LibraryParseError("Required property 'data' not found", titlePath);
    }

    const rawBytes = await decodeModuleData(mod.data, titlePath);
    if (rawBytes.length > maxModSize) {
      throw new LibraryParseError(
        `FTM '${mod.title}' (${rawBytes.length} bytes) exceeds bank size (${maxModSize})`,
        titlePath,
      );
    }

    const grpTitle = grp && typeof grp.title === 'string' ? grp.title : null;
    const baseTitle = grpTitle ? `${grpTitle} - ${mod.title}` : mod.title;
    const startAddr = parseStartAddr(mod.start_addr, titlePath) ?? defaultStartAddr;
    const ftMod: FtModule = {
      engine: 'ft',
      title: baseTitle,
      startAddr,
      data: rawBytes,
    };

    const subSongs = Array.isArray(mod.songs) ? mod.songs : [];
    const count = Math.max(subSongs.length, 1);

    for (let idx = 0; idx < count; idx++) {
      let sObj: Record<string, unknown> | null = null;
      if (subSongs.length > 0) {
        const raw = subSongs[idx];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new LibraryParseError('Song entry must be an object', `${titlePath}.songs[${idx}]`);
        }
        sObj = raw as Record<string, unknown>;
        checkExtraKeys(sObj, SONG_KEYS, `${titlePath}.songs[${idx}]`, ignoreExtra);
        if (typeof sObj.title !== 'string') {
          throw new LibraryParseError("Required property 'title' not found", `${titlePath}.songs[${idx}]`);
        }
        if (typeof sObj.number !== 'number') {
          throw new LibraryParseError("Required property 'number' not found", `${titlePath}.songs[${idx}]`);
        }
      }

      const enabled = (sObj?.enabled ?? mod.enabled ?? grp?.enabled ?? true) as boolean;
      const streamingSafe = (sObj?.streaming_safe ?? mod.streaming_safe ?? grp?.streaming_safe ?? defaultSafe) as boolean;
      const primarySquareChan = (sObj?.primary_square_chan ?? mod.primary_square_chan ?? grp?.primary_square_chan ?? defaultPrimarySq) as number;
      const author = (sObj?.author ?? mod.author ?? grp?.author ?? undefined) as string | undefined;
      const tags = mergeTags(
        grp?.tags as string[] | undefined,
        mod.tags as string[] | undefined,
        sObj?.tags as string[] | undefined,
      );

      const rawUses = (
        (Array.isArray(sObj?.uses) && sObj.uses.length > 0 ? sObj.uses : null) ??
        (Array.isArray(mod.uses) && mod.uses.length > 0 ? mod.uses : null) ??
        (Array.isArray(grp?.uses) && grp.uses.length > 0 ? grp.uses : null) ??
        defaultUses
      ) as string[];

      const uses = new Set<string>();
      for (const u of rawUses) {
        if (validUsesLower) {
          const canon = validUsesLower.get(u.toLowerCase());
          if (!canon) {
            throw new LibraryParseError(`Invalid usage '${u}' in song '${baseTitle}'`, titlePath);
          }
          uses.add(canon);
        } else {
          uses.add(u);
        }
      }

      const songTitle = sObj ? `${baseTitle} - ${sObj.title as string}` : baseTitle;
      const songNum = sObj ? (sObj.number as number) : idx;

      if ((enabled || !enabledOnly) && (streamingSafe || !safeOnly)) {
        songs.push({
          engine: 'ft',
          number: songNum,
          title: songTitle,
          group: grpTitle ?? undefined,
          author,
          tags,
          enabled,
          uses,
          primarySquareChan,
          streamingSafe,
          module: ftMod,
        });
      }
    }
  };

  if (libObj.single != null) {
    if (!Array.isArray(libObj.single)) throw new LibraryParseError("'single' must be an array");
    for (let idx = 0; idx < libObj.single.length; idx++) {
      await loadModule(libObj.single[idx], null, `single[${idx}]`);
    }
  }

  if (libObj.groups != null) {
    if (!Array.isArray(libObj.groups)) throw new LibraryParseError("'groups' must be an array");
    for (let gIdx = 0; gIdx < libObj.groups.length; gIdx++) {
      const grpRaw = libObj.groups[gIdx];
      if (!grpRaw || typeof grpRaw !== 'object' || Array.isArray(grpRaw)) {
        throw new LibraryParseError('Group entry must be an object', `groups[${gIdx}]`);
      }
      const grp = grpRaw as Record<string, unknown>;
      checkExtraKeys(grp, GROUP_KEYS, `groups[${gIdx}]`, ignoreExtra);
      if (typeof grp.title !== 'string') {
        throw new LibraryParseError("Required property 'title' not found", `groups[${gIdx}]`);
      }
      const items = Array.isArray(grp.items) ? grp.items : [];
      for (let iIdx = 0; iIdx < items.length; iIdx++) {
        await loadModule(items[iIdx], grp, `groups[${gIdx}].items[${iIdx}]`);
      }
    }
  }

  return songs;
}

/**
 * Convenience helper to wrap a raw Dn-FamiTracker .bin file as a single-track JSON5 library.
 */
export async function wrapBinAsLibraryJson(
  title: string,
  bin: Uint8Array,
  opts: {uses?: string[]; author?: string; primarySquareChan?: number} = {},
): Promise<string> {
  const deflated = await deflateRaw(bin);
  const entry: Record<string, unknown> = {
    title,
    uses: opts.uses?.length ? opts.uses : ['Dungeon'],
    primary_square_chan: opts.primarySquareChan ?? 0,
    data: `deflate:${encodeBase64(deflated)}`,
  };
  if (opts.author) entry.author = opts.author;
  return JSON.stringify({single: [entry]}, null, 2);
}
