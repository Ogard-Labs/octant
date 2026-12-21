import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { KeptPages, KeptThreadPage } from "../keptPages";

/**
 * The page last read of the open thread, kept as it is read and drawn
 * read-only while its computer cannot be reached.
 *
 * It is kept on the first read of each thread, when the thread is left and
 * when the app leaves the front, never on every poll: sealing a page costs a
 * redaction pass and a write.
 */
export function useKeptThreadPage(input: {
  readonly selected:
    | { readonly hostId: string; readonly mode: KeptThreadPage["mode"]; readonly threadId: string }
    | undefined;
  readonly keptPages: KeptPages | undefined;
  /** What the computer last answered for the thread, in the thread's own mode. */
  readonly live: KeptThreadPage | undefined;
  /** The computer cannot be reached now. */
  readonly unreachable: boolean;
}): {
  readonly shown: KeptThreadPage | undefined;
  readonly savedAt: string | undefined;
  readonly checking: boolean;
} {
  const { selected, keptPages, live, unreachable } = input;
  const identity =
    selected === undefined ? undefined : `${selected.hostId}:${selected.mode}:${selected.threadId}`;
  const latest = useRef<{ identity: string; page: KeptThreadPage } | undefined>(undefined);
  if (identity !== undefined && live !== undefined && live.mode === selected?.mode)
    latest.current = { identity, page: live };

  const savedFirst = useRef<string | undefined>(undefined);
  const hasLive = live !== undefined;
  useEffect(() => {
    if (identity === undefined || selected === undefined || keptPages === undefined) return;
    const kept = latest.current;
    if (!hasLive || kept === undefined || kept.identity !== identity) return;
    if (savedFirst.current === identity) return;
    savedFirst.current = identity;
    void keptPages.noteThreadPage(selected.hostId, selected.mode, selected.threadId, kept.page);
    // Only the first read of each thread: later pages are kept when it is left.
  }, [hasLive, identity, keptPages, selected]);

  useEffect(() => {
    if (identity === undefined || selected === undefined || keptPages === undefined) return;
    const { hostId, mode, threadId } = selected;
    const keepLatest = () => {
      const kept = latest.current;
      if (kept !== undefined && kept.identity === identity)
        void keptPages.noteThreadPage(hostId, mode, threadId, kept.page);
    };
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") keepLatest();
    });
    return () => {
      subscription.remove();
      keepLatest();
    };
    // The thread's identity, not each page, so a poll does not seal a page.
  }, [identity, keptPages]);

  const [kept, setKept] = useState<
    { identity: string; page?: KeptThreadPage; savedAt?: string } | undefined
  >();
  useEffect(() => {
    if (identity === undefined || selected === undefined || keptPages === undefined) return;
    if (hasLive || !unreachable) return;
    let gone = false;
    void keptPages.threadPage(selected.hostId, selected.mode, selected.threadId).then((found) => {
      if (!gone) setKept({ identity, ...found });
    });
    return () => {
      gone = true;
    };
    // Once per thread while it cannot be reached.
  }, [hasLive, identity, keptPages, unreachable]);

  const shown =
    !hasLive && unreachable && kept !== undefined && kept.identity === identity ? kept : undefined;
  return {
    shown: shown?.page,
    savedAt: shown?.savedAt,
    checking:
      !hasLive &&
      unreachable &&
      keptPages !== undefined &&
      identity !== undefined &&
      shown === undefined,
  };
}
