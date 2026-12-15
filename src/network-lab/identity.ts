import { z } from "zod";
import { defineLab, bars, label, instant, groups } from "./model";
const country = z.string().regex(/^[A-Z]{2}$/);
const record = z.object({
  path: label,
  ip: z.union([z.ipv4(), z.ipv6()]),
  at: instant,
  provider: label,
  database: country.optional(),
  browser: country.optional(),
  dns: country.optional(),
  asn: label.optional(),
  exit: label.optional(),
});
export const identity = defineLab({
  id: "compare_internet_identity",
  title: "Internet identity",
  group: "Routing",
  description:
    "Compare observed exits, local IP records, browser location and DNS per path and family. Supply observed public addresses and two-letter country codes.",
  schema: z.object({ target: country, observations: z.array(record).min(1).max(500) }),
  example: {
    target: "NL",
    observations: [
      {
        path: "Home",
        ip: "192.0.2.1",
        provider: "Example",
        at: 1720000000000,
        database: "NL",
        browser: "RU",
        dns: "DE",
      },
      {
        path: "Home",
        ip: "2001:db8::1",
        provider: "Example",
        at: 1720000000000,
        database: "NL",
        browser: "NL",
        dns: "NL",
      },
    ],
  },
  analyze({ observations, target }) {
    const seq = [...observations].sort((a, b) => a.at - b.at);
    const family = (ip: string) => (ip.includes(":") ? "IPv6" : "IPv4");
    const sets = groups(seq, (o) => JSON.stringify([o.path, family(o.ip), o.provider]));
    const rows = sets.flatMap(([, items]) =>
      items.map((o, i) => {
        const previous = items[i - 1];
        const flags = [
          previous && previous.ip !== o.ip && "Exit changed",
          previous?.database && o.database && previous.database !== o.database && "Country changed",
          o.database && o.database !== target && "Database differs",
          o.browser && o.browser !== target && "Browser differs",
          o.dns && o.dns !== target && "DNS differs",
        ].filter(Boolean);
        return [
          o.path,
          family(o.ip),
          o.ip,
          o.asn ?? null,
          o.provider,
          o.database ?? null,
          o.browser ?? null,
          o.dns ?? null,
          o.exit ?? null,
          flags.join(" · ") || (o.database && o.browser ? "Aligned" : "Incomplete"),
          new Date(o.at).toISOString(),
        ];
      }),
    );
    return {
      title: `Country signals · ${target}`,
      note: "Assigned addresses and IP Cloud describe the router. A forwarded client can exit elsewhere. Enter a browser observation to check site classification. The target country is a comparison setting only.",
      columns: [
        "Path",
        "Family",
        "Address",
        "ASN",
        "Source",
        "IP",
        "Browser",
        "DNS",
        "Exit",
        "Review",
        "Observed",
      ],
      rows,
      chart: bars(
        rows.map((r) => `${r[0]} · ${r[1]}`),
        rows.map((r) => [r[5], r[6], r[7]].filter((c) => c === target).length),
        "matches",
        "Country signals",
      ),
    };
  },
});
