import { AnalysisStudio } from "./analysis-studio";
import { useLocation, Outlet } from "@tanstack/react-router";
import { HelpCircle } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { DashboardSidebar, ShellHeader } from "./dashboard-shell";
import { CommandPalette } from "../components/navigation/command-palette";
import { DashboardMain } from "./dashboard-scroll";
import { OperationsIsland } from "../components/operations/operations-island";
import { DashboardRefresh } from "./dashboard-refresh";
import { rootView, viewGroup } from "../routing/navigation";
import { MonitorPageProvider } from "../components/monitoring-ui";
import { NewFeatureBadge } from "../components/navigation/new-feature-badge";
import { PageBoundary } from "./page-boundary";
import { DetailDrawer } from "../components/detail-drawer";
import { MemoryStartup } from "../pages/memory/memory-engine";
import { WhatsNewModal } from "../components/whats-new/whats-new";
import { ChartTipLayer, TitleTooltips } from "../kit";
import { HelpPanel } from "../components/navigation/help-panel";
import { NavIcon } from "../components/navigation/nav-icon";
import { ReloadServerButton } from "../components/navigation/reload-server";
import { DashboardContext, useDashboardState } from "../hooks/use-dashboard";

export function DashboardLayout() {
  const historyKey = useLocation({ select: ({ state }) => state.__TSR_key ?? state.key });
  const dashboard = useDashboardState();
  const pageKey = rootView(dashboard.view);
  const {
    mobileNavOpen,
    setMobileNavOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    paletteOpen,
    setPaletteOpen,
    isMobile,
    stats,
    meta,
    devices,
    sshPool,
    whatsNew,
    feed,
    paused,
    liveMode,
    lastLiveEvent,
    lastLiveEventAt,
    statsAt,
    poolAt,
    alertsAt,
    selected,
    setSelected,
    rootRef,
    view,
    setView,
    helpOpen,
    toggleHelp,
    refreshDashboard,
    firingCount,
    openDetail,
    toggleNavigation,
    paletteActions,
    cur,
    isMonitoring,
    monitorPage,
  } = dashboard;
  return (
    <div
      className="dashboard-shell text-foreground"
      ref={rootRef}
      data-view={view}
      data-nav-collapsed={sidebarCollapsed}
      data-section={viewGroup(view).id}
    >
      <a
        className="shell-skip-link"
        href="#dashboard-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("dashboard-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <DashboardSidebar
        view={view}
        onNavigate={setView}
        renderIcon={(id) => <NavIcon name={id} />}
        onMobileOpenChange={setMobileNavOpen}
        liveMode={liveMode}
        version={meta?.version}
        transport={meta?.transport}
        eventCount={meta?.total}
        feedCount={feed.length}
        firingCount={firingCount ?? 0}
        releaseAvailable={whatsNew.showIndicator}
        onReleaseNotes={whatsNew.openModal}
        controls={<ReloadServerButton />}
        compactControls={<ReloadServerButton compact />}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed(!sidebarCollapsed)}
        mobileOpen={mobileNavOpen}
        onSearch={() => {
          setMobileNavOpen(false);
          setPaletteOpen(true);
        }}
      />

      <div className="shell-column">
        <ShellHeader
          view={view}
          collapsed={sidebarCollapsed}
          mobileOpen={mobileNavOpen}
          onToggleNavigation={toggleNavigation}
          onSearch={() => setPaletteOpen(true)}
          live={
            <>
              <AnalysisStudio fleet={devices} buffers={dashboard.buffers} events={feed} />
              <OperationsIsland
                compact={isMobile}
                mode={liveMode}
                paused={paused}
                liveEvent={lastLiveEvent}
                liveEventAt={lastLiveEventAt}
                events={feed}
                stats={stats}
                statsAt={statsAt}
                devices={devices}
                pool={sshPool}
                poolAt={poolAt}
                alerts={firingCount}
                alertsAt={alertsAt}
                onNavigate={setView}
                onEvent={(event) => void openDetail(event)}
              />
            </>
          }
        />
        {/* main content */}
        <DashboardMain
          view={pageKey}
          route={view}
          historyKey={historyKey}
          id="dashboard-content"
          tabIndex={-1}
          className="shell-main flex min-w-0 flex-col"
          data-view={view}
        >
          {/* Pages not yet on PageIntro get the same header look from the shell. */}
          {!isMonitoring && (
            <header className="shell-page-header monitor-head">
              <div className="monitor-head-main">
                <p className="monitor-eyebrow">{viewGroup(view).label}</p>
                <div className="shell-page-heading">
                  <h1 className="monitor-title">{cur.label}</h1>
                  <NewFeatureBadge view={view} version={meta?.version} placement="page" />
                </div>
                <p className="monitor-lead">{cur.sub}</p>
              </div>
              <button
                type="button"
                className="monitor-icon-btn"
                aria-label="About this page"
                aria-expanded={helpOpen.has(view)}
                title="About this page"
                onClick={() => toggleHelp(view)}
              >
                <HelpCircle aria-hidden="true" />
              </button>
            </header>
          )}

          {!isMonitoring && helpOpen.has(view) && <HelpPanel view={view} />}
          <PageBoundary key={pageKey}>
            <MonitorPageProvider value={monitorPage}>
              <DashboardRefresh
                enabled={!isMonitoring && ["overview", "devices", "feed"].includes(view)}
                disabled={view === "feed" && paused}
                onRefresh={refreshDashboard}
              >
                <DashboardContext.Provider value={dashboard}>
                  <Outlet />
                </DashboardContext.Provider>
              </DashboardRefresh>
            </MonitorPageProvider>
          </PageBoundary>
        </DashboardMain>
      </div>

      <CommandPalette
        devices={devices?.devices}
        stats={stats}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={setView}
        renderIcon={(id) => <NavIcon name={id} />}
        actions={paletteActions}
      />
      <MemoryStartup
        blocked={!!whatsNew.target || !!selected || paletteOpen}
        onModels={() => {
          setView("memory/models");
        }}
      />
      {whatsNew.target && (
        <WhatsNewModal
          key={JSON.stringify([whatsNew.target.installed, whatsNew.target.available?.version])}
          target={whatsNew.target}
          onDismiss={whatsNew.dismissRelease}
        />
      )}
      {selected && <DetailDrawer event={selected} onClose={() => setSelected(null)} />}
      <Toaster />
      <TitleTooltips />
      <ChartTipLayer />
    </div>
  );
}
