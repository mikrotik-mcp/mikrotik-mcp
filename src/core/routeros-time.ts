/** RouterOS :tostr time supports unit and clock forms; unknown values are not zero. */
export function routerOSDurationSeconds(value: string): number | null {
  const seconds = exactRouterOSDurationSeconds(value);
  return seconds === null ? null : Math.floor(seconds);
}

/** Keep fractional seconds when checking an upper bound before writing. */
export function exactRouterOSDurationSeconds(value: string): number | null {
  const clock = /^(?:(\d+)w)?(?:(\d+)d)?(\d{1,3}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(value);
  if (clock) {
    if (+clock[4] > 59 || +clock[5] > 59) return null;
    const total =
      +(clock[1] || 0) * 604800 +
      +(clock[2] || 0) * 86400 +
      +clock[3] * 3600 +
      +clock[4] * 60 +
      +clock[5] +
      (clock[6] ? Number(`0.${clock[6]}`) : 0);
    return Number.isSafeInteger(Math.floor(total)) ? total : null;
  }
  if (!/^(?=\d)(?:\d+w)?(?:\d+d)?(?:\d+h)?(?:\d+m)?(?:\d+(?:\.\d+)?s)?$/.test(value)) return null;
  const units: Record<string, number> = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
  const seconds = [...value.matchAll(/(\d+(?:\.\d+)?)([wdhms])/g)].reduce(
    (total, part) => total + +part[1] * units[part[2]],
    0,
  );
  return Number.isSafeInteger(Math.floor(seconds)) ? seconds : null;
}

/** Parse RouterOS input without rounding fractional units or long intervals. */
export function routerOSDurationNanos(value: string): bigint | null {
  if (!value || value.length > 128) return null;
  // RouterOS also accepts H:M, mixed units, bare seconds and subsecond units.
  const input = value.replace(
    /(\d+):(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/,
    (_, h, m, s) => `${h}h${m}m${s ? `${s}s` : ""}`,
  );
  const nanos: Record<string, bigint> = {
    w: 604800000000000n,
    d: 86400000000000n,
    h: 3600000000000n,
    m: 60000000000n,
    s: 1000000000n,
    ms: 1000000n,
    us: 1000n,
    ns: 1n,
  };
  const token = /(\d+(?:\.\d+)?|\.\d+) *(ms|us|ns|[wdhms]|$) */y;
  let total = 0n;
  while (token.lastIndex < input.length) {
    const part = token.exec(input);
    if (!part) return null;
    const [whole, fraction = ""] = part[1].split(".");
    const scale = nanos[part[2] || "s"];
    const digits = fraction.replace(/0+$/, "");
    if (digits.length > 9) return null;
    const divisor = 10n ** BigInt(digits.length);
    const fractional = BigInt(digits) * scale;
    if (fractional % divisor !== 0n) return null;
    total += BigInt(whole) * scale + fractional / divisor;
  }
  return total;
}
