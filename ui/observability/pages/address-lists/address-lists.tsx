import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useMemo, useState } from "react";
import { api, postJson } from "../../services/api";
import { addressInterval, numeric } from "../../../../src/core/address-interval";
import { MonitorButton, MonitorSelect, PageIntro } from "../../components/monitoring-ui";
import {
  Layers3,
  Network,
  Cable,
  Router,
  Check,
  Search,
  RefreshCw,
  Plus,
  ArrowRight,
} from "lucide-react";
import { Checkbox, TextInput, RowMenu, RowMore, RowDrawer, DetailList } from "../../kit";
import "./address-lists.css";

type Row = Record<string, string>;
type Devices = { names: string[]; default: string; readOnly: boolean };
const on = (value: unknown) => value === "yes" || value === "true" || value === true;
const fresh = { timeout: "", list: "", address: "", comment: "", disabled: false, id: "" };
const options = (names: string[]) => names.map((value) => ({ value, label: value }));
export function AddressListsView() {
  const [devices, setDevices] = useState<Devices>(),
    [device, setDevice] = useState(""),
    [family, setFamily] = useState("4"),
    [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    api<Devices>("/api/address-lists", abort.signal)
      .then((d) => {
        setDevices(d);
        setDevice(d.names.includes(d.default) ? d.default : (d.names[0] ?? ""));
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(String(e));
      });
    return () => abort.abort();
  }, []);
  return (
    <div className="addr-page">
      <PageIntro
        heading="Address Lists"
        eyebrow="RouterOS · Firewall"
        controls={
          <>
            <MonitorSelect
              disabled={writing}
              label="Router"
              value={device}
              options={options(devices?.names ?? [])}
              onChange={setDevice}
            />
            <MonitorSelect
              disabled={writing}
              label="Address family"
              value={family}
              options={[
                { value: "4", label: "IPv4" },
                { value: "6", label: "IPv6" },
              ]}
              onChange={setFamily}
            />
          </>
        }
      />
      {error && <p role="alert">{error}</p>}
      {devices && !device && <p>No enabled routers.</p>}
      {devices && device && (
        <Inventory
          key={JSON.stringify([device, family])}
          device={device}
          family={family}
          devices={devices}
          onSource={setDevice}
          onWriting={setWriting}
        />
      )}
    </div>
  );
}
function Inventory({
  device,
  family,
  devices,
  onWriting,
  onSource,
}: {
  device: string;
  family: string;
  devices: Devices;
  onSource: (device: string) => void;
  onWriting: (v: boolean) => void;
}) {
  const url = `/api/address-lists?device=${encodeURIComponent(device)}&family=${family}`;
  const [rows, setRows] = useState<Row[]>([]),
    [load, setLoad] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [search, setSearch] = useState(""),
    [ip, setIp] = useState(""),
    [list, setList] = useState(""),
    [status, setStatus] = useState("all"),
    [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]),
    [targets, setTargets] = useState<string[]>([]),
    [draft, setDraft] = useState<typeof fresh | null>(null),
    [deleting, setDeleting] = useState<Row | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    api<{ rows: Row[] }>(url, abort.signal)
      .then((d) => {
        setRows(d.rows);
        setSelected((old) => old.filter((n) => d.rows.some((r) => r.list === n)));
      })
      .catch((e) => {
        if (!abort.signal.aborted) {
          setError(String(e));
          setRows([]);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [url, load]);
  const editId = draft?.id,
    deleteId = deleting?.[".id"];
  useEffect(() => {
    if (editId !== undefined || deleteId)
      document.querySelector(".addr-form")?.scrollIntoView?.({ block: "nearest" });
  }, [editId, deleteId]);
  const [includeDynamic, setIncludeDynamic] = useState(false);
  const [inspect, setInspect] = useState<Row | null>(null);
  const names = useMemo(() => [...new Set(rows.map((r) => r.list))].sort(), [rows]);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<string[]>([]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.list, (map.get(row.list) ?? 0) + 1);
    return map;
  }, [rows]);
  const largest = useMemo(() => [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3), [counts]);
  const needle = ip.trim();
  const valid =
    !needle ||
    (!needle.includes("/") && !needle.includes("-") && !!addressInterval(needle, Number(family)));
  const filtered = useMemo(() => {
    if (!valid) return [];
    const point = needle ? numeric(needle) : null,
      q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (
        (list && list !== r.list) ||
        (q && ![r.list, r.address, r.comment].some((v) => v?.toLowerCase().includes(q)))
      )
        return false;
      if (
        (status === "dynamic" && !on(r.dynamic)) ||
        (status === "static" && on(r.dynamic)) ||
        (status === "disabled" && !on(r.disabled)) ||
        (status === "enabled" && on(r.disabled))
      )
        return false;
      if (point === null) return true;
      const interval = addressInterval(r.address, Number(family));
      return interval && interval.low <= point && point <= interval.high;
    });
  }, [rows, valid, needle, search, list, status, family]);
  const pages = Math.max(1, Math.ceil(filtered.length / 100)),
    current = Math.min(page, pages - 1);
  const locked = busy || loading || devices.readOnly;
  async function transfer() {
    if (locked || !selected.length || !targets.length) return;
    setBusy(true);
    onWriting(true);
    setResults([]);
    try {
      for (const target of targets) {
        setProgress(`Copying to ${target}…`);
        try {
          const reply = await postJson<{ message?: string; error?: string }>(url, {
            action: "copy",
            lists: selected,
            target,
            includeDynamic,
          });
          if (!reply.message || reply.error)
            throw new Error(reply.error || "Router did not confirm the copy");
          setResults((previous) => [...previous, reply.message!]);
          setTargets((previous) => previous.filter((name) => name !== target));
        } catch (error) {
          setResults((previous) => [
            ...previous,
            `${target}: ${error instanceof Error ? error.message : String(error)}`,
          ]);
        }
      }
    } finally {
      setProgress("");
      onWriting(false);
      setBusy(false);
    }
  }
  async function mutate(body: object) {
    onWriting(true);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await postJson<{ message?: string; error?: string }>(url, body);
      if (!result.message || result.error)
        throw new Error(result.error || "Router did not confirm the operation");
      setNotice(result.message);
      setDraft(null);
      setDeleting(null);
      setLoad((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      onWriting(false);
      setBusy(false);
    }
  }
  return (
    <>
      <section className="addr-copy-panel" aria-label="Copy address lists between routers">
        <header className="patch-head">
          <span className="patch-mark">
            <Cable size={23} />
          </span>
          <h2>Copy address lists between routers</h2>
          <span className="patch-family">IPv{family}</span>
        </header>
        <div className="addr-copy-steps">
          <fieldset className="patch-source">
            <legend>Source router</legend>
            <div className="patch-hardware" aria-hidden="true">
              <Router size={32} strokeWidth={1.4} />
              <span />
              <span />
              <span />
            </div>
            <MonitorSelect
              label="Source router"
              value={device}
              options={options(devices.names)}
              disabled={busy}
              onChange={onSource}
            />
            <small>
              {names.length} lists · {rows.length.toLocaleString()} entries
            </small>
          </fieldset>
          <fieldset className="patch-lists">
            <legend>
              Lists to copy <span>{selected.length} selected</span>
            </legend>
            <div className="patch-chips">
              {names.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={selected.includes(name)}
                  disabled={locked}
                  onClick={() =>
                    setSelected((prev) =>
                      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
                    )
                  }
                >
                  {selected.includes(name) ? <Check size={13} /> : <Plus size={13} />}{" "}
                  <span>{name}</span>
                  <small>{counts.get(name)?.toLocaleString()}</small>
                </button>
              ))}
            </div>
            {!names.length && <small>{loading ? "Reading lists…" : "No lists available"}</small>}
          </fieldset>
          <fieldset className="patch-targets">
            <legend>Destination routers</legend>
            <PanelScrollArea className="max-h-[174px]">
              <div className="patch-branches">
                {devices.names
                  .filter((n) => n !== device)
                  .map((name) => (
                    <div className="patch-branch" key={name} data-selected={targets.includes(name)}>
                      <button
                        type="button"
                        aria-pressed={targets.includes(name)}
                        disabled={locked}
                        onClick={() =>
                          setTargets((prev) =>
                            prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
                          )
                        }
                      >
                        <Router size={19} />
                        <span>{name}</span>
                        <i>{targets.includes(name) ? <Check size={12} /> : <Plus size={12} />}</i>
                      </button>
                    </div>
                  ))}
              </div>
            </PanelScrollArea>
            {devices.names.length < 2 && <small>No other enabled router.</small>}
          </fieldset>
        </div>
        <footer>
          <div>
            <Checkbox
              disabled={locked}
              checked={includeDynamic}
              onCheckedChange={setIncludeDynamic}
              label="Include dynamic entries"
            />
            <small>Copies keep comments. Existing destination entries are skipped.</small>
          </div>
          <MonitorButton
            variant="primary"
            icon={<ArrowRight size={15} />}
            disabled={locked || !selected.length || !targets.length}
            onClick={() => void transfer()}
          >
            {progress ||
              (selected.length && targets.length
                ? `Copy ${selected.length} ${selected.length === 1 ? "list" : "lists"} to ${targets.length} ${targets.length === 1 ? "router" : "routers"}`
                : "Copy selected lists")}
          </MonitorButton>
        </footer>
        {!!results.length && (
          <ul role="status">
            {results.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        )}
      </section>
      <section className="addr-overview">
        <div className="addr-lookup">
          <div className="addr-lookup-heading">
            <Network size={19} />
            <h2>IP lookup</h2>
          </div>
          <TextInput
            label="Find matching IP"
            mono
            prefix={`IPv${family}`}
            value={ip}
            placeholder={family === "4" ? "Enter an IPv4 address" : "Enter an IPv6 address"}
            onChange={(value) => {
              setIp(value);
              setPage(0);
            }}
          />
          <div className="addr-lookup-meta" aria-live="polite">
            {!valid
              ? `Enter a single IPv${family} address.`
              : needle
                ? `${filtered.length.toLocaleString()} matching entries in this view`
                : "Match addresses, CIDR prefixes and IP ranges."}
          </div>
        </div>
        <div className="addr-distribution">
          <header>
            <h2>Largest lists</h2>
            <small>Entries</small>
          </header>
          {largest.map(([name, count], index) => (
            <button
              key={name}
              className="addr-meter"
              aria-pressed={list === name}
              onClick={() => {
                setList(list === name ? "" : name);
                setPage(0);
              }}
            >
              <span>{name}</span>
              <i>
                <b style={{ width: `${(count / largest[0][1]) * 100}%` }} data-rank={index} />
              </i>
              <strong>{count.toLocaleString()}</strong>
            </button>
          ))}
          {!largest.length && <small>{loading ? "Loading lists…" : "No entries"}</small>}
        </div>
      </section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {draft && (
        <form
          className="monitor-panel addr-form"
          onSubmit={(e) => {
            e.preventDefault();
            void mutate({ ...draft, action: draft.id ? "edit" : "add" });
          }}
        >
          <h3>
            {draft.id ? "Edit entry" : "Add entry"} · {device}
          </h3>
          {(["list", "address", "comment", "timeout"] as const).map((key) => (
            <label key={key}>
              {key}
              <TextInput
                required={key === "list" || key === "address"}
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e })}
              />
            </label>
          ))}
          <Checkbox
            label="Disabled"
            checked={draft.disabled}
            onCheckedChange={(disabled) => setDraft({ ...draft, disabled })}
          />
          <MonitorButton type="submit" variant="primary" disabled={locked}>
            Save to router
          </MonitorButton>
          <MonitorButton disabled={busy} onClick={() => setDraft(null)}>
            Cancel
          </MonitorButton>
        </form>
      )}
      {deleting && (
        <div className="monitor-panel addr-form" role="alert">
          <strong>
            Delete {deleting.address} from {deleting.list} on {device}?
          </strong>
          <MonitorButton
            variant="danger"
            disabled={locked}
            onClick={() => void mutate({ action: "delete", id: deleting[".id"] })}
          >
            Delete entry
          </MonitorButton>
          <MonitorButton onClick={() => setDeleting(null)}>Cancel</MonitorButton>
        </div>
      )}
      <div className="addr-grid">
        <aside className="monitor-panel addr-lists">
          <header className="addr-directory-head">
            <Layers3 size={16} />
            <h3>Lists</h3>
            <small>{names.length}</small>
          </header>
          <button
            className="addr-list"
            aria-pressed={!list}
            onClick={() => {
              setList("");
              setPage(0);
            }}
          >
            All entries <small>{rows.length.toLocaleString()}</small>
          </button>
          <PanelScrollArea className="max-h-[55vh]">
            <div className="addr-names">
              {names.map((n) => (
                <div key={n}>
                  <button
                    className="addr-list"
                    aria-pressed={list === n}
                    onClick={() => {
                      setList(n);
                      setPage(0);
                    }}
                  >
                    <span>{n}</span>
                    <small>{counts.get(n)?.toLocaleString()}</small>
                  </button>
                </div>
              ))}
            </div>
          </PanelScrollArea>
        </aside>
        <section className="monitor-panel addr-entries">
          <header>
            <h3>{list || "All entries"}</h3>
            <small>{filtered.length.toLocaleString()} entries</small>{" "}
            <div className="addr-toolbar">
              <MonitorButton
                aria-label="Refresh entries"
                title="Refresh entries"
                icon={<RefreshCw size={15} />}
                disabled={busy || loading}
                onClick={() => setLoad((n) => n + 1)}
              ></MonitorButton>
              <MonitorButton
                variant="primary"
                icon={<Plus size={15} />}
                disabled={locked}
                onClick={() => {
                  setDeleting(null);
                  setDraft({ ...fresh, list });
                }}
              >
                Add entry
              </MonitorButton>
              {devices.readOnly && <span>Read-only</span>}
            </div>
          </header>
          <div className="addr-filters">
            <label>
              Search
              <TextInput
                icon={<Search size={15} />}
                value={search}
                placeholder="List, address or comment"
                onChange={(e) => {
                  setSearch(e);
                  setPage(0);
                }}
              />
            </label>
            <MonitorSelect
              label="Entry state"
              value={status}
              options={options(["all", "enabled", "disabled", "static", "dynamic"])}
              onChange={(v) => {
                setStatus(v);
                setPage(0);
              }}
            />
          </div>

          <PanelScrollArea orientation="horizontal">
            <div className="addr-scroll">
              <table>
                <thead>
                  <tr>
                    {["Address", "List", "Comment", "State", ""].map((n) => (
                      <th key={n}>{n}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(current * 100, (current + 1) * 100).map((r) => (
                    <RowMenu
                      key={r[".id"]}
                      title={r.address}
                      sub={r.list}
                      row={r}
                      actions={
                        on(r.dynamic)
                          ? []
                          : [
                              {
                                label: "Edit entry",
                                disabled: locked,
                                onSelect: () => {
                                  setDeleting(null);
                                  setDraft({
                                    id: r[".id"],
                                    list: r.list,
                                    address: r.address,
                                    comment: r.comment ?? "",
                                    timeout: r.timeout ?? "",
                                    disabled: on(r.disabled),
                                  });
                                },
                              },
                              {
                                label: on(r.disabled) ? "Enable" : "Disable",
                                disabled: locked,
                                onSelect: () =>
                                  void mutate({
                                    action: on(r.disabled) ? "enable" : "disable",
                                    id: r[".id"],
                                  }),
                              },
                              {
                                label: "Delete entry",
                                danger: true,
                                disabled: locked,
                                onSelect: () => {
                                  setDraft(null);
                                  setDeleting(r);
                                },
                              },
                            ]
                      }
                      onOpen={() => setInspect(r)}
                    >
                      <tr data-disabled={on(r.disabled) || undefined}>
                        <td>
                          <button onClick={() => setInspect(r)}>
                            <code>{r.address}</code>
                          </button>
                        </td>
                        <td>
                          <span className="addr-tag">{r.list}</span>
                        </td>
                        <td className="addr-comment">{r.comment || "—"}</td>
                        <td>
                          <span className="addr-state" data-disabled={on(r.disabled)}>
                            {on(r.disabled) ? "Disabled" : "Enabled"}
                          </span>
                          {on(r.dynamic) ? " · Dynamic" : ""}
                        </td>
                        <td>
                          <RowMore />
                        </td>
                      </tr>
                    </RowMenu>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelScrollArea>
          {loading ? <p>Reading {device}…</p> : !filtered.length && <p>No matching entries.</p>}
          <footer>
            <MonitorButton disabled={!current} onClick={() => setPage(current - 1)}>
              Previous
            </MonitorButton>
            <span>
              {current + 1} / {pages}
            </span>
            <MonitorButton disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
              Next
            </MonitorButton>
          </footer>
        </section>
      </div>
      {inspect && (
        <RowDrawer
          open
          onClose={() => setInspect(null)}
          label="Address list entry details"
          title={inspect.address}
          meta={device}
          rowKey={inspect[".id"]}
          storageKey="address-lists"
        >
          <DetailList
            items={Object.entries(inspect).map(([label, value]) => ({
              label,
              value: String(value),
            }))}
          />
        </RowDrawer>
      )}
    </>
  );
}
