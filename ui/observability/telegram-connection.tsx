import { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Field, Select, TextInput } from "./kit";
import { MonitorButton, MonitorDialog } from "./monitoring-ui";

export interface TelegramConnection {
  appLink: string;
  webLink: string;
  server: string;
  port: string;
  secret: string;
}

/** Telegram accepts the same three parameters in its tg: URI and its camera-friendly HTTPS link. */
export function telegramConnection(link: string): TelegramConnection | null {
  const url = URL.parse(link);
  if (
    !url ||
    url.protocol !== "tg:" ||
    url.host !== "proxy" ||
    url.pathname ||
    url.username ||
    url.password ||
    url.hash
  )
    return null;
  const server = url.searchParams.get("server");
  const port = url.searchParams.get("port");
  const secret = url.searchParams.get("secret");
  if (
    !server ||
    !port ||
    !secret ||
    url.searchParams.size !== 3 ||
    !/^\d+$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65535
  )
    return null;
  const query = new URLSearchParams({ server, port, secret });
  return {
    appLink: `tg://proxy?${query}`,
    webLink: `https://t.me/proxy?${query}`,
    server,
    port,
    secret,
  };
}

function copyField(label: string, value: string) {
  return (
    <Field label={label}>
      <TextInput
        value={value}
        onChange={() => {}}
        readOnly
        mono
        copyable
        autoComplete="off"
        onFocus={(event) => event.currentTarget.select()}
      />
    </Field>
  );
}

export function TelegramConnectionReceipt({
  username,
  connections,
  onClose,
}: {
  username: string;
  connections: TelegramConnection[];
  onClose: () => void;
}) {
  const [index, setIndex] = useState("0");
  const connection = connections[Number(index)]!;
  const image = useMemo(() => {
    try {
      const qr = qrcode(0, "M");
      qr.addData(connection.webLink);
      qr.make();
      return qr.createDataURL(5, 20);
    } catch {
      return null;
    }
  }, [connection.webLink]);
  return (
    <MonitorDialog
      open
      title={`Personal link for ${username}`}
      description="Share these connection details privately. Copy them before closing this window."
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="monitor-dialog-body grid gap-4">
        {connections.length > 1 && (
          <Field label="Connection format">
            <Select
              label="Connection format"
              value={index}
              onChange={setIndex}
              options={connections.map((item, i) => ({
                value: String(i),
                label: `${i + 1} · ${item.server}:${item.port} · ${item.secret.length === 34 && item.secret.startsWith("dd") ? "Secure" : item.secret.length > 34 && item.secret.startsWith("ee") ? "TLS" : "Classic"}`,
              }))}
            />
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border p-3">
          {image && (
            <img
              className="h-auto w-36 max-w-full rounded-sm"
              width={160}
              height={160}
              src={image}
              alt="Telegram proxy connection QR code"
            />
          )}
          <div className="min-w-36 flex-1">
            <strong>{image ? "Scan to connect" : "Connect with Telegram"}</strong>
            <p className="mt-1 text-sm text-muted-foreground">
              {image
                ? "Scan with your phone camera. Open the link in Telegram and confirm the proxy."
                : "Open the personal link in Telegram and confirm the proxy."}
            </p>
            <a
              href={connection.appLink}
              className="mt-2 inline-flex font-medium text-primary underline underline-offset-4"
            >
              Open in Telegram
            </a>
          </div>
        </div>
        {copyField("Telegram link", connection.appLink)}
        <section className="grid gap-3" aria-label="Manual connection">
          <div>
            <strong>Connect manually</strong>
            <p className="mt-1 text-sm text-muted-foreground">
              In Telegram, open Settings → Data and Storage → Proxy Settings. Choose Add Proxy →
              MTProto, enter the values below and enable the proxy.
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
            {copyField("Server", connection.server)}
            {copyField("Port", connection.port)}
          </div>
          {copyField("Secret", connection.secret)}
        </section>
        <div className="flex justify-end">
          <MonitorButton onClick={onClose}>Done</MonitorButton>
        </div>
      </div>
    </MonitorDialog>
  );
}
