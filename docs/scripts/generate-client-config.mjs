import { readFileSync, writeFileSync } from "node:fs";
import { manualConfigs } from "../lib/manual-config.ts";

const guides = new URL("../content/docs/guides/", import.meta.url);
const manualTabs = Object.entries(manualConfigs)
  .map(([client, { language, title, code }]) =>
    [`\`\`\`${language} tab="${client}" title="${title}"`, code, "```"].join("\n"),
  )
  .join("\n\n");
for (const guide of ["getting-started", "connecting-clients"]) {
  const file = new URL(`${guide}.md`, guides);
  const markdown = readFileSync(file, "utf8");
  const region = /<!-- manual-config:start -->[\s\S]*?<!-- manual-config:end -->/;
  if (!region.test(markdown)) throw new Error(`Missing manual configuration markers in ${guide}`);
  writeFileSync(
    file,
    markdown.replace(
      region,
      () => `<!-- manual-config:start -->\n\n${manualTabs}\n\n<!-- manual-config:end -->`,
    ),
  );
}
