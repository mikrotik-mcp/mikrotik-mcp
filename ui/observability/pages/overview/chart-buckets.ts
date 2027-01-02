// Align comparison windows by time. A missing bucket is not a zero observation.
export function chartBuckets(
  values: number[],
  times: number[] | undefined,
  bucketMs: number | undefined,
  recent: boolean,
) {
  const samples = values
    .map((value, i) => ({ i, value, at: times?.[i] ?? i }))
    .filter((row) => Number.isFinite(row.value) && Number.isFinite(row.at));
  const step = times && bucketMs && bucketMs > 0 ? bucketMs : 1;
  const first = samples[0]?.at ?? 0,
    last = samples.at(-1)?.at ?? first;
  const span = Math.floor((Math.round((last - first) / step) + 1) / 2) * step;
  const start = recent && span > 0 ? last - span + step : first;
  const indexed = new Map(samples.map((row) => [row.at, row.value]));
  const rows = samples
    .filter((row) => row.at >= start)
    .map((row) => ({
      ...row,
      previous: indexed.get(row.at - span),
      fraction: last === start ? 0.5 : (row.at - start) / (last - start),
    }));
  return {
    rows,
    step,
    span,
    comparable:
      span > 0 &&
      rows.length > 1 &&
      rows.every((r, i) => r.previous != null && (!i || r.at - rows[i - 1].at === step)) &&
      rows.length * step === span,
  };
}
