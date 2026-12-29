/**
 * The zone of the computer the person sits at. A schedule is kept in it by
 * name, so it holds its time through summer time. UTC stands in where the
 * runtime names none.
 */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
