import { z } from "zod";
import { Cmd } from "./routeros";

/** A completed write may precede the file listing. Retry only the exact read. */
export async function waitForFile(count: () => Promise<string>) {
  for (let attempt = 0; ; attempt++) {
    const found = await count();
    if (found !== "0" || attempt === 10) return found === "1";
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export const filePrintInput = {
  path: z
    .string()
    .max(1024)
    .regex(/^[^\p{Cc}]*$/u)
    .optional()
    .describe(
      "RouterOS /file directory, e.g. flash/logs. Use / for the root. Setting path lists direct children by default.",
    ),
  recursive: z
    .boolean()
    .optional()
    .describe(
      "For /file, include subdirectories. Defaults to true without path and false with path.",
    ),
  relative: z
    .boolean()
    .optional()
    .describe("For /file, display and filter names relative to path. File IDs stay unchanged."),
  show_hidden: z.boolean().optional().describe("Include hidden entries in /file listings."),
};

export function filePrintOptions(a: z.infer<z.ZodObject<typeof filePrintInput>>) {
  const cmd = new Cmd("");
  // An explicit empty path lists the root. Omitting path changes the recursion default.
  if (a.path !== undefined) cmd.set("path", a.path);
  // On CHR even an explicit recursive loses to !relative or !show-hidden. Both default off.
  const recursive =
    a.recursive ??
    (a.path === undefined && (a.relative === false || a.show_hidden === false) ? true : undefined);
  return cmd
    .switch("recursive", recursive)
    .switch("relative", a.relative || undefined)
    .switch("show-hidden", a.show_hidden || undefined)
    .build()
    .trim();
}
