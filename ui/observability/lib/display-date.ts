// The dashboard uses English Gregorian dates and the viewer's local clock.
const day = new Intl.DateTimeFormat("en-GB", {
  calendar: "gregory",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  timeStyle: "medium",
  hourCycle: "h23",
});

export function displayDate(value: Date | number) {
  return Number.isFinite(+value) ? day.format(value) : "—";
}

export function displayDateTime(value: Date | number) {
  return Number.isFinite(+value) ? `${displayDate(value)}, ${clock.format(value)}` : "—";
}

// Keep calendar days local. Only convert instants that carry a time zone.
const iso =
  /\b(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?\b(?![/:]|\.\d)/g;

export function displayDatesInText(text: string) {
  return text.replace(iso, (match, date: string) => {
    const midnight = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(+midnight) || !midnight.toISOString().startsWith(date)) return match;
    if (date === match) return displayDate(new Date(`${date}T12:00:00`));
    const instant = Date.parse(match);
    return Number.isFinite(instant) ? displayDateTime(instant) : match;
  });
}
