import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useRef, useState } from "react";
import { api, withToken } from "../../services/api";
import {
  ArrowRight,
  Check,
  Globe2,
  Laptop,
  Layers,
  ListPlus,
  Router,
  Search,
  X,
} from "lucide-react";
import { TextInput } from "../../kit";
import { MonitorButton } from "../../components/monitoring-ui";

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
      <PanelScrollArea className="max-h-[calc(100dvh-26px)]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && ready && list.trim()) void save();
          }}
        >
          <header className="site-add-head">
            <span className="site-add-symbol">
              <Layers size={23} />
            </span>
            <h2 id="site-add-title">Add to address list</h2>
            <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}>
              <X size={18} />
            </button>
          </header>
          <fieldset disabled={busy} className="site-add-fields">
            <div className="site-address-pair" role="group" aria-label="Address to add">
              {[
                [client, "Source"],
                [destination, "Destination"],
              ]
                .filter(([ip, role]) => ip && !(role === "Source" && ip === destination))
                .map(([ip, role]) => (
                  <button
                    type="button"
                    key={role}
                    aria-pressed={address === ip}
                    onClick={() => setAddress(ip)}
                  >
                    <span>
                      {role === "Source" ? <Laptop size={16} /> : <Globe2 size={16} />} {role}
                      {address === ip && <Check size={15} />}
                    </span>
                    <b>{ip}</b>
                  </button>
                ))}
              {client && destination && client !== destination && (
                <ArrowRight className="site-pair-arrow" size={20} aria-hidden="true" />
              )}
            </div>
            <div role="group" aria-label="Router">
              <h3>Router</h3>
              <div className="site-router-choices">
                {routers.map((r) => (
                  <button
                    type="button"
                    key={r}
                    aria-pressed={device === r}
                    onClick={() => setDevice(r)}
                  >
                    <Router size={15} />
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <h3>Address list</h3>
              <TextInput
                label="Address list"
                icon={<Search size={16} />}
                value={list}
                onChange={setList}
                maxLength={255}
                disabled={!ready}
                placeholder={ready ? "Search or enter a list name" : "Loading lists…"}
              />
              <PanelScrollArea className="max-h-[94px]">
                <div className="site-list-choices" role="group" aria-label="Existing address lists">
                  {names
                    .filter((name) => name.toLowerCase().includes(list.trim().toLowerCase()))
                    .map((name) => (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={name === list}
                        onClick={() => setList(name)}
                      >
                        {name === list && <Check size={12} />} {name}
                      </button>
                    ))}
                </div>
              </PanelScrollArea>
              {ready && list.trim() && !names.includes(list.trim()) && (
                <small>A new list will be created on {device}.</small>
              )}
            </div>
            <label>
              <span>
                Comment <small>(optional)</small>
              </span>
              <TextInput label="Comment" value={comment} onChange={setComment} maxLength={4096} />
            </label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <footer>
            <MonitorButton disabled={busy} onClick={onClose}>
              Cancel
            </MonitorButton>
            <MonitorButton
              type="submit"
              icon={<ListPlus size={16} />}
              variant="primary"
              disabled={busy || !ready || !list.trim()}
            >
              {busy ? "Adding…" : "Add address"}
            </MonitorButton>
          </footer>
        </form>
      </PanelScrollArea>
    </dialog>
  );
}
