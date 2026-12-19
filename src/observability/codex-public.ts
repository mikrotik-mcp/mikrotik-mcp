import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, isAbsolute } from "node:path";

type Source = { session_id: string; turn_id: string; transcript_path?: string | null };
export type Cursor = { offset: number; ino: number; dev: number };

/** At submission only record the file identity and end offset, never the existing chat. */
export function publicCursor(home: string, event: Source): Cursor | undefined {
  try {
    if (!event.transcript_path || !/^[a-f0-9-]{36}$/i.test(event.session_id)) return;
    const file = realpathSync(event.transcript_path);
    const path = relative(realpathSync(join(home, "sessions")), file);
    if (
      path.startsWith("..") ||
      isAbsolute(path) ||
      !basename(path).endsWith(`-${event.session_id}.jsonl`)
    )
      return;
    const stat = statSync(file);
    if (stat.isFile()) return { offset: stat.size, ino: stat.ino, dev: stat.dev };
  } catch {
    // Ephemeral Codex turns can have no transcript.
  }
}

/** Only explicit public assistant messages from the matched turn are eligible. */
export function readPublicMessages(event: Source, cursor: Cursor) {
  const updates: string[] = [];
  let final: string | undefined;
  try {
    if (!event.transcript_path || cursor.offset < 0) return;
    const fd = openSync(event.transcript_path, "r");
    try {
      const { ino, dev, size } = fstatSync(fd);
      const bytes = size - cursor.offset;
      // Fail closed on rotation, truncation or an unusually large tool dump.
      if (ino !== cursor.ino || dev !== cursor.dev || bytes < 0 || bytes > 8 * 1024 * 1024) return;
      const buffer = Buffer.alloc(bytes);
      const length = readSync(fd, buffer, 0, bytes, cursor.offset);
      let start = 0;
      while (start < length) {
        const end = buffer.indexOf(10, start);
        if (end < 0 || end >= length) break; // Retry a partial UTF-8 line at the next hook.
        const row = JSON.parse(buffer.toString("utf8", start, end));
        start = end + 1;
        const p = row.payload;
        if (
          row.type === "turn_context" ||
          (row.type === "event_msg" && p?.type === "task_started")
        ) {
          if (p?.turn_id !== event.turn_id) return;
        }
        if (
          row.type !== "response_item" ||
          p?.type !== "message" ||
          p.role !== "assistant" ||
          (p.phase !== "commentary" && p.phase !== "final_answer") ||
          (p.turn_id && p.turn_id !== event.turn_id) ||
          !Array.isArray(p.content)
        )
          continue;
        const text = p.content
          .filter(
            (part: { type: string; text?: string }) =>
              part?.type === "output_text" && typeof part.text === "string",
          )
          .map((part: { text: string }) => part.text)
          .join("");
        if (p.phase === "final_answer") final = text;
        else updates.push(text);
      }
      return { updates, final, cursor: { ...cursor, offset: cursor.offset + start } };
    } finally {
      closeSync(fd);
    }
  } catch {
    // An unsupported transcript must not prevent Stop from delivering its own reply.
  }
}
