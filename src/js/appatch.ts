import {FlagSet} from './flagset';

export class ShuffleData {
  readonly wallMap: Map<string, number>;
  readonly keyItemNames: Map<string, string>;
  readonly tradeInMap: Map<string, string>;
  readonly rageId: number;
  readonly tornelId: number;
  readonly bossWeaknesses: Map<number, number>;
  readonly gbcCaveExits: Array<number>;
  readonly shopInventories: Map<number, Array<number>>;
  readonly thunderWarp: number;
  readonly wildwarps: Array<number>;
  readonly goaFloors: Array<[number, boolean]>;
  readonly lime_hint: string;
  readonly areaConnections: Map<string, string>;
  readonly houseConnections: Map<string, string>;
  readonly fromArchipelago: boolean;

  constructor(wallMap: Map<string, number>,
              keyItemNames: Map<string, string>,
              tradeInMap: Map<string, string>,
              rageId: number,
              tornelId: number,
              bossWeaknesses: Map<number, number>,
              gbcCaveExits: Array<number>,
              shopInventories: Map<number, Array<number>>,
              thunderWarp: number,
              wildwarps: Array<number>,
              goaFloors: Array<[number, boolean]>,
              lime_hint: string,
              areaConnections: Map<string, string>,
              houseConnections: Map<string, string>,
              fromArchipelago: boolean) {
    this.wallMap = wallMap;
    this.keyItemNames = keyItemNames;
    this.tradeInMap = tradeInMap;
    this.rageId = rageId;
    this.tornelId = tornelId;
    this.bossWeaknesses = bossWeaknesses;
    this.gbcCaveExits = gbcCaveExits;
    this.shopInventories = shopInventories;
    this.thunderWarp = thunderWarp;
    this.wildwarps = wildwarps;
    this.goaFloors = goaFloors;
    this.lime_hint = lime_hint;
    this.areaConnections = areaConnections;
    this.houseConnections = houseConnections;
    this.fromArchipelago = fromArchipelago;
  }
}

export function parseAPCrysJSON(
    patchDataJson: string,
    apJson?: string,
): [string, FlagSet, ShuffleData] {
  const patchData = JSON.parse(patchDataJson);
  const shuffleData = patchData['shuffle_data'] ?? {};
  const wallMap = new Map<string, number>(
      Object.entries(shuffleData['wall_map'] ?? {}).map(([k, v]) => [k, Number(v)]),
  );
  const keyItemNames = new Map<string, string>(
      Object.entries(shuffleData['key_item_names'] ?? {}).map(([k, v]) => [k, String(v)]),
  );
  const tradeInMap = new Map<string, string>(
      Object.entries(shuffleData['trade_in_map'] ?? {}).map(([k, v]) => [k, String(v)]),
  );
  const bossWeaknesses = new Map<number, number>();
  for (const [boss, weakness] of Object.entries(shuffleData['boss_weaknesses'] ?? {})) {
    bossWeaknesses.set(Number(boss), Number(weakness));
  }
  const shopInventories = new Map<number, Array<number>>();
  for (const [shop, inventory] of Object.entries(shuffleData['shop_inventories'] ?? {})) {
    shopInventories.set(Number(shop), Object.values(inventory as Record<string, number>).map(Number));
  }
  const areaConnections = new Map<string, string>(
      Object.entries(shuffleData['area_connections'] ?? {}).map(([k, v]) => [k, String(v)]),
  );
  const houseConnections = new Map<string, string>(
      Object.entries(shuffleData['house_connections'] ?? {}).map(([k, v]) => [k, String(v)]),
  );
  const flags = new FlagSet(patchData['flag_string'] ?? '@Standard');
  const seed = String(patchData['seed'] ?? '');
  const predetermined = new ShuffleData(
      wallMap,
      keyItemNames,
      tradeInMap,
      shuffleData['rage_trade'] ?? 0,
      shuffleData['tornel_trade'] ?? 6,
      bossWeaknesses,
      shuffleData['gbc_cave_exits'] ?? [],
      shopInventories,
      shuffleData['thunder_warp'] ?? 0,
      shuffleData['wildwarps'] ?? [],
      shuffleData['goa_floors'] ?? [],
      patchData['lime_hint'] ?? '',
      areaConnections,
      houseConnections,
      apJson != null,
  );
  return [seed, flags, predetermined];
}

/**
 * Zero-dependency ZIP reader (stored & deflate) for `.apcrys` archives.
 * Works identically in browser, Bun, and Node 18+ via Web Streams DecompressionStream.
 */
export async function parseAPCrysArchive(
    bytes: Uint8Array,
): Promise<[string, FlagSet, ShuffleData]> {
  const entries = await readZipEntries(bytes);
  const decoder = new TextDecoder('utf-8');
  const apBytes = entries.get('archipelago.json');
  const apJson = apBytes ? decoder.decode(apBytes) : undefined;
  const jsonBytes = entries.get('patch_data.json');
  let patchDataJson: string;
  if (jsonBytes) {
    patchDataJson = decoder.decode(jsonBytes);
  } else {
    const binBytes = entries.get('patch_data.bin');
    if (!binBytes) {
      throw new Error('Invalid .apcrys archive: missing patch_data.json and patch_data.bin');
    }
    const b64 = decoder.decode(binBytes).trim();
    patchDataJson = typeof Buffer !== 'undefined'
        ? Buffer.from(b64, 'base64').toString('utf-8')
        : atob(b64);
  }
  return parseAPCrysJSON(patchDataJson, apJson);
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressed as Uint8Array<ArrayBuffer>);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function readZipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find End of Central Directory record (0x06054b50)
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a valid ZIP/.apcrys file');
  const cdCount = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf-8');
  const out = new Map<string, Uint8Array>();

  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory');
    }
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      out.set(name, raw.slice());
    } else if (method === 8) {
      out.set(name, await inflateRaw(raw));
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
  }
  return out;
}
