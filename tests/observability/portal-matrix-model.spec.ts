import { describe, expect, it } from "vite-plus/test";
import {
  readMatrixColumns,
  matrixRows,
} from "../../ui/observability/pages/portal/portal-matrix-model";

const account = { username: "current", globalDisabled: false };
const base = {
  enabled: true,
  adopted: true,
  defaultAllow: true,
  revision: 1,
  canEdit: true,
  overrides: [],
  pending: [],
  profiles: [],
};
describe("the account by protocol matrix", () => {
  it("explains the effective decision and its source without treating native policies as blocks", () => {
    const accounts = [
      account,
      { username: "disabled", globalDisabled: true },
      { username: "new-owner", globalDisabled: true, identityChanged: true },
    ];
    const scopes = {
      openvpn: base,
      wireguard: { ...base, enabled: false, overrides: [{ username: "current", rule: "allow" }] },
      socks5: {
        ...base,
        overrides: [{ username: "current", rule: "block" }],
        pending: [{ username: "current", enabled: 0 }],
      },
      mtproxy: { ...base, adopted: false, enabled: false },
      whatsapp: { ...base, defaultAllow: false },
    };
    const [active, disabled, replaced] = matrixRows(
      readMatrixColumns({ accounts, protocols: scopes }),
    );
    expect(active?.cells.openvpn).toMatchObject({
      state: "allowed",
      source: "Default",
      explicit: false,
    });
    expect(active?.cells.wireguard).toMatchObject({
      state: "off",
      label: "Allowed",
      source: "Override · Portal off",
      explicit: true,
    });
    expect(active?.cells.socks5).toMatchObject({
      state: "blocked",
      source: "Override",
      explicit: true,
      pending: true,
    });
    expect(active?.cells.mtproxy.state).toBe("native");
    expect(active?.cells.whatsapp).toMatchObject({ state: "blocked", source: "Default" });
    expect(disabled?.cells.openvpn.state).toBe("disabled");
    expect(replaced?.cells.openvpn.state).toBe("replaced");
  });
  it("shows a saved WireGuard decision while the protocol is off in native or managed mode", () => {
    for (const adopted of [false, true]) {
      for (const [rule, label] of [
        ["allow", "Allowed"],
        ["block", "Blocked"],
      ] as const) {
        const [row] = matrixRows(
          readMatrixColumns({
            accounts: [account],
            protocols: {
              wireguard: {
                ...base,
                enabled: false,
                adopted,
                overrides: [{ username: "current", rule }],
              },
            },
          }),
        );
        expect(row?.cells.wireguard).toMatchObject({
          label,
          source: "Override · Portal off",
          editable: false,
        });
      }
    }
  });
  it("preserves readable policies when a specific permission is missing or malformed", () => {
    const columns = readMatrixColumns({
      accounts: [account],
      protocols: { openvpn: { error: "Forbidden" }, socks5: base, mtproxy: { enabled: false } },
    });
    expect(columns.openvpn.error).toBe("Forbidden");
    expect(columns.mtproxy.error).toBe("Policy unavailable.");
    expect(columns.socks5.view?.canEdit).toBe(true);
    expect(matrixRows(columns)[0]?.cells.openvpn.state).toBe("unknown");
    expect(matrixRows(columns)[0]?.cells.socks5.state).toBe("allowed");
  });
  it("marks retained data stale and prevents cached write capability from escaping", () => {
    const data = { accounts: [account], protocols: { whatsapp: base } };
    const stale = readMatrixColumns(data, "Offline");
    expect(stale.whatsapp.view?.accounts).toEqual([account]);
    expect(stale.whatsapp.view?.canEdit).toBe(false);
    expect(matrixRows(stale)[0]?.cells.whatsapp.state).toBe("stale");
    expect(matrixRows(readMatrixColumns(undefined, "Forbidden"))).toEqual([]);
  });
  it("applies explicit personal rules even when the router has not adopted all accounts", () => {
    const columns = readMatrixColumns({
      accounts: [account],
      protocols: {
        socks5: {
          ...base,
          adopted: false,
          defaultAllow: false,
          overrides: [{ username: "current", rule: "allow" }],
        },
      },
    });
    expect(matrixRows(columns)[0]?.cells.socks5).toMatchObject({
      state: "allowed",
      source: "Override",
    });
  });
});
