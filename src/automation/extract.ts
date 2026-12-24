import { z } from "zod";
import { parseRecords } from "../core/routeros-parse";
import { querySchema, processRows } from "../atlas/query";
export const extraction = z.object({ text: z.string().min(1).max(100000), query: querySchema });
export function extract(input: z.input<typeof extraction>) {
  const { text, query } = extraction.parse(input);
  const { rows, format, columns } = parseRecords(text);
  return { format, columns, ...processRows(rows, query) };
}
