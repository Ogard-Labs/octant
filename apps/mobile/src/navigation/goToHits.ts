import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow, MobileTranscriptHit } from "@octant/client-runtime";
import type { ReviewResume } from "../pulls/useReviewResumes";
import type { MobileProjectRecord } from "../inbox/MobileThreadsContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import type { MobileIconName } from "../ui/symbols";

export interface GoToAction {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
}

export interface SearchView {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}

export interface ResumeThread {
  readonly row: MobileInboxRow;
  readonly draft: boolean;
}

export type GoToHit =
  | { readonly kind: "review"; readonly review: ReviewResume }
  | ({ readonly kind: "resume" } & ResumeThread)
  | { readonly kind: "message"; readonly hit: MobileTranscriptHit }
  | { readonly kind: "view"; readonly view: SearchView }
  | { readonly kind: "action"; readonly action: GoToAction }
  | { readonly kind: "project"; readonly project: MobileProjectRecord }
  | { readonly kind: "thread"; readonly row: MobileInboxRow };

export const MOST_PER_GROUP = 8;

export const messageId = (hit: MobileTranscriptHit) =>
  `${hit.hostId}:${hit.mode}:${hit.threadId}:${hit.canvasId ?? hit.turnId ?? "title"}`;

function matches(text: string, words: ReadonlyArray<string>): boolean {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/** Search only the labels the person can see, never raw paths behind them. */
export function goToHits(input: {
  readonly query: string;
  readonly reviews?: ReadonlyArray<ReviewResume>;
  readonly restricted?: boolean;
  readonly resume?: ReadonlyArray<ResumeThread>;
  readonly views?: ReadonlyArray<SearchView>;
  readonly messages?: ReadonlyArray<MobileTranscriptHit>;
  readonly actions: ReadonlyArray<GoToAction>;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly projects: ReadonlyArray<MobileProjectRecord>;
  readonly hostLabel: (hostId: string) => string;
}): ReadonlyArray<GoToHit> {
  const words = input.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = new Set(input.resume?.length ? input.rows : []);
  const resume =
    words.length === 0
      ? (input.resume ?? [])
          .filter((entry) => visible.has(entry.row))
          .sort((a, b) => Number(b.draft) - Number(a.draft))
          .slice(0, 4)
      : [];
  const hits: GoToHit[] = [];
  if (!words.length) {
    for (const review of input.reviews ?? []) {
      const { hostId, target } = review.pullRequest;
      if (
        input.restricted &&
        !input.rows.some((row) => {
          const link = row.pullRequests;
          return (
            row.hostId === hostId &&
            row.mode === THREAD_ROUTE.checkout &&
            target.forge === undefined &&
            link?.projectId === target.projectId &&
            link.repositoryOwner === target.repositoryOwner &&
            link.repositoryName === target.repositoryName &&
            link.number === target.number
          );
        })
      )
        continue;
      hits.push({ kind: "review", review });
      if (hits.length === 2) break;
    }
  }
  for (const entry of resume) hits.push({ kind: "resume", ...entry });
  const featured = new Set(resume.map((entry) => entry.row));
  for (const action of input.actions)
    if (matches(action.label, words)) hits.push({ kind: "action", action });
  const matchesLabel = (name: string, hostId: string) =>
    words.length === 0 ||
    matches(
      `${formatScreenshotSafeLabel(name)} ${formatScreenshotSafeLabel(input.hostLabel(hostId))}`,
      words,
    );
  let views = 0;
  for (const view of input.views ?? []) {
    if (!matches(formatScreenshotSafeLabel(view.name) + " " + view.detail, words)) continue;
    hits.push({ kind: "view", view });
    if (++views === MOST_PER_GROUP) break;
  }
  let projects = 0;
  for (const project of input.projects) {
    if (!matchesLabel(project.name, project.hostId)) continue;
    hits.push({ kind: "project", project });
    if (++projects === MOST_PER_GROUP) break;
  }
  let threads = 0;
  for (const row of input.rows) {
    if (featured.has(row) || !matchesLabel(row.title, row.hostId)) continue;
    hits.push({ kind: "thread", row });
    if (++threads === MOST_PER_GROUP) break;
  }
  if (words.length) {
    const seen = new Set<string>();
    const groups = new Map<string, MobileTranscriptHit[]>();
    for (const hit of input.messages ?? []) {
      if (
        hit.field === "title" &&
        hits.some(
          (entry) =>
            entry.kind === "thread" &&
            entry.row.threadId === hit.threadId &&
            entry.row.mode === hit.mode &&
            entry.row.hostId === hit.hostId,
        )
      )
        continue;
      const id = messageId(hit);
      if (seen.has(id)) continue;
      seen.add(id);
      const group = groups.get(hit.hostId) ?? [];
      group.push(hit);
      groups.set(hit.hostId, group);
    }
    // Include the top match from each computer before showing second matches.
    let count = 0;
    for (let rank = 0; count < seen.size; rank++) {
      for (const group of groups.values()) {
        const hit = group[rank];
        if (!hit) continue;
        hits.push({ kind: "message", hit });
        if (++count > MOST_PER_GROUP) return hits;
      }
    }
  }
  return hits;
}
