/**
 * Manages a persistent interactive SSH session for MikroTik **Safe Mode**.
 *
 * Safe Mode is activated by sending Ctrl+X (0x18) to the interactive shell.
 * RouterOS tracks undo history while protection remains active. Disconnect
 * requests rollback, but this client cannot confirm restoration from a closed
 * channel. Sending Ctrl+X a second time commits and exits Safe Mode.
 *
 * This is the one place we keep a long-lived channel open: a one-shot `exec`
 * channel per command would each get its own session and could never share the
 * Safe-Mode state, so commands issued while Safe Mode is active are funnelled
 * through the single persistent shell held here.
 */
import { publishLiveEvent } from "../core/live-events";
import type { ClientChannel } from "ssh2";
import { decodeOutput, MikroTikSSHClient } from "./client";
import { getDevice } from "../core/runtime";
import { resolveJump, sshOptionsOf } from "../core/transport";

/** Matches RouterOS prompts in both normal and safe mode:
 *   [admin@MikroTik] >
 *   [admin@MikroTik] <SAFE>
 *   [admin@CHR][2] <SAFE>  (background tasks)
 * Older terminals may also append `>` after `<SAFE>`.
 */
// eslint-disable-next-line regexp/no-super-linear-backtracking
const PROMPT_RE =
  /\[[^\r\n\]]+@[^\r\n\]]+\](?:\[\d+\])?[ \t]+(?:\/[^\r\n<>]*[ \t]*)?(?:<SAFE>(?:[ \t]*>)?|>)[ \t]*$/;

/** Strip ANSI/VT escape sequences RouterOS emits on interactive shells. */
const ANSI_RE =
  // oxlint-disable-next-line no-control-regex
  /\x1B(?:\[[0-9;]*[mA-HJ-MSTcfhilnprsu]|[()][0-9A-Za-z]|\[?\?\d+[hl])/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

const CTRL_X = "\x18";

/** Finite print pager only — never answer confirmation or live-monitor prompts. */
const PRINT_PAGER_RE = /(?:^|[\r\n])-- \[Q quit\|D dump\|(?:up\||left\||right\|)*down\][ \t\r]*$/;

/**
 * Appended to every failure that ends the session. The session is closed at once
 * (RouterOS then reverts changes that were still uncommitted) and the manager
 * returns to a clean state, so recovery never depends on the client calling
 * another tool or on a restart.
 */
const SESSION_CLOSED =
  "The Safe Mode session was closed automatically, so RouterOS reverts changes that were still " +
  "uncommitted. No restart is needed: read back the device state, then retry.";

/**
 * How long the interactive shell may stay SILENT before we treat it as wedged.
 * This is an idle window, not a total budget — it is reset on every byte, so a
 * slow-but-streaming command (a large `/export terse`) is fine; only a shell
 * that stops answering entirely trips it.
 */
const IDLE_TIMEOUT_MS = 15_000;

/**
 * Absolute ceiling on a single read regardless of streaming — bounds the
 * pathological "emits a byte every 14s forever" case so a read can never hang
 * indefinitely. Well under the MCP client's patience; `apply_plan` layers its own
 * overall budget on top for the multi-command run.
 */
const HARD_CAP_MS = 120_000;

/**
 * True when a RouterOS Ctrl+X response confirms Safe Mode is active. RouterOS
 * signals this in one of two ways depending on version and terminal type:
 *   • the prompt redraws with the `<SAFE>` marker (the common case), or
 *   • it prints a textual confirmation like "Taking Safe Mode session...
 *     Success!" or "Safe Mode taken" (seen on `dumb` terminals / some v7
 *     builds) while leaving the prompt unchanged.
 * Accept either so activation isn't falsely reported as a failure.
 */
export function isSafeModeActivated(response: string): boolean {
  if (response.includes("<SAFE>")) return true;
  return /safe mode[^\n]*\b(?:success|taken|enabled|active)\b/i.test(response);
}

/** The last non-empty, CR-stripped, right-trimmed line of a response buffer. */
function lastNonEmptyLine(response: string): string {
  const lines = response
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean);
  return lines.at(-1) ?? "";
}

/**
 * Classify the shell's CURRENT mode from its settled output, by looking at the
 * last prompt line:
 *   • `"safe"`     — a `<SAFE>` prompt: Safe Mode is still active.
 *   • `"released"` — a normal prompt with no `<SAFE>`: Safe Mode has exited.
 *   • `"unknown"`  — no recognisable prompt (timed out / wedged): caller must
 *     not assume either state (closing on a false "released" would be safe, but
 *     reporting a false "committed" would be a lie; reporting a false "safe"
 *     would loop).
 *
 * This drives the commit logic, which presses Enter to force a deterministic
 * redraw and then reads the settled prompt — far more reliable than hoping
 * RouterOS spontaneously redraws after the commit Ctrl+X (it often doesn't on a
 * `dumb` terminal).
 */
export function classifyPrompt(response: string): "safe" | "released" | "unknown" {
  const last = lastNonEmptyLine(response);
  if (!PROMPT_RE.test(last)) return "unknown";
  return last.includes("<SAFE>") ? "safe" : "released";
}

/** True when output confirms Safe Mode has been RELEASED (normal prompt). */
export function isSafeModeReleased(response: string): boolean {
  return classifyPrompt(response) === "released";
}

/**
 * Outcome of {@link SafeModeManager.commit}. `ok` is true ONLY when Safe Mode is
 * confirmed exited (changes persisted) — callers must check it before telling
 * the user anything was committed, so a failed commit can never masquerade as a
 * success that then silently reverts.
 */
export interface CommitResult {
  ok: boolean;
  message: string;
}

export class SafeModeManager {
  private ssh: MikroTikSSHClient | null = null;
  private channel: ClientChannel | null = null;
  private active = false;
  /**
   * Set when the persistent shell drops WHILE Safe Mode was active — i.e. the
   * session died before an explicit commit, with an unverified outcome.
   * Distinguishes "never enabled / cleanly closed" from
   * "died with your changes still pending" so commit/status can report the revert
   * instead of a reassuring false success. Cleared on the next enable().
   */
  private droppedUnexpectedly = false;
  /** Why the last session was closed automatically; shown by status() only. */
  private lastClosure: string | null = null;
  /** Distinguish each mode probe from delayed output of an earlier round trip. */
  private probeSequence = 0;
  /** Serializes channel access so concurrent tool calls don't interleave I/O. */
  private queue: Promise<unknown> = Promise.resolve();
  private commandTimeoutMs = HARD_CAP_MS;
  private idleTimeoutMs = IDLE_TIMEOUT_MS;

  /** Applies to subsequent commands, never extends an already-running command. */
  setTimeouts(commandTimeoutMs: number, idleTimeoutMs: number): string {
    if (
      !Number.isInteger(commandTimeoutMs) ||
      commandTimeoutMs < 1_000 ||
      commandTimeoutMs > 600_000 ||
      !Number.isInteger(idleTimeoutMs) ||
      idleTimeoutMs < 1_000 ||
      idleTimeoutMs > commandTimeoutMs
    ) {
      throw new Error(
        "Timeouts must be integer milliseconds: 1000 <= idleTimeoutMs <= commandTimeoutMs <= 600000.",
      );
    }
    this.commandTimeoutMs = commandTimeoutMs;
    this.idleTimeoutMs = idleTimeoutMs;
    if (this.active)
      publishLiveEvent({ kind: "safe-mode", device: this.deviceName, state: "timeouts" });
    return `Safe Mode command timeout: ${commandTimeoutMs}ms; idle timeout: ${idleTimeoutMs}ms. Applies to subsequent commands only; does not change RouterOS rollback timing.`;
  }

  /** The device this Safe Mode session belongs to (a configured device name). */
  constructor(private readonly deviceName: string) {}

  get isActive(): boolean {
    return this.active;
  }

  /**
   * True after the shell dropped by itself, until that is reported ONCE (by the
   * next write, commit, rollback or enable). It never blocks reads and never
   * needs a restart to clear.
   */
  get requiresRecovery(): boolean {
    return this.droppedUnexpectedly;
  }

  /** Close the session after a failure and remember why, for status(). */
  private closeAfterFailure(reason: string): void {
    this.cleanup();
    // The caller reports this failure itself; do not report it a second time.
    this.droppedUnexpectedly = false;
    this.lastClosure = `${new Date().toISOString()}: ${reason}`;
  }

  /** Run `fn` exclusively — the persistent channel must not be shared mid-command. */
  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Open a persistent SSH shell and activate MikroTik Safe Mode. */
  enable(): Promise<string> {
    return this.lock(async () => {
      if (this.active) return "Safe mode is already active.";
      // Fresh session — clear any drop flag left by a previously died session.
      this.droppedUnexpectedly = false;

      const dc = getDevice(this.deviceName);
      // Safe Mode rides a persistent SSH shell (Ctrl+X). A MAC-Telnet device has
      // no SSH transport, so Safe Mode is not available there.
      if (dc.mac) {
        return (
          "Error: Safe Mode is not supported for a MAC-Telnet device " +
          `('${this.deviceName}' is reached by MAC ${dc.mac}). ` +
          "Connect over SSH (configure host/credentials) to use Safe Mode."
        );
      }
      const ssh = new MikroTikSSHClient({ ...sshOptionsOf(dc), jump: resolveJump(dc) });
      if (!(await ssh.connect())) {
        return "Error: Failed to connect to MikroTik device for safe mode session.";
      }

      this.ssh = ssh;
      this.channel = await ssh.shell({ term: "dumb", cols: 220, rows: 50 });
      // The persistent shell IS the Safe Mode session: if it drops (device idle
      // timeout, network blip, RouterOS dropping the session after an error),
      // Rollback cannot be verified on that disconnected channel. Without this listener the
      // manager would stay a zombie — `active` true over a dead channel — and
      // commit/status would report a reassuring success against changes that no
      // longer exist. Catch the drop so that state is corrected honestly.
      this.channel.on("close", this.handleUnexpectedDrop);
      this.channel.on("error", this.handleUnexpectedDrop);

      // A fresh CHR user may be offered a license display before the first prompt.
      const displayLicense = /(?:^|\n)Do you want to see the software license\? \[Y\/n\]:\s*$/;
      let initial = (
        await this.readUntilPrompt(20_000, (c) => PROMPT_RE.test(c) || displayLicense.test(c))
      ).text;
      if (displayLicense.test(initial)) {
        const ready = this.readUntilPrompt(20_000);
        this.channel.write("n");
        initial = (await ready).text;
      }
      if (!PROMPT_RE.test(initial)) {
        this.cleanup();
        return `Error: Timed out waiting for MikroTik shell prompt. Got: ${JSON.stringify(initial.slice(0, 300))}`;
      }

      // Wait specifically for the activation signal, not just any prompt: right
      // after Ctrl+X RouterOS can echo a redraw of the still-normal prompt
      // before the `<SAFE>` marker appears, which would otherwise be misread as
      // "did not activate". Fall back to the timeout buffer either way.
      // CHR sends "[Safe Mode taken]" before a separate prompt redraw. Drain
      // that redraw so it cannot acknowledge the first command by mistake.
      const activation = this.readUntilPrompt(10_000, (c) => classifyPrompt(c) === "safe");
      this.channel.write(CTRL_X);
      const response = (await activation).text;
      // Activation is confirmed EITHER by the prompt switching to the `<SAFE>`
      // marker (the usual case) OR by RouterOS printing a textual confirmation
      // — some versions/terminal types emit "Taking Safe Mode session...
      // Success!" (or "Safe Mode taken") instead of redrawing the prompt with
      // `<SAFE>`, especially on a `dumb` terminal. Treat either as success.
      if (!isSafeModeActivated(response)) {
        this.cleanup();
        return `Error: Safe mode did not activate. Response: ${JSON.stringify(response.slice(0, 300))}`;
      }

      this.active = true;
      publishLiveEvent({ kind: "safe-mode", device: this.deviceName, state: "enabled" });
      return (
        "Safe mode ENABLED. RouterOS tracks reversible changes while protection remains active. " +
        "Keep a backup; disconnect requests rollback but does not prove restoration. " +
        "Call commit_safe_mode after verification."
      );
    });
  }

  /**
   * Execute a command through the safe-mode persistent shell session.
   *
   * If the shell never returns a prompt within the timeout, the interactive
   * Safe-Mode session is wedged — this throws immediately so the caller aborts
   * instead of issuing more commands that would each also burn the full timeout
   * (the cumulative effect of which is a multi-minute "hang" to the MCP client).
   */
  execute(command: string): Promise<string> {
    return this.lock(async () => {
      if (this.droppedUnexpectedly) {
        // Report the drop once, then let writes work again without a restart.
        this.droppedUnexpectedly = false;
        throw new Error(
          "Safe Mode session dropped before commit, so RouterOS reverts its uncommitted changes. " +
            "This command was NOT sent. Rollback is unverified; read back the device state, then retry.",
        );
      }
      if (!this.active || !this.channel) {
        throw new Error(
          "Safe mode session is not active (it may have been closed after a failure). This command was NOT sent.",
        );
      }
      const response = this.readUntilPrompt(
        this.idleTimeoutMs,
        undefined,
        this.commandTimeoutMs,
        true,
      );
      this.channel.write(`${command}\r`);
      const { text, timedOut } = await response;
      if (timedOut) {
        this.closeAfterFailure("command timeout");
        throw new Error(
          `Safe Mode command did not return a recognized prompt before the timeout. ` +
            `Execution may have occurred; do not retry the write blindly. ${SESSION_CLOSED}`,
        );
      }
      if (classifyPrompt(text) !== "safe") {
        this.closeAfterFailure("Safe Mode protection lost");
        throw new Error(
          `Safe Mode protection was lost or could not be confirmed. Changes may already be permanent. ${SESSION_CLOSED}`,
        );
      }
      return this.extractOutput(text, command);
    });
  }

  /**
   * Send Ctrl+X again to exit Safe Mode and persist all changes. Returns a
   * structured result so callers NEVER report "committed" on a failed commit —
   * `ok` is true only when Safe Mode is confirmed exited (changes saved).
   */
  commit(): Promise<CommitResult> {
    return this.lock(async () => {
      // A dropped session has an unknown outcome, never a benign success.
      if (this.droppedUnexpectedly) {
        this.droppedUnexpectedly = false; // reported once; no restart needed
        return {
          ok: false,
          message:
            "Commit FAILED — the Safe Mode session dropped. Rollback is unverified; compare device state with the backup before retrying.",
        };
      }
      if (!this.active || !this.channel) {
        const last = this.lastClosure
          ? ` The last session was closed automatically (${this.lastClosure}).`
          : "";
        return { ok: true, message: `Safe mode is not active. Nothing to commit.${last}` };
      }

      // PROBE FIRST with a sentinel round-trip. A previous commit may have
      // actually succeeded even though detection was flaky (leaving us `active`).
      // If protection was released elsewhere, fence the session instead of
      // claiming this commit succeeded or toggling back into Safe Mode.
      const before = await this.probeMode();
      if (before === "released") {
        this.closeAfterFailure("Safe Mode had exited before commit");
        return {
          ok: false,
          message:
            "Safe Mode exited before commit was requested. Changes may be permanent; the session " +
            "was closed. Read back the device state against the backup.",
        };
      }
      if (before === "unknown") {
        this.closeAfterFailure("no answer to the pre-commit probe");
        return {
          ok: false,
          message: `Could not determine Safe Mode state before commit; nothing was committed. ${SESSION_CLOSED}`,
        };
      }

      // Confirmed still in Safe Mode → commit (Ctrl+X), then VERIFY with another
      // sentinel round-trip. We report "committed" ONLY when the sentinel comes
      // back at a normal (non-`<SAFE>`) prompt — proof Safe Mode actually exited,
      // not a transient redraw. We only tear the channel down once that release
      // is confirmed (closing while still `<SAFE>` would look like a dropped
      // session and auto-revert the very changes we are committing).
      this.channel.write(CTRL_X);
      const after = await this.probeMode();
      switch (after) {
        case "released":
          this.cleanup("committed");
          return { ok: true, message: "Changes committed successfully. Safe mode DISABLED." };
        case "safe":
          return {
            ok: false,
            message:
              "Commit NOT completed — the device is still in Safe Mode (the Ctrl+X commit did not " +
              "take). Your changes remain held in memory and are NOT yet saved; commit again to " +
              "retry, or roll back to discard them. If retries keep failing, this RouterOS build may " +
              "not accept an interactive Safe Mode commit over SSH — apply the change without Safe " +
              "Mode instead (apply_plan with use_safe_mode=false).",
          };
        default:
          // Closing settles the outcome: the changes are either already saved or
          // RouterOS reverts them. Leaving the shell open would keep it unknown.
          this.closeAfterFailure("no prompt after the commit keystroke");
          return {
            ok: false,
            message:
              "Commit outcome unconfirmed — no prompt seen after commit. The session was closed, so " +
              "the changes are now either saved or reverted. Read back the device state to see which.",
          };
      }
    });
  }

  /** Close the session to trigger MikroTik's automatic safe-mode revert. */
  rollback(): Promise<string> {
    return this.lock(async () => {
      if (this.droppedUnexpectedly) {
        this.droppedUnexpectedly = false;
        return "Safe Mode session had already dropped. Rollback is unverified; compare device state with the backup. Do not blindly reapply writes.";
      }
      if (!this.active) return "Safe mode is not active. Nothing to roll back.";
      this.cleanup("rollback-requested");
      return "Safe mode session closed to request automatic rollback. Rollback is unverified and may be delayed; compare device state with the backup before retrying writes.";
    });
  }

  status(): string {
    if (this.droppedUnexpectedly) {
      return "Safe mode session DROPPED unexpectedly. Rollback is unverified; inspect device state against the backup before retrying writes.";
    }
    if (this.active)
      return (
        `Safe mode is ACTIVE (last observed). Command timeout: ${this.commandTimeoutMs}ms; idle timeout: ${this.idleTimeoutMs}ms. ` +
        "Commit to persist or roll back to revert."
      );
    const last = this.lastClosure
      ? ` Last session was closed automatically (${this.lastClosure}); RouterOS reverts uncommitted changes on close.`
      : "";
    return `Safe mode is NOT active. Changes take effect and persist immediately.${last}`;
  }

  // ── internals ────────────────────────────────────────────────────────────

  /**
   * Fired by the persistent shell's `close`/`error` events. Arrow-bound so the
   * same reference is used for add/removeListener. Acts ONLY when we still think
   * Safe Mode is active — a drop then means the session died with staged changes
   * pending and an unverified rollback, so we flag it and tear the zombie
   * handles down. A close during our own cleanup() (which clears `active` first)
   * is a no-op: it is an intentional teardown, not a lost session.
   */
  private readonly handleUnexpectedDrop = (): void => {
    if (!this.active) return;
    this.droppedUnexpectedly = true;
    this.cleanup("dropped");
  };

  /**
   * Read from the channel until `isDone(cleaned)` is satisfied or the shell goes
   * SILENT. Defaults to "any RouterOS prompt appeared". Mode transitions pass a
   * stricter predicate so they wait for the prompt that reflects the NEW state
   * (safe-mode marker present/absent), not merely the first prompt-shaped line.
   *
   * The timeout is an IDLE timeout, not a total budget: every data chunk resets
   * it, so a legitimately slow-but-streaming command (`/export terse` on a large
   * config can emit for tens of seconds) never trips it — only a genuine wedge,
   * where no byte has arrived for `idleMs`, does. A separate hard cap (`hardCapMs`)
   * bounds the pathological "dribbles a byte forever" case so the read can't hang
   * indefinitely. Either expiry resolves with `timedOut: true` so callers can tell
   * "the prompt appeared" from "the shell stopped answering" — the latter means the
   * interactive Safe-Mode session is wedged and must abort rather than letting every
   * subsequent command burn its own timeout.
   */
  private readUntilPrompt(
    idleMs = IDLE_TIMEOUT_MS,
    isDone: (cleaned: string) => boolean = (c) => PROMPT_RE.test(c),
    hardCapMs = HARD_CAP_MS,
    drainPrintPager = false,
  ): Promise<{ text: string; timedOut: boolean }> {
    const channel = this.channel;
    if (!channel) return Promise.resolve({ text: "", timedOut: false });
    return new Promise((resolve) => {
      let buf = "";
      // Function declarations are hoisted, so onData/finish can reference each
      // other; the timers are assigned before any listener can fire.
      let idleTimer: ReturnType<typeof setTimeout>;
      const hardTimer = setTimeout(() => finish(stripAnsi(buf), true), hardCapMs);
      const onClose = (): void => finish(stripAnsi(buf), true);
      function armIdle(): void {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finish(stripAnsi(buf), true), idleMs);
      }
      function onData(chunk: Buffer): void {
        buf += decodeOutput(chunk);
        armIdle(); // progress: the shell is alive, so restart the silence clock
        const cleaned = stripAnsi(buf);
        if (isDone(cleaned)) {
          finish(cleaned, false);
          return;
        }
        const pager = drainPrintPager ? PRINT_PAGER_RE.exec(cleaned) : null;
        if (pager) {
          // Remove the consumed footer BEFORE writing: a response may arrive
          // synchronously, and split chunks must never answer the same pager twice.
          // Space advances one screen. Never use `d`: RouterOS writes a
          // console-dump.txt file on router storage for that key.
          buf = cleaned.slice(0, pager.index);
          channel!.write(" ");
        }
      }
      function finish(result: string, timedOut: boolean): void {
        clearTimeout(idleTimer);
        clearTimeout(hardTimer);
        // `channel` is non-null past the early return above; the hoisted
        // function declaration just doesn't carry that narrowing.
        channel!.removeListener("data", onData);
        channel!.removeListener("close", onClose);
        channel!.removeListener("error", onClose);
        resolve({ text: result, timedOut });
      }
      armIdle();
      channel.on("data", onData);
      channel.once("close", onClose);
      channel.once("error", onClose);
    });
  }

  /**
   * Determine the shell's CURRENT mode definitively by round-tripping a sentinel
   * command (`:put "<token>"`) and classifying the prompt that follows ITS
   * output. A real command — not a bare Enter — forces RouterOS to fully process
   * any pending Ctrl+X and render a prompt that reflects the true mode, so we
   * never settle on a transient `<SAFE>`→normal redraw and report a commit that
   * did not actually take. Returns `safe`, `released`, or `unknown` (no prompt).
   */
  private async probeMode(): Promise<"safe" | "released" | "unknown"> {
    if (!this.channel) return "unknown";
    const token = `__MCP_SAFEMODE_PROBE_${++this.probeSequence}__`;
    // Settle only once the sentinel's OUTPUT is on screen AND a prompt follows
    // it — i.e. the command fully round-tripped at the current prompt.
    const response = this.readUntilPrompt(8_000, (cleaned) => {
      // Require a standalone OUTPUT line, not the token in the command echo.
      const lines = cleaned.replace(/\r/g, "\n").split("\n");
      const i = lines.findIndex((line) => line.trim() === token);
      return i >= 0 && PROMPT_RE.test(lines.slice(i + 1).join("\n"));
    });
    this.channel.write(`:put "${token}"\r`);
    const { text, timedOut } = await response;
    // A prompt alone is not proof: the predicate also requires THIS sentinel.
    return timedOut ? "unknown" : classifyPrompt(text);
  }

  private extractOutput(raw: string, command: string): string {
    const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = text.split("\n");
    const result: string[] = [];
    let pastEcho = false;
    let wrapped = "";
    const sent = command.trim();
    const isEcho = (line: string): boolean => {
      if (line === sent) return true;
      if (line.endsWith(sent) && PROMPT_RE.test(line.slice(0, -sent.length).trimEnd())) {
        return true;
      }
      // RouterOS's line editor scrolls long commands horizontally even on a
      // dumb PTY. '<' replaces the clipped prefix; the complete command may
      // never appear on any single line. Match the remaining suffix, not an
      // arbitrary substring, and remove repeated CR redraws of that echo too.
      return line.startsWith("<") && line.length > 1 && sent.endsWith(line.slice(1));
    };
    for (const line of lines) {
      const stripped = line.trim();
      if (!pastEcho) {
        // Some CHR terminals hard-wrap the echo at the negotiated width.
        const part = wrapped + line;
        if (isEcho(stripped) || part.trim() === sent) pastEcho = true;
        else wrapped = sent.startsWith(part) ? part : "";
        continue;
      }
      // RouterOS may echo once before CR and again on its redrawn prompt.
      if (isEcho(stripped)) continue;
      if (PROMPT_RE.test(stripped)) break;
      result.push(line);
    }
    return result.join("\n").trim();
  }

  private cleanup(
    state: "committed" | "rollback-requested" | "dropped" | "failed" = "failed",
  ): void {
    const wasActive = this.active;
    this.active = false;
    if (wasActive) publishLiveEvent({ kind: "safe-mode", device: this.deviceName, state });
    if (this.channel) {
      try {
        this.channel.end();
      } catch {
        /* already closed */
      }
      this.channel = null;
    }
    if (this.ssh) {
      this.ssh.disconnect();
      this.ssh = null;
    }
  }
}

// One Safe Mode session per device — each router holds its own pending changes.
const managers = new Map<string, SafeModeManager>();

export function getSafeModeManager(deviceName: string): SafeModeManager {
  let m = managers.get(deviceName);
  if (!m) {
    m = new SafeModeManager(deviceName);
    managers.set(deviceName, m);
  }
  return m;
}

/** Return metadata for every currently active Safe Mode session across devices. */
export function listActiveSafeModes(): Array<{
  device: string;
  active: boolean;
  summary: string;
}> {
  const out: Array<{
    device: string;
    active: boolean;
    summary: string;
  }> = [];
  for (const [device, mgr] of managers.entries()) {
    if (mgr.isActive) {
      out.push({
        device,
        active: true,
        summary: mgr.status(),
      });
    }
  }
  return out;
}
