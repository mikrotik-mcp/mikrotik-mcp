/**
 * Run with bun scripts/build-ip-db.ts to rebuild assets/iplocation/{city,asn}.mmdb.
 * Optional: --reconcile-ip 185.129.109.13 checks just that address during a full rebuild.
 * By default, check one address per conflicting source prefix. Confirmed answers
 * supply location and network fields for the prefix; a targeted run changes only the checked IP.
 * This can involve many single-IP requests on the first full run. Successful
 * lookups are cached without expiry and exported to ipquery.json.
 * Source downloads are cached and verified against GitHub release SHA-256 digests.
 */
import { buildBanner, buildLog, buildStage, startProgress, endProgress } from "./ip-db-log";
import { Database } from "bun:sqlite";
import ipaddr from "ipaddr.js";
import { isIP } from "node:net";
import { join } from "node:path";
import { file, write, sleep, CryptoHasher } from "bun";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  statSync,
  openSync,
  closeSync,
  writeFileSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Reader } from "maxmind";

const RELEASE = "https://api.github.com/repos/sapics/ip-location-db/releases/tags/latest";
const CACHE = join(import.meta.dir, "../.cache/ip-location-db");
const OUTPUT = join(import.meta.dir, "../assets/iplocation");

const sourceFile = /^(.+-(city|country|asn)-ipv[46])\.csv(?:\.gz)?$/;
const ATTRIBUTION =
  "Merged from github.com/sapics/ip-location-db. This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com. IP geolocation by DB-IP (https://db-ip.com), CC BY 4.0.";

// ───────────────────────────── MMDB writer ─────────────────────────────

/** Unsigned integer with an explicit MMDB type (5 = uint16, 6 = uint32, 9 = uint64). */
class UInt {
  constructor(
    readonly type: 5 | 6 | 9,
    readonly value: number,
  ) {}
}

function head(type: number, size: number): number[] {
  const ext = type > 7 ? [type - 7] : [];
  const tag = type > 7 ? 0 : type << 5;
  if (size < 29) return [tag | size, ...ext];
  if (size < 285) return [tag | 29, ...ext, size - 29];
  size -= 285;
  if (size < 65536) return [tag | 30, ...ext, size >> 8, size & 255];
  throw new Error("MMDB value too large.");
}

function pointer(p: number): number[] {
  if (p < 2048) return [0x20 | (p >> 8), p & 255];
  if (p < 526336) {
    p -= 2048;
    return [0x28 | (p >> 16), (p >> 8) & 255, p & 255];
  }
  if (p < 134744064) {
    p -= 526336;
    return [0x30 | (p >> 24), (p >> 16) & 255, (p >> 8) & 255, p & 255];
  }
  return [0x38, p >>> 24, (p >> 16) & 255, (p >> 8) & 255, p & 255];
}

/** MMDB data section. Repeated strings, maps and arrays are stored once and shared by pointer. */
class Encoder {
  private bytes = new Uint8Array(1 << 16);
  private seen = new Map<string, number>();
  length = 0;
  constructor(private share: boolean) {}

  /** Stores `value` as a standalone item (once) and returns its offset. */
  put(value: unknown): number {
    const key = JSON.stringify(value);
    let offset = this.seen.get(key);
    if (offset === undefined) {
      const item = this.item(value); // stores shared children first
      if (this.length + item.length > this.bytes.length) {
        const grown = new Uint8Array(this.bytes.length * 2 + item.length);
        grown.set(this.bytes);
        this.bytes = grown;
      }
      offset = this.length;
      this.bytes.set(item, offset);
      this.length += item.length;
      this.seen.set(key, offset);
    }
    return offset;
  }

  result() {
    return this.bytes.subarray(0, this.length);
  }

  private child(value: unknown): number[] {
    const inline =
      !this.share ||
      typeof value === "number" ||
      value instanceof UInt ||
      (typeof value === "string" && value.length < 4);
    return inline ? this.item(value) : pointer(this.put(value));
  }

  private item(value: unknown): number[] {
    if (typeof value === "string") {
      const utf8 = new TextEncoder().encode(value);
      return [...head(2, utf8.length), ...utf8];
    }
    if (typeof value === "number") {
      const double = new DataView(new ArrayBuffer(8));
      double.setFloat64(0, value);
      return [...head(3, 8), ...new Uint8Array(double.buffer)];
    }
    if (value instanceof UInt) {
      const digits: number[] = [];
      for (let v = value.value; v > 0; v = Math.floor(v / 256)) digits.unshift(v % 256);
      return [...head(value.type, digits.length), ...digits];
    }
    if (Array.isArray(value))
      return [...head(11, value.length), ...value.flatMap((v) => this.child(v))];
    const entries = Object.entries(value as object);
    return [
      ...head(7, entries.length),
      ...entries.flatMap(([k, v]) => [...this.child(k), ...this.child(v)]),
    ];
  }
}

const bit = (address: Uint8Array, depth: number) => (address[depth >> 3] >> (7 - (depth & 7))) & 1;

/** Number of trailing bits of a 16-byte address that equal `fill` (0 or 255 per byte). */
function trailing(address: Uint8Array, fill: 0 | 255) {
  let i = 15;
  while (i >= 0 && address[i] === fill) i--;
  if (i < 0) return 128;
  let count = (15 - i) * 8;
  for (let x = address[i] ^ fill; !(x & 1); x >>= 1) count++;
  return count;
}

/**
 * Binary trie over 128-bit addresses (IPv4 lives at ::/96, where MMDB readers
 * look for it). Ranges may overlap: `merge(old, id)` decides what a leaf keeps
 * (`old` is -1 for an empty leaf).
 */
export class Trie {
  countryCounts(records: string[][]) {
    const counts = new Map<string, { ipv4: bigint; ipv6: bigint }>();
    const visit = (slot: number, bits: number, zeroPrefix: boolean) => {
      if (!slot) return;
      if (slot > 0) {
        visit(this.slots[slot * 2], bits - 1, zeroPrefix);
        visit(this.slots[slot * 2 + 1], bits - 1, zeroPrefix && bits <= 32);
        return;
      }
      const country = records[~slot][0];
      let row = counts.get(country);
      if (!row) {
        row = { ipv4: 0n, ipv6: 0n };
        counts.set(country, row);
      }
      // MMDB reserves ::/96 for IPv4, even when a leaf spans both families.
      const size = 1n << BigInt(bits);
      const v4 = zeroPrefix ? 1n << BigInt(Math.min(bits, 32)) : 0n;
      row.ipv4 += v4;
      row.ipv6 += size - v4;
    };
    visit(this.slots[0], 127, true);
    visit(this.slots[1], 127, false);
    return counts;
  }

  // Two slots per node: 0 = empty, > 0 = child node, < 0 = ~recordId.
  private slots = new Int32Array(1 << 16);
  private nodes = 1;
  // The range being inserted, and how many trailing 0 / 1 bits its ends have.
  private start: Uint8Array = new Uint8Array(16);
  private end: Uint8Array = new Uint8Array(16);
  private zeros = 0;
  private ones = 0;
  constructor(private merge: (old: number, id: number) => number) {}

  /** Applies record `id` to every address in the inclusive range [start, end]. */
  insert(start: Uint8Array, end: Uint8Array, id: number) {
    this.start = start;
    this.end = end;
    this.zeros = trailing(start, 0);
    this.ones = trailing(end, 255);
    this.walk(0, 0, true, true, id);
  }

  // Segment-tree descent: `lo`/`hi` say whether this node still sits on the
  // range's lower/upper boundary. A child is taken whole once it is clear of
  // both boundaries (or the boundary's remaining bits are all 0s / all 1s).
  private walk(node: number, depth: number, lo: boolean, hi: boolean, id: number) {
    const first = lo ? bit(this.start, depth) : 0;
    const last = hi ? bit(this.end, depth) : 1;
    const rest = 127 - depth;
    for (let side = first; side <= last; side++) {
      const l = lo && side === first;
      const h = hi && side === last;
      const slot = node * 2 + side;
      if ((!l || rest <= this.zeros) && (!h || rest <= this.ones)) this.fill(slot, id);
      else {
        const next = this.descend(slot, id);
        if (next) this.walk(next, depth + 1, l, h, id);
      }
    }
  }

  private fill(slot: number, id: number) {
    const child = this.slots[slot];
    if (child > 0) {
      this.fill(child * 2, id);
      this.fill(child * 2 + 1, id);
    } else this.slots[slot] = ~this.merge(~child, id);
  }

  /** Child node under `slot`, splitting a leaf when needed; 0 when `id` would change nothing below. */
  private descend(slot: number, id: number) {
    const child = this.slots[slot];
    if (child > 0) return child;
    if (child < 0 && this.merge(~child, id) === ~child) return 0;
    if (this.nodes * 2 === this.slots.length) {
      const grown = new Int32Array(this.slots.length * 2);
      grown.set(this.slots);
      this.slots = grown;
    }
    const node = this.nodes++;
    this.slots[node * 2] = this.slots[node * 2 + 1] = child;
    return (this.slots[slot] = node);
  }

  // Enumerate disjoint leaves after merging. Adjacent identical conflict leaves
  // collapse first, so each request samples a prefix with the same two records.
  *conflicts(ids: Set<number>) {
    this.prune(0);
    this.prune(1);
    const address = Buffer.alloc(16);
    const slots = this.slots;
    function* walk(
      node: number,
      depth: number,
    ): Generator<{ start: Buffer; end: Buffer; id: number }> {
      const byte = depth >> 3,
        mask = 1 << (7 - (depth % 8));
      for (const side of [0, 1]) {
        if (side) address[byte] |= mask;
        const child = slots[node * 2 + side];
        if (child > 0) yield* walk(child, depth + 1);
        else if (child < 0 && ids.has(~child)) {
          const end = Buffer.from(address);
          end[byte] |= mask - 1;
          end.fill(255, byte + 1);
          yield { start: Buffer.from(address), end, id: ~child };
        }
        address[byte] &= ~mask;
      }
    }
    yield* walk(0, 0);
  }

  lookup(address: Uint8Array) {
    let node = 0;
    for (let depth = 0; depth < 128; depth++) {
      const child = this.slots[node * 2 + bit(address, depth)];
      if (child <= 0) return ~child;
      node = child;
    }
    throw new Error("Invalid trie depth");
  }

  normalizeLeaves(canonical: Map<number, number>) {
    for (let i = 0; i < this.nodes * 2; i++) {
      const slot = this.slots[i];
      if (slot < 0) this.slots[i] = ~(canonical.get(~slot) ?? ~slot);
    }
  }

  /** Collapses nodes whose two halves ended up identical. */
  private prune(slot: number): number {
    const node = this.slots[slot];
    if (node <= 0) return node;
    const left = this.prune(node * 2);
    const right = this.prune(node * 2 + 1);
    return left <= 0 && left === right ? (this.slots[slot] = left) : node;
  }

  /** Serializes to MMDB 2.0; `value(id)` is the record stored for a leaf. */
  toMMDB(type: string, description: string, value: (id: number) => unknown): Uint8Array {
    this.prune(0);
    this.prune(1);

    // Number the surviving nodes breadth-first from the root.
    const order = new Int32Array(this.nodes);
    const index = new Int32Array(this.nodes);
    const data = new Encoder(true);
    const offsets = new Map<number, number>();
    let count = 1;
    for (let i = 0; i < count; i++)
      for (let side = 0; side < 2; side++) {
        const child = this.slots[order[i] * 2 + side];
        if (child > 0) {
          index[child] = count;
          order[count++] = child;
        } else if (child < 0 && !offsets.has(~child)) offsets.set(~child, data.put(value(~child)));
      }

    const limit = count + 16 + data.length;
    const bits = limit < 2 ** 24 ? 24 : limit < 2 ** 28 ? 28 : 32;
    if (limit >= 2 ** 32) throw new Error("Database too large for MMDB.");
    const tree = new Uint8Array((count * bits) / 4);
    // A record points at a node, at "no data" (= count), or into the data section.
    const record = (slot: number) => {
      const child = this.slots[slot];
      if (child > 0) return index[child];
      return child === 0 ? count : count + 16 + offsets.get(~child)!;
    };
    for (let i = 0; i < count; i++) {
      const l = record(order[i] * 2);
      const r = record(order[i] * 2 + 1);
      // Uint8Array.set keeps the low byte of each value.
      tree.set(
        bits === 24
          ? [l >> 16, l >> 8, l, r >> 16, r >> 8, r]
          : bits === 28
            ? [l >> 16, l >> 8, l, ((l >> 24) << 4) | (r >> 24), r >> 16, r >> 8, r]
            : [l >>> 24, l >> 16, l >> 8, l, r >>> 24, r >> 16, r >> 8, r],
        (i * bits) / 4,
      );
    }

    const metadata = new Encoder(false);
    metadata.put({
      binary_format_major_version: new UInt(5, 2),
      binary_format_minor_version: new UInt(5, 0),
      build_epoch: new UInt(9, Math.floor(Date.now() / 1000)),
      database_type: type,
      description: { en: description },
      ip_version: new UInt(5, 6),
      languages: ["en"],
      node_count: new UInt(6, count),
      record_size: new UInt(5, bits),
    });
    return Buffer.concat([
      tree,
      new Uint8Array(16),
      data.result(),
      Buffer.from("\xAB\xCD\xEFMaxMind.com", "latin1"),
      metadata.result(),
    ]);
  }
}

// ───────────────────────────── Source files ─────────────────────────────

/** Parses dotted IPv4 or colon IPv6 text into 16 bytes (IPv4 at ::/96). */
// hand-rolled because ipaddr.js is ~20x slower across ~40M parses.
export function parseIP(text: string, out: Uint8Array) {
  out.fill(0);
  if (!text.includes(":")) {
    const parts = text.split(".");
    for (let i = 0; i < 4; i++) out[12 + i] = Number(parts[i]);
    if (parts.length !== 4 || parts.some((p) => !(Number(p) <= 255)))
      throw new Error(`Bad IPv4 address in source data: ${text}`);
    return;
  }
  const [left, right] = text.split("::") as [string, string?];
  const headParts = left ? left.split(":") : [];
  const tailParts = right ? right.split(":") : [];
  const groups = [
    ...headParts,
    ...Array.from({ length: 8 - headParts.length - tailParts.length }, () => "0"),
    ...tailParts,
  ];
  if (groups.length !== 8 || (right === undefined && headParts.length !== 8))
    throw new Error(`Bad IPv6 address in source data: ${text}`);
  for (let i = 0; i < 8; i++) {
    const group = Number.parseInt(groups[i], 16);
    if (!(group <= 0xffff)) throw new Error(`Bad IPv6 address in source data: ${text}`);
    out[i * 2] = group >> 8;
    out[i * 2 + 1] = group & 255;
  }
}

function csv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (line[i + 1] === '"') field += line[i++];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      fields.push(field);
      field = "";
    } else field += c;
  }
  return [...fields, field];
}

async function sha256(path: string) {
  if (!existsSync(path)) return null;
  const hasher = new CryptoHasher("sha256");
  for await (const chunk of file(path).stream()) hasher.update(chunk);
  return hasher.digest("hex");
}

type Asset = { name: string; digest: string; browser_download_url: string };

let ipQueryResumeAt = 0;
async function fetchJson<T>(
  url: string,
  label: string,
  headers?: Record<string, string>,
): Promise<T> {
  const isIpQuery = url.startsWith("https://api.ipquery.io/");
  for (let retries = 0; ; retries++) {
    if (isIpQuery) while (Date.now() < ipQueryResumeAt) await sleep(ipQueryResumeAt - Date.now());
    let response: Response | undefined;
    let delay = 2 ** retries;
    try {
      response = await fetch(url, { headers, verbose: false, signal: AbortSignal.timeout(15000) });
      if (response.ok) return (await response.json()) as T;
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter) {
        const seconds = /^\d+$/.test(retryAfter)
          ? Number(retryAfter)
          : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
        if (Number.isFinite(seconds)) delay = Math.max(delay, seconds);
      }
      if (isIpQuery && response.status === 429)
        ipQueryResumeAt = Math.max(ipQueryResumeAt, Date.now() + delay * 1000);
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      const status = response?.status;
      const permanent =
        status !== undefined && !response?.ok && status !== 408 && status !== 429 && status < 500;
      if (permanent || retries === 10)
        throw new Error(`${label}: ${String(error)}`, { cause: error });
      const reason = status && !response?.ok ? `HTTP ${status}` : "connection or response error";
      buildLog("retry", `${label} · ${reason} · retry ${retries + 1}/10 in ${delay}s`);
      await sleep(delay * 1000);
    }
  }
}

/**
 * The release's assets by file name. GitHub's own SHA-256 `digest` is the
 * integrity reference: the project's separate "checksum" release lags behind
 * for the monthly DB-IP files.
 */
async function releaseAssets() {
  const token = process.env.GITHUB_TOKEN;
  const { assets } = await fetchJson<{ assets: Asset[] }>(
    RELEASE,
    "GitHub release",
    token ? { authorization: `Bearer ${token}` } : undefined,
  );
  return new Map(assets.map((asset) => [asset.name, asset]));
}

/** Downloads one release asset into the cache (resumable, checksum-verified). */
async function download(asset: Asset) {
  const { name } = asset;
  const path = `${CACHE}/${name}`;
  const part = `${path}.${process.pid}.part`;
  const expected = asset.digest.replace("sha256:", "");
  if ((await sha256(path)) === expected) {
    return { path, cached: true };
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const have = existsSync(part) ? statSync(part).size : 0;
      const response = await fetch(asset.browser_download_url, {
        verbose: false,
        signal: AbortSignal.timeout(20 * 60_000),
        headers: have ? { Range: `bytes=${have}-` } : {},
      });
      // 416: the partial file is already complete (or stale; the checksum decides).
      if (response.status !== 416) {
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        await pipeline(
          Readable.fromWeb(response.body as never),
          createWriteStream(part, {
            flags: response.status === 206 ? "a" : "w",
          }),
        );
      }
      if ((await sha256(part)) !== expected) {
        await rm(part, { force: true });
        throw new Error("checksum mismatch");
      }
      await rename(part, path);
      return { path, cached: false };
    } catch (error) {
      if (attempt === 11)
        throw new Error(
          `Download of ${name} failed: ${String(error)}. If upstream just published an update, run again.`,
        );
      buildLog(
        "retry",
        `${name} · retry ${attempt}/10 in ${2 ** (attempt - 1)}s · ${String(error)}`,
      );
      await sleep(1000 * 2 ** (attempt - 1));
    }
  }
}

async function* readLines(path: string) {
  let stream: ReadableStream<Uint8Array> = file(path).stream();
  if (path.endsWith(".gz")) stream = stream.pipeThrough(new DecompressionStream("gzip") as never);
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    yield lines;
  }
  yield [rest];
}

type Sample = [ip: string, id: number];

/**
 * Feeds one source file into the trie. `record` turns the columns after the
 * IP range into a record id (-1 skips the row). Returns evenly spaced sample
 * rows for the post-build check.
 */
async function load(
  trie: Trie,
  path: string,
  record: (fields: string[]) => number,
  position: string,
): Promise<Sample[]> {
  const ids = new Map<string, number>();
  const samples: Sample[] = [];
  const start = new Uint8Array(16);
  const end = new Uint8Array(16);
  const name = path.slice(path.lastIndexOf("/") + 1);
  const ipv6 = name.includes("ipv6");
  const progress = startProgress(`${position} · ${name}`, "ranges");
  let rows = 0;
  for await (const lines of readLines(path))
    for (const line of lines) {
      if (!line) continue;
      const a = line.indexOf(",");
      const b = line.indexOf(",", a + 1);
      const rest = line.slice(b + 1).trimEnd();
      let id = ids.get(rest);
      if (id === undefined) ids.set(rest, (id = record(csv(rest))));
      if (id < 0) continue;
      parseIP(line.slice(0, a), start);
      parseIP(line.slice(a + 1, b), end);
      // ::/96 belongs to the IPv4 files.
      if (ipv6 && start.subarray(0, 12).every((byte) => byte === 0)) continue;
      trie.insert(start, end, id);

      if ((rows & 8191) === 0) progress(rows);
      if (rows++ % 1000 === 0) samples.push([line.slice(0, a), id]);
    }
  progress(rows);
  endProgress();
  return samples;
}

// ───────────────────────────── Databases ─────────────────────────────

// continent -> [name, "CC:Country|..."]. English names as GeoLite2 spells them;
// embedded so builds don't depend on the ICU data of whoever runs the script.
const CONTINENTS: Record<string, [name: string, countries: string]> = {
  AF: [
    "Africa",
    "AO:Angola|BF:Burkina Faso|BI:Burundi|BJ:Benin|BW:Botswana|CD:Congo (DRC)|CF:Central African Republic|CG:Congo Republic|CI:Ivory Coast|CM:Cameroon|CV:Cabo Verde|DJ:Djibouti|DZ:Algeria|EG:Egypt|EH:Western Sahara|ER:Eritrea|ET:Ethiopia|GA:Gabon|GH:Ghana|GM:Gambia|GN:Guinea|GQ:Equatorial Guinea|GW:Guinea-Bissau|KE:Kenya|KM:Comoros|LR:Liberia|LS:Lesotho|LY:Libya|MA:Morocco|MG:Madagascar|ML:Mali|MR:Mauritania|MU:Mauritius|MW:Malawi|MZ:Mozambique|NA:Namibia|NE:Niger|NG:Nigeria|RE:Réunion|RW:Rwanda|SC:Seychelles|SD:Sudan|SH:Saint Helena|SL:Sierra Leone|SN:Senegal|SO:Somalia|SS:South Sudan|ST:São Tomé and Príncipe|SZ:Eswatini|TD:Chad|TG:Togo|TN:Tunisia|TZ:Tanzania|UG:Uganda|YT:Mayotte|ZA:South Africa|ZM:Zambia|ZW:Zimbabwe",
  ],
  AN: [
    "Antarctica",
    "AQ:Antarctica|BV:Bouvet Island|GS:South Georgia and the South Sandwich Islands|HM:Heard and McDonald Islands|TF:French Southern Territories",
  ],
  AS: [
    "Asia",
    "AE:United Arab Emirates|AF:Afghanistan|AM:Armenia|AZ:Azerbaijan|BD:Bangladesh|BH:Bahrain|BN:Brunei|BT:Bhutan|CC:Cocos (Keeling) Islands|CN:China|CX:Christmas Island|GE:Georgia|HK:Hong Kong|ID:Indonesia|IL:Israel|IN:India|IO:British Indian Ocean Territory|IQ:Iraq|IR:Iran|JO:Jordan|JP:Japan|KG:Kyrgyzstan|KH:Cambodia|KP:North Korea|KR:South Korea|KW:Kuwait|KZ:Kazakhstan|LA:Laos|LB:Lebanon|LK:Sri Lanka|MM:Myanmar|MN:Mongolia|MO:Macao|MV:Maldives|MY:Malaysia|NP:Nepal|OM:Oman|PH:Philippines|PK:Pakistan|PS:Palestine|QA:Qatar|SA:Saudi Arabia|SG:Singapore|SY:Syria|TH:Thailand|TJ:Tajikistan|TM:Turkmenistan|TR:Türkiye|TW:Taiwan|UZ:Uzbekistan|VN:Vietnam|YE:Yemen",
  ],
  EU: [
    "Europe",
    "AD:Andorra|AL:Albania|AT:Austria|AX:Åland Islands|BA:Bosnia and Herzegovina|BE:Belgium|BG:Bulgaria|BY:Belarus|CH:Switzerland|CY:Cyprus|CZ:Czechia|DE:Germany|DK:Denmark|EE:Estonia|ES:Spain|FI:Finland|FO:Faroe Islands|FR:France|GB:United Kingdom|GG:Guernsey|GI:Gibraltar|GR:Greece|HR:Croatia|HU:Hungary|IE:Ireland|IM:Isle of Man|IS:Iceland|IT:Italy|JE:Jersey|LI:Liechtenstein|LT:Lithuania|LU:Luxembourg|LV:Latvia|MC:Monaco|MD:Moldova|ME:Montenegro|MK:North Macedonia|MT:Malta|NL:The Netherlands|NO:Norway|PL:Poland|PT:Portugal|RO:Romania|RS:Serbia|RU:Russia|SE:Sweden|SI:Slovenia|SJ:Svalbard and Jan Mayen|SK:Slovakia|SM:San Marino|UA:Ukraine|VA:Vatican City|XK:Kosovo",
  ],
  NA: [
    "North America",
    "AG:Antigua and Barbuda|AI:Anguilla|AW:Aruba|BB:Barbados|BL:Saint Barthélemy|BM:Bermuda|BQ:Bonaire, Sint Eustatius and Saba|BS:Bahamas|BZ:Belize|CA:Canada|CR:Costa Rica|CU:Cuba|CW:Curaçao|DM:Dominica|DO:Dominican Republic|GD:Grenada|GL:Greenland|GP:Guadeloupe|GT:Guatemala|HN:Honduras|HT:Haiti|JM:Jamaica|KN:Saint Kitts and Nevis|KY:Cayman Islands|LC:Saint Lucia|MF:Saint Martin|MQ:Martinique|MS:Montserrat|MX:Mexico|NI:Nicaragua|PA:Panama|PM:Saint Pierre and Miquelon|PR:Puerto Rico|SV:El Salvador|SX:Sint Maarten|TC:Turks and Caicos Islands|TT:Trinidad and Tobago|US:United States|VC:Saint Vincent and the Grenadines|VG:British Virgin Islands|VI:U.S. Virgin Islands",
  ],
  OC: [
    "Oceania",
    "AS:American Samoa|AU:Australia|CK:Cook Islands|FJ:Fiji|FM:Federated States of Micronesia|GU:Guam|KI:Kiribati|MH:Marshall Islands|MP:Northern Mariana Islands|NC:New Caledonia|NF:Norfolk Island|NR:Nauru|NU:Niue|NZ:New Zealand|PF:French Polynesia|PG:Papua New Guinea|PN:Pitcairn Islands|PW:Palau|SB:Solomon Islands|TK:Tokelau|TL:Timor-Leste|TO:Tonga|TV:Tuvalu|UM:United States Minor Outlying Islands|VU:Vanuatu|WF:Wallis and Futuna|WS:Samoa",
  ],
  SA: [
    "South America",
    "AR:Argentina|BO:Bolivia|BR:Brazil|CL:Chile|CO:Colombia|EC:Ecuador|FK:Falkland Islands|GF:French Guiana|GY:Guyana|PE:Peru|PY:Paraguay|SR:Suriname|UY:Uruguay|VE:Venezuela",
  ],
};
// country code -> the continent and country parts of its records
const countries = new Map(
  Object.entries(CONTINENTS).flatMap(([code, [continent, list]]) =>
    list.split("|").map((entry) => {
      const [iso_code, name] = entry.split(":") as [string, string];
      return [
        iso_code,
        {
          continent: { code, names: { en: continent } },
          country: { iso_code, names: { en: name } },
        },
      ] as const;
    }),
  ),
);

type IpQueryAnswer = { place: string[]; network: string[] };
const stringField = (v: unknown) => (typeof v === "string" ? v.trim() : "");
function coordinate(v: unknown, limit: number) {
  if (v === null || v === undefined || (typeof v !== "number" && !stringField(v))) return "";
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= limit ? String(n) : "";
}
function networkNumber(v: unknown) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const match = /^(?:AS)?(\d+)$/i.exec(String(v).trim());
  const n = Number(match?.[1]);
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? String(n) : "";
}

const jsonCache = join(CACHE, "ipquery.json");

function exportCache(db: Database) {
  const temp = `${jsonCache}.${process.pid}.tmp`;
  // Serialize snapshots across builds so an older export cannot replace a newer one.
  db.transaction(() => {
    const fd = openSync(temp, "w");
    try {
      writeFileSync(fd, "{");
      let separator = "\n";
      let chunk = "";
      for (const { ip, payload } of db
        .query<{ ip: string; payload: string }, []>("SELECT ip,payload FROM ip_metadata")
        .iterate()) {
        chunk += `${separator}${JSON.stringify(ip)}:${payload}`;
        separator = ",\n";
        if (chunk.length >= 65536) {
          writeFileSync(fd, chunk);
          chunk = "";
        }
      }
      writeFileSync(fd, `${chunk}\n}\n`);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, jsonCache);
  }).immediate();
}

export function openIpQueryCache() {
  const db = new Database(join(CACHE, "ipquery.sqlite"), { create: true });
  try {
    db.run("PRAGMA busy_timeout=30000");
    db.run(
      "CREATE TABLE IF NOT EXISTS ip_metadata(ip TEXT PRIMARY KEY,payload TEXT NOT NULL,seen INTEGER NOT NULL)",
    );
    if (existsSync(jsonCache) && !db.query("SELECT 1 FROM ip_metadata LIMIT 1").get()) {
      db.query("INSERT OR IGNORE INTO ip_metadata SELECT key,value,? FROM json_each(?)").run(
        Date.now(),
        readFileSync(jsonCache, "utf8"),
      );
    }
    exportCache(db);
    return db;
  } catch (error) {
    db.close();
    rmSync(`${jsonCache}.${process.pid}.tmp`, { force: true });
    throw error;
  }
}

async function queryIp(db: Database, ip: string) {
  const cached = db
    .query<{ payload: string }, [string]>("SELECT payload FROM ip_metadata WHERE ip=?")
    .get(ip);
  if (cached) return { answer: JSON.parse(cached.payload) as IpQueryAnswer, cached: true };
  const url = `https://api.ipquery.io/${encodeURIComponent(ip)}`;
  const data = await fetchJson<{
    ip?: string;
    location?: Record<string, unknown>;
    isp?: Record<string, unknown>;
  }>(url, `IPQuery · ${ip}`);
  if (
    !data.ip ||
    !isIP(data.ip) ||
    ipaddr.parse(data.ip).toNormalizedString() !== ipaddr.parse(ip).toNormalizedString()
  )
    throw new Error(`Invalid IPQuery response for ${ip}`);
  const loc = data.location ?? {},
    isp = data.isp ?? {};
  const code = stringField(loc.country_code).toUpperCase();
  const lat = coordinate(loc.latitude, 90),
    lon = coordinate(loc.longitude, 180);
  const answer = {
    place: [
      countries.has(code) ? code : "",
      stringField(loc.state),
      "",
      stringField(loc.city),
      stringField(loc.zipcode),
      lat && lon ? lat : "",
      lat && lon ? lon : "",
      stringField(loc.timezone),
    ],
    network: [networkNumber(isp.asn), stringField(isp.org) || stringField(isp.isp)],
  };
  // A matching IP without metadata is a completed lookup. Cache it so the
  // builder can keep its local fallback and move on, including after a restart.
  db.query("INSERT OR REPLACE INTO ip_metadata VALUES(?,?,?)").run(
    ip,
    JSON.stringify(answer),
    Date.now(),
  );
  return { answer, cached: false };
}

// A leaf retains all source candidates until their nonempty fields agree or
// IPQuery resolves their disagreement. Sorting candidate values makes partial
// and targeted builds independent of the order in which the sources were read.
async function buildDatabase(
  files: Map<string, string>,
  kind: "city" | "asn",
  requestedIp?: string,
  report?: (counts: ReturnType<Trie["countryCounts"]>) => void,
) {
  const records: string[][] = [];
  const interned = new Map<string, number>();
  function intern(fields: string[]) {
    const key = JSON.stringify(fields);
    let id = interned.get(key);
    if (id === undefined) {
      id = records.push(fields) - 1;
      interned.set(key, id);
    }
    return id;
  }
  // City CSV: country, province, district, city, postcode, latitude, longitude, timezone.
  // City and country inputs have a validated country code in column zero.
  const candidates = new Map<number, number[]>();
  const combinations = new Map<string, number>();
  const fallback = new Map<number, number>();
  const mergeCache = new Map<number, number>();
  let writing = false;
  const trie = new Trie((old, id) => {
    if (writing || old < 0 || old === id) return id;
    const pair = old * 2 ** 24 + id;
    const hit = mergeCache.get(pair);
    if (hit !== undefined) return hit;
    const ids = [...new Set([...(candidates.get(old) ?? [old]), id])].sort((a, b) => a - b);
    const key = ids.join(",");
    let result = combinations.get(key);
    if (result === undefined) {
      const rows = ids
        .map((i) => records[i])
        .sort(
          (a, b) =>
            b.filter(Boolean).length - a.filter(Boolean).length ||
            JSON.stringify(a).localeCompare(JSON.stringify(b), "en"),
        );
      const base = rows[0];
      const conflict = kind === "city" && rows.some((row) => row[0] !== base[0]);
      const merged =
        kind === "asn" || conflict ? base : base.map((_, k) => rows.find((r) => r[k])?.[k] ?? "");
      result = intern(merged);
      if (conflict) {
        const marker = records.push(merged) - 1;
        candidates.set(marker, ids);
        fallback.set(marker, result);
        result = marker;
      }
      combinations.set(key, result);
    }
    mergeCache.set(pair, result);
    return result;
  });
  const samples: Sample[] = [];
  const sources = [...files.keys()]
    .filter((name) =>
      kind === "city" ? /-(city|country)-ipv[46]$/.test(name) : /-asn-ipv[46]$/.test(name),
    )
    .sort();
  if (!sources.length) throw new Error(`No source files for ${kind}`);
  for (const [index, source] of sources.entries()) {
    const countryOnly = /-country-ipv[46]$/.test(source);
    const rows = await load(
      trie,
      files.get(source)!,
      (fields) => {
        if (countryOnly) {
          if (fields.length !== 1) throw new Error(`Invalid ${source} record`);
          return countries.has(fields[0]) ? intern([fields[0], "", "", "", "", "", "", ""]) : -1;
        }
        if (kind === "city") {
          if (fields.length !== 8) throw new Error(`Invalid ${source} record`);
          if (!countries.has(fields[0])) return -1;
          fields[5] = coordinate(fields[5], 90);
          fields[6] = coordinate(fields[6], 180);
          if (!fields[5] || !fields[6]) {
            fields[5] = "";
            fields[6] = "";
          }
          return intern(fields);
        }
        const asn = networkNumber(fields[0]);
        return asn ? intern([asn, fields[1] ?? ""]) : -1;
      },
      `File ${index + 1}/${sources.length}`,
    );
    samples.push(...rows);
  }
  if (kind === "city" && candidates.size > 0) {
    const target = requestedIp ? Buffer.from(ipaddr.parse(requestedIp).toByteArray()) : undefined;
    const address = target?.length === 4 ? Buffer.concat([Buffer.alloc(12), target]) : target;
    const db = openIpQueryCache();
    const markers = new Set(candidates.keys());
    function* conflicts() {
      for (const range of trie.conflicts(markers)) {
        if (address && (address.compare(range.start) < 0 || address.compare(range.end) > 0))
          continue;
        const v4 = range.start.subarray(0, 12).every((n) => n === 0);
        if (!requestedIp || (isIP(requestedIp) === 4) === v4) yield { range, v4 };
      }
    }
    let checked = 0,
      unavailable = 0,
      cached = 0;
    try {
      const concurrency = Number(process.env.IPQUERY_CONCURRENCY ?? 45);
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64)
        throw new Error("IPQUERY_CONCURRENCY must be an integer from 1 to 64");
      let total = 0;
      const pending = conflicts();
      while (!pending.next().done) total++;
      const progress = startProgress(
        `Country conflicts · ×${Math.min(total, concurrency)}`,
        "prefixes",
        total,
      );
      const fixes: { start: Buffer; end: Buffer; id: number }[] = [];
      const queue = conflicts();
      let stopped = false;
      async function worker() {
        try {
          for (;;) {
            if (stopped) return;
            const next = queue.next();
            if (next.done) return;
            const { range, v4 } = next.value;
            const ip =
              requestedIp ??
              ipaddr.fromByteArray([...range.start.subarray(v4 ? 12 : 0)]).toString();
            const result = await queryIp(db, ip);
            const { answer } = result;
            if (result.cached) cached++;
            checked++;
            progress(
              checked,
              `${cached} cached · ${checked - cached} API · ${total - checked} left`,
            );
            const values = answer.place;
            if (!values[0]) {
              unavailable++;
              continue;
            }
            // Fill missing API fields only from compatible candidates that agree.
            const options = candidates
              .get(range.id)!
              .map((id) => records[id])
              .filter(
                (r) =>
                  r[0] === values[0] &&
                  [1, 3].every(
                    (k) => !values[k] || !r[k] || values[k].toLowerCase() === r[k].toLowerCase(),
                  ),
              );
            const resolved = values.map((v, k) => {
              if (v) return v;
              const choices = new Set(options.map((r) => r[k]).filter(Boolean));
              return choices.size === 1 ? [...choices][0] : "";
            });
            const id = intern(resolved);
            fixes.push({ start: address ?? range.start, end: address ?? range.end, id });
            if (requestedIp) samples.push([requestedIp, id]);
          }
        } catch (error) {
          stopped = true;
          throw error;
        }
      }
      const workers = Array.from({ length: Math.min(total, concurrency) }, worker);
      const results = await Promise.allSettled(workers);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      writing = true;
      for (const fix of fixes) trie.insert(fix.start, fix.end, fix.id);
    } finally {
      try {
        exportCache(db);
      } finally {
        db.close();
      }
    }
    buildLog(
      "check",
      `${kind}: checked ${checked} conflicting prefixes, ${unavailable} prefixes kept local data because IPQuery supplied no country.`,
    );
    endProgress();
    trie.normalizeLeaves(fallback);
  }
  function record(id: number) {
    const row = records[id];
    if (kind === "asn")
      return {
        autonomous_system_number: new UInt(6, Number(row[0])),
        ...(row[1] && { autonomous_system_organization: row[1] }),
      };
    const [country, region, district, city, postcode, lat, lon, zone] = row;
    return {
      ...countries.get(country),
      ...(region && {
        subdivisions: [region, district].filter(Boolean).map((en) => ({ names: { en } })),
      }),
      ...(city && { city: { names: { en: city } } }),
      ...(postcode && { postal: { code: postcode } }),
      ...(((lat && lon) || zone) && {
        location: {
          ...(lat && lon && { latitude: Number(lat), longitude: Number(lon) }),
          ...(zone && { time_zone: zone }),
        },
      }),
    };
  }
  const type = kind === "city" ? "City" : "ASN";
  const bytes = trie.toMMDB(
    type,
    `${type} (${[...new Set(sources.map((name) => name.slice(0, -5)))].join(" + ")}${kind === "city" ? "; IPQuery reconciliation" : ""}). ${ATTRIBUTION}`,
    record,
  );
  const buffer = Buffer.alloc(16);
  verify(bytes, samples, (found, _id, ip) => {
    parseIP(ip, buffer);
    const id = trie.lookup(buffer);
    if (id < 0 || !found) return false;
    const row = records[id];
    if (kind === "asn") {
      const result = found as {
        autonomous_system_number: number;
        autonomous_system_organization?: string;
      };
      return (
        result.autonomous_system_number === Number(row[0]) &&
        (result.autonomous_system_organization ?? "") === row[1]
      );
    }
    const result = found as { country?: { iso_code?: string }; city?: { names: { en: string } } };
    return result.country?.iso_code === row[0] && (result.city?.names.en ?? "") === row[3];
  });
  report?.(trie.countryCounts(records));
  return bytes;
}

export const buildCity = (files: Map<string, string>, ip?: string) =>
  buildDatabase(files, "city", ip);
export const buildASN = (files: Map<string, string>, ip?: string) =>
  buildDatabase(files, "asn", ip);

/** Reads the finished file back and checks sampled rows of the top-priority source. */
function verify(
  bytes: Uint8Array,
  samples: Sample[],
  matches: (found: unknown, id: number, ip: string) => boolean,
) {
  const reader = new Reader(Buffer.from(bytes));
  const bad = samples.filter(([ip, id]) => !matches(reader.get(ip), id, ip));
  if (!samples.length || bad.length)
    throw new Error(
      `Built database failed read-back for ${bad.length}/${samples.length} sampled ranges (first: ${bad[0]?.[0]}).`,
    );
  buildLog(
    "check",
    `${samples.length.toLocaleString("en-US")} sampled ranges verified · ${(bytes.length / 1e6).toFixed(1)} MB`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--reconcile-ip" || !isIP(args[1])))
    throw new Error("Usage: bun scripts/build-ip-db.ts [--reconcile-ip IP]");
  buildBanner(args[1]);
  const started = performance.now();
  mkdirSync(CACHE, { recursive: true });
  const assets = await releaseAssets();
  const selected = new Map<string, Asset>();
  for (const asset of assets.values()) {
    const match = sourceFile.exec(asset.name);
    if (!match) continue;
    if (!selected.has(match[1]) || asset.name.endsWith(".gz")) selected.set(match[1], asset);
  }
  for (const kind of ["city", "asn", "country"]) {
    for (const family of ["ipv4", "ipv6"]) {
      if (![...selected.keys()].some((name) => name.endsWith(`-${kind}-${family}`)))
        throw new Error(`Release is missing ${kind} sources for ${family}`);
    }
  }
  buildStage(1, `Verify ${selected.size} source files`);
  const sourceProgress = startProgress("Verified sources", "files", selected.size);
  const files = new Map<string, string>();
  const queue = [...selected.entries()];
  let cacheHits = 0,
    verifiedBytes = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const [name, asset] = queue.shift()!;
        if (!asset.digest) throw new Error(`Missing release checksum for ${asset.name}`);
        const result = await download(asset);
        files.set(name, result.path);
        if (result.cached) cacheHits++;
        verifiedBytes += statSync(result.path).size;
        sourceProgress(
          files.size,
          `${cacheHits} cached · ${files.size - cacheHits} downloaded · ${(verifiedBytes / 1048576).toFixed(1)} MiB verified`,
        );
      }
    }),
  );
  mkdirSync(OUTPUT, { recursive: true });
  const staging = await mkdtemp(join(OUTPUT, ".build-"));
  let summary = "";
  try {
    buildStage(2, "Build City database");
    const city = await buildDatabase(files, "city", args[1], (counts) => {
      const format = (country: string, v4: string, v6: string) =>
        `${country.padEnd(8) + v4.padStart(14)}  ${v6.padStart(51)}`;
      const lines = [format("Country", "IPv4", "IPv6")];
      let total4 = 0n;
      let total6 = 0n;
      for (const country of [...counts.keys()].sort()) {
        const { ipv4, ipv6 } = counts.get(country)!;
        lines.push(format(country, ipv4.toLocaleString("en-US"), ipv6.toLocaleString("en-US")));
        total4 += ipv4;
        total6 += ipv6;
      }
      lines.push(format("Total", total4.toLocaleString("en-US"), total6.toLocaleString("en-US")));
      summary = lines.join("\n");
    });
    await write(join(staging, "city.mmdb"), city);
    buildStage(3, "Build ASN database");
    await write(join(staging, "asn.mmdb"), await buildASN(files, args[1]));
    buildStage(4, "Install verified databases");
    const install = startProgress("Installed databases", "files", 2);
    let installed = 0;
    for (const file of ["city.mmdb", "asn.mmdb"]) {
      await rename(join(staging, file), join(OUTPUT, file));
      install(++installed);
    }
    endProgress();
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  process.stderr.write(`\nUnique IP addresses in city.mmdb\n${summary}\n`);
  buildLog(
    "done",
    `Updated assets/iplocation/{city,asn}.mmdb in ${((performance.now() - started) / 1000).toFixed(0)}s.`,
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    endProgress();
    buildLog("error", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
