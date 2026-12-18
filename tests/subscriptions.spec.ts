import { describe, it, expect } from "vite-plus/test";
import { accountUsage } from "../src/observability/subscriptions";

describe("local plan usage", () => {
  it("selects Codex limits and omits identity fields", () => {
    expect(
      accountUsage(
        "ChatGPT",
        { account: { type: "chatgpt", planType: "pro", email: "private" } },
        {
          rateLimitsByLimitId: {
            codex: { secondary: { usedPercent: 95, windowDurationMins: 10080, resetsAt: 123 } },
          },
        },
      ),
    ).toEqual({
      provider: "ChatGPT",
      plan: "pro",
      status: "Signed in",
      windows: [{ minutes: 10080, left: 5, reset: 123 }],
    });
  });
  it("keeps unavailable limits distinct from exhausted ones", () => {
    const auth = { loggedIn: true };
    expect(accountUsage("Claude", auth, { rate_limits: null }).windows).toEqual([]);
    expect(
      accountUsage("Claude", auth, {
        rate_limits: {
          five_hour: { utilization: 100, resets_at: "1970-01-01T00:01:00Z" },
          seven_day: { percent: 42 },
        },
      }).windows,
    ).toEqual([
      { minutes: 300, left: 0, reset: 60 },
      { minutes: 10080, left: 58, reset: null },
    ]);
  });
  it("does not mistake API access for subscription access", () => {
    expect(accountUsage("ChatGPT", { account: { type: "apiKey" } }, {}).status).toBe("API key");
    expect(accountUsage("Claude", { loggedIn: true, authMethod: "api_key" }, {}).status).toBe(
      "API key",
    );
  });
});
