import {
  Bell,
  BookOpen,
  Cable,
  ChevronRight,
  Film,
  Globe2,
  Layers,
  Map,
  Network,
  RadioTower,
  Radar,
  Route,
  Server,
  Shield,
  Wifi,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
type Topic = [string, LucideIcon, string, string[]];
const shelves: Topic[] = [
  ["Tunnels", Shield, "From interface setup to peer routes", ["WireGuard", "IPsec", "GRE"]],
  ["Switching", Layers, "Frame forwarding and segmentation", ["Bridge VLAN", "STP", "Bonding"]],
  ["Routing", Route, "Select paths and exchange routes", ["OSPF", "BGP", "Routing table"]],
  ["Wireless", Wifi, "Radios, channels and access points", ["WiFi", "CAPsMAN", "Roaming"]],
  ["Traffic", Cable, "Shape, filter or prioritize packets", ["Queues", "FastTrack", "Firewall"]],
  ["Services", Globe2, "Address and name services", ["DHCP", "DNS", "NTP"]],
];
const monitoring: Topic[] = [
  ["Discovery", Radar, "Find devices to add to your map", ["Discovery", "Networks"]],
  ["Maps", Map, "Group devices and draw their links", ["Maps", "Links"]],
  ["Devices", Server, "Identify systems and their interfaces", ["Devices", "SNMP"]],
  ["Probes", RadioTower, "Define the service test and its interval", ["Probes", "Services"]],
  ["Notifications", Bell, "Choose which service events to report", ["Notifications", "Outages"]],
];
const videos: Topic[] = [
  ["Wireless", Wifi, "Radio planning and configuration", ["WiFi", "CAPsMAN", "Wireless"]],
  ["Routing", Network, "Explore routing protocols", ["BGP", "OSPF", "IPv6"]],
  ["Switching", Layers, "Walk through bridge configuration", ["VLAN", "Bridge", "Switch"]],
  ["Tunnels", Shield, "Follow VPN examples", ["WireGuard", "IPsec", "VPN"]],
];
export function TopicIndex({
  section,
  query,
  choose,
}: {
  section: string;
  query: string;
  choose: (q: string) => void;
}) {
  const map = section === "dude",
    media = section === "videos";
  const topics = map ? monitoring : media ? videos : shelves;
  const Icon = media ? Film : map ? Network : BookOpen;
  return (
    <section className="ax-index" data-mode={section}>
      <h3 className="ax-kicker">
        <Icon size={15} />
        {map ? "Monitoring workflow" : media ? "Transcript topics" : "Browse the manual"}
      </h3>
      <div>
        {topics.map(([title, Symbol, caption, words], i) => (
          <div
            key={title}
            className="ax-topic"
            data-selected={words.includes(query)}
            style={{ "--shade": `var(--chart-${1 + (i % 5)})` } as React.CSSProperties}
          >
            <button type="button" onClick={() => choose(words[0])}>
              <Symbol size={20} />
              <b>{title}</b>
              <ChevronRight size={14} />
            </button>
            <p>{caption}</p>
            <div>
              {words.map((w) => (
                <button type="button" aria-pressed={query === w} key={w} onClick={() => choose(w)}>
                  {w}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
