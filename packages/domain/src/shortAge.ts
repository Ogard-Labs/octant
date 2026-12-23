/**
 * How long ago something moved, as short as a thread's row has room for: "now",
 * "12m", "5h", "3d", "2w", "52w", "2y". Each unit floors, so "59m" never rounds
 * up to a false "60m", and the reading never runs past three characters.
 * Absent for a time that is missing or not a date.
 */
export function shortAge(at: string | undefined, now: number): string | undefined {
  if (at === undefined) return undefined;
  const time = Date.parse(at);
  if (Number.isNaN(time)) return undefined;
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}
