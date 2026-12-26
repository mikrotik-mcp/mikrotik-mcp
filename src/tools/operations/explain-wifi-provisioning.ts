import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, table, flag, parts, report } from "./read";

const input = z.object({ radio_mac: z.mac(), cap: label.optional(), ssid: label.optional() });
export const explainWifiProvisioning = defineTool({
  name: "explain_wifi_provisioning",
  title: "Explain WiFi provisioning",
  description:
    "Read ordered v7 WiFi provisioning candidates for a radio on the selected manager. Compare the observed configuration, channel, SSID and datapath to candidate profiles. Additional match conditions remain unresolved. Never requests a passphrase.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const [rules, radios, profiles] = await Promise.all([
      table(
        ctx,
        "/interface wifi provisioning",
        "radio-mac,action,master-configuration,slave-configurations,identity-regexp,supported-bands,address-ranges,common-name-regexp,disabled",
      ),
      table(
        ctx,
        "/interface wifi",
        "radio-mac,name,configuration,configuration.ssid,channel,datapath,datapath.vlan-id",
        { "radio-mac": a.radio_mac },
      ),
      table(ctx, "/interface wifi configuration", "name,ssid,channel,datapath,datapath.vlan-id"),
    ]);
    const candidates = rules
      ?.filter(
        (r) =>
          !flag(r.disabled) &&
          (!r["radio-mac"] ||
            ["00:00:00:00:00:00", a.radio_mac.toLowerCase()].includes(
              r["radio-mac"].toLowerCase(),
            )),
      )
      .map((r) => {
        const names = [r["master-configuration"], ...parts(r["slave-configurations"])];
        return {
          id: r[".id"],
          action: r.action,
          profiles: profiles?.filter(
            (p) => names.includes(p.name) && (!a.ssid || p.ssid === a.ssid),
          ),
          unresolved: [
            "identity-regexp",
            "common-name-regexp",
            "supported-bands",
            "address-ranges",
          ].filter((k) => !!r[k]),
        };
      });
    const applied = radios?.map((r) => {
      const p = profiles?.find((v) => v.name === r.configuration);
      return {
        ...r,
        overrides: p
          ? ["channel", "datapath", "datapath.vlan-id", "ssid"].filter((k) => {
              const v = r[k === "ssid" ? "configuration.ssid" : k];
              return v && p[k] && v !== p[k];
            })
          : null,
      };
    });
    return report(ctx, {
      available: rules !== null && radios !== null && profiles !== null,
      cap_hint: a.cap,
      applied,
      candidates,
      selection: "Candidate order only. Verify unresolved CAP predicates.",
    });
  },
});
