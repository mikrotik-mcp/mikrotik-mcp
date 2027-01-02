import { Select } from "../kit";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Maximize2, Minimize2, Pin } from "lucide-react";
const widgets = ["Metrics", "Network", "Charts", "Activity"];
const presets: Record<string, number[]> = {
  "Network engineer": [0, 1, 2, 3],
  "Security analyst": [3, 2, 1, 0],
  "NOC operator": [1, 0, 3, 2],
  "Home lab": [1, 3, 0, 2],
  "Executive overview": [0, 2, 3, 1],
};
const initial = { order: [0, 1, 2, 3], half: [] as number[], pins: [] as number[] };
type Layout = typeof initial;
const key = "mt-dashboard-layout-v1";
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      saved &&
      Object.hasOwn(presets, saved.name) &&
      Object.values(saved.layouts as Record<string, Layout>).every(
        (l) =>
          Array.isArray(l.order) &&
          l.order
            .slice()
            .sort((a, b) => a - b)
            .join() === "0,1,2,3" &&
          Array.isArray(l.half) &&
          Array.isArray(l.pins),
      )
    )
      return saved;
  } catch {}
  return { name: "Network engineer", layouts: {} };
}
export function Workspace({ router, at }: { router?: string; at?: number }) {
  const [{ name, layouts }, set] = useState<{ name: string; layouts: Record<string, Layout> }>(
    load,
  );
  const [temporary, temp] = useState(false);
  const [drag, grab] = useState<number>();
  const [focus, expand] = useState(false);
  const layout = layouts[name] ?? { ...initial, order: presets[name]! };
  const { order, half, pins } = layout;
  const sorted = order.slice().sort((a, b) => Number(pins.includes(b)) - Number(pins.includes(a)));
  function change(next: Layout, target = name) {
    const state = { name: target, layouts: { ...layouts, [target]: next } };
    set(state);
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      temp(true);
    }
  }
  function move(id: number, to: number) {
    if (to < 0 || to >= sorted.length || pins.includes(id) !== pins.includes(sorted[to]!)) return;
    const next = sorted.filter((i) => i !== id);
    next.splice(to, 0, id);
    change({ ...layout, order: next });
  }
  function toggle(id: number, field: "half" | "pins") {
    const a = layout[field];
    change({ ...layout, [field]: a.includes(id) ? a.filter((i) => i !== id) : [...a, id] });
  }
  useEffect(() => {
    const shell = document.querySelector(".dashboard-shell");
    shell?.classList.toggle("studio-focus", focus);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") expand(false);
    };
    document.addEventListener("keydown", escape);
    return () => {
      shell?.classList.remove("studio-focus");
      document.removeEventListener("keydown", escape);
    };
  }, [focus]);
  const selectors = [
    ".overview-summary",
    ".network-board",
    ".overview-row-chart",
    ".overview-row-lists",
  ];
  return (
    <div className="desk-bar" data-half={half.join(" ")}>
      <style>
        {selectors
          .map(
            (s, i) =>
              `.overview > ${s}{order:${sorted.indexOf(i) + 1};grid-column:${
                half.includes(i) ? "auto" : "1/-1"
              };min-width:0}`,
          )
          .join("")}
      </style>
      <button
        onClick={() =>
          router && at != null
            ? window.dispatchEvent(
                new CustomEvent("dashboard-replay", { detail: { device: router, at } }),
              )
            : document.querySelector<HTMLButtonElement>(".lab-trigger")?.click()
        }
      >
        {router && at != null ? `Inspect ${new Date(at).toLocaleTimeString()}` : "Time Machine"}
      </button>
      <details>
        <summary>Arrange workspace</summary>
        <div className="desk-tools">
          <Select
            label="Workspace preset"
            value={name}
            options={Object.keys(presets).map((value) => ({ value, label: value }))}
            onChange={(target) =>
              change(layouts[target] ?? { ...initial, order: presets[target]! }, target)
            }
          />
          <button onClick={() => change({ ...initial, order: presets[name]! })}>
            Reset layout
          </button>
          {temporary && <small>Changes apply to this tab only.</small>}
        </div>
        {sorted.map((id, i) => (
          <div
            className="desk-item"
            key={id}
            draggable
            onDragStart={(e) => {
              grab(id);
              e.dataTransfer.setData("text/plain", widgets[id]!);
            }}
            onDragEnd={() => grab(undefined)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== undefined) move(drag, i);
            }}
          >
            <GripVertical size={14} />
            <strong>{widgets[id]}</strong>
            <button
              aria-pressed={pins.includes(id)}
              aria-label={`Pin ${widgets[id]}`}
              onClick={() => toggle(id, "pins")}
            >
              <Pin />
            </button>
            <button
              aria-label={`Move ${widgets[id]} up`}
              disabled={!i || i === pins.length}
              onClick={() => move(id, i - 1)}
            >
              <ArrowUp />
            </button>
            <button
              aria-label={`Move ${widgets[id]} down`}
              disabled={i === 3 || i === pins.length - 1}
              onClick={() => move(id, i + 1)}
            >
              <ArrowDown />
            </button>
            <button
              className="desk-size"
              aria-label={`Half width for ${widgets[id]}`}
              aria-pressed={half.includes(id)}
              onClick={() => toggle(id, "half")}
            >
              {half.includes(id) ? "Half" : "Full"}
            </button>
          </div>
        ))}
      </details>
      <button onClick={() => expand(!focus)}>
        {focus ? <Minimize2 /> : <Maximize2 />}
        {focus ? "Exit focus" : "Focus"}
      </button>
    </div>
  );
}
