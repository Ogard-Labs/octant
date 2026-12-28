import { Schema } from "effect";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import { KEPT_DRAFT_MAX_AGE_MS, KEPT_DRAFT_MAX_BYTES, KEPT_DRAFTS } from "../inbox/keptDrafts";
import type { KeptPairing } from "../inbox/keptThreads";
import type { KeptListScroll, PlaceList } from "../navigation/placeListState";
import type { MobilePullRequestRouteParams } from "../navigation/routes";
import type { createSealedText } from "../outbox/sealedText";

const positive = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const finite = Schema.Number.check(Schema.isFinite());
const scopeSchema = Schema.Struct({
  hostId: Schema.String,
  hostKeyFingerprint: Schema.String,
  keyId: Schema.String,
  forgeHost: Schema.String,
  target: Schema.Struct({
    projectId: Schema.String,
    forge: Schema.optional(Schema.Literal("gitlab")),
    repositoryOwner: Schema.String,
    repositoryName: Schema.String,
    number: positive,
  }),
});
const line = {
  headSha: Schema.String,
  path: Schema.String,
  side: Schema.Literals(["LEFT", "RIGHT"]),
  line: positive,
  text: Schema.String,
  body: Schema.String,
};
const reviewSchema = Schema.Struct({
  headSha: Schema.String,
  previousHead: Schema.optional(Schema.String),
  total: Schema.Int,
  reviewed: Schema.Array(Schema.String),
  hideReviewed: Schema.Boolean,
  tab: Schema.Literals(["overview", "conversation", "changes", "guide"]),
  path: Schema.optional(Schema.String),
  scrolls: Schema.Record(
    Schema.String,
    Schema.Struct({
      offset: finite,
      anchor: Schema.optional(Schema.Struct({ key: Schema.String, offset: finite })),
    }),
  ),
  editor: Schema.optional(Schema.Struct({ ...line, id: Schema.optional(Schema.String) })),
  lines: Schema.Array(Schema.Struct({ ...line, id: Schema.String })),
  note: Schema.optional(Schema.Struct({ headSha: Schema.String, body: Schema.String })),
  comment: Schema.String,
  replies: Schema.Array(Schema.Struct({ id: Schema.String, body: Schema.String })),
});
const entrySchema = Schema.Struct({
  scope: scopeSchema,
  updatedAt: Schema.Int,
  review: reviewSchema,
});
const decodeEntry = Schema.decodeUnknownOption(entrySchema);

export type ReviewDraft = typeof reviewSchema.Type;
export type ReviewScope = typeof scopeSchema.Type;
type Entry = typeof entrySchema.Type;

export function reviewScope(
  host: KeptPairing,
  { target, forgeHost }: MobilePullRequestRouteParams,
): ReviewScope {
  // Neither the device record nor a route (which may carry the whole PR list) belongs in the file.
  const { hostId, hostKeyFingerprint, keyId } = host;
  const { projectId, repositoryOwner, repositoryName, number } = target;
  return {
    hostId,
    hostKeyFingerprint,
    keyId,
    forgeHost: forgeHost?.toLowerCase() ?? (target.forge === "gitlab" ? "" : "github.com"),
    target: { projectId, forge: target.forge, repositoryOwner, repositoryName, number },
  };
}

export function emptyReview(headSha: string, total: number): ReviewDraft {
  return {
    headSha,
    total,
    tab: "overview",
    reviewed: [],
    hideReviewed: false,
    scrolls: {},
    lines: [],
    comment: "",
    replies: [],
  };
}

/** Only explicitly saved comments can enter a preview. Keep unfinished edits on their old head. */
export function reviewOnHead(
  review: ReviewDraft,
  headSha: string,
  files: ReadonlyArray<{ readonly path: string }>,
): ReviewDraft {
  if (review.headSha === headSha) return review;
  const { path } = review;
  return {
    ...emptyReview(headSha, files.length),
    previousHead: review.headSha || undefined,
    tab: review.tab,
    path: files.some((file) => file.path === path) ? path : undefined,
    editor: review.editor,
    comment: review.comment,
    replies: review.replies,
    note: review.note,
    lines: review.lines,
  };
}

export function nextLineId(lines: ReviewDraft["lines"]) {
  const ids = new Set(lines.map(({ id }) => id));
  let id = 1;
  while (ids.has(`draft-${id}`)) id += 1;
  return `draft-${id}`;
}

export interface ReviewResume {
  readonly id: string;
  readonly pullRequest: MobilePullRequestRouteParams;
  readonly updatedAt: number;
  readonly reviewed: number;
  readonly total: number;
  readonly drafts: number;
}

function resume({ scope, updatedAt, review }: Entry): ReviewResume | undefined {
  const { hostId, forgeHost, target } = scope;
  const drafts =
    review.lines.length +
    Number(Boolean(review.comment.trim())) +
    Number(Boolean(review.note?.body.trim())) +
    Number(review.editor?.id === undefined && Boolean(review.editor?.body.trim())) +
    review.replies.filter((reply) => reply.body.trim()).length;
  const reviewed = review.reviewed.length;
  if (!drafts && (reviewed === review.total || (!reviewed && !review.path))) return undefined;
  return {
    id: JSON.stringify([hostId, forgeHost, target]),
    pullRequest: { hostId, forgeHost, target },
    updatedAt,
    reviewed,
    total: review.total,
    drafts,
  };
}

const scopeKey = (scope: ReviewScope) => JSON.stringify(scope);

/** In memory through a fold or lock. Only a live session supplies a seal. */
export function createReviewDrafts(sealed?: ReturnType<typeof createSealedText>, now = Date.now) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const forgotten = new Set<string>();
  let resumes: ReadonlyArray<ReviewResume> = [];
  let pairings: ReadonlyArray<KeptPairing> | undefined;
  let loaded = !sealed;
  let loading = false;
  let ready = !sealed;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSaved: string | undefined | null;
  let writing: Promise<void> | undefined;

  const paired = (scope: ReviewScope) =>
    !sealed ||
    pairings?.some(
      (host) =>
        host.hostId === scope.hostId &&
        host.hostKeyFingerprint === scope.hostKeyFingerprint &&
        host.keyId === scope.keyId,
    );
  const recent = (entry: Entry) => now() - entry.updatedAt <= KEPT_DRAFT_MAX_AGE_MS;
  const notify = () => {
    resumes = [...entries.values()]
      .reverse()
      .flatMap((entry) => (paired(entry.scope) ? (resume(entry) ?? []) : []));
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const read = (scope: ReviewScope) =>
    paired(scope) ? entries.get(scopeKey(scope))?.review : undefined;
  const flush = async () => {
    clearTimeout(timer);
    if (!sealed || !loaded || !pairings) return;
    const reviews = [...entries.values()].filter(
      (entry) =>
        paired(entry.scope) &&
        recent(entry) &&
        new TextEncoder().encode(JSON.stringify(entry)).length <= KEPT_DRAFT_MAX_BYTES &&
        redactSecretsInValue(entry) === entry,
    );
    const text = reviews.length ? JSON.stringify({ version: 1, reviews }) : undefined;
    if (text === lastSaved) return writing;
    lastSaved = text;
    writing = sealed.keep(text).catch(() => {
      if (lastSaved === text) lastSaved = null;
    });
    return writing;
  };
  const put = (entry: Entry) => {
    const key = scopeKey(entry.scope);
    entries.delete(key);
    entries.set(key, entry);
    for (const oldest of entries.keys()) {
      if (entries.size <= KEPT_DRAFTS) break;
      entries.delete(oldest);
    }
  };
  const save = (scope: ReviewScope, review: ReviewDraft, scrolling = false) => {
    if (!paired(scope)) return;
    put({ scope, review, updatedAt: now() });
    if (sealed && loaded) {
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), 1000);
    }
    if (!scrolling) notify();
  };
  const forget = (scope: ReviewScope) => {
    const key = scopeKey(scope);
    // An access refusal can arrive before the first secure-store read returns.
    if (!loaded) forgotten.add(key);
    if (!entries.delete(key)) return;
    notify();
    void flush();
  };
  const setPairings = async (current: ReadonlyArray<KeptPairing> | undefined) => {
    const known = pairings !== undefined;
    pairings = current;
    if (!sealed) return;
    if (!current) {
      if (known) notify();
      return;
    }
    let changed = !known && loaded;
    if (!loaded && !loading) {
      loading = true;
      try {
        const text = await sealed.load();
        if (!pairings) return;
        lastSaved = text ?? undefined;
        const newer = [...entries.values()];
        try {
          const parsed: unknown = JSON.parse(text ?? "null");
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "version" in parsed &&
            parsed.version === 1 &&
            "reviews" in parsed &&
            Array.isArray(parsed.reviews)
          ) {
            for (const raw of parsed.reviews) {
              const entry = decodeEntry(raw);
              if (
                entry._tag === "Some" &&
                !forgotten.has(scopeKey(entry.value.scope)) &&
                paired(entry.value.scope) &&
                recent(entry.value)
              )
                put(entry.value);
            }
          }
        } catch {
          // A malformed or obsolete file has no usable drafts.
        }
        forgotten.clear();
        for (const entry of newer) put(entry);
        loaded = true;
        ready = true;
        changed = true;
      } catch {
        // Do not write over an unread file. Retry on the next pairing refresh.
        ready = true;
        notify();
        return;
      } finally {
        loading = false;
      }
    }
    for (const [key, entry] of entries) {
      if (paired(entry.scope) && recent(entry)) continue;
      entries.delete(key);
      changed = true;
    }
    if (changed) {
      notify();
      await flush();
    }
  };
  function fileScroll(
    scope: ReviewScope,
    headSha: string,
    path: string,
  ): PlaceList<{ readonly scroll: KeptListScroll }> {
    const key = `file:${path}`;
    return {
      subscribe,
      read: () => {
        const review = read(scope);
        const scroll = review?.headSha === headSha ? review.scrolls[key] : undefined;
        return { scroll: scroll ?? { offset: 0 } };
      },
      keep: ({ scroll }) => {
        const review = read(scope);
        if (!scroll || review?.headSha !== headSha || review.path !== path) return;
        save(scope, { ...review, scrolls: { ...review.scrolls, [key]: scroll } }, true);
      },
    };
  }
  return {
    setPairings,
    subscribe,
    read,
    save,
    forget,
    flush,
    fileScroll,
    ready: () => ready && (!sealed || !!pairings),
    resumes: () => resumes,
  };
}

export type ReviewDrafts = ReturnType<typeof createReviewDrafts>;
