import { ExternalLink } from "lucide-react";
import { CopyButton } from "../../components/atoms";
import { MonitorPanel } from "../../components/monitoring-ui";

const setupGuide = "https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal#publish-the-portal";

const setupPrompt = `Set up Portal Atlas using my installed MikroTik MCP. Public setup guide: ${setupGuide}

1. Confirm the installed MCP release includes Portal Atlas and the private portal bridge. If it predates those features, identify an official MCP release that includes them before proceeding. Discover the configured routers and ask which one to use, which services to offer, the public portal hostname, and where the MCP dashboard and RADIUS User Manager run. Check RouterOS container support, CPU architecture, persistent storage and existing port mappings. Make a restorable backup before applying changes.

2. Install MikroTik MCP’s official Portal Atlas image from Docker Hub (https://hub.docker.com/r/alimaster/mikrotik-portal-atlas/tags). Set the RouterOS registry to https://registry-1.docker.io and the remote image to alimaster/mikrotik-portal-atlas:1.7.3. Check that the router supports Linux ARM64 or AMD64. Stage the gateway with a dedicated VETH and a fresh root directory on persistent storage. Preserve the existing policies, sessions and certificates for rollback.

3. Run the dashboard’s private HTTPS bridge on the MCP host. Set PROXY_PORTAL_DEVICE to the selected router, choose a private bind address and port (9444 by default), and configure its TLS certificate and key. Point the gateway’s PROXY_PORTAL_BRIDGE_URL to https://<private-bridge-host>:<port>/internal/portal. Give both services the same 32-byte token encoded as 64 hex characters. Keep credentials in protected files and use only their paths in chat.

4. Register the gateway’s RADIUS source IP as a NAS in User Manager. Configure RADIUS_SERVER and its matching shared secret on the gateway. Set PROXY_PORTAL_HOST to my public hostname. Point its DNS record to the public ingress IP. Map public TCP 443 to gateway TCP 8443 for HTTPS, and TCP 80 to 80 for HTTP redirects and ACME HTTP-01. Restrict the bridge to the gateway on the private network. Confirm the cutover with me before switching existing traffic.

5. Under Users & VPN → Portal Atlas, save the public HTTPS address. In RADIUS & UM → Protocol access, set the router defaults, account overrides and connection limits for my chosen services. For OpenVPN, assign each user’s profile and verify authorization on reconnect. For WireGuard, bind each profile to its owner’s peer. For SOCKS5, test RADIUS sign-in. For Telegram, issue a personal secret. For WhatsApp, verify the chat and media ports and the time-limited grant for the signed-in public IP.

6. From a separate network, test the public URL and RADIUS login. Use two test accounts to verify each sees only its own profiles or links. Check a connection, its usage and activity, then revoke the test grant and try reconnecting. Report the results and the rollback steps.`;

export function PortalAtlasSetup() {
  return (
    <MonitorPanel
      title="Set up another portal"
      description="Copy this prompt into an MCP-enabled assistant connected to the installation you want to configure."
      extra={<CopyButton label="Copy setup prompt" title="Copy setup prompt" text={setupPrompt} />}
    >
      <a
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        href={setupGuide}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open the public setup guide <ExternalLink size={14} aria-hidden="true" />
      </a>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Read setup prompt</summary>
        <pre
          className="mt-3 whitespace-pre-wrap break-words rounded-md bg-muted p-4 text-xs leading-relaxed"
          tabIndex={0}
        >
          {setupPrompt}
        </pre>
      </details>
    </MonitorPanel>
  );
}
