import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { flowTarget, overviewCalls, overviewPeriod } from "./overview-context";
import type {
  FlowTarget,
  OverviewCalls,
  OverviewPeriod,
  OverviewSelection,
} from "./overview-context";
import { TaskSessionsPage } from "../pages/sessions/task-sessions";
import { api } from "../services/api";
import { memoryPages, memoryPage } from "./memory-pages";
import type { RootViewId } from "./navigation";
import { BackupsView } from "../pages/backups/backups";
import { ChangePlanView } from "../pages/plan/change-plan";
import { OverviewView } from "../pages/overview/overview";
import { AaaView } from "../pages/aaa/aaa";
import { PortalAtlasView } from "../pages/portal/portal-atlas";
import { ClientsView } from "../pages/clients/clients";
import { OpenVpnView } from "../pages/openvpn/openvpn";
import { MtProxyView } from "../pages/proxies/mtproxy";
import { WhatsAppProxyView } from "../pages/proxies/whatsapp-proxy";
import { SocksProxyView } from "../pages/proxies/socks-proxy";
import { WebProxyView } from "../pages/proxies/web-proxy";
import { WireguardUsersView } from "../pages/wireguard/wireguard-users";
import { InterfacesView } from "../pages/interfaces/interfaces";
import { PromptsView } from "../pages/prompts/prompts";
import { ClientChecksView } from "../pages/clients/client-checks";
import { RouterMigrationView } from "./router-migration";
import { SupportBundlesView } from "../pages/support-bundles/support-bundles";
import { HomeInternetView } from "../pages/home-internet/home-internet";
import { InvestigationsView } from "../pages/investigations/investigations";
import { ServiceContractsView } from "../pages/service-contracts/service-contracts";
import { ServiceRoutingView } from "../pages/service-routing/service-routing";
import { IpIntelligenceView } from "../pages/ip-intelligence/ip-intelligence";
import { LearningLab } from "../pages/learning-lab";
import { NetworkLab } from "../pages/network-lab";
import { BandwidthView } from "../pages/bandwidth/bandwidth";
import { AutomationStudio } from "../pages/studio/studio";
import { FlightRecorderView } from "../pages/flight-recorder/flight-recorder";
import { Atlas, atlasRoutes } from "../pages/atlas/atlas";
import { RecoveryLabView } from "../pages/recovery-lab/recovery-lab";
import { RoundTripView } from "../pages/round-trip/round-trip";
import { DevicesView } from "../pages/devices/devices-view";
import { DriftView } from "../pages/drift/drift";
import { RouterScripts } from "../pages/scripts/router-scripts";
import { RouterosInventoryView } from "../pages/routeros/routeros-inventory";
import { RouterosOperationsView } from "../pages/routeros/routeros-operations";
import { AddressListsView } from "../pages/address-lists/address-lists";
import { LogsView } from "../pages/logs/logs";
import { FilesView } from "../pages/files/files";
import { TerminalView } from "../pages/terminal/terminal";
import { TransactionsView } from "../pages/transactions/transactions";
import { FlowsView, ScopedFlows } from "../pages/flows/flows";
import { SiteActivityView } from "../pages/site-activity/site-activity";
import { PoliciesView } from "../pages/policies/policies";
import { SimulatorView } from "../pages/simulator/simulator";
import { SchedulesView } from "../pages/schedules/schedules";
import { ExplainView } from "../pages/explain/explain";
import { AttacksView } from "../pages/security/attacks";
import { MemoryView } from "../pages/memory/memory";
import { FeedbackView } from "../pages/feedback/feedback";
import { AlertsView } from "../pages/alerts/alerts";
import { ModulesView } from "../pages/modules/modules";
import { ReleasesView } from "../pages/releases/releases";
import { CapsmanView } from "../pages/capsman/capsman";
import { PacketCapture } from "../pages/packets/packet-capture";
import { S3Manage } from "../pages/s3/s3";
import { SnapshotsView } from "../pages/snapshots/snapshots";
import { TopologyView } from "../pages/topology/topology";
import { AdvisoryView, FabricView } from "../pages/security/posture";
import { AccessView } from "../pages/access/access-view";
import type { DevicesPayload } from "../types";
import { ConfigRoute } from "../pages/config/config-page";
import { FeedRoute } from "../pages/feed/feed-page";
import { useDashboard } from "../hooks/use-dashboard";
import { download } from "../lib/download";
import type { ComponentType } from "react";

declare module "@tanstack/history" {
  interface HistoryState {
    selectedRouter?: string;
    overview?: OverviewSelection;
    overviewCalls?: OverviewCalls;
    flowTarget?: FlowTarget;
    flowPeriod?: OverviewPeriod;
  }
}

function OverviewRoute() {
  const navigate = useNavigate();
  const { history } = useRouter();
  const selectedId = useLocation({ select: (location) => location.state.overview?.id ?? null });
  const {
    stats,
    windowMs,
    setWindowMs,
    feedStatus,
    feedErrors,
    feed,
    devices,
    openDetail,
    refreshDashboard,
    topology,
  } = useDashboard();
  function showOverview(id: string | null, ms: number, replace: boolean) {
    void navigate({
      to: "/overview",
      state: { overview: { id, windowMs: ms } },
      replace,
      resetScroll: false,
    });
  }
  return (
    <OverviewView
      selectedId={selectedId}
      onSelect={(id) => {
        if (id === selectedId) return;
        if (id === null && history.canGoBack()) history.back();
        else showOverview(id, windowMs, selectedId !== null);
      }}
      stats={stats}
      windowMs={windowMs}
      onWindowChange={(ms) => {
        setWindowMs(ms);
        showOverview(selectedId, ms, true);
      }}
      status={feedStatus}
      errors={feedErrors}
      feed={feed}
      devices={devices?.devices}
      onOpen={(e) => void openDetail(e)}
      onRefresh={() => void refreshDashboard()}
      onShowCalls={(filter) =>
        void navigate({ to: "/feed", state: { overviewCalls: overviewCalls(filter, windowMs) } })
      }
      onShowFlows={(id) =>
        void navigate({
          to: "/flows",
          state: {
            flowTarget: flowTarget(id, topology?.nodes ?? []),
            flowPeriod: overviewPeriod(windowMs),
          },
        })
      }
      onOpenRouter={(selectedRouter) =>
        void navigate({
          to: "/devices",
          state: { selectedRouter },
          viewTransition:
            document.documentElement.dataset.motion !== "minimal" &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        })
      }
    />
  );
}
function FlowsRoute() {
  const navigate = useNavigate();
  const { topology, topologyLoading } = useDashboard();
  const target = useLocation({ select: (location) => location.state.flowTarget });
  const period = useLocation({ select: (location) => location.state.flowPeriod });
  if (!target) return <FlowsView initialWindow={period} />;
  return (
    <ScopedFlows
      target={target}
      nodes={topology?.nodes ?? []}
      loading={topologyLoading}
      period={period ?? "1h"}
      onClear={() => void navigate({ to: "/flows", state: { flowPeriod: period }, replace: true })}
      onPeriodChange={(flowPeriod) =>
        void navigate({
          to: "/flows",
          state: { flowTarget: target, flowPeriod },
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}
function DevicesRoute() {
  const initialRouter = useLocation({ select: (location) => location.state.selectedRouter });
  const {
    seed,
    setSeed,
    setConfig,
    setDevices,
    devices,
    pulses,
    sshPool,
    capabilities,
    toggleDevice,
    testDevice,
    reconnectDevice,
    probeCapabilities,
  } = useDashboard();
  return (
    <DevicesView
      key={seed ? `seed-${seed.name}` : "devices"}
      initialRouter={initialRouter}
      seed={seed}
      onSeedConsumed={() => setSeed(null)}
      onReload={() => {
        void api<Record<string, unknown>>("/api/config")
          .then(setConfig)
          .catch(() => {});
        void api<DevicesPayload>("/api/devices")
          .then(setDevices)
          .catch(() => {});
      }}
      payload={devices}
      pulses={pulses}
      pool={sshPool}
      capabilities={capabilities}
      onToggle={toggleDevice}
      onTest={testDevice}
      onReconnect={reconnectDevice}
      onProbeCapabilities={probeCapabilities}
    />
  );
}
function FeedbackRoute() {
  const { devices } = useDashboard();
  return <FeedbackView devices={devices} />;
}
function PortalAtlasRoute() {
  const { devices } = useDashboard();
  return <PortalAtlasView devices={devices} />;
}
function Socks5Route() {
  const { devices } = useDashboard();
  return <SocksProxyView devices={devices} />;
}
function MtproxyRoute() {
  const { devices } = useDashboard();
  return <MtProxyView devices={devices} />;
}
function WhatsappProxyRoute() {
  const { devices } = useDashboard();
  return <WhatsAppProxyView devices={devices} />;
}
function HttpProxyRoute() {
  const { devices } = useDashboard();
  return <WebProxyView devices={devices} />;
}
function RouterosOperationsRoute() {
  const { feed, openDetail } = useDashboard();
  return <RouterosOperationsView events={feed} onOpen={openDetail} />;
}
function TopologyRoute() {
  const { topology, topologyLoading, setSeed, setView } = useDashboard();
  return (
    <TopologyView
      topo={topology}
      loading={topologyLoading}
      onOnboard={(name, body) => {
        setSeed({ name, body });
        setView("devices");
      }}
    />
  );
}
function MemoryRoute() {
  const { view, setView, setTaskFilter, setFeedWindow, setFilter } = useDashboard();
  return (
    <MemoryView
      tab={memoryPages.find((p) => p.id === view)?.tab ?? "explorer"}
      setTab={(tab) => setView(memoryPage(tab).id)}
      onFailedCalls={(tool) => {
        setTaskFilter("");
        setFeedWindow("all");
        setFilter({ tool, risk: "", device: "", status: "error", q: "" });
        setView("feed");
      }}
    />
  );
}
function SessionsRoute() {
  const { liveMode, openDetail, clearFeedFilters, setPaused, setTaskFilter, setView } =
    useDashboard();
  return (
    <TaskSessionsPage
      liveMode={liveMode}
      onInspect={openDetail}
      onFeed={(id) => {
        clearFeedFilters();
        setPaused(false);
        setTaskFilter(id);
        setView("feed");
      }}
      download={download}
    />
  );
}
export const pages = {
  overview: OverviewRoute,
  devices: DevicesRoute,
  clients: ClientsView,
  aaa: AaaView,
  "portal-atlas": PortalAtlasRoute,
  openvpn: OpenVpnView,
  socks5: Socks5Route,
  mtproxy: MtproxyRoute,
  "whatsapp-proxy": WhatsappProxyRoute,
  "http-proxy": HttpProxyRoute,
  "wireguard-users": WireguardUsersView,
  interfaces: InterfacesView,
  prompts: PromptsView,
  "client-checks": ClientChecksView,
  "router-migration": RouterMigrationView,
  "support-bundles": SupportBundlesView,
  "home-internet": HomeInternetView,
  investigations: InvestigationsView,
  "service-contracts": ServiceContractsView,
  "service-routing": ServiceRoutingView,
  "ip-intelligence": IpIntelligenceView,
  "learning-lab": LearningLab,
  "network-lab": NetworkLab,
  bandwidth: BandwidthView,
  "automation-studio": AutomationStudio,
  "flight-recorder": FlightRecorderView,
  atlas: Atlas,
  ...atlasRoutes,
  "recovery-lab": RecoveryLabView,
  "round-trip": RoundTripView,
  terminal: TerminalView,
  scripts: RouterScripts,
  "routeros-inventory": RouterosInventoryView,
  "routeros-operations": RouterosOperationsRoute,
  "address-lists": AddressListsView,
  files: FilesView,
  logs: LogsView,
  drift: DriftView,
  topology: TopologyRoute,
  packets: PacketCapture,
  snapshots: SnapshotsView,
  fabric: FabricView,
  vulns: AdvisoryView,
  access: AccessView,
  policies: PoliciesView,
  simulator: SimulatorView,
  schedules: SchedulesView,
  explain: ExplainView,
  attacks: AttacksView,
  flows: FlowsRoute,
  "site-activity": SiteActivityView,
  txn: TransactionsView,
  plan: ChangePlanView,
  s3: S3Manage,
  backups: BackupsView,
  modules: ModulesView,
  config: ConfigRoute,
  memory: MemoryRoute,
  sessions: SessionsRoute,
  feedback: FeedbackRoute,
  alerts: AlertsView,
  releases: ReleasesView,
  capsman: CapsmanView,
  feed: FeedRoute,
} satisfies Record<RootViewId, ComponentType>;
