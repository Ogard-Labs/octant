import { MAX_PROVIDER_TOOL_RESULT_BYTES } from "@octant/contracts";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import type { ThreadLifecycleToolOutcome } from "./threadLifecyclePort";

/**
 * Leave 1 KiB headroom under `MAX_PROVIDER_TOOL_RESULT_BYTES` (64 KiB) after
 * `deliverStructuredRead` wraps the JSON payload in `frameExternalContentForModel`
 * and `boundedToolAnswer` JSON-encodes that framed string.
 */
const MAX_FRAMED_SIBLING_READ_BYTES = MAX_PROVIDER_TOOL_RESULT_BYTES - 1_024;

function framedSiblingPayloadBytes(payload: unknown): number {
  const framed = frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: "sibling-thread",
    body: JSON.stringify(payload),
    section: "tool-results",
  });
  return Buffer.byteLength(JSON.stringify(framed.text), "utf8");
}

function safeCharPrefix(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let end = maxChars;
  if (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return text.slice(0, end);
}

export function fitTextToFramedBudget(
  fullText: string,
  maxChars: number,
  buildPayload: (text: string) => unknown,
): { readonly text: string; readonly truncated: boolean } {
  const candidate = safeCharPrefix(fullText, maxChars);
  if (framedSiblingPayloadBytes(buildPayload(candidate)) <= MAX_FRAMED_SIBLING_READ_BYTES) {
    return { text: candidate, truncated: candidate.length < fullText.length };
  }
  let lo = 0;
  let hi = candidate.length;
  while (lo < hi) {
    const rawMid = Math.ceil((lo + hi) / 2);
    let mid = rawMid;
    let steppedUp = false;
    if (mid < candidate.length) {
      const code = candidate.charCodeAt(mid - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        if (mid - 1 > lo) {
          mid -= 1;
        } else if (mid + 1 <= hi) {
          mid += 1;
          steppedUp = true;
        } else {
          break;
        }
      }
    }
    if (
      framedSiblingPayloadBytes(buildPayload(candidate.slice(0, mid))) <=
      MAX_FRAMED_SIBLING_READ_BYTES
    ) {
      lo = mid;
    } else {
      hi = steppedUp ? rawMid - 1 : mid - 1;
    }
  }
  return { text: candidate.slice(0, lo), truncated: lo < fullText.length };
}

/** One transcript item a paged read can return, oldest first. */
export interface TranscriptPageEntry {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly kind?: string;
}

/** The paging fields of `octant_threads` `read`, as the tool decoded them. */
export interface TranscriptPageRequest {
  readonly view?: "messages" | "activity";
  readonly afterPosition?: number;
  readonly beforePosition?: number;
  readonly limit?: number;
  readonly itemId?: string;
  readonly textOffset?: number;
  readonly maxCharsPerItem?: number;
}

function ok(result: unknown): ThreadLifecycleToolOutcome {
  return { result, isError: false };
}

function fail(error: string, message: string): ThreadLifecycleToolOutcome {
  return { result: { status: "refused", error, message }, isError: true };
}

/**
 * One page of a thread's transcript, the same for every mode: the newest
 * `limit` items by default, `beforePosition` back toward the first item,
 * `afterPosition` forward from one, or one item from `textOffset`. A page
 * never passes the framed tool-result budget; it keeps whole items in the
 * direction it scans, so `earlierPosition` and `nextPosition` resume without
 * a gap.
 */
export function pageTranscript(page: {
  readonly reference: string;
  readonly title: string;
  /** Already narrowed to the requested view. */
  readonly entries: ReadonlyArray<TranscriptPageEntry>;
  readonly input: TranscriptPageRequest;
}): ThreadLifecycleToolOutcome {
  const { reference, title, input } = page;
  const filtered = page.entries;
  const maxChars = Math.min(20_000, Math.max(100, input.maxCharsPerItem ?? 4_000));
  if (input.itemId !== undefined) {
    const found = filtered.find((entry) => entry.id === input.itemId);
    if (found === undefined) return fail("item-not-found", "Transcript item not found.");
    const offset = Math.max(0, input.textOffset ?? 0);
    const remaining = found.text.slice(offset);
    const buildItemPayload = (text: string) => {
      const nextTextOffset =
        offset + text.length < found.text.length ? offset + text.length : undefined;
      return {
        status: "read",
        reference,
        item: { id: found.id, role: found.role, text },
        ...(nextTextOffset === undefined ? {} : { nextTextOffset }),
      };
    };
    const fitted = fitTextToFramedBudget(remaining, maxChars, buildItemPayload);
    return ok(buildItemPayload(fitted.text));
  }
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  let indexed = filtered.map((entry, position) => ({ ...entry, position }));
  const afterPosition = input.afterPosition;
  const beforePosition = input.beforePosition;
  if (afterPosition !== undefined) {
    indexed = indexed.filter((entry) => entry.position > afterPosition).slice(0, limit);
  } else if (beforePosition !== undefined) {
    indexed = indexed.filter((entry) => entry.position < beforePosition).slice(-limit);
  } else {
    indexed = indexed.slice(-limit);
  }
  type PaginatedTranscriptItem = {
    readonly position: number;
    readonly id: string;
    readonly role: string;
    readonly kind?: string;
    readonly text: string;
    readonly nextTextOffset?: number;
  };
  const toItem = (entry: (typeof indexed)[number], text: string): PaginatedTranscriptItem => ({
    position: entry.position,
    id: entry.id,
    role: entry.role,
    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
    text,
    ...(text.length < entry.text.length ? { nextTextOffset: text.length } : {}),
  });
  const candidateItems = indexed.map((entry) =>
    toItem(entry, safeCharPrefix(entry.text, maxChars)),
  );
  const view = input.view ?? "messages";
  const buildPage = (pageItems: ReadonlyArray<PaginatedTranscriptItem>, pageTruncated: boolean) => {
    const firstPos = pageItems[0]?.position;
    const lastPos = pageItems.at(-1)?.position;
    return {
      status: "read",
      reference,
      title,
      view,
      totalItems: filtered.length,
      items: pageItems,
      ...(firstPos !== undefined && firstPos > 0 ? { earlierPosition: firstPos } : {}),
      ...(lastPos !== undefined && lastPos + 1 < filtered.length ? { nextPosition: lastPos } : {}),
      ...(pageTruncated ? { truncated: true } : {}),
    };
  };
  if (
    framedSiblingPayloadBytes(buildPage(candidateItems, false)) <= MAX_FRAMED_SIBLING_READ_BYTES
  ) {
    return ok(buildPage(candidateItems, false));
  }
  // Keep as many complete entries as fit the framed 64 KiB budget in the
  // requested scan direction so earlierPosition / nextPosition always resume
  // seamlessly without dropping the page.
  const kept: PaginatedTranscriptItem[] = [];
  if (afterPosition !== undefined) {
    for (const item of candidateItems) {
      const next = [...kept, item];
      if (framedSiblingPayloadBytes(buildPage(next, true)) <= MAX_FRAMED_SIBLING_READ_BYTES) {
        kept.push(item);
      } else {
        break;
      }
    }
  } else {
    for (let index = candidateItems.length - 1; index >= 0; index -= 1) {
      const item = candidateItems[index];
      if (item === undefined) continue;
      const next = [item, ...kept];
      if (framedSiblingPayloadBytes(buildPage(next, true)) <= MAX_FRAMED_SIBLING_READ_BYTES) {
        kept.unshift(item);
      } else {
        break;
      }
    }
  }
  if (kept.length === 0 && indexed.length > 0) {
    const solo = afterPosition !== undefined ? indexed[0] : indexed.at(-1);
    if (solo !== undefined) {
      const fitted = fitTextToFramedBudget(solo.text, maxChars, (text) =>
        buildPage([toItem(solo, text)], true),
      );
      kept.push(toItem(solo, fitted.text));
    }
  }
  return ok(buildPage(kept, true));
}
