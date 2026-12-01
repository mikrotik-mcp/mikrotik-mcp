import { useEffect, useRef, useState } from "react";
import { api, withToken } from "./api";
import { Combobox, Select, TextInput } from "./kit";
import { MonitorButton } from "./monitoring-ui";

export function SiteAddressDialog({
  client,
  destination,
  routers,
  initialRouter,
  onClose,
  onSaved,
}: {
  client: string;
  destination: string;
  routers: string[];
  initialRouter: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [device, setDevice] = useState(initialRouter);
  const [address, setAddress] = useState(destination || client);
  const [list, setList] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const url = `/api/address-lists?device=${encodeURIComponent(device)}&family=${address.includes(":") ? "6" : "4"}`;
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    setNames([]);
    setList("");
    setReady(false);
    setError("");
    if (device)
      api<{ rows: { list: string }[] }>(url, abort.signal)
        .then((result) => {
          if (!abort.signal.aborted) {
            setNames([...new Set(result.rows.map((row) => row.list))].sort());
            setReady(true);
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(String(e));
        });
    return () => abort.abort();
  }, [url, device]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(withToken(url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "add",
          address,
          list: list.trim(),
          comment,
          disabled: false,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Could not add address");
      }
      onSaved(`${address} added to ${list.trim()} on ${device}`);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="site-add-dialog"
      aria-labelledby="site-add-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && ready && list.trim()) void save();
        }}
      >
        <h2 id="site-add-title">Add to address list</h2>
        <fieldset disabled={busy}>
          <label>
            Address
            <Select
              label="Address"
              value={address}
              onChange={setAddress}
              options={[
                ...(destination
                  ? [{ value: destination, label: `Destination · ${destination}` }]
                  : []),
                ...(client && client !== destination
                  ? [{ value: client, label: `Source · ${client}` }]
                  : []),
              ]}
            />
          </label>
          <label>
            Router
            <Select
              label="Router"
              value={device}
              onChange={setDevice}
              options={routers.map((value) => ({ value, label: value }))}
            />
          </label>
          <label>
            Address list
            <Combobox
              label="Address list"
              value={list}
              onChange={(value) => setList(value.slice(0, 255))}
              options={names.map((value) => ({ value, label: value }))}
              allowCustom
              disabled={!ready}
              placeholder={ready ? "Choose or enter a list" : "Loading lists…"}
            />
          </label>
          <label>
            Comment
            <TextInput label="Comment" value={comment} onChange={setComment} maxLength={4096} />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <MonitorButton disabled={busy} onClick={onClose}>
            Cancel
          </MonitorButton>
          <MonitorButton type="submit" variant="primary" disabled={busy || !ready || !list.trim()}>
            {busy ? "Adding…" : "Add address"}
          </MonitorButton>
        </footer>
      </form>
    </dialog>
  );
}
