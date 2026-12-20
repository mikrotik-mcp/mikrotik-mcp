import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { WhatsAppService } from "../../../../src/observability/whatsapp-routes";
import { connectionQr } from "../../lib/connection-qr";
import { Field, TextInput } from "../../kit";
import { MonitorDialog, Segmented, MonitorButton } from "../../components/monitoring-ui";

type Endpoint = NonNullable<WhatsAppService["endpoint"]>;

/** Portal credentials go only to the verified relay's own HTTPS origin. */
export function verifiedPortal(service: WhatsAppService | undefined) {
  if (!service?.configured || !service.accessConfigured || !service.endpoint || !service.portalUrl)
    return null;
  const url = URL.parse(service.portalUrl);
  const host = service.endpoint.host;
  const expected = URL.parse(`https://${host.includes(":") ? `[${host}]` : host}/`);
  if (
    !url ||
    !expected ||
    url.protocol !== "https:" ||
    url.hostname !== expected.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    return null;
  return url.href;
}

export function whatsappShareLink({ host, chatPort, mediaPort }: Endpoint) {
  const params = new URLSearchParams({
    host,
    chatPort: String(chatPort),
    mediaPort: String(mediaPort),
    chatTLS: String(chatPort === 443),
  });
  return `https://wa.me/proxy?${params}`;
}

export function WhatsAppConnection({
  endpoint,
  portal,
  leaseSeconds,
  onClose,
}: {
  endpoint: Endpoint;
  portal: string;
  leaseSeconds?: number;
  onClose: () => void;
}) {
  const link = whatsappShareLink(endpoint);
  const [step, setStep] = useState<"portal" | "proxy">("portal");
  const first = step === "portal";
  const target = first ? portal : link;
  const qr = useMemo(() => connectionQr(target), [target]);
  return (
    <MonitorDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Connect a phone"
      description="Sign in from the phone’s current network, then open its WhatsApp proxy settings."
    >
      <div className="monitor-dialog-body grid gap-4">
        <Segmented
          label="Phone setup steps"
          value={step}
          onChange={setStep}
          options={[
            { value: "portal", label: "1. Sign in" },
            { value: "proxy", label: "2. Connect WhatsApp" },
          ]}
        />
        <div className="wa-share">
          {qr && (
            <img
              src={qr}
              width={148}
              height={148}
              alt={first ? "WhatsApp sign-in portal QR code" : "WhatsApp mobile proxy QR code"}
            />
          )}
          <div>
            <strong>{first ? "Sign in on the phone" : "Open the proxy on your phone"}</strong>
            <p>
              {first
                ? "Scan and sign in with an authorized User Manager account. This opens a temporary lease for the public IP used by your phone."
                : "Scan with the phone camera, open WhatsApp and confirm the settings."}
            </p>
            <a href={target} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
              {first ? "Open sign-in page" : "Open in WhatsApp"}{" "}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
        </div>
        <Field label={first ? "Sign-in page" : "WhatsApp mobile link"}>
          <TextInput onChange={() => {}} readOnly value={target} mono copyable />
        </Field>
        {first ? (
          <>
            <p className="text-sm text-muted-foreground">
              {leaseSeconds != null &&
                `Lease duration: ${leaseSeconds % 60 === 0 ? `${leaseSeconds / 60} min` : `${leaseSeconds} s`}. `}
              People behind the same public IP can share its access while a lease is valid. After
              switching networks, reopen the portal. If it remembers this browser, continue with the
              displayed account to activate the new IP.
            </p>
            <div className="flex justify-end">
              <MonitorButton onClick={() => setStep("proxy")}>Show WhatsApp settings</MonitorButton>
            </div>
          </>
        ) : (
          <section className="grid gap-3" aria-label="Manual setup">
            <div>
              <strong>Connect manually</strong>
              <p className="mt-1 text-sm text-muted-foreground">
                In WhatsApp, open Settings → Storage and data → Proxy → Set up proxy. Enter the host
                and both ports. Set chat TLS {endpoint.chatPort === 443 ? "on" : "off"}, then save.
              </p>
            </div>
            <Field label="Proxy host">
              <TextInput onChange={() => {}} value={endpoint.host} mono readOnly copyable />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Chat port">
                <TextInput
                  onChange={() => {}}
                  value={String(endpoint.chatPort)}
                  mono
                  readOnly
                  copyable
                />
              </Field>
              <Field label="Media port">
                <TextInput
                  onChange={() => {}}
                  value={String(endpoint.mediaPort)}
                  mono
                  readOnly
                  copyable
                />
              </Field>
            </div>
          </section>
        )}
      </div>
    </MonitorDialog>
  );
}
