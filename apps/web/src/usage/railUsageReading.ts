import type { ProviderUsageLimitsEntry } from "@octant/contracts";
import type { ProviderRateLimitWindow } from "@octant/contracts/context";
import { providerLimitWindowShortLabel } from "@octant/client-runtime";
import { composerLimitWindows, type ComposerLimitWindow } from "../context/composerLimitWindows";

/** One provider's plan windows as the rail draws them. */
export interface RailUsageReading {
  readonly providerInstanceId: string;
  /** Every reported window with a figure, in the provider's order (shortest first). */
  readonly windows: ReadonlyArray<ComposerLimitWindow>;
  /** The longest window, drawn as the outer arc: what is left of the week (or of the month, where one is reported). */
  readonly outer: ComposerLimitWindow;
  /** The shortest window, drawn as the inner arc, when there are two or more. */
  readonly inner?: ComposerLimitWindow;
  /** When each window resets, by window id, where the provider said. */
  readonly resetsAt: ReadonlyMap<string, string>;
  /** When the host last read these figures, which can be before it started. */
  readonly observedAt: string;
}

/**
 * The providers that have a plan window to show, read the same way the
 * composer's limit bars read them. A provider with no window figure (an API
 * key, a runtime that does not report, a window whose reset has passed) gets
 * no ring: an empty ring would claim a limit nobody reported.
 */
export function railUsageReadings(
  entries: ReadonlyArray<ProviderUsageLimitsEntry>,
  now: number,
): ReadonlyArray<RailUsageReading> {
  return entries.flatMap((entry) => {
    const limits = entryLimits(entry);
    if (limits === undefined) return [];
    const windows = composerLimitWindows({ now, snapshot: { serviceLimits: limits } });
    const span = windowSpan(windows);
    if (span === undefined) return [];
    return [
      {
        providerInstanceId: String(entry.providerInstanceId),
        windows,
        outer: span.outer,
        ...(span.inner === undefined ? {} : { inner: span.inner }),
        resetsAt: new Map(
          (limits.rateLimitWindows ?? []).flatMap((window) =>
            window.resetsAt === undefined ? [] : [[window.window, window.resetsAt] as const],
          ),
        ),
        observedAt:
          entry.status === "failed"
            ? (entry.lastSuccessfulAt ?? entry.observedAt)
            : entry.observedAt,
      },
    ];
  });
}

function entryLimits(entry: ProviderUsageLimitsEntry) {
  if (entry.status === "available") return entry.limits;
  return entry.status === "failed" ? entry.staleLimits : undefined;
}

/**
 * One account's windows out of the window's shared reading, for a surface that
 * draws them itself: the ones {@link railUsageReadings} keeps, as the provider
 * reported them. Undefined where the shared reading has nothing for it.
 */
export function accountRateLimitWindows(
  entries: ReadonlyArray<ProviderUsageLimitsEntry>,
  account: string | undefined,
  now: number,
): ReadonlyArray<ProviderRateLimitWindow> | undefined {
  const entry = entries.find((each) => String(each.providerInstanceId) === account);
  const reported = (entry && entryLimits(entry)?.rateLimitWindows) ?? [];
  const live = reported.filter(
    (window) =>
      window.utilization !== undefined &&
      (window.resetsAt === undefined || Date.parse(window.resetsAt) > now),
  );
  return live.length === 0 ? undefined : live;
}

/**
 * The longest window and, when the provider reported a shorter one, the
 * shortest. Chosen by how long each window is, not by its name: Codex scopes
 * its ids ("codex:secondary_7d"), Claude adds per-model weeks
 * ("seven_day_opus"). The first window of a length wins a tie, which keeps the
 * plain week ahead of a per-model one. The rail's two arcs and the composer's
 * two meters both read this.
 */
export function windowSpan(
  windows: ReadonlyArray<ComposerLimitWindow>,
): { readonly outer: ComposerLimitWindow; readonly inner?: ComposerLimitWindow } | undefined {
  const byLength = [...windows].sort((a, b) => windowHours(a.window) - windowHours(b.window));
  const shortest = byLength[0];
  const longestHours = windowHours(byLength[byLength.length - 1]?.window ?? "");
  const longest = windows.find((window) => windowHours(window.window) === longestHours);
  if (shortest === undefined || longest === undefined) return undefined;
  return {
    outer: longest,
    ...(windowHours(shortest.window) < longestHours ? { inner: shortest } : {}),
  };
}

const NAMED_WINDOW_HOURS: Readonly<Record<string, number>> = {
  one_hour: 1,
  five_hour: 5,
  one_day: 24,
  seven_day: 168,
  // A month is taken as 30 days: only its order against the week matters here.
  monthly: 720,
};

const UNIT_HOURS: Readonly<Record<string, number>> = { m: 1 / 60, h: 1, d: 24, w: 168 };

/**
 * How many hours a window id covers: "five_hour", "seven_day_opus",
 * "codex:primary_5h", "secondary_7d". An id with no readable length sorts as
 * the shortest, so it never claims the outer arc.
 */
export function windowHours(window: string): number {
  const id = window.slice(window.lastIndexOf(":") + 1).toLowerCase();
  for (const [name, hours] of Object.entries(NAMED_WINDOW_HOURS)) {
    if (id === name || id.startsWith(`${name}_`)) return hours;
  }
  const match = /(\d+)\s*([mhdw])\b/.exec(id.replaceAll("_", " "));
  const unit = match?.[2] === undefined ? undefined : UNIT_HOURS[match[2]];
  return match?.[1] === undefined || unit === undefined ? 0 : Number(match[1]) * unit;
}

/** The one or two words a window's own row leads with: "5 hours", "Week". */
export function limitWindowRowName(window: string): string {
  const hours = windowHours(window);
  if (hours === 1) return "1 hour";
  if (hours > 1 && hours < 24) return `${String(hours)} hours`;
  if (hours === 24) return "Day";
  return providerLimitWindowShortLabel(window);
}

/**
 * A reading this old was most likely made before the app was last opened, so
 * the card says when. Younger ones are the live state and say nothing.
 */
const STALE_READING_MS = 3 * 60 * 60_000;

/** "Last read 5h ago" for a reading several hours old, or nothing for a recent one. */
export function readingAgePhrase(observedAt: string, now: number): string | undefined {
  const age = now - Date.parse(observedAt);
  if (!Number.isFinite(age) || age < STALE_READING_MS) return undefined;
  const hours = Math.floor(age / (60 * 60_000));
  return hours >= 48 ? `Last read ${Math.floor(hours / 24)}d ago` : `Last read ${hours}h ago`;
}

/** The time until a reset as "1d 19h", "4h 59m" or "12m", or nothing when the reset is unknown or past. */
export function resetCountdown(resetsAt: string | undefined, now: number): string | undefined {
  if (resetsAt === undefined) return undefined;
  const minutes = Math.round((Date.parse(resetsAt) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return undefined;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${rest}m`;
  return `${rest}m`;
}

/** "Resets in 2h 52m","Resets in 1d 4h", or nothing when the reset is unknown or past. */
export function resetPhrase(resetsAt: string | undefined, now: number): string | undefined {
  const countdown = resetCountdown(resetsAt, now);
  return countdown === undefined ? undefined : `Resets in ${countdown}`;
}
