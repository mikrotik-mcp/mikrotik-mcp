import { PanelScrollArea } from "../../app/dashboard-scroll";
import { OperationForm } from "./routeros-operations";
import type { Operation, RouterosCatalog } from "../../components/routeros";
import { useState } from "react";
import { ArrowLeft, ArrowRight, ListTree, RefreshCw } from "lucide-react";
import { Combobox, DetailList, RowDrawer, RowMenu, RowMore } from "../../kit";
import {
  Metric,
  MetricStrip,
  MonitorButton,
  MonitorEmpty,
  MonitorPanel,
  MonitorNote,
  MonitorSearch,
  MonitorTabs,
  PageIntro,
  RouterPicker,
} from "../../components/monitoring-ui";
import { RouterosWorkspace, runRouteros } from "../../components/routeros";

type Row = Record<string, unknown>;
type Kind = "tables" | "settings";
interface Snapshot {
  menu: string;
  offset: number;
  total: number;
  next: number | null;
  rows: Row[];
  fields: string[];
}
const presets = {
  tables: [
    ["Dot1X active", "/interface/dot1x/server/active"],
    ["Proxy cache", "/ip/proxy/cache-contents"],
    ["DNS forwarders", "/ip/dns/forwarders"],
    ["VXLAN peers", "/interface/vxlan/vteps"],
  ],
  settings: [
    ["Clock", "/system/clock/manual"],
    ["IPsec", "/ip/ipsec/settings"],
    ["Proxy", "/ip/proxy/lookups"],
    ["RouterBOARD", "/system/routerboard/settings"],
  ],
} as const;
const display = (value: unknown) =>
  value === undefined ? "—" : typeof value === "string" ? value : JSON.stringify(value);
function defaultMenu(catalog: RouterosCatalog, kind: Kind) {
  return (
    presets[kind].find(([, path]) => catalog[kind].includes(path))?.[1] ?? catalog[kind][0] ?? ""
  );
}

export function RouterosInventoryView() {
  return (
    <RouterosWorkspace>
      {(catalog, device, select) => <Inventory catalog={catalog} device={device} select={select} />}
    </RouterosWorkspace>
  );
}

function Inventory({
  catalog,
  device,
  select,
}: {
  catalog: RouterosCatalog;
  device: string;
  select: (device: string) => void;
}) {
  const [kind, setKind] = useState<Kind>(catalog.tables.length ? "tables" : "settings");
  const [menu, setMenu] = useState(() => defaultMenu(catalog, kind));
  const menus = catalog[kind];
  if (!menus.length)
    return (
      <MonitorEmpty title="Inventory disabled">
        Enable the RouterOS inventory module to browse menus.
      </MonitorEmpty>
    );
  return (
    <div className="flex min-w-0 flex-col gap-[18px]">
      <PageIntro
        eyebrow="Router configuration"
        verdict="RouterOS Inventory"
        lead="Read a snapshot of selected fields from one router."
        actions={
          <RouterPicker
            routers={catalog.routers}
            value={device}
            onChange={select}
            defaultRouter={catalog.defaultRouter}
          />
        }
      />
      <MonitorPanel
        title="Menu explorer"
        extra={
          <MonitorTabs
            label="Menu type"
            value={kind}
            onChange={(v: Kind) => {
              setKind(v);
              setMenu(defaultMenu(catalog, v));
            }}
            tabs={(
              [
                ["tables", "Tables"],
                ["settings", "Settings"],
              ] as const
            )
              .filter(([k]) => catalog[k].length)
              .map(([k, label]) => ({ value: k, label, count: catalog[k].length }))}
          />
        }
      >
        <div className="flex flex-col gap-3">
          <Combobox
            mono
            label="RouterOS menu"
            placeholder="Search by menu path"
            value={menu}
            onChange={setMenu}
            allowCustom={false}
            options={menus.map((value) => ({ value, label: value }))}
          />
          <div className="flex flex-wrap gap-2">
            {presets[kind]
              .filter(([, path]) => menus.includes(path))
              .map(([label, path]) => (
                <MonitorButton
                  key={path}
                  size="sm"
                  variant={path === menu ? "glass" : "ghost"}
                  aria-pressed={path === menu}
                  onClick={() => setMenu(path)}
                >
                  {label}
                </MonitorButton>
              ))}
          </div>
        </div>
      </MonitorPanel>
      <SnapshotViewer
        key={JSON.stringify([device, kind, menu])}
        device={device}
        menu={menus.includes(menu) ? menu : ""}
        kind={kind}
        operations={catalog.operations}
      />
    </div>
  );
}

const rowLabels: Record<string, string> = {
  monitor_routeros_item: "Monitor",
  edit_routeros_item: "Edit row",
  set_routeros_item_enabled: "Enable or disable",
  move_routeros_item: "Move",
  reset_routeros_counters: "Reset counters",
  remove_routeros_item: "Remove row",
};

function SnapshotViewer({
  device,
  menu,
  kind,
  operations,
}: {
  device: string;
  menu: string;
  kind: Kind;
  operations: Operation[];
}) {
  const [data, setData] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [previous, setPrevious] = useState<number[]>([]);
  const [selected, open] = useState<Row>();
  const table = kind === "tables";
  const [action, choose] = useState<Operation>();
  const [dirty, setDirty] = useState(false);
  const available = operations.filter((op) => op.menus?.includes(menu));
  const menuAction = available.find(
    (op) => op.name === (table ? "add_routeros_item" : "configure_routeros_settings"),
  );
  const id = selected?.[".id"];
  const actions =
    table && typeof id === "string" && /^\*[a-f\d]+$/i.test(id)
      ? available.filter((op) => rowLabels[op.name])
      : [];
  function close() {
    open(undefined);
    choose(undefined);
  }

  async function read(offset: number, history: number[]) {
    setBusy(true);
    setError("");
    close();
    try {
      const reply = await runRouteros(
        device,
        table ? "read_routeros_table" : "read_routeros_settings",
        table ? { menu, limit: 25, offset } : { menu },
      );
      if (reply.error) {
        setError(reply.error);
        return;
      }
      const next = JSON.parse(reply.text ?? "");
      if (next.menu !== menu) throw new Error("Invalid snapshot");
      const rows = table
        ? next.rows
        : Object.entries(next.values).map(([property, value]) => ({ property, value }));
      if (!Array.isArray(rows)) throw new TypeError("Invalid snapshot");
      setData(
        table
          ? next
          : {
              menu,
              offset: 0,
              total: rows.length,
              next: null,
              fields: ["property", "value"],
              rows,
            },
      );
      setDirty(false);
      setPrevious(history);
      setQuery("");
    } catch {
      setError("Unexpected snapshot format. Check RouterOS support.");
    } finally {
      setBusy(false);
    }
  }
  const rows =
    data?.rows.filter((row) =>
      Object.values(row).some((v) => display(v).toLowerCase().includes(query.trim().toLowerCase())),
    ) ?? [];
  const columns =
    data?.fields
      .filter((field) => data.rows.some((row) => Object.hasOwn(row, field)))
      .slice(0, 5) ?? [];
  const layout = {
    gridTemplateColumns: `repeat(${columns.length},minmax(115px,1fr)) 26px`,
    minWidth: columns.length * 125 + 64,
  };
  return (
    <>
      {data && (
        <MetricStrip label="Snapshot summary" minCell={145}>
          <Metric
            label={table ? "Total rows" : "Properties"}
            value={data.total}
            hint={device}
            tone="brand"
          />
          <Metric
            label="Showing"
            value={rows.length}
            hint={query ? "Filtered on this page" : "In this snapshot"}
          />
          {table && <Metric label="Page" value={previous.length + 1} hint="Up to 25 rows" />}
        </MetricStrip>
      )}
      <MonitorPanel
        flush
        title={menu || "Choose a valid menu"}
        description={
          data
            ? "Snapshot · Open a row for all returned fields."
            : table
              ? "Up to 25 rows per request."
              : "Only supported settings are returned."
        }
        extra={
          <div className="flex flex-wrap gap-2">
            {data && !dirty && !error && menuAction && (
              <MonitorButton disabled={busy} onClick={() => choose(menuAction)}>
                {table ? "Add row" : "Edit settings"}
              </MonitorButton>
            )}
            <MonitorButton
              variant="primary"
              icon={<RefreshCw size={14} />}
              disabled={!menu || busy}
              onClick={() => void read(data?.offset ?? 0, previous)}
            >
              {busy ? "Reading…" : data ? "Refresh" : "Read snapshot"}
            </MonitorButton>
          </div>
        }
      >
        {dirty && (
          <MonitorNote tone="warn">
            A change was submitted. Refresh to check the current state.
          </MonitorNote>
        )}
        {error && (
          <div role="alert" className="p-4 text-sm text-destructive">
            {error}
            {data && " Showing the previous snapshot."}
          </div>
        )}
        {!data && !error && (
          <MonitorEmpty
            compact
            icon={<ListTree />}
            title={busy ? "Reading router…" : "No snapshot yet"}
          >
            Choose a menu and read it from {device}.
          </MonitorEmpty>
        )}
        {data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <MonitorSearch
                label="Filter snapshot"
                placeholder="Filter this page…"
                value={query}
                onChange={setQuery}
              />
              {table && (
                <div className="flex items-center gap-2">
                  <span className="text-xs tabular-nums text-muted-foreground" role="status">
                    Page {previous.length + 1}
                  </span>
                  <MonitorButton
                    disabled={busy || !previous.length}
                    size="sm"
                    icon={<ArrowLeft size={14} />}
                    onClick={() => void read(previous.at(-1) ?? 0, previous.slice(0, -1))}
                  >
                    Previous
                  </MonitorButton>
                  <MonitorButton
                    disabled={busy || data.next === null}
                    size="sm"
                    onClick={() => void read(data.next ?? 0, [...previous, data.offset])}
                  >
                    Next <ArrowRight size={14} />
                  </MonitorButton>
                </div>
              )}
            </div>
            {!rows.length ? (
              <MonitorEmpty
                compact
                title={query ? "No matching rows" : "No records on this page"}
                action={
                  query && (
                    <MonitorButton size="sm" onClick={() => setQuery("")}>
                      Clear filter
                    </MonitorButton>
                  )
                }
              />
            ) : (
              <PanelScrollArea orientation="horizontal">
                <div className="monitor-thead grid gap-3" style={layout}>
                  {columns.map((c) => (
                    <span className="truncate" key={c}>
                      {c}
                    </span>
                  ))}
                </div>
                {rows.map((row, index) => {
                  const title = display(
                    row[".id"] ?? row.property ?? `Row ${data.offset + index + 1}`,
                  );
                  return (
                    <RowMenu
                      key={index}
                      title={title}
                      sub={menu}
                      onOpen={() => open(row)}
                      row={row}
                      cells={Object.fromEntries(
                        columns.map((c) => [c, { value: display(row[c]) }]),
                      )}
                      copies={Object.entries(row).map(([key, v]) => ({
                        label: key,
                        value: display(v),
                      }))}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        className="monitor-row grid cursor-pointer gap-3"
                        style={layout}
                        onClick={() => open(row)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            open(row);
                          }
                        }}
                      >
                        {columns.map((c) => (
                          <span className="truncate font-mono text-xs" key={c} data-col={c}>
                            {display(row[c])}
                          </span>
                        ))}
                        <RowMore />
                      </div>
                    </RowMenu>
                  );
                })}
              </PanelScrollArea>
            )}
          </>
        )}
      </MonitorPanel>
      <RowDrawer
        open={!!selected || !!action}
        onClose={close}
        label="Snapshot details"
        title={menu}
        meta={device}
        status={{ tone: "acc", label: "Snapshot" }}
      >
        {selected && (
          <DetailList
            items={Object.entries(selected).map(([label, v]) => ({
              label,
              value: display(v),
              mono: true,
            }))}
          />
        )}
        {!action && !busy && !error && !dirty && actions.length > 0 && (
          <div className="flex flex-wrap gap-2 py-4">
            {actions.map((op) => (
              <MonitorButton
                key={op.name}
                size="sm"
                onClick={() => choose(op)}
                variant={op.name === "remove_routeros_item" ? "danger" : "glass"}
              >
                {rowLabels[op.name]}
              </MonitorButton>
            ))}
          </div>
        )}
        {action && (
          <div className="grid min-w-0 gap-3 py-4">
            {selected && !dirty && (
              <MonitorButton variant="ghost" onClick={() => choose(undefined)}>
                Back to row
              </MonitorButton>
            )}
            <OperationForm
              key={action.name}
              op={action}
              device={device}
              fixed={{
                menu,
                ...(selected ? { id } : {}),
                ...(action.name === "reset_routeros_counters" ? { scope: "item" } : {}),
              }}
              onSubmitChange={() => setDirty(true)}
            />
          </div>
        )}
      </RowDrawer>
    </>
  );
}
