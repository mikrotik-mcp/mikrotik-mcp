import {
  ArrowUpRight,
  Cable,
  Globe2,
  KeyRound,
  RadioTower,
  Send,
  Smartphone,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import { PageIntro } from "../../components/monitoring-ui";
import { protocolAccessHash } from "../../routing/navigation";
import type { Tone } from "../../components/monitoring-ui";
import type { AccessProtocol } from "../../routing/navigation";
import "./proxy-overview.css";

export function ProxyHeader({
  protocol,
  device,
  picker,
  state,
  tone,
  endpoint,
}: {
  protocol: Exclude<AccessProtocol, "whatsapp">;
  device: string;
  picker: ReactNode;
  state: string;
  tone: Tone;
  endpoint?: { host: string; port: number };
}) {
  const socks = protocol === "socks5";
  const Icon = socks ? Waypoints : Send;
  const ingress = socks ? "SOCKS5" : "MTProxy";
  return (
    <div className="proxy-hero">
      <PageIntro
        eyebrow="Users & VPN"
        verdict={
          socks ? (
            "SOCKS5"
          ) : (
            <>
              Telegram <span>MTProxy</span>
            </>
          )
        }
        small
        status={state}
        tone={tone}
        lead={
          endpoint ? (
            <bdi className="proxy-address">
              {endpoint.host} · {endpoint.port}
            </bdi>
          ) : undefined
        }
        controls={
          <>
            {picker}
            <a className="proxy-radius-link" href={protocolAccessHash(device, protocol)}>
              <KeyRound aria-hidden="true" />
              RADIUS protocol access
              <ArrowUpRight aria-hidden="true" />
            </a>
          </>
        }
        aside={
          <ol className="proxy-path" data-tone={tone} aria-label={`${ingress} connection path`}>
            <li>
              <span className="proxy-stage-icon">
                <Smartphone />
              </span>
              <span>{socks ? "Client" : "Telegram"}</span>
            </li>
            <li>
              <span className="proxy-stage-icon proxy-relay">
                <Icon />
              </span>
              <strong>{ingress}</strong>
            </li>
            <li>
              <span className="proxy-stage-icon">{socks ? <Globe2 /> : <RadioTower />}</span>
              <span>{socks ? "Destination" : "Telegram DC"}</span>
            </li>
          </ol>
        }
      />
    </div>
  );
}

export function ProxyWaiting({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="proxy-waiting">
      <Cable aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}
