// Run with `bun scripts/render-portal-icons.ts` after editing the portal's SVG master.
import { Resvg } from "@resvg/resvg-js";
import { file, write } from "bun";

const icons = new URL("../deployments/portal/crates/gateway/central/icons/", import.meta.url);
const source = await file(new URL("portal.svg", icons)).text();
const mark = source.match(/<path id="portal-mark"[^>]+\/>/)?.[0];
const tile = source.match(/<rect [^>]+fill="(#[0-9a-f]{6})"/i)?.[1];
if (!mark || !tile) throw new Error("Missing portal mark or tile color in portal.svg");

for (const { filename, size, padding, badge } of [
  { filename: "icon-180.png", size: 180, padding: 5, badge: false },
  { filename: "icon-192.png", size: 192, padding: 5, badge: false },
  // Keep the entire mark inside the centered safe circle for Android launchers.
  { filename: "icon-512.png", size: 512, padding: 12, badge: false },
  { filename: "badge-96.png", size: 96, padding: 2, badge: true },
]) {
  const extent = 48 + 2 * padding;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-${padding} -${padding} ${extent} ${extent}">${mark}</svg>`;
  const png = new Resvg(svg, badge ? {} : { background: tile }).render().asPng();
  await write(new URL(filename, icons), png);
}
