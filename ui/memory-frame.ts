import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite-plus";

/** Package the sandbox's own JS realm without a CDN, remote fonts or a second HTTP entry. */
export function memoryFrame(root: string) {
  const directory = resolve(root, "observability/memory-explorer");
  return {
    name: "memory-frame",
    enforce: "pre" as const,
    async load(this: { addWatchFile: (file: string) => void }, id: string) {
      if (id !== resolve(directory, "dashboard.html?raw")) return;
      const frame = resolve(directory, "runtime.tsx");
      for (const file of [
        frame,
        resolve(directory, "dashboard.html"),
        resolve(directory, "host.css"),
      ])
        this.addWatchFile(file);
      const result = await build({
        configFile: false,
        root,
        logLevel: "error",
        publicDir: false,
        resolve: { alias: { "@": resolve(root, "observability") } },
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          write: false,
          minify: true,
          lib: { entry: frame, name: "MemoryFrame", formats: ["iife"] },
        },
      });
      const chunk = Array.isArray(result) ? result[0] : result;
      if (!("output" in chunk)) throw new Error("Missing frame bundle");
      const code = chunk.output.find((x) => x.type === "chunk")?.code;
      if (!code) throw new Error("Missing frame runtime");

      function font(id: string, name: string) {
        const file = resolve(
          root,
          `../node_modules/@fontsource-variable/${id}/files/${id}-latin-wght-normal.woff2`,
        );
        return `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${readFileSync(file).toString("base64")});font-weight:100 800;font-display:swap}`;
      }

      const source = readFileSync(resolve(directory, "dashboard.html"), "utf8")
        .replace(
          "/*FRAME_CSS*/",
          () => font("inter", "Inter") + font("jetbrains-mono", "JetBrains Mono"),
        )
        .replace("/*HOST_CSS*/", () => readFileSync(resolve(directory, "host.css"), "utf8"))
        .replace("/*RUNTIME*/", () => code.replace(/<\/script/gi, "<\\/script"));
      return `export default ${JSON.stringify(source)}`;
    },
  };
}
