// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { TransactionsView } from "../../ui/observability/pages/transactions/transactions";
import { api } from "../../ui/observability/services/api";
import type { TxnRecord } from "../../ui/observability/types";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));

test("partial transactions stay in history until the user opens a row", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const transaction: TxnRecord = {
    id: "txn_partial",
    ts: 1,
    updated: 2,
    devices: ["lab"],
    commitOrder: ["lab"],
    phase: "done",
    state: "PARTIAL",
    participants: [{ device: "lab", stage: "rollback-failed" }],
    results: [],
    warnings: [],
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/api/txn" ? { transactions: [transaction] } : { transaction, events: [] },
  );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const drawer = () => document.querySelector('[role="dialog"]');
  try {
    await act(async () => root.render(h(TransactionsView)));
    expect(host.textContent).toContain("1 partial");
    expect(drawer()).toBeNull();
    expect(api).not.toHaveBeenCalledWith("/api/txn/txn_partial");

    await act(async () => host.querySelector<HTMLElement>(".txn-hist[role=button]")!.click());
    expect(drawer()?.getAttribute("aria-label")).toBe("Transaction details: txn_partial");
    await act(async () =>
      drawer()!.querySelector<HTMLButtonElement>('[aria-label="Close details"]')!.click(),
    );
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "Refresh")!.click(),
    );
    expect(drawer()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
