import { useState } from "react";
import { ChevronRight, History, Network, Router, Settings2, Waypoints } from "lucide-react";
import { CopyButton } from "../../kit";

const roots: { name: string; icon: typeof Network; menus: Record<string, string[]> }[] = [
  {
    name: "interface",
    icon: Network,
    menus: {
      "wireguard/peers/add": ["allowed-address", "client-address", "client-dns", "client-endpoint"],
      "bridge/port/add": ["bridge", "bpdu-guard", "broadcast-flood"],
      "vlan/add": ["arp", "arp-timeout", "vlan-id"],
    },
  },
  {
    name: "ip",
    icon: Router,
    menus: {
      "firewall/filter/add": ["action", "chain", "address-list", "comment"],
      "address/add": ["address", "interface", "broadcast"],
      "dhcp-server/add": ["address-pool", "add-arp", "allow-dual-stack-queue"],
    },
  },
  {
    name: "routing",
    icon: Waypoints,
    menus: {
      "bgp/connection/add": ["afi", "as", "connect"],
      "ospf/instance/add": ["domain-id", "domain-tag", "in-filter-chain"],
      "table/add": ["fib", "name", "comment"],
    },
  },
  {
    name: "system",
    icon: Settings2,
    menus: {
      "identity/set": ["name"],
      "clock/set": ["time", "time-zone-name", "date"],
      "logging/add": ["action", "prefix", "regex"],
    },
  },
];

export function CommandMap({ pick }: { pick: (section: string, query: string) => void }) {
  const [rootIndex, setRoot] = useState(0);
  const [menuIndex, setMenu] = useState(0);
  const [key, setKey] = useState(0);
  const root = roots[rootIndex];
  const menus = Object.entries(root.menus);
  const [menu, fields] = menus[menuIndex];
  const path = `/${[root.name, menu, fields[key]].join("/")}`;
  return (
    <section className="ax-cli" aria-label="Command path examples">
      <div className="ax-cli-columns">
        <div>
          <h3 className="ax-kicker">01 / Menu</h3>
          {roots.map(({ name, icon: Icon }, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={i === rootIndex}
              onClick={() => {
                setRoot(i);
                setMenu(0);
                setKey(0);
              }}
            >
              <Icon size={16} />/{name}
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
        <div>
          <h3 className="ax-kicker">02 / Command</h3>
          {menus.map(([m], i) => (
            <button
              type="button"
              key={m}
              aria-pressed={i === menuIndex}
              onClick={() => {
                setMenu(i);
                setKey(0);
              }}
            >
              {m}
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
        <div>
          <h3 className="ax-kicker">03 / Property</h3>
          {fields.map((f, i) => (
            <button
              type="button"
              key={f}
              aria-pressed={i === key}
              onClick={() => {
                setKey(i);
                pick("properties", f);
              }}
            >
              <span>{"{}"}</span>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="ax-command-line">
        <span className="ax-kicker">Example path</span>
        <code aria-live="polite">
          /{root.name}/{menu}/<b>{fields[key]}</b>
        </code>
        <CopyButton text={path} label="Copy property path" />
        <button type="button" onClick={() => pick("history", path)}>
          <History size={15} />
          Trace history
        </button>
      </div>
    </section>
  );
}
