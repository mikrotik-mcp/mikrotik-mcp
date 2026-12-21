import { test, expect, vi } from "vite-plus/test";
import { auditAdapter } from "../../src/schedule/audits";
const mock = vi.hoisted(() => ({ command: vi.fn(), policies: vi.fn() }));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: mock.command }));
vi.mock("../../src/tools/policy", () => ({ currentPolicySet: mock.policies }));
vi.mock("../../src/tools/compliance-audit", () => ({ fetchComplianceState: vi.fn() }));
vi.mock("../../src/tools/security-hardening", () => ({ fetchSecurityState: vi.fn() }));
vi.mock("../../src/tools/firewall-audit", () => ({
  fetchRules: vi.fn(),
  fetchInterfaceListMembers: vi.fn(),
}));
vi.mock("../../src/core/compliance-checks", () => ({
  runComplianceAudit: () => ({
    evaluatedChecks: ["pass", "fail", "warn"].map((status) => ({
      check: { id: status, title: status, severity: "critical" },
      result: { status, label: "short", detail: status === "fail" ? "long" : undefined },
    })),
  }),
}));
vi.mock("../../src/core/security-hardening", () => ({
  runSecurityHardeningAudit: () => ({
    findings: [
      { finding_id: "one", severity: "high", current: "a", proposed: "b" },
      { finding_id: "two", severity: "medium" },
    ],
  }),
}));
vi.mock("../../src/core/firewall-audit", () => ({
  rulesFromRows: vi.fn(),
  auditFirewall: () => ({
    findings: [
      { kind: "shadow", table: "filter", chain: "input", severity: "low" },
      { findingId: "stable", severity: "other" },
    ],
  }),
}));
vi.mock("../../src/policy/evaluate", () => ({
  evaluatePolicies: () => ({
    findings: [
      { ruleId: "passed", status: "pass" },
      { ruleId: "failed", status: "fail", section: "/ip", severity: "high" },
    ],
  }),
}));
vi.mock("../../src/service-contracts/audit", () => ({ auditServiceContracts: async () => [] }));
const run = (name: string) =>
  auditAdapter(name)!.run({ device: "edge", info: () => {}, error: () => {} }, "edge");
test("scheduled adapters preserve identity, demote warnings and exclude passes", async () => {
  expect(await run("run_compliance_audit")).toMatchObject([
    { severity: "critical", detail: "long" },
    { severity: "low", detail: "short" },
  ]);
  expect(await run("run_security_hardening_audit")).toMatchObject([
    { severity: "high", detail: "a → b" },
    { severity: "medium", detail: undefined },
  ]);
  expect(await run("firewall_audit")).toMatchObject([
    { id: "fw:edge:shadow:filter:input", severity: "low" },
    { id: "stable", severity: "info" },
  ]);
  expect(await run("audit_service_contracts")).toEqual([]);
});
test("policy audit skips empty rule sets and refuses unavailable exports", async () => {
  mock.policies.mockReturnValueOnce({ policies: [] }).mockReturnValue({ policies: [{}] });
  expect(await run("run_policy_check")).toEqual([]);
  expect(mock.command).not.toHaveBeenCalled();
  mock.command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("failure: no permission")
    .mockResolvedValueOnce("/ip ssh\nset disabled=yes");
  await expect(run("run_policy_check")).rejects.toThrow("empty export");
  await expect(run("run_policy_check")).rejects.toThrow("no permission");
  expect(await run("run_policy_check")).toMatchObject([{ title: "failed", device: "edge" }]);
});
