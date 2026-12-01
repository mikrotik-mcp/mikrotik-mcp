import { isIP } from "node:net";

// Only exact client addresses identify a peer. A routed subnet or default route
// on a site-to-site peer is not evidence that every host belongs to that peer.
const vpnOwners = `:local owners [:toarray ""];
  :foreach p in=[/interface wireguard peers print as-value proplist=name,allowed-address where disabled=no] do={
    :foreach prefix in=[:toarray ($p->"allowed-address")] do={
      :local slash [:find $prefix "/"];
      :if (([:typeof $slash]="num") && ([:pick $prefix ($slash+1) [:len $prefix]]="32")) do={
        :set ($owners->[:pick $prefix 0 $slash]) {"kind"="wireguard";"owner"=($p->"name")}
      }
    }
  };
  :foreach p in=[/ppp active print as-value proplist=name,address where service=ovpn] do={
    :set ($owners->[:tostr ($p->"address")]) {"kind"="openvpn";"owner"=($p->"name")}
  };
`;
export const vpnIdentityCommand =
  `{ ${vpnOwners} :local rows [:toarray ""]; :foreach client,peer in=$owners do={ :set ($peer->"client") $client; :set ($rows->[:len $rows]) $peer }; :put [:serialize to=json options=json.no-string-conversion value=$rows] }`.replace(
    /\s*\n\s*/g,
    " ",
  );

export const vpnSiteSampleCommand = `{ ${vpnOwners} :local rows [:toarray ""];
  :if ([:len $owners]>0) do={
    :foreach c in=[/ip firewall connection print as-value proplist=src-address,dst-address where dst-port=443 or dst-port=80] do={
      :local client [:tostr ($c->"src-address")];
      :local peer ($owners->$client);
      :if ([:typeof $peer]="array") do={
        :set ($rows->[:len $rows]) {"client"=$client;"destination"=[:tostr ($c->"dst-address")];"kind"=($peer->"kind");"owner"=($peer->"owner")};
        :if ([:len $rows]>=512) do={ :break }
      }
    }
  };
  :put [:serialize to=json options=json.no-string-conversion value=$rows]
}`.replace(/\s*\n\s*/g, " ");

export function parseVpnSiteSample(output: string) {
  const rows: unknown = JSON.parse(output.trim());
  if (!Array.isArray(rows) || rows.length > 512) throw new Error("Invalid VPN connection sample");
  return rows.flatMap((row: Record<string, unknown>) => {
    if (
      !row ||
      typeof row.client !== "string" ||
      !isIP(row.client) ||
      typeof row.destination !== "string" ||
      !isIP(row.destination) ||
      (row.kind !== "openvpn" && row.kind !== "wireguard")
    )
      return [];
    return [
      {
        client: row.client,
        destination: row.destination,
        kind: row.kind,
        owner: typeof row.owner === "string" && row.owner ? row.owner : row.client,
      },
    ];
  });
}
