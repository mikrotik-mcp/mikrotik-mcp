import { ArrowUpRight, Download } from "lucide-react";
import styles from "./architecture-plate.module.css";

export function ArchitecturePlate() {
  return (
    <section id="architecture" className={styles.plate} aria-labelledby="architecture-heading">
      <div className={styles.pin} data-map-pin="">
        <div className={styles.header}>
          <div>
            <p className={styles.label}>System architecture</p>
            <h2 id="architecture-heading">
              Follow a tool call<span>.</span>
            </h2>
          </div>
          <div className={styles.links}>
            <a href="/architecture.html">
              Open full diagram <ArrowUpRight size={16} />
            </a>
            <a href="/architecture.html" download="architecture.html">
              Download offline HTML <Download size={15} />
            </a>
          </div>
        </div>
        <iframe
          data-map=""
          src="/architecture.html?embed=map"
          title="MikroTik MCP command and event paths"
          loading="eager"
        />
      </div>
    </section>
  );
}
