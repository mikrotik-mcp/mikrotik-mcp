import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useState } from "react";
import {
  Globe,
  Network,
  Download,
  Clock3,
  CalendarClock,
  SlidersHorizontal,
  ChevronDown,
} from "lucide-react";
import { api, postJson } from "../../services/api";
import {
  MonitorPanel,
  MonitorButton,
  MonitorSwitch,
  StatusBadge,
} from "../../components/monitoring-ui";
import type { ipUpdateStatus } from "../../../../src/core/ip-location";

import { Field, NumberInput } from "../../kit/field";
import { useField } from "../../kit/field-context";
import { Button } from "../../components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "../../components/ui/popover";
import { TransferProgress } from "../../components/transfer-progress";
import "./ip-database-settings.css";

type Status = ReturnType<typeof ipUpdateStatus>;
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: localZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const endpoint = "/api/ip-databases";
const mib = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MiB`;

function DailyTimePicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (time: string) => void;
}) {
  const { id } = useField();
  const [open, setOpen] = useState(false);
  const [hour, minute] = value.split(":").map(Number);
  function change(h: number, m: number) {
    onChange([h, m].map((n) => String(n).padStart(2, "0")).join(":"));
  }
  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          id={id}
          disabled={disabled}
          className="atlas-time-trigger"
        >
          <Clock3 size={15} />
          {value}
          <ChevronDown size={13} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        sideOffset={7}
        aria-label={`Daily check time in ${localZone}`}
        className="atlas-time-popup"
      >
        <PanelScrollArea className="max-h-[calc(var(--radix-popover-content-available-height)-32px)]">
          <div className="grid grid-cols-2 items-center gap-3.5">
            <div className="atlas-clock-face" aria-hidden="true">
              <i style={{ transform: `rotate(${hour * 30 + minute / 2}deg)` }} />
              <i style={{ transform: `rotate(${minute * 6}deg)` }} />
            </div>
            <div className="atlas-time-readout">
              <small>Daily check</small>
              <strong>{value}</strong>
              <small>{localZone}</small>
            </div>
            <Field label="Hour">
              <NumberInput
                value={hour}
                min={0}
                max={23}
                onChange={(n) => {
                  if (n !== null && Number.isInteger(n)) change(n, minute);
                }}
              />
            </Field>
            <Field label="Minute">
              <NumberInput
                value={minute}
                min={0}
                max={59}
                onChange={(n) => {
                  if (n !== null && Number.isInteger(n)) change(hour, n);
                }}
              />
            </Field>
            <MonitorButton className="atlas-time-done" onClick={() => setOpen(false)}>
              Done
            </MonitorButton>
          </div>
        </PanelScrollArea>
      </PopoverContent>
    </Popover>
  );
}

export function IpDatabaseSettings() {
  const [status, setStatus] = useState<Status>();
  const [draft, setDraft] = useState<Status["settings"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let delay = 4000;
      try {
        const data = await api<Status>(endpoint, controller.signal);
        if (controller.signal.aborted) return;
        setStatus(data);
        setDraft(
          (current) =>
            current ?? {
              ...data.settings,
              timeZone: localZone,
              dailyTime:
                data.settings.timeZone !== localZone && data.nextDailyAt
                  ? localClock.format(new Date(data.nextDailyAt))
                  : data.settings.dailyTime,
            },
        );
        setPollError("");
        if (data.running) delay = 750;
      } catch (e) {
        if (!controller.signal.aborted) setPollError(String(e));
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), delay);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  async function submit(download?: "city" | "asn" | "both") {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const result = await postJson<Status | { error: string }>(
        download ? `${endpoint}/download` : endpoint,
        download ? { target: download } : draft,
      );
      if ("error" in result) throw new Error(result.error);
      setStatus(result);
      if (!download) setSaved(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <MonitorPanel
      className="ip-atlas"
      title="IP location databases"
      description="Country, city and network organization lookups"
      extra={
        <MonitorButton
          icon={<Download size={15} />}
          disabled={!status || busy || status.running}
          onClick={() => void submit("both")}
        >
          {status?.running ? "Update in progress" : "Check both for updates"}
        </MonitorButton>
      }
    >
      {(error || pollError) && (
        <p role="alert" className="text-danger">
          {error || pollError}
        </p>
      )}
      {!status && !pollError && <p>Loading download status…</p>}
      {status && (
        <div className="atlas-files">
          {(["city", "asn"] as const).map((kind) => {
            const file = status.files[kind];
            const city = kind === "city";
            const Glyph = city ? Globe : Network;
            const ready = file.phase === "Current" || file.phase === "Updated";
            const transferring = file.total > 0 && !ready;
            return (
              <article className="atlas-file" data-kind={kind} key={kind}>
                <div className="atlas-art" aria-hidden="true">
                  <Glyph strokeWidth={0.85} />
                </div>
                <div className="atlas-file-head">
                  <span className="atlas-filename">{kind}.mmdb</span>
                  <StatusBadge
                    tone={
                      ready
                        ? "good"
                        : file.phase === "Failed"
                          ? "bad"
                          : file.phase === "Retrying"
                            ? "warn"
                            : "default"
                    }
                  >
                    {file.phase === "Current" ? "Latest version" : file.phase}
                  </StatusBadge>
                </div>
                <h3>{city ? "City & country" : "Network ownership"}</h3>
                <div className="atlas-size">{file.total ? mib(file.total) : "Size pending"}</div>
                {transferring && (
                  <div className="atlas-transfer">
                    <TransferProgress
                      part={file.received / file.total}
                      label={`${kind} download`}
                      active={file.phase === "Downloading"}
                    />
                    <small>
                      {mib(file.received)} received ·{" "}
                      {Math.floor((file.received * 100) / file.total)}%
                    </small>
                  </div>
                )}
                {file.phase === "Downloading" && (
                  <small className="atlas-detail">
                    {file.bytesPerSecond > 0
                      ? `${file.bytesPerSecond >= 1048576 ? mib(file.bytesPerSecond) : `${(file.bytesPerSecond / 1024).toFixed(1)} KiB`}/s`
                      : "Measuring speed…"}
                    {file.finishesAt &&
                      ` · Estimated finish ${new Date(file.finishesAt).toLocaleTimeString()}`}
                  </small>
                )}
                <MonitorButton
                  className="mt-2"
                  size="sm"
                  icon={<Download size={13} />}
                  aria-label={`Check ${kind}.mmdb for updates`}
                  disabled={busy || status.running}
                  onClick={() => void submit(kind)}
                >
                  Check for update
                </MonitorButton>
                {file.detail && <small className="atlas-detail">{file.detail}</small>}
              </article>
            );
          })}
        </div>
      )}
      {draft && (
        <form
          className="atlas-controls"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset className="atlas-policy">
            <legend>
              <CalendarClock size={16} /> Update schedule
            </legend>
            <label className="atlas-toggle">
              <MonitorSwitch
                label="Check on startup"
                checked={draft.startup}
                onChange={(startup) => {
                  setDraft({ ...draft, startup });
                  setSaved(false);
                }}
              />{" "}
              Check on startup
            </label>
            <label className="atlas-toggle">
              <MonitorSwitch
                label="Daily check"
                checked={draft.scheduled}
                onChange={(scheduled) => {
                  setDraft({ ...draft, scheduled });
                  setSaved(false);
                }}
              />{" "}
              Daily check
            </label>
            <Field label="Daily time (local)">
              <DailyTimePicker
                disabled={!draft.scheduled}
                value={draft.dailyTime}
                onChange={(dailyTime) => {
                  setDraft({ ...draft, dailyTime });
                  setSaved(false);
                }}
              />
            </Field>
          </fieldset>
          <fieldset className="atlas-policy">
            <legend>
              <SlidersHorizontal size={16} /> Download limits
            </legend>
            <Field label="Retries">
              <NumberInput
                min={0}
                max={10}
                value={draft.retries}
                onChange={(value) => {
                  if (value != null) setDraft({ ...draft, retries: value });
                  setSaved(false);
                }}
              />
            </Field>
            <Field label="Timeout (minutes)">
              <NumberInput
                min={1}
                max={60}
                value={draft.timeoutMinutes}
                onChange={(value) => {
                  if (value != null) setDraft({ ...draft, timeoutMinutes: value });
                  setSaved(false);
                }}
              />
            </Field>
          </fieldset>
          <div className="atlas-footer">
            <small>
              <Clock3 size={14} />
              {status?.lastFinished
                ? `Last checked ${new Date(status.lastFinished).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                : "Awaiting first check"}
            </small>
            <MonitorButton type="submit" variant="primary" disabled={busy}>
              Save settings
            </MonitorButton>
            {saved && <span role="status">Saved</span>}
          </div>
        </form>
      )}
    </MonitorPanel>
  );
}
