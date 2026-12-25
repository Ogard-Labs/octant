import { randomUUID } from "node:crypto";
import {
  decodeRepoLessonOffer,
  MAX_REPO_LESSON_EXCERPT,
  type RepoLessonFileName,
  type RepoLessonOffer,
  type RepoLessonPreview,
  type RepoLessonRequest,
  type RepoLessonResult,
  type ServiceOffer,
  type WindowId,
} from "@octant/contracts";
import {
  parseRepoLesson,
  repoLessonHeadings,
  repoLessonInsertion,
  repoLessonRule,
} from "@octant/domain";
import type { ServiceOfferAnswer } from "../offers/serviceOfferDecision";
import type { ServiceOfferService } from "../offers/serviceOfferService";
import { redactForPersonMemory } from "../personMemory/personMemorySweep";
import {
  readRepoLessonFile,
  writeRepoLessonFile,
  type RepoLessonFile,
  type RepoLessonFileRoot,
} from "./repoLessonFile";

export type RepoLessonScope = Pick<RepoLessonOffer, "threadKind" | "scopeId">;
export interface RepoLessonAdmission {
  readonly windowId: WindowId;
  readonly local: boolean;
  readonly current: () => boolean;
  readonly signal?: AbortSignal;
}

export interface RepoLessonRoot extends RepoLessonFileRoot {
  readonly binding: string;
  readonly projectId: string;
  readonly checkoutId?: string;
  readonly branch?: string;
  readonly plan: boolean;
  readonly reading: (name: RepoLessonFileName) => string;
}

interface LessonInput {
  readonly correction: string;
  readonly excerpt: string;
  readonly headings: ReadonlyArray<string>;
}

export type CompleteRepoLesson = (
  root: RepoLessonRoot,
  scope: RepoLessonScope,
  input: LessonInput,
  signal?: AbortSignal,
) => Promise<string | undefined>;

interface ReviewedLesson {
  readonly view: RepoLessonPreview;
  readonly file: RepoLessonFile;
  readonly text: string;
}

interface PendingLesson {
  readonly root: RepoLessonRoot;
  readonly findingCheckout?: string;
  applying: boolean;
  reviewed?: ReviewedLesson | undefined;
}

type LessonOffers = Pick<
  ServiceOfferService<ServiceOffer, ServiceOfferAnswer>,
  "wait" | "find" | "claim" | "list"
>;

const MAX_PER_THREAD = 5;
const availableOnlyLocally = "Review and apply a repository lesson from a local window.";
const applyingLesson = "This repository lesson is being applied.";

const refusal = (reason: string): RepoLessonResult => ({ kind: "lesson-refused", reason });

function target(root: RepoLessonRoot, path: RepoLessonFileName, section: string) {
  return {
    path,
    section,
    reading: root.reading(path),
    ...(root.branch === undefined ? {} : { branch: root.branch }),
  };
}

function sameBinding(prior: RepoLessonRoot, now: RepoLessonRoot): boolean {
  return (
    prior.path === now.path &&
    prior.binding === now.binding &&
    prior.branch === now.branch &&
    prior.identity.device === now.identity.device &&
    prior.identity.inode === now.identity.inode
  );
}

interface RepoLessonOptions {
  readonly offers: LessonOffers;
  readonly root: (
    admission: RepoLessonAdmission,
    scope: RepoLessonScope,
    findingCheckout?: string,
  ) => Promise<RepoLessonRoot | undefined>;
  readonly complete: CompleteRepoLesson;
}

export class RepoLessonService {
  readonly #options: RepoLessonOptions;
  readonly #pending = new Map<string, PendingLesson>();
  readonly #proposing = new Set<string>();
  readonly #writing = new Set<string>();

  constructor(options: RepoLessonOptions) {
    this.#options = options;
  }

  execute(admission: RepoLessonAdmission, request: RepoLessonRequest): Promise<RepoLessonResult> {
    switch (request.kind) {
      case "teach":
        return this.propose(admission, request, request.excerpt, request.correction);
      case "preview":
        return this.preview(admission, request.offerId, request.rule);
      case "apply":
        return this.apply(admission, request.offerId, request.previewId);
      case "dismiss":
        return this.dismiss(admission, request.offerId);
    }
  }

  async propose(
    admission: RepoLessonAdmission,
    scope: RepoLessonScope,
    excerpt: string,
    correction: string,
    findingCheckout?: string,
  ): Promise<RepoLessonResult> {
    if (!admission.local) return refusal(availableOnlyLocally);
    if (process.platform !== "darwin" && process.platform !== "linux") {
      return refusal("Confined repository lesson edits are unavailable on this host.");
    }
    const key = `${admission.windowId}:${scope.threadKind}:${scope.scopeId}`;
    const { offers } = this.#options;
    if (
      this.#proposing.has(key) ||
      offers.list(admission.windowId, scope).filter((offer) => offer.kind === "repo-lesson")
        .length >= MAX_PER_THREAD
    ) {
      return refusal("Review a waiting repository lesson before proposing another.");
    }
    this.#proposing.add(key);
    try {
      return await this.#propose(admission, scope, excerpt, correction, findingCheckout);
    } finally {
      this.#proposing.delete(key);
    }
  }

  async #propose(
    admission: RepoLessonAdmission,
    scope: RepoLessonScope,
    excerpt: string,
    correction: string,
    findingCheckout: string | undefined,
  ) {
    const root = await this.#options.root(admission, scope, findingCheckout);
    if (root === undefined || !admission.current())
      return refusal("The thread's local folder is unavailable.");
    if (findingCheckout !== undefined && root.checkoutId !== findingCheckout) {
      return refusal("The finding belongs to a different checkout.");
    }
    const file = await readRepoLessonFile(root);
    if (file === undefined) return refusal("The root instruction file could not be read safely.");
    if (!admission.current()) return refusal("The thread's local folder is unavailable.");
    const headings = repoLessonHeadings(file.brief?.text ?? "").slice(0, 60);
    const safeHeadings = headings.filter((heading) => redactForPersonMemory(heading) === heading);
    let result: string | undefined;
    try {
      result = await this.#options.complete(
        root,
        {
          threadKind: scope.threadKind,
          scopeId: scope.scopeId,
        },
        {
          correction: redactForPersonMemory(correction),
          excerpt: redactForPersonMemory(excerpt.slice(0, MAX_REPO_LESSON_EXCERPT)),
          headings: safeHeadings,
        },
        admission.signal,
      );
    } catch {
      // An unavailable model still leaves a manual proposal.
    }
    const suggestion = parseRepoLesson(
      result === undefined ? undefined : redactForPersonMemory(result),
      safeHeadings,
    );
    if (!admission.current() || !root.current())
      return refusal("The thread's local folder is unavailable.");
    let id: string | undefined;
    const waiting = this.#options.offers.wait({
      windowId: admission.windowId,
      stamp: (offerId, requestedAt) => {
        const offer = decodeRepoLessonOffer({
          offerId,
          requestedAt,
          kind: "repo-lesson",
          threadKind: scope.threadKind,
          scopeId: scope.scopeId,
          ...target(root, file.name, suggestion?.section ?? "Lessons"),
          ...(suggestion === undefined ? {} : { rule: suggestion.rule }),
        });
        id = String(offerId);
        this.#pending.set(id, {
          root,
          applying: false,
          ...(findingCheckout === undefined ? {} : { findingCheckout }),
        });
        return offer;
      },
    });
    if (id === undefined) return refusal("Too many requests are waiting for review.");
    const pendingId = id;
    void waiting.finally(() => this.#pending.delete(pendingId)).catch(() => undefined);
    return { kind: "lesson-proposed" } as const;
  }

  async preview(
    admission: RepoLessonAdmission,
    offerId: string,
    editedRule: string,
  ): Promise<RepoLessonResult> {
    if (!admission.local) return refusal(availableOnlyLocally);
    const open = await this.#open(admission, offerId);
    if (open === undefined) return refusal("This repository lesson is unavailable.");
    if (open.pending.applying) return refusal(applyingLesson);
    open.pending.reviewed = undefined;
    const rule = repoLessonRule(editedRule);
    if (rule === undefined) return refusal("Enter one rule of at most 200 characters.");
    const file = await readRepoLessonFile(open.root);
    if (file === undefined || !admission.current())
      return refusal("The root instruction file could not be read safely.");
    const before = file.brief?.text;
    const insertion = repoLessonInsertion(before, open.offer.section, rule);
    if (insertion.kind === "duplicate") return refusal(`This rule is already in ${file.name}.`);
    if (insertion.kind === "unclosed-fence")
      return refusal(`Close the code block in ${file.name} before adding a lesson.`);
    const original = before ?? "";
    const prefix = original.slice(0, insertion.offset);
    const after = prefix + insertion.text + original.slice(insertion.offset);
    const view = {
      kind: "lesson-preview",
      previewId: randomUUID(),
      diff: insertionDiff(file.name, before, prefix, insertion.text),
      ...target(open.root, file.name, insertion.section),
    } as const;
    open.pending.reviewed = { view, file, text: after };
    return view;
  }

  async apply(
    admission: RepoLessonAdmission,
    offerId: string,
    previewId: string,
  ): Promise<RepoLessonResult> {
    if (!admission.local) return refusal(availableOnlyLocally);
    const open = await this.#open(admission, offerId);
    if (open === undefined) return refusal("This repository lesson is unavailable.");
    if (open.root.plan) return refusal("Plan access cannot apply repository lessons.");
    const reviewed = open.pending.reviewed;
    if (reviewed?.view.previewId !== previewId)
      return refusal("Preview the current rule before applying it.");
    const key = `${open.root.identity.device}:${open.root.identity.inode}`;
    if (this.#writing.has(key)) return refusal("Another repository lesson is being applied here.");
    this.#writing.add(key);
    open.pending.applying = true;
    try {
      const result = await writeRepoLessonFile(
        {
          ...open.root,
          current: () =>
            admission.current() &&
            open.root.current() &&
            this.#options.offers.find(admission.windowId, offerId) === open.offer &&
            open.pending.reviewed === reviewed,
        },
        reviewed.file,
        reviewed.text,
      );
      if (result === "stale") {
        if (open.pending.reviewed === reviewed) open.pending.reviewed = undefined;
        return refusal(`${reviewed.file.name} changed; review again.`);
      }
      if (result === "refused") return refusal(`Could not safely write ${reviewed.file.name}.`);
      this.#options.offers.claim(admission.windowId, offerId)?.settle({ status: "cancelled" });
      return { kind: "lesson-applied" };
    } finally {
      open.pending.applying = false;
      this.#writing.delete(key);
    }
  }

  async dismiss(admission: RepoLessonAdmission, offerId: string): Promise<RepoLessonResult> {
    if (!admission.local) return refusal(availableOnlyLocally);
    const offer = this.#options.offers.find(admission.windowId, offerId);
    if (offer?.kind !== "repo-lesson" || !admission.current())
      return refusal("This repository lesson is unavailable.");
    if (this.#pending.get(offerId)?.applying === true) return refusal(applyingLesson);
    this.#options.offers.claim(admission.windowId, offerId)?.settle({ status: "cancelled" });
    return { kind: "lesson-dismissed" };
  }

  async #open(admission: RepoLessonAdmission, id: string) {
    const offer = this.#options.offers.find(admission.windowId, id);
    const pending = this.#pending.get(id);
    if (offer?.kind !== "repo-lesson" || pending === undefined) return undefined;
    const root = await this.#options.root(admission, offer, pending.findingCheckout);
    if (
      root === undefined ||
      !admission.current() ||
      !sameBinding(pending.root, root) ||
      this.#options.offers.find(admission.windowId, id) !== offer
    )
      return undefined;
    return { root, offer, pending };
  }
}

function insertionDiff(
  name: string,
  before: string | undefined,
  prefix: string,
  inserted: string,
): string {
  const eol = /\r\n|\n|\r/u;
  const lines = prefix === "" ? [] : prefix.split(eol);
  const ended = lines.at(-1) === "";
  const additions = inserted.split(eol).slice(0, -1);
  const previous = lines.at(-1);
  const beforeHeader = before === undefined ? "/dev/null" : `a/${name}`;
  // When the original lacked a final newline, the patch replaces its last
  // line with identical text plus the separator before the new bullet.
  const joinsLastLine = previous !== undefined && !ended;
  if (joinsLastLine) additions[0] = previous + additions[0];
  const oldCount = joinsLastLine ? 1 : 0;
  const oldStart = joinsLastLine ? lines.length : Math.max(0, lines.length - 1);
  const newStart = joinsLastLine ? oldStart : oldStart + 1;
  return [
    `--- ${beforeHeader}`,
    `+++ b/${name}`,
    `@@ -${oldStart},${oldCount} +${newStart},${additions.length} @@`,
    ...(joinsLastLine ? [`-${previous}`, "\\ No newline at end of file"] : []),
    ...additions.map((line) => `+${line}`),
  ].join("\n");
}
