import { observe } from "./evidence";
import type { Frame } from "./evidence";
export function linkTraffic(frames: Frame[]) {
  const elapsedSeconds = frames.slice(1).map((s) => (s.at - frames[0].at) / 1000);
  const maps = frames.map((s) => new Map(s.interfaces.map((link) => [link.name, link])));
  const paths = frames
    .at(-1)!
    .interfaces.filter((i) =>
      /^(wg|wireguard|.*tunnel|eoip|gre|ipip|ovpn.*|l2tp.*|sstp.*|pptp.*|vxlan)$/i.test(i.type),
    )
    .map((i) => {
      const values = (key: "rx" | "tx") =>
        frames.slice(1).map((s, k) => {
          const a = maps[k].get(i.name),
            b = maps[k + 1].get(i.name),
            dt = s.at - frames[k].at;
          const prev = a?.[key],
            next = b?.[key];
          return !a?.running ||
            !b?.running ||
            a.type !== b.type ||
            prev === undefined ||
            next === undefined ||
            next < prev ||
            dt <= 0
            ? null
            : ((next - prev) * 8) / (1000 * dt);
        });
      return {
        name: i.name,
        protocol: "interface",
        intervalSeconds: elapsedSeconds.at(-1)! / elapsedSeconds.length,
        elapsedSeconds,
        rxMbps: values("rx"),
        txMbps: values("tx"),
        cpu: frames.at(-1)?.cpu,
        mtu: i.mtu && i.mtu >= 576 && i.mtu <= 9216 ? i.mtu : undefined,
      };
    })
    .filter((p) => [...p.rxMbps, ...p.txMbps].some((n) => n !== null));
  if (!paths.length) throw new Error("No running tunnel with readable counters on this router.");
  const total = (p: (typeof paths)[number]) =>
    [...p.rxMbps, ...p.txMbps].reduce<number>((sum, n) => sum + (n ?? 0), 0);
  return observe(
    { paths: paths.sort((a, b) => total(b) - total(a)).slice(0, 12), direction: "Download" },
    "Live · passive",
  );
}
