const metrics = [0, 1, 2, 3];
const columns = ["check", "time", "device", "tool", "risk", "result", "duration", "more"];

/** Use the live report and journal grids so their breakpoints also apply before the first call arrives. */
export function FeedPreview() {
  return (
    <div aria-hidden="true" className="feed-preview grid min-w-0 gap-[18px] max-sm:gap-[14px]">
      <div className="fr-wrap">
        <div className="fr-main">
          <div className="fr-heading">
            <span skullet-block="" className="h-4 w-28" />
            <span skullet-block="" className="h-8 w-32 rounded-lg" />
          </div>
          <div className="fr-data">
            <div className="fr-dial rounded-full" skullet-block="" />
            <div className="fr-readings">
              <dl>
                {metrics.map((i) => (
                  <div key={i}>
                    <dt skullet-block="" className="h-3 w-2/3" />
                    <dd skullet-block="" className="h-[1.2em] w-1/2" />
                  </div>
                ))}
              </dl>
              <div className="fr-spectrum">
                <div skullet-block="" className="h-3 w-3/5" />
                <div className="fr-signal items-end gap-[2%]">
                  {[32, 54, 28, 72, 39, 57, 91, 62, 33, 45, 70, 38, 55, 24].map((height) => (
                    <span
                      key={height}
                      skullet-block=""
                      className="min-w-0 flex-1 overflow-hidden rounded-sm"
                      style={{ height: `${height}%` }}
                    />
                  ))}
                </div>
                <div skullet-block="" className="h-3 w-1/4" />
              </div>
            </div>
          </div>
        </div>
        <div className="fr-breakdown">
          <div className="fr-heading">
            <span skullet-block="" className="h-4 w-28" />
            <span skullet-block="" className="h-7 w-20" />
          </div>
          <span skullet-block="" className="h-8 w-52 max-w-full" />
          <div className="fr-ranks">
            {[92, 72, 56, 38].map((width) => (
              <div key={width} className="grid gap-2 py-1">
                <span skullet-block="" className="h-3 w-3/4" />
                <span skullet-block="" className="h-1" style={{ width: `${width}%` }} />
              </div>
            ))}
          </div>
        </div>
        <div className="fr-bookmarks">
          {["latest", "failed", "slowest"].map((item) => (
            <div key={item} className="feed-preview-mark">
              <span skullet-block="" className="size-9 rounded-xl" />
              <div className="grid flex-1 gap-2">
                <i skullet-block="" className="h-2.5 w-20" />
                <i skullet-block="" className="h-3 w-2/3" />
                <i skullet-block="" className="h-2.5 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="monitor-panel live-feed-panel">
        <div className="feed-journal-head">
          <span skullet-block="" className="h-5 w-28" />
          <span skullet-block="" className="h-3 w-24" />
        </div>
        <div className="live-feed-filters flex flex-wrap items-center gap-2 px-[18px] py-[14px]">
          <span skullet-block="" className="h-5 w-24" />
          <span skullet-block="" className="h-9 min-w-0 flex-[1_1_240px] max-sm:basis-full" />
          <span skullet-block="" className="h-9 w-28" />
          <span className="live-feed-selects">
            {["tool", "risk", "device"].map((name) => (
              <span key={name} skullet-block="" className="h-9 w-24" />
            ))}
          </span>
          <span skullet-block="" className="h-9 w-36" />
          <span skullet-block="" className="live-feed-toggle h-9 w-20" />
        </div>
        <div className="live-feed-body border-t">
          <div className="jt call-journal">
            <div className="jt-layout">
              <div className="jt-toolbar">
                <div className="jt-modes">
                  <span skullet-block="" className="h-7 w-80 max-w-full rounded-full" />
                  <span skullet-block="" className="h-4 w-20" />
                </div>
                <div className="jt-filter">
                  <span className="jt-caption">Highlight</span>
                  <div className="jt-chips">
                    {metrics.map((i) => (
                      <span key={i} skullet-block="" className="h-[26px] w-24 rounded-full" />
                    ))}
                  </div>
                </div>
              </div>
              <div className="jt-density">
                <span className="jt-caption">Density</span>
                {metrics.map((i) => (
                  <span key={i} skullet-block="" className="h-8 w-full min-w-0" />
                ))}
              </div>
              <div className="jt-viewport jt-flow" style={{ "--lanes": 3 } as React.CSSProperties}>
                <div className="jt-tracks">
                  <i skullet-block="" />
                  <i skullet-block="" />
                  <i skullet-block="" />
                </div>
                <h3>Call history</h3>
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="monitor-row cj-row">
                    <span
                      skullet-block=""
                      className="jt-marker"
                      style={{ "--position": ((i % 3) + 0.5) / 3 } as React.CSSProperties}
                    />
                    {columns.map((col) => (
                      <span
                        key={col}
                        skullet-block=""
                        className="h-3"
                        style={{ gridArea: col, width: col === "result" && i % 2 ? "70%" : "90%" }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
