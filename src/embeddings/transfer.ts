/** Only successful, verified transfers are complete. Estimates describe bytes, not indexing. */
export interface Transfer {
  id: string;
  source: "download" | "redownload" | "import";
  file?: string;
  startedAt: number;
  finishedAt?: number;
  done: number;
  total: number;
  status: "running" | "complete" | "failed" | "cancelled";
  error?: string;
}

export function transferStats(job: Transfer, now = Date.now()) {
  const elapsedMs = Math.max(0, (job.finishedAt ?? now) - job.startedAt);
  const bytesPerSecond =
    elapsedMs >= 1000 && job.done > 0 ? Math.round((job.done * 1000) / elapsedMs) : null;
  const etaSeconds =
    job.status === "running" && bytesPerSecond && job.done < job.total
      ? Math.ceil((job.total - job.done) / bytesPerSecond)
      : null;
  return { elapsedMs, bytesPerSecond, etaSeconds };
}
