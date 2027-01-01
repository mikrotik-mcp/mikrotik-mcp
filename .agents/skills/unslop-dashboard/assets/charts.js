/* Three small charts. Pass real values only.
   Each returns an SVG string: el.innerHTML = dotChart([...], {...}) */
const _svg = (w, h, body, label) =>
  `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" role="img" aria-label="${String(label).replace(/[<>&"]/g, "")}">${body}</svg>`;

/** Activity over time. One column of dots per value; from/to marks the part that matters. */
function dotChart(values, { from = -1, to = -1, color = "var(--orange)", rows = 5, label = "Activity" } = {}) {
  const g = 7, r = 2, h = rows * g, w = values.length * g, max = Math.max(...values, 1);
  let s = "";
  values.forEach((v, i) => {
    const n = v > 0 ? Math.max(1, Math.round((v / max) * rows)) : 0;
    for (let k = 0; k < n; k++)
      s += `<circle cx="${i * g + g / 2}" cy="${h - k * g - g / 2}" r="${r}" fill="${i >= from && i <= to ? color : "#d6d6d8"}"/>`;
  });
  return _svg(w, h, s, label).replace('preserveAspectRatio="none"', 'preserveAspectRatio="xMinYMax meet"');
}

/** One series with a peak. Thin ticks; from/to is the period in focus. */
function tickChart(values, { from = 0, to = values.length - 1, color = "var(--blue-chart)", height = 38, label = "Trend" } = {}) {
  const g = 7, w = values.length * g, max = Math.max(...values, 1);
  const s = values.map((v, i) => {
    const h = Math.max(2, (v / max) * height), x = i * g + g / 2;
    return `<line x1="${x}" x2="${x}" y1="${height}" y2="${height - h}" stroke="${i >= from && i <= to ? color : "#cfcfd2"}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  }).join("");
  return _svg(w, height, s, label);
}

/** Part of a whole, 0 to 100. */
function progressBar(value, { color = "var(--green)", large = true, label = "Progress" } = {}) {
  const v = Math.max(0, Math.min(100, value));
  return `<div class="bar${large ? " lg" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v}" aria-label="${String(label).replace(/[<>&"]/g, "")}"><i style="--v:${v};--c:${color}"></i></div>`;
}
if (typeof module !== "undefined") module.exports = { dotChart, tickChart, progressBar };
