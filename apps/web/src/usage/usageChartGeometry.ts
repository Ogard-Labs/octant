/** Round values from zero up to the first one that covers `maximum`. */
export function roundTicks(maximum: number, intervals = 3): ReadonlyArray<number> {
  if (!Number.isFinite(maximum) || maximum <= 0) return [0, 1];
  const rough = maximum / intervals;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= rough) ?? 10);
  const count = Math.max(1, Math.ceil(maximum / step - 1e-9));
  // Rounded to twelve digits so 0.1 + 0.2 never labels a tick.
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(12)));
}

/** Match the provider's calendar, including the partial days at either end of a rolling range. */
export function calendarDays(range: {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}): ReadonlyArray<string> {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: range.timeZone,
  });
  const dayKey = (timestamp: string) => {
    const parts = new Map(
      formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
    );
    return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  };
  const first = dayKey(range.from);
  const last = dayKey(range.to);
  const filled: string[] = [];
  for (
    let time = Date.parse(`${first}T00:00:00Z`);
    time <= Date.parse(`${last}T00:00:00Z`) && filled.length < 512;
    time += 86_400_000
  ) {
    filled.push(new Date(time).toISOString().slice(0, 10));
  }
  return filled;
}
