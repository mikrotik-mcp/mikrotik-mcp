/**
 * Helpers for assembling RouterOS CLI commands safely and concisely.
 *
 * Two jobs:
 *   1. Cut the per-tool boilerplate of conditionally appending `key=value`
 *      pairs (the dominant pattern across all 17 scope modules).
 *   2. **Quote/escape values correctly.** The RouterOS console treats `;` as a
 *      command separator and whitespace as an argument separator, so an
 *      unquoted user-supplied value such as `My LAN; /system reset` would split
 *      into extra commands. `Cmd` quotes any value that isn't a bare-safe token
 *      and escapes embedded quotes/backslashes — this is the injection boundary.
 */

/**
 * Characters that are safe to pass to the RouterOS console without quoting.
 *
 * `!` is included deliberately: it is RouterOS's negation operator in firewall
 * match values (`dst-address-list=!IR`, `tcp-flags=syn,!ack`,
 * `connection-state=!established`, `in-interface=!ether1`). It MUST stay
 * unquoted — `"!IR"` is read as a list literally named `!IR`, not "not in IR" —
 * and it is injection-safe (it is not a command/argument separator). Any value
 * that also carries a real separator (`;`, whitespace, …) still fails this test
 * and gets quoted, so the negation case is the only thing this enables.
 */
const BARE_SAFE = /^[\w.\-:/,*@!]+$/;

/** These commands require the interactive terminal that owns the session. */
export function shellCommandHint(input: string): string | undefined {
  const command = input.trim().replace(/;$/, "").trimEnd();
  if (/^\/?task[ /\t]+next$/i.test(command))
    return "Use /task next in the interactive Shell pane where the tasks were started. Next task sends Ctrl+T. Press B to return to the prompt. For MCP, issue a single-use /task next token from Shell controls and use control_routeros_shell.";
  if (/^\/?quit$/i.test(command))
    return "Use /quit in the interactive Shell pane you want to close. Choose Prepare quit and press Enter at the prompt. For MCP, issue a single-use /quit token from Shell controls and use control_routeros_shell.";
  if (/^\/?system[ /\t]+telnet(?:[ \t]|$)/i.test(command))
    return "Use /system telnet in an interactive Shell pane on the source router. For control_routeros_shell, issue a token for the exact address, port and vrf in Shell controls. Check fields with describe_routeros_fields. Prefer SSH for encrypted access.";
  if (/^\/?tool[ /\t]+mac-telnet(?:[ \t]|$)/i.test(command))
    return "Use /tool mac-telnet in an interactive Shell pane on the source router. For control_routeros_shell, issue a token for the exact host and interface in Shell controls. Check fields with describe_routeros_fields. Specifying an interface requires RouterOS 7.22+. Omitting it sends attempts on all interfaces. Prefer SSH for encrypted access.";
}

/**
 * RouterOS 7.25.3 SSH exec silently discards non-ASCII bytes even inside quotes.
 * Encode UTF-8 only at console dispatch, keeping REST values and previews readable.
 */
export function consoleCommand(command: string): string {
  if (!/[^\p{ASCII}]/u.test(command)) return command;
  let literal = false;
  let escaped = false;
  let out = "";
  for (const char of command) {
    if (char.charCodeAt(0) > 127) {
      if (!literal || escaped)
        throw new Error("Non-ASCII command text must be inside a quoted RouterOS value.");
      for (const byte of Buffer.from(char, "utf8")) out += `\\${byte.toString(16).toUpperCase()}`;
    } else {
      if (!escaped && char === '"') literal = !literal;
      escaped = !escaped && char === "\\";
      out += char;
    }
  }
  return out;
}

/** Quote and escape a value for the RouterOS console if it isn't a bare token. */
export function quoteValue(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number(value).toString();
  if (value !== "" && BARE_SAFE.test(value)) return value;
  return quoted(value);
}

/** Encode one RouterOS string literal. Syntax characters and console control bytes
 * are produced only as escape sequences; ordinary UTF-16 text remains readable. */
export function quoted(value: string | number | boolean): string {
  const text = String(value);
  let result = '"';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    switch (code) {
      case 34:
        result += '\\"';
        break;
      case 36:
        result += "\\$";
        break;
      case 92:
        result += "\\\\";
        break;
      case 9:
        result += "\\t";
        break;
      case 10:
        result += "\\n";
        break;
      case 13:
        result += "\\r";
        break;
      default:
        result +=
          code < 32 || code === 127
            ? `\\${code.toString(16).toUpperCase().padStart(2, "0")}`
            : String.fromCharCode(code);
    }
  }
  return `${result}"`;
}

/**
 * A RouterOS time value such as `30m` or `1d12h`, for the places where the
 * console needs it bare (an expression like `[:timestamp] - 1h`). Anything
 * else throws: it would be read as commands.
 */
export function durationArg(value: string | number): string {
  const text = String(value).trim();
  if (!/^\d+(?:[wdhms](?:\d+[wdhms])*)?$/.test(text))
    throw new Error(`Invalid duration '${text}'. Use a RouterOS time such as 30m, 1h or 1d12h.`);
  return text;
}

/** The router's UTC offset as a time, also for a zone west of UTC (RouterOS gives that as an unsigned number). */
const GMT_OFFSET =
  "[:totime ((([/system clock get gmt-offset] + 2147483648) % 4294967296) - 2147483648)]";

/**
 * A `/log ... where` test that is true for entries newer than `duration`.
 *
 * `time > ([:timestamp] - 1h)` does not work: a log entry's `time` is text in
 * the router's local time ("2026-11-20 01:51:03"), and `[:timestamp]` is a time
 * in UTC. RouterOS 7.25 answers true for every entry, so the filter returned
 * the whole log. Here the entry's time is made a time value and compared with
 * the local "now". An entry whose time has no date (older RouterOS prints
 * today's entries so) is kept, as before: it cannot be compared.
 */
export function logSince(duration: string | number): string {
  return `(([:len $time] < 19) or ([:totime $time] > ([:timestamp] + ${GMT_OFFSET} - ${durationArg(duration)})))`;
}

/**
 * A RouterOS menu path such as `ip firewall filter`, for the one place a
 * command path comes from a caller. Anything else throws: the path is the
 * command itself, so it cannot be quoted, only checked.
 */
export function menuPath(value: string): string {
  const text = value.trim().replace(/^\/+/, "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:[ /][a-z0-9]+(?:-[a-z0-9]+)*)*$/i.test(text))
    throw new Error(
      `Invalid RouterOS menu path '${text}'. Use a path such as 'ip firewall filter'.`,
    );
  return text;
}

export function yesno(value: boolean): "yes" | "no" {
  return value ? "yes" : "no";
}

/**
 * Render a route's discard type as the argument RouterOS v7 actually accepts.
 *
 * v6's `/ip route ... type=blackhole` no longer exists — v7 rejects it with
 * "bad parameter type". The type is a BARE keyword argument instead
 * (`/ip route add dst-address=0.0.0.0/0 blackhole`); even `blackhole=yes` fails
 * ("expected end of command"), and on `set` the negated form `!blackhole` turns
 * it back into a unicast route. v6's `unreachable`/`prohibit` types are gone
 * from v7 entirely, which is why the tool schemas only offer unicast/blackhole.
 *
 * `forSet` picks the `set` form: on `add`, unicast is the default and needs no
 * argument at all; on `set` it must be spelled `!blackhole` to clear the flag.
 */
export function routeTypeArg(
  type: "unicast" | "blackhole" | undefined,
  forSet = false,
): string | undefined {
  if (type === undefined) return undefined;
  if (type === "blackhole") return "blackhole";
  return forSet ? "!blackhole" : undefined;
}

/** Enabled static routes show effective defaults. Disabled rows can omit these fields. */
export function matchClearedRouteField(check: Cmd, field: string): void {
  check.raw("and");
  switch (field) {
    case "distance":
      check.raw("(!distance or distance=1)");
      break;
    case "scope":
      check.raw("(!scope or scope=30)");
      break;
    case "target-scope":
      check.raw("(!target-scope or target-scope=10)");
      break;
    default:
      check.switch(field, false);
  }
}

/**
 * Split a `host:port` string into its host and numeric port. Several RouterOS
 * menus (e.g. `/interface sstp-client`) take the server address and the port as
 * SEPARATE parameters and reject a `connect-to` that embeds `:port` with "bad
 * address or dns name" — so a caller-supplied `host:port` must be split.
 *
 * IPv6-aware: a bare IPv6 literal (`2001:db8::1`) has no port and is returned
 * as-is; a bracketed `[2001:db8::1]:443` yields the inner address and the port.
 * When there is no port, `port` is undefined and `host` is the input unchanged.
 */
export function splitHostPort(value: string): { host: string; port?: number } {
  const v = value.trim();
  // Bracketed IPv6 with optional port: [::1] or [::1]:443
  const bracket = v.match(/^\[(.+)\](?::(\d+))?$/);
  if (bracket) {
    return { host: bracket[1], port: bracket[2] ? Number(bracket[2]) : undefined };
  }
  // A bare IPv6 literal (two or more colons, no brackets) has no port to split.
  if ((v.match(/:/g)?.length ?? 0) > 1) return { host: v };
  // host:port — host is an IPv4 or hostname (no colons of its own).
  const hostPort = v.match(/^([^:]+):(\d+)$/);
  if (hostPort) return { host: hostPort[1], port: Number(hostPort[2]) };
  return { host: v };
}

// RouterOS uses an explicit empty string to clear these fields.
function clearsWithEmptyString(name: string) {
  return (
    name === "comment" ||
    name === "log-prefix" ||
    name === "region-name" ||
    name === "arp-ip-targets" ||
    name === "tagged" ||
    name === "untagged" ||
    name === "mvrp-forbidden" ||
    name === "alternative-subnets" ||
    name === "cake-overhead-scheme" ||
    name === "pcq-classifier"
  );
}

/**
 * `!prop` fragments that UNSET RouterOS properties (`set <item> !dst-address`).
 * Accepts snake_case or kebab-case names. Each name must be a bare property
 * name — this is the injection boundary, so anything else throws instead of
 * reaching the device.
 */
export function unsetFragments(keys: string[] | undefined | null): string[] {
  return (keys ?? []).map((key) => {
    const name = key.trim().replace(/^!/, "").replaceAll("_", "-");
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      throw new Error(`Invalid property name to unset: ${JSON.stringify(key)}`);
    }
    return clearsWithEmptyString(name) ? `${name}=""` : `!${name}`;
  });
}

/**
 * Fluent builder for RouterOS `add` / `set` style commands.
 *
 * ```ts
 * new Cmd("/interface vlan add")
 *   .set("name", name)
 *   .set("vlan-id", vlanId)
 *   .opt("comment", comment)          // appended only if defined
 *   .flag("disabled", disabled)       // appended only when true -> disabled=yes
 *   .bool("use-service-tag", useTag)  // appended as yes/no when not null
 *   .build();
 * ```
 */
export class Cmd {
  private static readonly rateFields = new Set([
    "basic-rates-a/g",
    "supported-rates-a/g",
    "rates-a/g",
  ]);
  private parts: string[];

  constructor(base: string) {
    this.parts = [base];
  }

  /** Always append `key=value` (value is quoted/escaped as needed). */
  set(key: string, value: string | number | boolean): this {
    if (!/^[\w.-]+$/.test(key) && !Cmd.rateFields.has(key))
      throw new Error("Invalid RouterOS property name.");
    this.parts.push(`${key}=${quoteValue(value)}`);
    return this;
  }

  /** Skip empty values unless RouterOS uses an empty string to clear the field. */
  opt(key: string, value: string | number | null | undefined): this {
    if (value !== undefined && value !== null && (clearsWithEmptyString(key) || value !== "")) {
      this.set(key, value);
    }
    return this;
  }

  /** Append `key=yes` only when `value` is true (the "if x: cmd += ' x=yes'" idiom). */
  flag(key: string, value: boolean | undefined | null): this {
    if (value) this.set(key, "yes");
    return this;
  }

  /** Append `key=yes|no` when `value` is defined (for explicit tri-state updates). */
  bool(key: string, value: boolean | undefined | null): this {
    if (value !== undefined && value !== null) {
      this.set(key, yesno(value));
    }
    return this;
  }

  /** A RouterOS switch is a bare token, with ! for an explicit negative. */
  switch(key: string, value: boolean | undefined): this {
    // A quoted name alone is a truthy string in where. The $ prefix reads the row property.
    // HotSpot returns true for DHCP and HTTPS in get but a bare where flag misses the row.
    if (
      key === "DHCP" ||
      key === "HTTPS" ||
      key === "download/extract failed" ||
      key === "Will message enabled"
    ) {
      if (value !== undefined) this.parts.push((value ? "$" : "!$") + quoted(key));
      return this;
    }
    if (
      !/^[a-z][a-z0-9.-]*$/.test(key) &&
      !Cmd.rateFields.has(key) &&
      ![
        "2g-probe-delay",
        "3gpp-info",
        "3gpp-info-raw",
        "802.3-sap",
        "802.3-type",
        "AH",
        "ESP",
        "downloading/extracting",
      ].includes(key)
    )
      throw new Error("Invalid RouterOS switch name.");
    if (value !== undefined) this.parts.push(value ? key : `!${key}`);
    return this;
  }

  /** Use the RouterOS clearing syntax for the mapped field. */
  unset(keys: string[] | undefined | null, aliases?: ReadonlyMap<string, string>): this {
    for (const key of keys ?? []) {
      const field = aliases?.get(key.replaceAll("-", "_"));
      if (field && clearsWithEmptyString(field)) this.set(field, "");
      else if (field) this.switch(field, false);
      else this.parts.push(...unsetFragments([key]));
    }
    return this;
  }

  /** Append a pre-formatted fragment verbatim (escape hatch). */
  raw(fragment: string | undefined | null): this {
    if (fragment) this.parts.push(fragment);
    return this;
  }

  build(): string {
    return this.parts.join(" ");
  }

  /** Check a write's native as-value receipt without transferring its contents, including on v6. */
  receiptShape(): string {
    return `:local receipt [${this.build()} as-value]; :put ([:typeof $receipt].":".[:len $receipt])`;
  }

  /** Ask RouterOS to serialize this command's result, preserving string-valued fields on request. */
  jsonResult(preserveStrings = false): string {
    const prefix = preserveStrings
      ? ":put [:serialize to=json options=json.no-string-conversion value=["
      : ":put [:serialize to=json value=[";
    return `${prefix}${this.build()}]]`;
  }

  toString(): string {
    return this.build();
  }
}

/** Build a `where` clause from `field~value` / `field=value` fragments. */
export function whereClause(filters: string[]): string {
  return filters.length ? ` where ${filters.join(" ")}` : "";
}

/** True when RouterOS returned nothing meaningful for a query. */
export function isEmpty(result: string): boolean {
  const t = result.trim();
  return t === "" || t === "no such item" || t === "no such item (4)";
}

/**
 * Collapse the carriage-return "live redraw" that interactive RouterOS tools
 * (`/ping`, `/tool bandwidth-test`, `/tool speed-test`, `/tool flood-ping`)
 * stream — they overwrite the same line with `\r` to show a running counter, so
 * captured over a non-interactive channel it becomes one giant overwritten blob.
 * Keeping the final segment of each line yields a readable result (the last,
 * settled counter value plus the summary lines).
 */
export function flattenLiveOutput(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const segs = line.split("\r").filter((s) => s.trim() !== "");
      return segs.length ? segs[segs.length - 1] : "";
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Render a device-supplied item reference from its permitted digits. Position
 * numbers are decimal, internal IDs are hexadecimal with a leading asterisk.
 * Preserve case and leading zeroes for matching RouterOS listings; avoid
 * converting the whole identifier to a JS number and losing precision.
 */
export function parseItemId(input: string): string | undefined {
  const text = input.trim();
  const internal = text.startsWith("*");
  const alphabet = internal ? "0123456789ABCDEFabcdef" : "0123456789";
  const start = internal ? 1 : 0;
  if (text.length === start) return undefined;
  let id = internal ? "*" : "";
  for (let i = start; i < text.length; i++) {
    const digit = alphabet.indexOf(text[i]);
    if (digit < 0) return undefined;
    id += alphabet[digit];
  }
  return id;
}

/**
 * Extract the internal ID printed by `:put [add …]`, allowing surrounding whitespace
 * and trailing warnings. Ordinals and IDs mentioned inside warnings are not proof
 * of creation and must never become a read-back selector.
 */
export function extractCreatedId(output: string): string | undefined {
  const token = output.trimStart().split(/\s/, 1)[0];
  return token.startsWith("*") ? parseItemId(token) : undefined;
}

/**
 * True when a post-create read-back didn't return a usable record — so a handler
 * reports success from the `add`-echoed `.id` instead of splicing a device error
 * into a "created successfully" message. Covers an empty result, every "no such
 * item" variant (incl. the `no such item (…; line N)` form `isEmpty` misses), and
 * any parser/value error.
 */
export function readBackUnavailable(details: string): boolean {
  return isEmpty(details) || /no such item/i.test(details) || looksLikeError(details);
}

// CHR can return a runtime diagnostic on stdout, with or without a command path.
export const SERIAL_READY = "[Ctrl-A is the prefix key]";

// Require the whole line so log records and exported comments stay data.
/** A non-zero SSH exit carries device output. Use only for classification, never echo it. */
export function commandRejection(error: unknown): string | undefined {
  if (error instanceof Error)
    return /^MikroTik command failed \(exit code [1-9]\d*\):\s*([\s\S]+)$/.exec(error.message)?.[1];
}

const RUNTIME_DIAGNOSTIC =
  /^[ \t]*(?:action cancelled, serial-terminal cannot be scripted in interactive mode|(?:missing values|no such item|error - contact MikroTik support and send a supout file|item referred by '[\w.-]+' does not exist) \(\d+\)|Script Error: missing value\(s\) of argument\(s\) [\w.-]+(?: [\w.-]+)*|value of [\w.-]+ (?:(?:is )?out of range \([^()\r\n]+\)|contains invalid trailing characters))(?: \(\/[^;\r\n]+; line \d+\))?[ \t]*$/im;

/**
 * Heuristic: did the device reject the command? Covers RouterOS console parser
 * and value errors that would otherwise be wrapped in a success message — value
 * failures (`failure:`), parser errors (`syntax error`, `bad command`,
 * `bad parameter`, `expected end of command`), and argument errors
 * (`invalid value`, `input does not match …`, `ambiguous value`).
 */
export function looksLikeError(result: string): boolean {
  const t = result.toLowerCase();
  return (
    RUNTIME_DIAGNOSTIC.test(result) ||
    t.includes("failure:") ||
    t.includes("syntax error") ||
    t.includes("bad command") ||
    t.includes("bad parameter") ||
    t.includes("expected end of command") ||
    t.includes("invalid value") ||
    t.includes("input does not match") ||
    t.includes("ambiguous value") ||
    t.startsWith("error")
  );
}

/** Only an empty native response is public for actions with no result columns. */
export function emptyActionResult(raw: string): string {
  return raw.trim() === "[]"
    ? "[]"
    : "Error: Unexpected action result. Check status before retrying.";
}

/**
 * When an ordered-rule `add` failed because its `place-before` referenced an
 * item that does not exist, return actionable guidance; otherwise `undefined`.
 *
 * RouterOS rejects `place-before` with "item referred by 'place-before' does not
 * exist" when the value is an internal `.id` (`*N`) that isn't present. This is a
 * very common confusion: the `*N` `.id` values are HEX, assigned internally and
 * reassigned over time — they are NOT the row/ordinal number shown by `print`.
 * So `place-before=*13` is not "before the 13th rule"; it's "before the rule
 * whose .id is *13", which may not exist. The guidance steers the caller to use
 * a bare ordinal (e.g. `13`) for a position, or a CURRENT `.id` from a list call.
 */
export function placeBeforeError(result: string, placeBefore?: string): string | undefined {
  if (!placeBefore) return undefined;
  const t = result.toLowerCase();
  if (!t.includes("place-before") || !(t.includes("does not exist") || t.includes("not found"))) {
    return undefined;
  }
  const detail = placeBefore.startsWith("*")
    ? `A '*N' value is an internal .id (hexadecimal, reassigned over time), NOT the row number — list the rules first and use a CURRENT .id, or pass a bare ordinal position instead (e.g. '${placeBefore.slice(1)}').`
    : "Pass a bare ordinal position (e.g. '0') or a current internal .id ('*N') from a list call.";
  return `place_before '${placeBefore}' does not exist on the device. ${detail}`;
}

/**
 * When a change failed because a port is already used by another item, return
 * actionable guidance naming the conflicting item; otherwise `undefined`.
 *
 * RouterOS rejects e.g. `/ip service set [find name=ssh] port=1996` with
 * "failure: this is configured elsewhere (/ip/service/set *0 = telnet)" when port
 * 1996 is already assigned to another service (here telnet) — two services can't
 * share a port. The raw message is cryptic, so this extracts the conflicting
 * item's name and explains the fix.
 */
export function portConflictError(result: string, port?: number): string | undefined {
  if (!/configured elsewhere/i.test(result)) return undefined;
  const other = result.match(/\*\d+\s*=\s*([A-Za-z][\w-]*)/)?.[1];
  // "configured elsewhere" is RouterOS's generic multi-target rejection, not a
  // port-specific one — it is also what comes back when a `[find …]` selector
  // matched several rows. Claiming a port collision when the caller never set a
  // port sent people hunting for a conflict that does not exist (and made a
  // plain `disabled=true` look like it was refused over a port).
  if (port == null) {
    return (
      `the device rejected this change with 'configured elsewhere' — the command targeted more ` +
      `than one row, or the value is owned by another item${
        other ? ` (RouterOS named '${other}')` : ""
      }. No port was being changed, so this is not a port collision.`
    );
  }
  return other
    ? `port ${port} is already used by the '${other}' service — two services can't share a port. Pick a different port, or change/disable '${other}' first (disable_ip_service / set_ip_service).`
    : `port ${port} is already in use elsewhere — two items can't share it. Pick a different port, or free it on the conflicting item first.`;
}

/**
 * Explain RouterOS's "input does not match any value of interface" rejection.
 *
 * `in-interface`/`out-interface` accept an interface NAME only. The two values
 * people reach for instead — an interface LIST (`WAN`, `LAN`) and a firewall
 * chain — both produce this same opaque message, which names neither the
 * offending field nor the fix. Returns guidance naming the field and the
 * `*_interface_list` alternative, or `undefined` when the error is something
 * else.
 *
 * @param fields  The interface-ish arguments the call actually sent, in
 *                tool-parameter naming (`in_interface`), so the message can
 *                point at the parameter the caller wrote rather than at the
 *                RouterOS property name they never typed.
 */
export function interfaceValueError(
  result: string,
  fields: { name: string; value?: string }[],
): string | undefined {
  if (!/input does not match any value of interface/i.test(result)) return undefined;
  const sent = fields.filter((f) => f.value !== undefined && f.value !== "");
  if (sent.length === 0) return undefined;
  const which = sent.map((f) => `${f.name}='${f.value ?? ""}'`).join(", ");
  const listHint = sent.map((f) => `${f.name}_list`).join(" / ");
  return (
    `the device rejected an interface value (${which}) — it is not the name of an interface ` +
    `on this router. If you meant an interface LIST (e.g. WAN, LAN), use ${listHint} instead; ` +
    "list_interfaces shows the valid interface names."
  );
}

/**
 * True when RouterOS rejected the command *word* itself — i.e. the command path
 * does not exist on this RouterOS version (e.g. `/ip route cache`, removed in
 * v7) or was mistyped. Distinct from a value-level `failure:`; lets a tool give
 * a version-aware message instead of surfacing a raw parser error.
 *
 * Note: this deliberately does NOT match "expected end of command". That error
 * means the parser *recognized* the command path but found unexpected trailing
 * tokens — an argument-level syntax error, not a missing command. Treating it as
 * "unsupported" would mask real bugs in a generated command as a false
 * "feature not available on this device" (it is caught by `looksLikeError`).
 */
export function commandUnsupported(result: string): boolean {
  const t = result.toLowerCase();
  return (
    t.includes("bad command name") ||
    t.includes("no such command") ||
    t.includes("no such command prefix") ||
    t.includes("invalid command name")
  );
}

const PARSER_ERROR_HEAD =
  /^(?:bad command name|no such command|expected end of command|bad parameter|syntax error|ambiguous (?:command|value)|invalid value|input does not match)/i;

/** Match console diagnostics, including a fetch failure after its progress lines.
 * A timestamped log entry or a rule comment can quote the same error words. */
export function hasConsoleError(output: string): boolean {
  return output.split(/[\r\n]+/).some((line) => {
    const text = line.trimStart();
    return (
      PARSER_ERROR_HEAD.test(text) ||
      /^(?:failure:|error:|invalid command name\b)/i.test(text) ||
      RUNTIME_DIAGNOSTIC.test(text)
    );
  });
}

/**
 * Detects a RAW RouterOS console parser error left in a tool's output — e.g. a
 * read tool that printed "bad command name poe (line 1 column 21)" under a
 * success header. Used by the registry as a backstop so such results are marked
 * `isError` instead of looking like success.
 *
 * False-positive safe by design: RouterOS parser errors *begin* with the error
 * phrase AND carry a "(line N column M)" suffix. Neither appears that way in
 * print output or log lines (which begin with timestamps/flags), so legitimate
 * data containing the word "error" is never flagged.
 */
export function containsRawParserError(text: string): boolean {
  // Strip a leading "HEADER:\n\n" that tools prepend to raw device output.
  const body = text.includes("\n\n") ? text.slice(text.indexOf("\n\n") + 2) : text;
  const firstLine = body.trimStart().split("\n", 1)[0] ?? "";
  return PARSER_ERROR_HEAD.test(firstLine) && /\(line \d+ column \d+\)/.test(firstLine);
}

/**
 * True when a tool's text output represents a FAILED operation that should be
 * reported as `isError` to the host and the observability dashboard — even
 * though the handler flattened the device error into a plain string. Catches:
 *   • this codebase's handler error convention — text whose first line begins
 *     with "Error:" or "Failed" (e.g. "Failed to add route: bad parameter routing-mark …"),
 *     used exclusively for errors across the tool modules, and
 *   • a RouterOS parser-error coordinate "(line N column M)" appearing anywhere
 *     in the output (a device rejection embedded after a "Failed to …:" prefix,
 *     which `containsRawParserError` misses because the phrase isn't at the
 *     start of the line).
 *
 * Handler failure prefixes are anchored to the first nonblank line,
 * and the coordinate format is unique to RouterOS parser errors — so successful
 * print/export output is never flagged.
 */
export function indicatesFailure(text: string): boolean {
  const firstLine = text.trimStart().split("\n", 1)[0] ?? "";
  return (
    RUNTIME_DIAGNOSTIC.test(text) ||
    /^(?:Failed\b|Error:)/.test(firstLine) ||
    /\(line \d+ column \d+\)/.test(text)
  );
}

/** Match diagnostics on their own lines, never words inside an exported property. */
export function invalidExport(body: string): boolean {
  return isEmpty(body) || hasConsoleError(body) || /^\s*#\s*error exporting/im.test(body);
}
