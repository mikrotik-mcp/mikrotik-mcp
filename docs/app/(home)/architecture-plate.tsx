import styles from "./architecture-plate.module.css";

/** Present the standalone architecture map at reading size on every screen. */
export function ArchitecturePlate() {
  return (
    <section id="architecture" className={styles.plate} aria-labelledby="architecture-heading">
      <header className={styles.header}>
        <div>
          <p className="eyebrow">System architecture</p>
          <h2 id="architecture-heading">
            Follow a <em>tool call.</em>
          </h2>
          <p className={styles.description}>
            Trace a request from the MCP client to RouterOS, then follow its event back to the
            dashboard.
          </p>
        </div>
        <div className={styles.links}>
          <a href="/architecture.html">
            Open full diagram <span aria-hidden="true">↗</span>
          </a>
          <a href="/architecture.html" download="architecture.html">
            Download offline HTML <span aria-hidden="true">↓</span>
          </a>
        </div>
      </header>
      <figure className={styles.frame}>
        <figcaption className={styles.caption}>
          <span className={styles.example}>
            <code>list_interfaces</code>
            <span aria-hidden="true">→</span>
            <code>/interface print</code>
          </span>
          <span className={styles.legend}>
            <span>Command</span>
            <span>Optional event</span>
          </span>
        </figcaption>
        <div
          className={styles.viewport}
          role="region"
          aria-label="Architecture diagram, scroll horizontally to explore"
          tabIndex={0}
        >
          <iframe
            src="/architecture.html#embed-map"
            title="MikroTik MCP command and event paths"
            loading="lazy"
            sandbox=""
          />
        </div>
        <label className={styles.fit}>
          <input type="checkbox" />
          Fit entire diagram to screen
        </label>
      </figure>
    </section>
  );
}
