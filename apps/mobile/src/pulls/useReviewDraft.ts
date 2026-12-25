import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import type { PullRequestDetailTab } from "../navigation/routes";
import {
  emptyReview,
  reviewOnHead,
  type ReviewDraft,
  type ReviewDrafts,
  type ReviewScope,
} from "./reviewDrafts";

export function useReviewDraft(
  store: ReviewDrafts,
  scope: ReviewScope,
  observed: CodeProjectPullRequestDetailObserved | undefined,
  initialTab: PullRequestDetailTab | undefined,
  actionContextCurrent: boolean,
) {
  const read = () => store.read(scope);
  const saved = useSyncExternalStore(store.subscribe, read, read);
  const ready = useSyncExternalStore(store.subscribe, store.ready, store.ready);
  const headSha = observed?.headSha ?? "";
  const files = observed?.files ?? [];
  const draft =
    saved === undefined
      ? emptyReview(headSha, files.length)
      : observed
        ? reviewOnHead(saved, headSha, files)
        : saved;
  // Explicit links open the requested tab. An ordinary visit returns to the file.
  const [destination, setDestination] = useState<
    | {
        readonly tab: PullRequestDetailTab;
        readonly path?: string | undefined;
      }
    | undefined
  >(initialTab && { tab: initialTab });
  const { tab, path } = destination ?? draft;
  const openedDiffPath = observed ? path : undefined;
  const canRecord = ready && actionContextCurrent;
  useEffect(() => {
    if (!canRecord || !observed?.headSha) return;
    const previous = store.read(scope);
    if (previous && previous.headSha !== observed.headSha) {
      store.save(scope, reviewOnHead(previous, observed.headSha, observed.files));
    }
  }, [observed, canRecord, scope, store]);

  const change = (patch: Partial<ReviewDraft>) => {
    if (!canRecord || !observed) return;
    const current = read() ?? draft;
    // An older screen's in-flight action may finish after a new revision has opened.
    if (current.headSha !== headSha) return;
    store.save(scope, { ...current, tab, ...patch });
  };
  const setTab = (next: PullRequestDetailTab) => {
    setDestination({ tab: next });
    if (saved) change({ tab: next, path: undefined });
  };
  const setOpenedDiffPath = (path: string | undefined) => {
    // A read-only page can still display its diff without replacing a live review.
    if (!headSha || !canRecord || (saved && saved.headSha !== headSha)) {
      setDestination({ tab, path });
      return;
    }
    setDestination(undefined);
    change({ path });
  };
  // The detail page remounts after a file closes. Restore only once the
  // conversation and its inputs have laid out, never on later edits.
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  const placed = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const pageScroll = {
    ref: page,
    // The system's limit brings a place saved past the end of a shorter page back to its end.
    scrollToOverflowEnabled: false,
    scrollEventThrottle: 100,
    onContentSizeChange: () => {
      if (!canRecord || !observed || !page.current || placed.current === page.current) return;
      placed.current = page.current;
      const offset = draft.scrolls[tab]?.offset;
      if (offset && offset > 0) page.current.scrollTo({ y: offset, animated: false });
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (placed.current !== page.current || !page.current || !canRecord || !headSha) return;
      const offset = Math.max(0, event.nativeEvent.contentOffset.y);
      const current = read() ?? draft;
      if (
        current.headSha !== headSha ||
        current.path ||
        (current.scrolls[tab]?.offset ?? 0) === offset
      )
        return;
      store.save(
        scope,
        { ...current, tab, scrolls: { ...current.scrolls, [tab]: { offset } } },
        true,
      );
    },
  };
  const reviewed = new Set(draft.reviewed);
  const visibleFiles = draft.hideReviewed ? files.filter(({ path }) => !reviewed.has(path)) : files;
  const toggleReviewed = (path: string) => {
    const next = new Set(reviewed);
    if (!next.delete(path)) next.add(path);
    const index = visibleFiles.findIndex((file) => file.path === path);
    const nextPath =
      draft.hideReviewed && next.has(path)
        ? (visibleFiles[index + 1]?.path ?? visibleFiles[index - 1]?.path)
        : path;
    change({ reviewed: [...next], path: nextPath });
  };
  const setReply = (id: string, body: string | undefined) => {
    const replies = (read() ?? draft).replies.filter((reply) => reply.id !== id);
    if (body !== undefined) replies.push({ id, body });
    change({ replies });
  };
  return {
    ready,
    draft,
    change,
    pageScroll,
    tab,
    setTab,
    openedDiffPath,
    setOpenedDiffPath,
    setReply,
    reviewed,
    visibleFiles,
    toggleReviewed,
    read,
  };
}
