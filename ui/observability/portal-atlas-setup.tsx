import { CopyButton } from "./atoms";
import { MonitorPanel } from "./monitoring-ui";

const setupPrompt = `Set up Portal Atlas for my MikroTik installation. Use the repository's docs/content/docs/guides/proxy-portal.md and deployments/portal/README.md. Ask for my router ID, public portal hostname, private dashboard address and the protocols I want. Use the values from my installation.

1. Inventory the router model, architecture, RouterOS version, container storage, current ingress ports and User Manager. Back up the configuration and identify a rollback that preserves sessions, keys and certificates.
2. Build the portal target from deployments/portal for my router's architecture. Set up a private TLS bridge on the MCP host bound to my selected device. Use separate private files for the bridge token, TLS key and RADIUS secret. Exchange only the secret file paths in chat. Register the gateway as a NAS with User Manager.
3. Configure the public hostname, DNS and HTTPS certificate. Map external TCP 443 to the portal HTTPS listener (8443 by default) and TCP 80 for HTTP-01 and redirects. Keep the dashboard and bridge on the management network. Stage changes alongside any existing gateway and get my approval for the cutover.
4. Configure only my selected services. Assign owner-specific OpenVPN and WireGuard profiles. Verify OpenVPN authorization on reconnect and WireGuard peer ownership. Set up the RADIUS-backed SOCKS5 listener, personal Telegram secrets, and WhatsApp chat/media ports and time-limited IP leases as applicable.
5. In Users & VPN → Portal Atlas, save my HTTPS portal address. In the RADIUS access matrix set protocol defaults, per-account grants and issuance limits. Keep new accounts blocked unless I choose otherwise.
6. From a separate network, test the public URL, RADIUS login, one personal profile or link, and revocation using a test account. Verify a second account only sees its own resources. Confirm measured traffic, portal activity and device sessions. Report what passed, what remains unverified, and how to roll back.`;

export function PortalAtlasSetup() {
  return (
    <MonitorPanel
      title="Set up another portal"
      description="Copy this prompt into an MCP-enabled assistant connected to the installation you want to configure."
      extra={<CopyButton label="Copy setup prompt" title="Copy setup prompt" text={setupPrompt} />}
    >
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
