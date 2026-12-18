import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

type Row = Record<string, unknown>;
function row(value: unknown): Row {
  return value && typeof value === "object" ? (value as Row) : {};
}

export type Account = {
  provider: "ChatGPT" | "Claude";
  status: "Missing CLI" | "Sign in" | "Unavailable" | "API key" | "Signed in";
  plan?: string;
  windows: { minutes: number; left: number; reset: number | null }[];
};

/** Allow only plan metadata through the dashboard boundary. */
export function accountUsage(provider: Account["provider"], identity: Row, usage: Row): Account {
  const codex = provider === "ChatGPT";
  const account = row(identity.account);
  const api = codex ? account.type === "apiKey" : /api[_-]?key/i.test(String(identity.authMethod));
  const signed = codex ? account.type === "chatgpt" : identity.loggedIn === true;
  const result: Account = {
    provider,
    status: api ? "API key" : signed ? "Signed in" : "Sign in",
    windows: [],
  };
  if (!signed || api) return result;
  const limits = row(row(usage.rateLimitsByLimitId).codex ?? usage.rateLimits);
  const plan = codex
    ? (account.planType ?? limits.planType)
    : (identity.subscriptionType ?? usage.subscription_type);
  if (typeof plan === "string" && /^[a-z0-9 _-]{1,28}$/i.test(plan)) result.plan = plan;
  const claude = row(usage.rate_limits);
  for (const [index, value] of (codex
    ? [limits.primary, limits.secondary]
    : [claude.five_hour, claude.seven_day]
  ).entries()) {
    const item = row(value);
    const used = codex ? item.usedPercent : (item.utilization ?? item.percent);
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0) continue;
    const duration = item.windowDurationMins;
    const reset = codex
      ? item.resetsAt
      : Date.parse(String(item.resets_at ?? item.resetsAt)) / 1000;
    result.windows.push({
      minutes: typeof duration === "number" ? duration : index ? 10080 : 300,
      left: Math.max(0, 100 - used),
      reset: typeof reset === "number" && Number.isFinite(reset) ? reset : null,
    });
  }
  return result;
}

/** Query installed clients over stdio without starting a conversation or reading credential files. */
async function probe(provider: Account["provider"]): Promise<Account> {
  const codex = provider === "ChatGPT";
  const name = codex ? "codex" : "claude";
  const fallback: Account = { provider, status: "Unavailable", windows: [] };
  try {
    const bin =
      globalThis.Bun.which(name) ??
      globalThis.Bun.which(join(homedir(), ".local", "bin", name)) ??
      globalThis.Bun.which(`/opt/homebrew/bin/${name}`);
    if (!bin) return { ...fallback, status: "Missing CLI" };
    const options = {
      cwd: tmpdir(),
      stderr: "ignore" as const,
      stdout: "pipe" as const,
      timeout: 12000,
    };
    let identity: Row = {};
    if (!codex) {
      const auth = globalThis.Bun.spawn([bin, "auth", "status", "--json"], {
        ...options,
        stdin: "ignore",
      });
      identity = row(await new Response(auth.stdout).json());
      fallback.status = accountUsage(provider, identity, {}).status;
      if (fallback.status !== "Signed in") return fallback;
    }
    const proc = globalThis.Bun.spawn(
      codex
        ? [bin, "app-server", "--listen", "stdio://"]
        : [
            bin,
            "--print",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--strict-mcp-config",
            "--tools",
            "",
            "--no-session-persistence",
            "--setting-sources",
            "",
          ],
      { ...options, stdin: "pipe" },
    );
    try {
      function send(message: Row) {
        void proc.stdin.write(`${JSON.stringify(message)}\n`);
        void proc.stdin.flush();
      }
      if (codex)
        send({
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "mikrotik_mcp", version: "1.0.0" } },
        });
      else send({ type: "control_request", request_id: "1", request: { subtype: "initialize" } });
      let buffer = "";
      const decoder = new TextDecoder();
      for await (const chunk of proc.stdout) {
        buffer += decoder.decode(chunk, { stream: true });
        if (buffer.length > 2_000_000) break;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = row(JSON.parse(line));
          const response = row(msg.response);
          if (codex && msg.id === 1) {
            send({ method: "initialized" });
            send({ id: 2, method: "account/read", params: { refreshToken: false } });
          } else if (codex && msg.id === 2 && msg.result) {
            identity = row(msg.result);
            fallback.status = accountUsage(provider, identity, {}).status;
            if (fallback.status !== "Signed in") return fallback;
            send({ id: 3, method: "account/rateLimits/read", params: {} });
          } else if (codex && msg.id === 3)
            return accountUsage(provider, identity, row(msg.result));
          else if (!codex && response.request_id === "1") {
            send({
              type: "control_request",
              request_id: "2",
              request: { subtype: "get_usage", skip_behaviors: true },
            });
          } else if (!codex && response.request_id === "2")
            return accountUsage(provider, identity, row(response.response));
        }
      }
    } finally {
      void proc.stdin.end();
      proc.kill();
    }
  } catch {
    /* CLI diagnostics can include private account information. */
  }
  return fallback;
}

const cache = new Map<Account["provider"], { expires: number; data: Promise<Account> }>();
export function subscription(provider: Account["provider"]) {
  const existing = cache.get(provider);
  if (existing && existing.expires > Date.now()) return existing.data;
  const data = probe(provider);
  cache.set(provider, { expires: Date.now() + 30000, data });
  return data;
}
