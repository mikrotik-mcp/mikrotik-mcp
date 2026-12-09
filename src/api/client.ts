/**
 * Native RouterOS Binary API & API-SSL client (TCP port 8728 / TLS port 8729).
 *
 * Implements the official MikroTik RouterOS API wire protocol:
 * - Length-prefixed UTF-8 words (1, 2, 3, 4, or 5-byte big-endian length header)
 * - Zero-length word terminates a sentence
 * - Plaintext v6.43+ / v7 login (`/login =name=... =password=...`) with automatic
 *   fallback to legacy pre-6.43 MD5 challenge-response login when `!done` carries `=ret=`
 * - Translates standard RouterOS CLI commands into API sentences and formats
 *   `!re` reply records into RouterOS detail-style text for seamless connector integration.
 */
import net from "node:net";
import tls from "node:tls";
import { createHash } from "node:crypto";
import { logger } from "../logger";

export interface RouterOsApiOptions {
  host: string;
  port?: number;
  username: string;
  password?: string;
  /** Use TLS (API-SSL, default port 8729). */
  tls?: boolean;
  /** Verify TLS server certificate (default false for self-signed RouterOS certs). */
  rejectUnauthorized?: boolean;
  /** Connection and command timeout in milliseconds (default 15_000). */
  timeoutMs?: number;
}

export interface ApiSentence {
  type: string;
  attributes: Record<string, string>;
}

/** Encode a single RouterOS API word length prefix (big-endian variable width). */
export function encodeWordLength(len: number): Buffer {
  if (len < 0) throw new Error(`Invalid negative word length: ${len}`);
  if (len < 0x80) return Buffer.from([len]);
  if (len < 0x4000) {
    const v = len | 0x8000;
    return Buffer.from([(v >> 8) & 0xff, v & 0xff]);
  }
  if (len < 0x200000) {
    const v = len | 0xc00000;
    return Buffer.from([(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  }
  if (len < 0x10000000) {
    const v = len | 0xe0000000;
    return Buffer.from([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
  }
  return Buffer.from([
    0xf0,
    (len >>> 24) & 0xff,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
  ]);
}

/** Encode a full RouterOS API sentence (array of words + trailing zero byte). */
export function encodeSentence(words: string[]): Buffer {
  const chunks: Buffer[] = [];
  for (const w of words) {
    const body = Buffer.from(w, "utf8");
    chunks.push(encodeWordLength(body.length), body);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/**
 * Decode as many complete words as available from `buf`.
 * Returns decoded words and the remaining unread buffer slice.
 */
export function decodeWords(buf: Buffer): { words: string[]; remaining: Buffer } {
  const words: string[] = [];
  let offset = 0;

  while (offset < buf.length) {
    const first = buf[offset]!;
    let len = 0;
    let headerLen = 1;

    if ((first & 0x80) === 0x00) {
      len = first;
      headerLen = 1;
    } else if ((first & 0xc0) === 0x80) {
      if (offset + 2 > buf.length) break;
      len = ((first & ~0xc0) << 8) | buf[offset + 1]!;
      headerLen = 2;
    } else if ((first & 0xe0) === 0xc0) {
      if (offset + 3 > buf.length) break;
      len = ((first & ~0xe0) << 16) | (buf[offset + 1]! << 8) | buf[offset + 2]!;
      headerLen = 3;
    } else if ((first & 0xf0) === 0xe0) {
      if (offset + 4 > buf.length) break;
      len =
        ((first & ~0xf0) << 24) |
        (buf[offset + 1]! << 16) |
        (buf[offset + 2]! << 8) |
        buf[offset + 3]!;
      headerLen = 4;
    } else if (first === 0xf0) {
      if (offset + 5 > buf.length) break;
      len =
        (buf[offset + 1]! << 24) |
        (buf[offset + 2]! << 16) |
        (buf[offset + 3]! << 8) |
        buf[offset + 4]!;
      headerLen = 5;
    } else {
      throw new Error(`Invalid RouterOS API length byte: 0x${first.toString(16)}`);
    }

    if (offset + headerLen + len > buf.length) break;
    const word = buf.subarray(offset + headerLen, offset + headerLen + len).toString("utf8");
    words.push(word);
    offset += headerLen + len;
  }

  return { words, remaining: buf.subarray(offset) };
}

/** Parse a completed list of words (ending before empty word) into an ApiSentence. */
export function parseSentence(words: string[]): ApiSentence {
  const type = words[0] ?? "";
  const attributes: Record<string, string> = {};
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (!w.startsWith("=")) continue;
    const eq = w.indexOf("=", 1);
    if (eq === -1) continue;
    attributes[w.slice(1, eq)] = w.slice(eq + 1);
  }
  return { type, attributes };
}

/** Compute legacy pre-6.43 MD5 challenge response (`00` + md5(0x00 + password + hex(ret))). */
export function computeLegacyChallengeResponse(password: string, challengeHex: string): string {
  const md5 = createHash("md5");
  md5.update(Buffer.from([0]));
  md5.update(Buffer.from(password, "utf8"));
  md5.update(Buffer.from(challengeHex, "hex"));
  return `00${md5.digest("hex")}`;
}

/**
 * Translate a simple RouterOS CLI command (e.g. `/ip address print where interface=ether1`)
 * into an API sentence, or return `null` if the command uses scripting syntax
 * that requires SSH.
 */
export function cliToApiSentence(command: string): string[] | null {
  const trimmed = command.trim();
  if (!trimmed.startsWith("/") || /[;[\]{}$]/.test(trimmed)) return null;

  // Tokenize respecting double-quoted strings
  const tokens: string[] = [];
  let cur = "";
  let inQuote = false;
  let escape = false;
  for (const ch of trimmed) {
    if (escape) {
      cur += ch;
      escape = false;
    } else if (ch === "\\" && inQuote) {
      escape = true;
    } else if (ch === '"') {
      inQuote = !inQuote;
    } else if (/\s/.test(ch) && !inQuote) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (inQuote) return null;
  if (cur) tokens.push(cur);
  if (tokens.length === 0) return null;

  // Collect menu path + action verb
  const pathParts: string[] = [];
  let idx = 0;
  while (idx < tokens.length) {
    const t = tokens[idx]!;
    if (
      t === "where" ||
      t.includes("=") ||
      t === "detail" ||
      t === "terse" ||
      t === "show-ids" ||
      t === "count-only"
    ) {
      break;
    }
    pathParts.push(t.replace(/^\/+/, ""));
    idx++;
    if (["print", "add", "set", "remove", "enable", "disable", "monitor"].includes(t)) {
      break;
    }
  }
  if (pathParts.length === 0) return null;

  const sentence: string[] = [`/${pathParts.join("/")}`];
  let inWhere = false;
  for (; idx < tokens.length; idx++) {
    const t = tokens[idx]!;
    if (t === "where") {
      inWhere = true;
      continue;
    }
    if (t === "count-only") {
      sentence.push("=count-only=");
      continue;
    }
    if (t === "detail" || t === "terse" || t === "show-ids" || t === "without-paging") {
      continue;
    }
    const eq = t.indexOf("=");
    if (eq > 0) {
      const k = t.slice(0, eq);
      const v = t.slice(eq + 1);
      if (inWhere) sentence.push(`?${k}=${v}`);
      else sentence.push(`=${k}=${v}`);
    } else if (t.includes("~")) {
      // Regex match is not supported natively in RouterOS binary API queries
      return null;
    }
  }
  return sentence;
}

/** Format `!re` API records into familiar RouterOS detail-style text. */
export function formatApiRecords(records: ApiSentence[]): string {
  if (records.length === 0) return "";
  return records
    .map((rec, i) => {
      const pairs = Object.entries(rec.attributes)
        .map(([k, v]) => `${k}=${/\s/.test(v) ? `"${v}"` : v}`)
        .join(" ");
      return `${i} ${pairs}`;
    })
    .join("\n");
}

/**
 * Native RouterOS Binary API / API-SSL client mirroring the connect/run/disconnect
 * surface used by `connector.ts`.
 */
export class MikroTikApiClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private pendingWords: string[] = [];
  private sentenceWaiters: Array<(s: ApiSentence) => void> = [];
  private queuedSentences: ApiSentence[] = [];
  public lastError?: string;

  constructor(private readonly opts: RouterOsApiOptions) {}

  private pushChunk(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const { words, remaining } = decodeWords(this.buffer);
    this.buffer = remaining;
    for (const w of words) {
      if (w === "") {
        if (this.pendingWords.length > 0) {
          const sentence = parseSentence(this.pendingWords);
          this.pendingWords = [];
          const waiter = this.sentenceWaiters.shift();
          if (waiter) waiter(sentence);
          else this.queuedSentences.push(sentence);
        }
      } else {
        this.pendingWords.push(w);
      }
    }
  }

  private nextSentence(timeoutMs: number): Promise<ApiSentence> {
    const queued = this.queuedSentences.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const onSentence = (s: ApiSentence) => {
        clearTimeout(timer);
        resolve(s);
      };
      timer = setTimeout(() => {
        const idx = this.sentenceWaiters.indexOf(onSentence);
        if (idx >= 0) this.sentenceWaiters.splice(idx, 1);
        reject(new Error(`RouterOS API timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.sentenceWaiters.push(onSentence);
    });
  }

  async sendSentence(words: string[]): Promise<ApiSentence[]> {
    if (!this.socket) throw new Error("RouterOS API socket is not connected");
    const timeoutMs = this.opts.timeoutMs ?? 15_000;
    this.socket.write(encodeSentence(words));
    const results: ApiSentence[] = [];
    while (true) {
      const s = await this.nextSentence(timeoutMs);
      results.push(s);
      if (s.type === "!done" || s.type === "!fatal") break;
    }
    return results;
  }

  async connect(): Promise<boolean> {
    const port = this.opts.port ?? (this.opts.tls ? 8729 : 8728);
    const timeoutMs = this.opts.timeoutMs ?? 15_000;
    try {
      await new Promise<void>((resolve, reject) => {
        const sock: net.Socket | tls.TLSSocket = this.opts.tls
          ? tls.connect({
              host: this.opts.host,
              port,
              rejectUnauthorized: this.opts.rejectUnauthorized ?? false,
            })
          : net.connect({ host: this.opts.host, port });
        this.socket = sock;
        sock.once(this.opts.tls ? "secureConnect" : "connect", () => {
          sock.setTimeout(0);
          resolve();
        });
        sock.setTimeout(timeoutMs, () => {
          sock.destroy();
          reject(new Error(`RouterOS API connect timeout (${this.opts.host}:${port})`));
        });
        sock.on("data", (chunk: Buffer) => this.pushChunk(chunk));
        sock.on("error", (err) => reject(err));
      });

      // Attempt modern v6.43+ / v7 login first
      const replies = await this.sendSentence([
        "/login",
        `=name=${this.opts.username}`,
        `=password=${this.opts.password ?? ""}`,
      ]);
      const trap = replies.find((r) => r.type === "!trap" || r.type === "!fatal");
      if (trap) {
        this.lastError = trap.attributes.message ?? "RouterOS API login rejected";
        this.disconnect();
        return false;
      }
      const done = replies.find((r) => r.type === "!done");
      if (done?.attributes.ret) {
        // Legacy pre-6.43 MD5 challenge-response login
        const response = computeLegacyChallengeResponse(
          this.opts.password ?? "",
          done.attributes.ret,
        );
        const legReplies = await this.sendSentence([
          "/login",
          `=name=${this.opts.username}`,
          `=response=${response}`,
        ]);
        const legTrap = legReplies.find((r) => r.type === "!trap" || r.type === "!fatal");
        if (legTrap) {
          this.lastError = legTrap.attributes.message ?? "RouterOS API legacy login rejected";
          this.disconnect();
          return false;
        }
      }
      return true;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
      logger.debug(`[api] connect failed: ${this.lastError}`);
      this.disconnect();
      return false;
    }
  }

  async run(command: string): Promise<string> {
    const sentence = cliToApiSentence(command);
    if (!sentence) throw new Error(`Command not supported over binary API: ${command}`);
    const replies = await this.sendSentence(sentence);
    const trap = replies.find((r) => r.type === "!trap" || r.type === "!fatal");
    if (trap) {
      return `failure: ${trap.attributes.message ?? "RouterOS API error"}`;
    }
    const done = replies.find((r) => r.type === "!done");
    if (done?.attributes.ret !== undefined) {
      return done.attributes.ret;
    }
    const records = replies.filter((r) => r.type === "!re");
    return formatApiRecords(records);
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.buffer = Buffer.alloc(0);
    this.pendingWords = [];
    this.queuedSentences = [];
    this.sentenceWaiters = [];
  }
}
