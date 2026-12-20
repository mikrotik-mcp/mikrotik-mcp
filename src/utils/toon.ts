import { encode } from "@toon-format/toon";

/** Only complete JSON documents are eligible. Keep CLI output and prose verbatim. */
export function compactJsonOutput(text: string): string {
  if (!/^\s*[[{]/.test(text)) return text;
  try {
    const value = JSON.parse(text, (_key, item) => {
      // RouterOS counters can exceed the exact integer range of a JS number.
      if (
        typeof item === "number" &&
        (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))
      ) {
        throw new RangeError("Lossy JSON number");
      }
      return item;
    });
    // Standard indentation and comma delimiters work with default TOON decoders.
    return encode(value) || text;
  } catch {
    return text;
  }
}
