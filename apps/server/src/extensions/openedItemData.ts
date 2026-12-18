import { AUTOMATION_EVENT_DATA_MAX_CHARS } from "@octant/contracts";

export const openedFilterValues = (value: string | undefined) =>
  [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].sort();

/** The longest prefix of `value` (by binary search) whose data still fits the bound. */
function longestFitting(value: string, render: (prefix: string) => string): string | undefined {
  let low = 0;
  let high = value.length;
  if (render("").length > AUTOMATION_EVENT_DATA_MAX_CHARS) return undefined;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (render(value.slice(0, middle)).length <= AUTOMATION_EVENT_DATA_MAX_CHARS) low = middle;
    else high = middle - 1;
  }
  const prefix = value.slice(0, low);
  const last = prefix.charCodeAt(prefix.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? prefix.slice(0, -1) : prefix;
}

/**
 * The event data a run reads, inside the outside-content frame: within the
 * contract's bound, cutting the body first, then dropping labels from the end.
 */
export function openedItemData(
  repository: string,
  kind: "issue" | "pull-request" | "merge-request",
  item: {
    readonly number: number;
    readonly title: string;
    readonly author: string;
    readonly labels: ReadonlyArray<string>;
    readonly body: string;
    readonly bodyTruncated?: boolean;
    readonly draft?: boolean;
    readonly baseBranch?: string;
  },
): string {
  const render = (body: string, labels: number, title = item.title) =>
    JSON.stringify({
      repository,
      kind,
      number: item.number,
      title,
      author: item.author,
      labels: item.labels.slice(0, labels),
      ...(labels < item.labels.length ? { omittedLabels: item.labels.length - labels } : {}),
      body,
      bodyTruncated: item.bodyTruncated || body.length < item.body.length,
      ...(kind !== "issue" ? { draft: item.draft === true, baseBranch: item.baseBranch } : {}),
    });
  const whole = render(item.body, item.labels.length);
  if (whole.length <= AUTOMATION_EVENT_DATA_MAX_CHARS) return whole;
  // The body goes first, then labels from the end, then the title: the
  // title, author and first labels are what a filter matched on.
  const body = longestFitting(item.body, (prefix) => render(prefix, item.labels.length));
  if (body !== undefined) return render(body, item.labels.length);
  for (let labels = item.labels.length - 1; labels >= 0; labels -= 1) {
    const fitting = render("", labels);
    if (fitting.length <= AUTOMATION_EVENT_DATA_MAX_CHARS) return fitting;
  }
  const title = longestFitting(item.title, (prefix) => render("", 0, prefix)) ?? "";
  return render("", 0, title);
}
