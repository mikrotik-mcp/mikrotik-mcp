import type { ReactNode } from "react";
import { HelpCircle } from "lucide-react";
import { mapAtlasPages } from "../../routing/atlas-pages";
import { rootView } from "../../routing/navigation";
import type { ViewId, RootViewId } from "../../routing/navigation";
/**
 * Per-page help content. Every page exposes a collapsible "About this page"
 * guide (toggled from the header) explaining what it does plus a few concrete
 * tips — so a newcomer is never lost. Kept terse and action-oriented.
 */
const HELP: Record<RootViewId, { what: string; tips: string[] }> = {
  "site-activity": {
    what: "Shows destinations observed through Traffic Flow, client DNS responses and Web Proxy, stored locally for 30 days.",
    tips: [
      "A DNS name appears only when the same client resolved that destination recently.",
      "IP-only rows do not prove which site was opened; shared hosting and encrypted DNS limit visibility.",
      "Router traffic export and DNS mirroring must be configured before new visits appear.",
    ],
  },
  "ip-intelligence": {
    what: "Compare complete public IP metadata from local City and ASN databases, without router I/O.",
    tips: [
      "Submitted addresses are looked up on the MCP host using the local City and ASN files.",
      "Search every returned field, compare the sources or export the full JSON report.",
      "Results are cached for five minutes; partial failures for thirty seconds. Provider claims are not identity or routing evidence.",
    ],
  },
  ...mapAtlasPages((page) => ({ what: page.sub, tips: [page.tip] })),
  atlas: {
    what: "Explore a local RouterOS reference, compare releases and read across your fleet.",
    tips: [
      "Use a local Rosetta database for manuals, video transcripts and hardware tests.",
      "Upgrade checks only inspect the latest stored snapshot.",
      "Fleet reads apply access checks separately for each router.",
    ],
  },
  "recovery-lab": {
    what: "Prepare a portable snapshot subset and rehearse it on a separately configured isolated CHR runner.",
    tips: [
      "Preparation stays local; explicit confirmation is required before transmitting a subset to the runner.",
      "Unsupported scopes, secrets, scripts, Wi-Fi/ASIC behavior and binary backups are not rehearsed.",
      "Unknown submission outcomes require polling the same run, not resubmission. Cleanup must be confirmed.",
    ],
  },
  "learning-lab": {
    what: "Interactive lessons on a synthetic network. No router commands are sent.",
    tips: [
      "Choose a workspace learner and version track. Only checked steps advance saved progress.",
      "Try a worked example or trace a packet before answering. The tutor uses reference material unless you select a local model.",
    ],
  },
  "network-lab": {
    what: "Network evidence and what-if analysis.",
    tips: [
      "Use saved evidence or load a JSON input. Examples are synthetic.",
      "Report exports stay local. Review identifying labels before sharing.",
    ],
  },
  bandwidth: {
    what: "Save bounded router-to-router bandwidth tests and compare source TX/RX history.",
    tips: [
      "New tests default to disabled. Running or scheduling traffic requires explicit acknowledgement.",
      "Expected source interface and IPv4 describe a route, not a binding. Policy routing and firewalls may affect the path.",
      "History polling reads local storage; live addresses and readiness load only on request. Runtime credentials are used; server and firewall settings stay unchanged.",
    ],
  },
  "automation-studio": {
    what: "Rehearse network changes before deployment.",
    tips: [
      "Use complete sanitized exports.",
      "Unknown means the model cannot establish the result.",
    ],
  },
  "flight-recorder": {
    what: "Keep bounded local evidence before an incident, then freeze a pre/post-event window.",
    tips: [
      "Enable collection explicitly; it is disabled by default and never changes router configuration.",
      "Management failures, interface transitions and CPU pressure can freeze evidence automatically.",
      "Log metadata is SSH-polled; short events and logs may be missed. Correlation is not causation.",
    ],
  },
  "service-routing": {
    what: "Inspect actual IPv4/IPv6 routes and ordered policy rules; manage MCP service policies separately.",
    tips: [
      "Draft, check exits, preview and confirm. A draft never changes a router.",
      "Router configuration includes existing dynamic, disabled and inactive entries. Inspect a row for its full match conditions.",
      "VRF HTTPS probes are router-originated; ordinary routing tables remain unknown.",
      "Automatic failover requires fresh evidence and a time-limited authorization.",
    ],
  },
  "client-checks": {
    what: "Measure HTTP transfer performance from an affected device to this MCP host.",
    tips: [
      "Create a short-lived QR invitation using this server's reachable LAN/VPN or HTTPS address.",
      "A local server measures LAN access, not internet speed. Start is explicit and limited to 20 MiB per run.",
      "Run on Wi-Fi and VPN yourself, then select two saved measurements. Partial measurements are not zero.",
      "Tokens grant probe access only; revoke a link from the session history.",
    ],
  },
  "router-migration": {
    what: "Prepare an additive, inactive replacement configuration with explicit physical port mapping.",
    tips: [
      "Choose the replacement as workspace router, then inspect both devices.",
      "Protect a dedicated management port; collisions and unsupported fields block staging.",
      "Rehearsal writes under Safe Mode and rolls back. Stage commits disabled networking objects; neither activates your replacement LAN.",
      "Review manual sections, move production links, then activate and validate with a local console available. Never activate duplicate DHCP/IPs alongside the old router.",
    ],
  },
  "support-bundles": {
    what: "Build a minimised support report from saved evidence without uploading data.",
    tips: [
      "Select up to seven days and optional investigations.",
      "Raw payloads, config values and logs are excluded before saving. Network identifiers use consistent aliases.",
      "Review the exact export before downloading script-free HTML or JSON.",
      "Removing a report does not erase the original evidence or copies you already exported.",
    ],
  },
  prompts: {
    what: "Browse the server's workflow templates and prepare a complete request for your AI assistant.",
    tips: [
      "Required inputs must be filled before copying.",
      "Preview and copy your request, then paste it into a client connected to MikroTik MCP.",
      "Nothing is sent to an AI or executed on a router by opening this page.",
      "Drafts stay in this page and are cleared when you switch workflows or leave.",
    ],
  },
  interfaces: {
    what: "All interfaces on a selected router, with live receive/transmit charts, packet rates and cumulative counters.",
    tips: [
      "Choose a router, then select any interface card to inspect it.",
      "RX enters an interface and TX leaves it; this is not always the client's download/upload direction.",
      "Rates need two samples. Missing readings and counter resets are not zero traffic.",
      "Monitoring is read-only, shared across viewers and paused when this page is hidden.",
    ],
  },
  "home-internet": {
    what: "Simple connection checks, local household names and approved temporary IPv4 policies with router-side expiry.",
    tips: [
      "Discover devices establishes a baseline; later scans flag new MACs.",
      "Ping results do not measure download speed or client application delivery.",
      "Changes require a reserved DHCP IP, safe prerequisites, an explicit preview and confirmation.",
    ],
  },
  overview: {
    what: "A live pulse of all MCP tool activity: total calls, error rate, p50/p95 latency, the busiest tools, and a risk breakdown — over a time window you choose.",
    tips: [
      "Change the time window (top-right) to zoom from the last 5 minutes out to 24 hours.",
      "The risk donut splits calls by annotation: read · write · destructive · dangerous.",
      "A rising error line usually points at one device or one tool — jump to Live Feed to see which.",
    ],
  },
  devices: {
    what: "Every router MCP manages: whether it answered its last check, how MCP reaches it, and the CPU, memory and disk it reported.",
    tips: [
      "Add device or Manage routers to edit connections, copy routers, set the default, turn tool access on or off, test, or reorder. Changes stay a draft until you save.",
      "Preview the diff before you save. Keep the change before the revert timer runs out, or revert it.",
      "The path diagram shows how MCP reaches each router: direct, through a jump host, or over MAC-Telnet.",
      "Health checks run on a timer; MAC-Telnet routers are checked less often.",
      "The SSH pool lists the sessions MCP keeps open. An open session means MCP can reach the router, not that the router is healthy.",
    ],
  },
  clients: {
    what: "The LAN devices connected to a router — merged from its DHCP leases and ARP table — with live Download/Upload charts, and one-click controls to block/allow a device, pin (reserve) its IP, change that IP, or relabel it.",
    tips: [
      "Pick the router (top-right) to inspect its connected devices; filter by IP, MAC or name.",
      "Click a device to open its live ↓/↑ traffic chart — needs a simple queue targeting its IP.",
      "Block/allow is enforced by MAC, so it survives the device changing IP; “Pin IP” makes its lease static.",
    ],
  },
  investigations: {
    what: "Saved client/service investigations with explicitly scoped router evidence and unperformed next experiments.",
    tips: [
      "Opening history never queries routers.",
      "A successful router ping does not prove the client application works.",
      "Unknown evidence is never treated as a healthy zero.",
    ],
  },
  "service-contracts": {
    what: "Immutable service contracts with explicit MCP-host DNS/TCP/TLS/HTTPS checks and optional fresh-export packet simulation.",
    tips: [
      "Only administrator-approved endpoints can be probed.",
      "PASS proves checks from this host, not a branch client's experience.",
      "Unknown evidence cannot pass a service gate.",
    ],
  },
  "round-trip": {
    what: "Offline static IPv4 transit modelling across explicit forward and reverse router paths.",
    tips: [
      "Use exact, recent snapshot IDs for all routers.",
      "NAT and unsupported paths stop with UNKNOWN.",
      "MODELLED does not prove live delivery or endpoint health.",
    ],
  },
  aaa: {
    what: "Manage the router's RADIUS client and User Manager: users, profiles, limitations, NAS clients, assignments and settings, plus aggregate and per-user accounting statistics.",
    tips: [
      "Pick the router (top-right), then open Reports & insights or the management tabs.",
      "Reports are read-only. Management tabs support the relevant add, edit, enable/disable and remove actions; secrets are write-only and shown redacted.",
      "Reports & insights shows traffic totals, daily and cumulative charts, connection statistics and a calendar for all users or one user. Individual session lists are not displayed or exported.",
      "If a device lacks the user-manager package, the User Manager tabs explain how to install it; RADIUS-client tabs still work.",
    ],
  },
  "whatsapp-proxy": {
    what: "Check the WhatsApp chat and media relays and share mobile connection settings.",
    tips: [
      "Each channel has its own public TCP port and upstream health check. Test a chat and a media download in WhatsApp on a separate network.",
      "Enable the account in RADIUS protocol access. Sign in on the phone to open a temporary lease for its public IP, then connect WhatsApp. Usage is measured by channel.",
    ],
  },
  "portal-atlas": {
    what: "Manage the selected router's account portal and compare traffic across its five protocols.",
    tips: [
      "Choose a reporting window to compare recorded upload and download.",
      "Open a protocol to manage its account policies, connection limits and issued resources.",
      "Copy the setup prompt when provisioning another installation.",
    ],
  },
  mtproxy: {
    what: "Track Telegram MTProxy traffic and connection activity for this router and individual users.",
    tips: [
      "Select a time window or user to inspect recorded usage. Relay status shows when User Manager was last checked.",
      "Open RADIUS protocol access to issue, rotate or revoke personal Telegram links.",
    ],
  },
  socks5: {
    what: "Track SOCKS5 usage and manage the listener, container and destination routing on the selected router.",
    tips: [
      "Select a time window or user to inspect recorded traffic and connections. Open RADIUS protocol access to change who may connect.",
      "Choose SOCKS5 in Telegram and enter the listener address, port and User Manager credentials. Plain SOCKS5 sends those credentials in clear text.",
    ],
  },
  "http-proxy": {
    what: "RouterOS HTTP proxy settings, destination access rules and recorded traffic.",
    tips: [
      "Choose a router and a time window. Rates and usage come from proxy counters sampled by the dashboard.",
    ],
  },
  "wireguard-users": {
    what: "The WireGuard remote-access users of the selected router: add one, hand over its profile, see who has access and until when.",
    tips: [
      "A new user gets the lowest free address in the interface's subnet. The profile is shown once, as a QR code and a file, and is not kept.",
      "An end date alone does not stop a connection. Disable expired users here, or run expire_wireguard_users on a schedule.",
      "Revoke removes the peer at once. Only users added here or with onboard_wireguard_user are listed.",
    ],
  },
  openvpn: {
    what: "Incoming OpenVPN connections on the selected router, read from active PPP sessions.",
    tips: [
      "Reads refresh every five seconds while visible; stale data is marked and times freeze.",
      "Disconnect affects one session, not every connection with the same username. The account remains enabled and the client may reconnect.",
      "Confirm the user, router and addresses before disconnecting. Ending your management tunnel may interrupt your own access.",
    ],
  },
  topology: {
    what: "A Layer-2 map of neighbours each router discovers via MNDP / CDP / LLDP — the physical adjacency of your network, drawn live.",
    tips: [
      "Solid nodes are configured devices; faint nodes are discovered-but-unmanaged neighbours.",
      "Use “Add to Devices →” on an unmanaged neighbour to pre-fill a new router in Devices. Review and save the draft to apply.",
      "Drag to pan; the layout settles automatically as new neighbours arrive.",
    ],
  },
  fabric: {
    what: "Port-level Layer-2 occupancy: which hosts sit behind each bridge port, named from DHCP leases, ARP, the neighbour cache and the hardware vendor prefix.",
    tips: [
      "Unlike Topology (MNDP/LLDP only), this sees every host that has passed a frame — printers, IoT, laptops.",
      "Ports are classified by occupancy: one host is access, many is an uplink or a downstream switch.",
      "Search by MAC, IP or hostname to answer “which port is this plugged into?”.",
    ],
  },
  vulns: {
    what: "Published RouterOS advisories matched against the version this device runs, then ranked by whether the affected service is actually enabled and reachable.",
    tips: [
      "“Reachable” means the vulnerable service is on with no source-address restriction — patch those first.",
      "Mitigated findings are hidden by default: the version matches, but the affected service is off.",
      "A clean result only means nothing in the bundled dataset matched — check the vendor feed for newer advisories.",
    ],
  },
  access: {
    what: "The caller boundary enforced on this session — the risk ceiling, device allow/deny lists and tool globs — plus every call that was blocked by it.",
    tips: [
      "Enable it with `access.enabled` in the server config; `readOnly` is the blunter, all-or-nothing alternative.",
      "A session can restrict itself further with the narrow_access_scope tool — that operation is one-way.",
      "Denials record the exact rule that blocked the call, so a scope that is too tight is obvious rather than mysterious.",
    ],
  },
  packets: {
    what: "Live packet capture streamed from a router over TZSP — decode headers in real time without leaving the dashboard.",
    tips: [
      "Pick a device and start the capture; packets decode as they arrive.",
      "Stop the capture when done — it frees the router-side sniffer.",
      "Great for debugging a protocol issue alongside the Live Feed of tool calls.",
    ],
  },
  snapshots: {
    what: "Point-in-time captures of a device’s full configuration (/export), stored locally so you can diff any two and see exactly what changed.",
    tips: [
      "Capture a snapshot before a risky change, then diff after to audit the delta.",
      "The diff shows added and removed lines separately.",
      "Snapshots are device config exports — for the dashboard’s OWN config history see the Config page.",
    ],
  },
  terminal: {
    what: "RouterOS consoles in dockable panes. Every command is saved to the history and to the audit feed.",
    tips: [
      "Drag a pane tab to split, stack or float it. Open several panes for one router.",
      "Tab completes from the router. The router also checks the syntax before you press Enter.",
      "Broadcast runs one command in every open pane. Destructive commands ask first.",
      "Auto-retry never repeats a change that may already have run.",
    ],
  },
  scripts: {
    what: "Manage the selected router’s scripts, running jobs and global environment.",
    tips: [
      "Save changes before running a script.",
      "Jobs lists active executions. Stop a job to end that execution.",
    ],
  },
  "routeros-inventory": {
    what: "Browse RouterOS tables and settings by menu.",
    tips: [
      "Choose a router and read a snapshot. Filtering searches the current page.",
      "Open a row to inspect fields and copy its internal ID.",
    ],
  },
  "routeros-operations": {
    what: "Find and run a scoped RouterOS operation.",
    tips: [
      "Search by tool name or module and select the target router.",
      "Check the returned call ID in the activity feed when recording is enabled.",
    ],
  },
  "address-lists": {
    what: "Manage firewall address lists on each router.",
    tips: [
      "Match an IP against addresses, prefixes and ranges.",
      "Select list names to copy their static entries to another router.",
    ],
  },
  logs: {
    what: "Search recent RouterOS messages across the routers you select.",
    tips: [
      "WebSocket streams new messages after the latest 200 per router. The page keeps 1,000 per source.",
      "Times use your browser’s zone and the router’s current UTC offset. Check the original time in message details.",
      "Pause to inspect a busy list. Changing pages clears the buffer and stars.",
    ],
  },
  files: {
    what: "The files of your routers, side by side. Files travel over SFTP; every operation reaches the audit feed.",
    tips: [
      "Drop files from your computer on a pane to upload them. Double-click a file to download it.",
      "Drag files from one router's pane to another to copy them. The server relays the copy.",
      "Search runs on every open router at once: file names, or the text inside small text files.",
      "A stopped or failed upload removes the partial file from the router.",
    ],
  },
  drift: {
    what: "Detect when router configs drift from their golden baseline — with change attribution and one-click reconciliation.",
    tips: [
      "Set a baseline via MCP tools (config_set_baseline) or the Baseline Manager below.",
      "Click a device card to run a live drift check against its golden config.",
      "Promote accepted changes as the new baseline, or reconcile to roll back.",
    ],
  },
  flows: {
    what: "Continuous traffic analytics from NetFlow/IPFIX the router exports here — who is using the bandwidth, talking to what, on which application. Flow metadata only; no packet payload is carried or stored.",
    tips: [
      "Empty page? Read the collector strip first — 'templates pending' means v9/IPFIX data arrived before the layout that decodes it, and resolves on the next refresh.",
      "Set it up with the setup-traffic-flow prompt: start the collector, then point the router at this host.",
      "Flows are cheap and aggregate; use Packets (TZSP) when you need to see inside a specific conversation.",
    ],
  },
  attacks: {
    what: "Watches every device's log for brute force, credential spraying, a login that SUCCEEDED after failures, port scans and unexplained config changes, and correlates them into incidents with evidence.",
    tips: [
      "Detect-only is the default — the banner says whether anything would actually be blocked.",
      "Evidence is one click away on every incident: an incident that cannot show its work should not be acted on.",
      '"Detectors that could not run" matters most — a quiet result from a detector with no input is not a safe network.',
    ],
  },
  policies: {
    what: "Policy-as-code: your organisation's own compliance rules, written as YAML and evaluated against a config snapshot. Read-only — it never changes a device.",
    tips: [
      "A rule matching nothing is NOT-APPLICABLE, never a pass — that is what keeps the score honest.",
      '"Must not be yes" is none_of + equals; not_equals also requires the field to be present.',
      "Export as SARIF to lint a router's config in a pull request like source code.",
    ],
  },
  explain: {
    what: "Turns a router's configuration into the architecture document that should have been in the wiki: what the box is for, topology, addressing, firewall, and what is exposed to the internet.",
    tips: [
      "Exposure is shown first because it is the part people actually read.",
      '"What this document does not cover" lists the menus it did not analyse — that is where the surprises live.',
      "Compare mode explains the CONSEQUENCE of a change; Snapshots shows which lines moved.",
    ],
  },
  simulator: {
    what: 'Trace a hypothetical packet through NAT, routing and firewall against the config — offline, read-only. Answers "would this get through, and which rule decides?" before anything is changed.',
    tips: [
      "UNKNOWN is not a pass: the model met something it does not implement and declined to guess.",
      "Connection state is declared, not inferred — say `established` if that is what you mean.",
      "Reachability needs no packet: it shows which rules can never match.",
    ],
  },
  schedules: {
    what: "Runs the auditors on a cron with nobody in the loop, keeps every result, and reports only what CHANGED since the previous run — new, worsened, resolved.",
    tips: [
      "Unchanged findings are silent by design; an audit that reports 40 findings nightly gets muted.",
      "The first run is only a baseline — the useful output arrives on the second.",
      "Empty heat-calendar cells mean no run that day, which is not the same as a clean one.",
    ],
  },
  txn: {
    what: "Coordinate one change across several routers: each participant stages it in Safe Mode, the assertions run while nothing is committed, then every device commits — or none does.",
    tips: [
      "Each cell shows the status of one step on one router.",
      "PARTIAL is the case to act on: some devices committed, and the report names the snapshot to restore each from.",
      "Start one with begin_transaction; abort a live one from its detail panel.",
    ],
  },
  plan: {
    what: "Dry-run the exact RouterOS commands a change would run before it touches a device — a change plan you can review and trust.",
    tips: [
      "Paste or build intended commands to see them validated and ordered.",
      "Nothing is sent to the device from here — it’s a preview.",
      "Pair with Safe Mode (auto-revert) when you do apply for real.",
    ],
  },
  s3: {
    what: "Browse, download, and delete backup objects in your configured S3-compatible bucket — your off-box archive of device backups and exports.",
    tips: [
      "Filter by key prefix to find a device’s backups quickly.",
      "Download fetches the object through a presigned URL; delete is permanent.",
      "For host-side .rsc backups instead, use the Backups page.",
    ],
  },
  backups: {
    what: "A local config vault on the MCP server: capture a device’s /export as a timestamped .rsc file, then download, upload, rename, restore (via Safe Mode), or delete it.",
    tips: [
      "Restore offers a dry-run (applies then rolls back) before you commit for real.",
      "Edit the vault path inline in the header — it’s saved to your config.",
      "Filenames are stamped in the device’s local 24-hour clock.",
    ],
  },
  modules: {
    what: "Every tool module in the catalog with a live on/off switch. Toggling one writes your config file's `tools` block (disabledModules / enabledModules) and applies it immediately, so you can curate exactly which scopes the MCP server exposes.",
    tips: [
      "MCP clients search-rank tools and degrade past ~100; trim the surface below ~150–200 tools so every remaining tool is reliably findable.",
      "Disable adds the module to tools.disabledModules; enable removes it (or adds it to an active allow-list) — your config file is updated live on each toggle.",
      "Changes need an MCP client reconnect (or a server restart) to actually shrink/grow the visible tool list.",
    ],
  },
  config: {
    what: "View the effective configuration, edit it safely with schema-aware validation and auto-rollback, browse a full field guide, and travel through config version history.",
    tips: [
      "Every successful apply is auto-saved to the version timeline — restore any point in time.",
      "Save a named checkpoint before a big change for an easy, labelled rollback.",
      "The Field Guide documents every config option, its type, and default — straight from the schema.",
    ],
  },
  memory: {
    what: "Local network knowledge with sources, confidence, expiry and revision history. Full-text recall supplies relevant context, not authority to change a router.",
    tips: [
      "Create an entity, then add facts, constraints, lessons, preferences or procedures. Link entities to include related knowledge in recall.",
      "Use Recall to compare rankings, see why memories were selected and preview the exact model context. Expired and archived memories are excluded.",
      "Review unverified or stale records before relying on them. Editing content or source resets verification; archiving preserves history.",
      "Changing the database path switches knowledge bases; it does not move existing data. Never store credentials here.",
    ],
  },
  feedback: {
    what: "Deduplicated LLM tool feedback & telemetry loop: whenever an AI session hits a missing tool, a missing parameter, a broken command builder, or a confusing schema, it files structured feedback here via `submit_feedback`.",
    tips: [
      "Repeat reports for the same operation and error skeleton automatically increment `×N` occurrences instead of creating duplicate issues.",
      "Write a Known Workaround or Operator Resolution Note in the drawer — future LLM sessions that hit the same issue receive your guidance immediately.",
      "Use 'Copy Fix Prompt for AI' in the drawer to hand a structured bug report straight to a coding agent.",
    ],
  },
  alerts: {
    what: "Rules that watch this server and reach out when something changes — an error spike, a device going dark, a destructive call on a named router — delivered to Slack, Discord, ntfy, a webhook, or the MCP client itself.",
    tips: [
      "Firing alerts are pinned to the top with a Mute action — that is the only thing that matters when you open this page under pressure.",
      "`for` stops a two-second blip paging anyone; `cooldown` bounds re-fires. A link bouncing ten times inside the cooldown produces exactly one alert and one resolve.",
      "Test a channel before relying on it — a silently broken webhook is worse than none.",
      "Webhook URLs are never shown in full: the path is the credential, so only scheme and host are displayed.",
    ],
  },
  releases: {
    what: "Every published version of the server on a timeline, with its release notes. Upgrade to the latest, or install any specific version to upgrade or downgrade.",
    tips: [
      "The current badge marks the version you’re running. The latest badge marks the newest release.",
      "Install runs `bun i -g @usex/mikrotik-mcp@<version>` on the server, then it self-restarts onto that version (the connection drops briefly).",
      "Click a version to expand its release notes; the latest is expanded by default.",
    ],
  },
  capsman: {
    what: "The CAPsMAN Wi-Fi fabric for this controller: managed APs grouped by floor with per-radio health (client load, CPU, co-channel conflicts), weak-signal clients with the recommended neighbor AP to steer toward, and a roaming (802.11r FT) + HA redundancy audit.",
    tips: [
      "A 'co-ch' badge means an adjacent radio shares this channel. Look for →N to see the proposed channel.",
      "Floors come from the AP identity/comment tag (e.g. AP-F3-E); unfloored APs are grouped by inferred signal adjacency.",
      "Steering, the channel plan, auto-balance, FT and HA each ask you to confirm, then change the router right away.",
    ],
  },
  sessions: {
    what: "One session follows a user request across routers and reconnects.",
    tips: [
      "Use task_session in your MCP client to start or resume work.",
      "Inactive tasks close after five minutes. Copy the resume instruction to continue in your client.",
      "Reports reflect retained events. Command text follows capture and redaction settings.",
    ],
  },
  feed: {
    what: "Every tool call as it happens — tool, device, risk, duration, and success/error — with full request/response detail on click.",
    tips: [
      "Filter by status to isolate failures, or by tool/device to follow one thread.",
      "Click any row to open the full (secret-redacted) request and response.",
      "Pause the stream when you want to inspect without rows shifting under you.",
    ],
  },
};

/** Collapsible "About this page" guide shown under each page header. */

export function HelpPanel({ view }: { view: ViewId }): ReactNode {
  const h = HELP[rootView(view)];
  return (
    <div
      className="bg-card reveal flex gap-3 rounded-lg border p-4"
      role="region"
      aria-label="Page help"
    >
      <HelpCircle className="text-brand mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-sm">{h.what}</p>
        <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
          {h.tips.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
