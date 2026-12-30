import { useCallback, useEffect, useRef, useState } from "react";

export const CANVAS_EDIT_UNDO_LIMIT = 100;
export const CANVAS_EDIT_COALESCE_MS = 600;
export const CANVAS_EDIT_IDLE_SETTLE_MS = 2_500;

export type CanvasEditCommitOutcome =
  | { readonly kind: "accepted"; readonly nextSequence: number }
  | { readonly kind: "stale"; readonly message: string }
  | { readonly kind: "denied"; readonly message: string };

export interface CanvasEditSessionOptions<T> {
  /** Authoritative value from the current Canvas head version. */
  readonly baseValue: T;
  /** Current authoritative head sequence. */
  readonly baseSequence: number;
  /** Whether local editing is currently permitted (head version & write-capable). */
  readonly editable: boolean;
  /** Persist the settled draft to the host as one immutable version. */
  readonly onCommit: (draft: T, expectedSequence: number) => Promise<CanvasEditCommitOutcome>;
  readonly undoLimit?: number;
  readonly coalesceMs?: number;
  readonly settleMs?: number;
  readonly now?: () => number;
}

export interface CanvasEditSession<T> {
  readonly draft: T;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly staleConflict: string | undefined;
  readonly errorMessage: string | undefined;
  /** Apply a local edit; coalesces rapid edits sharing `coalesceKey` within 600ms. */
  readonly edit: (next: T | ((previous: T) => T), coalesceKey?: string) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  /** Current synchronous local draft (never stale across async boundaries). */
  readonly getDraft: () => T;
  /** Pinned base sequence of the current local buffer (never advances while dirty). */
  readonly getBaseSequence: () => number;
  /** Whether unsaved edits or an in-flight commit remain pending right now. */
  readonly hasPendingWork: () => boolean;
  /**
   * Commit pending changes immediately (e.g. Cmd+S, blur, or before leaving).
   * Pass `{ drain: true }` to keep flushing follow-up edits made during an in-flight save
   * until the buffer is clean or a commit fails.
   */
  readonly flush: (options?: { readonly drain?: boolean }) => Promise<boolean>;
  /**
   * The host wrote this sequence for the person's own click (a proposed deck).
   * When it arrives, what stood before stays one Undo away, as with an edit.
   */
  readonly takeOwnStep: (sequence: number) => void;
  /** Discard local unsaved edits and adopt the latest authoritative baseValue. */
  readonly discard: () => void;
  /**
   * Discard local unsaved edits ONLY if the current synchronous draft is still `expectedDraft`
   * and no commit is in flight (returns true when cleared, false if a newer edit intervened).
   */
  readonly discardIfUnchanged: (expectedDraft: T) => boolean;
  /** Handle Cmd+Z / Ctrl+Z and Shift+Cmd+Z / Ctrl+Y inside editable surfaces. */
  readonly handleKeyDown: (event: {
    readonly key: string;
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly preventDefault: () => void;
  }) => boolean;
}

interface UndoSnapshot<T> {
  readonly value: T;
  readonly coalesceKey?: string;
  readonly recordedAt: number;
}

/**
 * Shared local-first editing buffer for structured artifact editors (documents,
 * spreadsheets, mockups, flows). Keystrokes and drags stay instant in local
 * memory with 100-step undo/redo and 600ms coalescing, then flush to one
 * immutable journal version on explicit save, 2.5s idle settle, or blur.
 *
 * A `stale-version` answer never discards the local draft: the buffer stays
 * dirty and surfaces `staleConflict` so the person keeps their unsaved work.
 */
export function useCanvasEditSession<T>(
  options: CanvasEditSessionOptions<T>,
): CanvasEditSession<T> {
  const undoLimit = options.undoLimit ?? CANVAS_EDIT_UNDO_LIMIT;
  const coalesceMs = options.coalesceMs ?? CANVAS_EDIT_COALESCE_MS;
  const settleMs = options.settleMs ?? CANVAS_EDIT_IDLE_SETTLE_MS;
  const now = options.now ?? Date.now;

  const [draft, setDraft] = useState<T>(options.baseValue);
  const [undoStack, setUndoStack] = useState<ReadonlyArray<UndoSnapshot<T>>>([]);
  const [redoStack, setRedoStack] = useState<ReadonlyArray<T>>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [staleConflict, setStaleConflict] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const undoStackRef = useRef(undoStack);
  undoStackRef.current = undoStack;
  const redoStackRef = useRef(redoStack);
  redoStackRef.current = redoStack;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const editableRef = useRef(options.editable);
  editableRef.current = options.editable;
  const onCommitRef = useRef(options.onCommit);
  onCommitRef.current = options.onCommit;
  const sequenceRef = useRef(options.baseSequence);
  const committedBaseRef = useRef<T>(options.baseValue);
  const baseValueRef = useRef<T>(options.baseValue);
  baseValueRef.current = options.baseValue;
  const baseSequenceRef = useRef(options.baseSequence);
  baseSequenceRef.current = options.baseSequence;
  const lastLocalCommitSequenceRef = useRef<number | undefined>(undefined);
  const ownStepSequenceRef = useRef<number | undefined>(undefined);
  const pendingExternalRevisionRef = useRef<
    { readonly sequence: number; readonly value: T } | undefined
  >(undefined);
  const syncedBaseRef = useRef<{ readonly value: T; readonly sequence: number }>({
    value: options.baseValue,
    sequence: options.baseSequence,
  });
  const lastCoalesceRef = useRef<{ readonly key: string; readonly at: number } | undefined>(
    undefined,
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingFlushRef = useRef(false);
  const inFlightFlushRef = useRef<Promise<boolean> | null>(null);
  const inFlightCommitRef = useRef(false);

  // Sync external head updates only when the local buffer is clean so an
  // in-progress edit is never overwritten silently and its pinned base sequence
  // never advances past the revision it was edited from. When an update echoes
  // back our own local commit sequence, keep the undo/redo stack intact.
  useEffect(() => {
    if (
      Object.is(syncedBaseRef.current.value, options.baseValue) &&
      syncedBaseRef.current.sequence === options.baseSequence
    ) {
      return;
    }
    syncedBaseRef.current = {
      value: options.baseValue,
      sequence: options.baseSequence,
    };
    const isOwnCommitEcho =
      options.baseValue !== undefined &&
      lastLocalCommitSequenceRef.current !== undefined &&
      options.baseSequence === lastLocalCommitSequenceRef.current;
    const isOwnStep =
      options.baseValue !== undefined && options.baseSequence === ownStepSequenceRef.current;
    if (!dirtyRef.current) {
      const before = committedBaseRef.current;
      sequenceRef.current = options.baseSequence;
      committedBaseRef.current = options.baseValue;
      pendingExternalRevisionRef.current = undefined;
      draftRef.current = options.baseValue;
      setDraft(options.baseValue);
      setStaleConflict(undefined);
      if (isOwnStep) {
        ownStepSequenceRef.current = undefined;
        lastCoalesceRef.current = undefined;
        const nextUndo = [...undoStackRef.current, { value: before, recordedAt: Date.now() }].slice(
          -undoLimit,
        );
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        setUndoStack(nextUndo);
        setRedoStack([]);
      } else if (!isOwnCommitEcho) {
        lastLocalCommitSequenceRef.current = undefined;
        undoStackRef.current = [];
        redoStackRef.current = [];
        setUndoStack([]);
        setRedoStack([]);
      }
      return;
    }

    // While dirty, keep the local draft and pinned base sequence intact, but
    // record any authoritative head update that is not our own commit echo so
    // undo/redo cannot falsely mark a superseded local base clean.
    if (
      !isOwnCommitEcho &&
      (options.baseSequence > sequenceRef.current ||
        (options.baseSequence === sequenceRef.current &&
          !Object.is(options.baseValue, committedBaseRef.current)))
    ) {
      pendingExternalRevisionRef.current = {
        sequence: options.baseSequence,
        value: options.baseValue,
      };
    } else if (
      pendingExternalRevisionRef.current !== undefined &&
      options.baseSequence === sequenceRef.current &&
      pendingExternalRevisionRef.current.sequence <= options.baseSequence &&
      (isOwnCommitEcho || Object.is(options.baseValue, committedBaseRef.current))
    ) {
      pendingExternalRevisionRef.current = undefined;
    }
  }, [options.baseSequence, options.baseValue, undoLimit]);

  const takeOwnStep = useCallback((sequence: number) => {
    ownStepSequenceRef.current = sequence;
  }, []);

  const getDraft = useCallback(() => draftRef.current, []);

  const getBaseSequence = useCallback(() => sequenceRef.current, []);

  const hasPendingWork = useCallback(
    () => dirtyRef.current || inFlightFlushRef.current !== null || savingRef.current,
    [],
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const flushRef = useRef<(flushOptions?: { readonly drain?: boolean }) => Promise<boolean>>(
    async () => true,
  );

  const flush = useCallback(
    async (flushOptions?: { readonly drain?: boolean }): Promise<boolean> => {
      const drain = flushOptions?.drain === true;
      clearTimer();
      if (inFlightFlushRef.current !== null) {
        pendingFlushRef.current = true;
        const prior = await inFlightFlushRef.current;
        if (!prior) return false;
        if (inFlightFlushRef.current !== null) {
          return flushRef.current(flushOptions);
        }
        if (!dirtyRef.current || !editableRef.current) return !dirtyRef.current;
        return flushRef.current(flushOptions);
      }
      if (!dirtyRef.current || !editableRef.current) return !dirtyRef.current;
      const run = (async (): Promise<boolean> => {
        setSaving(true);
        savingRef.current = true;
        pendingFlushRef.current = false;
        setErrorMessage(undefined);
        const snapshotToCommit = draftRef.current;
        const externalBeforeCommit = pendingExternalRevisionRef.current;
        inFlightCommitRef.current = true;
        let shouldFollowUp = false;
        try {
          const outcome = await onCommitRef.current(snapshotToCommit, sequenceRef.current);
          if (outcome.kind === "accepted") {
            sequenceRef.current = outcome.nextSequence;
            lastLocalCommitSequenceRef.current = outcome.nextSequence;
            committedBaseRef.current = snapshotToCommit;
            if (
              pendingExternalRevisionRef.current === externalBeforeCommit ||
              (pendingExternalRevisionRef.current !== undefined &&
                pendingExternalRevisionRef.current.sequence <= outcome.nextSequence)
            ) {
              pendingExternalRevisionRef.current = undefined;
            }
            setStaleConflict(undefined);
            // Only clear dirty if no newer edit landed while the commit was in flight.
            if (Object.is(draftRef.current, snapshotToCommit)) {
              clearTimer();
              pendingFlushRef.current = false;
              const pendingExternal = pendingExternalRevisionRef.current;
              if (pendingExternal !== undefined) {
                sequenceRef.current = pendingExternal.sequence;
                committedBaseRef.current = pendingExternal.value;
                lastLocalCommitSequenceRef.current = undefined;
                pendingExternalRevisionRef.current = undefined;
                draftRef.current = pendingExternal.value;
                undoStackRef.current = [];
                redoStackRef.current = [];
                setDraft(pendingExternal.value);
                setUndoStack([]);
                setRedoStack([]);
              }
              setDirty(false);
              dirtyRef.current = false;
            } else {
              setDirty(true);
              dirtyRef.current = true;
              shouldFollowUp = true;
            }
            return true;
          }
          if (outcome.kind === "stale") {
            setStaleConflict(outcome.message);
            return false;
          }
          setErrorMessage(outcome.message);
          return false;
        } catch {
          setErrorMessage("Could not save changes to this artifact.");
          return false;
        } finally {
          setSaving(false);
          savingRef.current = false;
          inFlightCommitRef.current = false;
          inFlightFlushRef.current = null;
          if (shouldFollowUp && dirtyRef.current && editableRef.current) {
            if (pendingFlushRef.current) {
              pendingFlushRef.current = false;
              void flushRef.current();
            } else if (!drain && timerRef.current === undefined && settleMs > 0) {
              timerRef.current = setTimeout(() => {
                void flushRef.current();
              }, settleMs);
            }
          }
        }
      })();
      inFlightFlushRef.current = run;
      const ok = await run;
      if (!ok) return false;
      if (drain && (inFlightFlushRef.current !== null || dirtyRef.current)) {
        if (!editableRef.current) return !dirtyRef.current;
        return flushRef.current(flushOptions);
      }
      return true;
    },
    [clearTimer, settleMs],
  );
  flushRef.current = flush;

  const scheduleSettle = useCallback(() => {
    clearTimer();
    if (settleMs <= 0) return;
    timerRef.current = setTimeout(() => {
      void flush();
    }, settleMs);
  }, [clearTimer, flush, settleMs]);

  // On unmount, cancel any pending idle timer and flush unsaved dirty edits so
  // navigating away (e.g. clicking "All artifacts") before the 2.5s settle
  // window never silently drops local changes.
  useEffect(
    () => () => {
      clearTimer();
      if (dirtyRef.current && editableRef.current && !savingRef.current) {
        void onCommitRef.current(draftRef.current, sequenceRef.current).catch(() => undefined);
      }
    },
    [clearTimer],
  );

  const edit = useCallback(
    (next: T | ((previous: T) => T), coalesceKey?: string) => {
      if (!options.editable) return;
      // Adopt a newly loaded base value synchronously if an edit lands before
      // the passive sync effect flushes after `baseValue` transitions from undefined.
      // Record the adopted pair so the delayed passive effect for this render
      // does not later overwrite a fast commit back to the pre-edit snapshot.
      if (
        !dirtyRef.current &&
        draftRef.current === undefined &&
        baseValueRef.current !== undefined
      ) {
        syncedBaseRef.current = {
          value: baseValueRef.current,
          sequence: baseSequenceRef.current,
        };
        draftRef.current = baseValueRef.current;
        committedBaseRef.current = baseValueRef.current;
        sequenceRef.current = baseSequenceRef.current;
      }
      const previous = draftRef.current;
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(previous) : next;
      if (Object.is(resolved, previous)) return;

      const at = now();
      const last = lastCoalesceRef.current;
      const shouldCoalesce =
        coalesceKey !== undefined &&
        last !== undefined &&
        last.key === coalesceKey &&
        at - last.at <= coalesceMs;

      if (!shouldCoalesce) {
        const entry: UndoSnapshot<T> = {
          value: previous,
          recordedAt: at,
          ...(coalesceKey === undefined ? {} : { coalesceKey }),
        };
        const appended = [...undoStackRef.current, entry];
        const nextUndo =
          appended.length > undoLimit ? appended.slice(appended.length - undoLimit) : appended;
        undoStackRef.current = nextUndo;
        setUndoStack(nextUndo);
      }
      lastCoalesceRef.current = coalesceKey === undefined ? undefined : { key: coalesceKey, at };
      redoStackRef.current = [];
      setRedoStack([]);
      setDraft(resolved);
      draftRef.current = resolved;
      setDirty(true);
      dirtyRef.current = true;
      setErrorMessage(undefined);
      scheduleSettle();
    },
    [coalesceMs, now, options.editable, scheduleSettle, undoLimit],
  );

  const undo = useCallback(() => {
    if (!options.editable) return;
    lastCoalesceRef.current = undefined;
    const stack = undoStackRef.current;
    const target = stack.at(-1);
    if (target === undefined) return;
    const current = draftRef.current;
    const remaining = stack.slice(0, -1);
    const nextRedo = [...redoStackRef.current, current];
    undoStackRef.current = remaining;
    redoStackRef.current = nextRedo;
    draftRef.current = target.value;
    // Stay dirty while a commit is in flight or while an unadopted external
    // revision is ahead of the pinned local base, even if target matches committedBaseRef.
    const stillDirty =
      inFlightCommitRef.current ||
      pendingExternalRevisionRef.current !== undefined ||
      !Object.is(target.value, committedBaseRef.current);
    dirtyRef.current = stillDirty;
    setUndoStack(remaining);
    setRedoStack(nextRedo);
    setDraft(target.value);
    setDirty(stillDirty);
    if (stillDirty) scheduleSettle();
    else clearTimer();
  }, [clearTimer, options.editable, scheduleSettle]);

  const redo = useCallback(() => {
    if (!options.editable) return;
    lastCoalesceRef.current = undefined;
    const stack = redoStackRef.current;
    const target = stack.at(-1);
    if (target === undefined) return;
    const current = draftRef.current;
    const remaining = stack.slice(0, -1);
    const appended = [...undoStackRef.current, { value: current, recordedAt: now() }];
    const nextUndo =
      appended.length > undoLimit ? appended.slice(appended.length - undoLimit) : appended;
    undoStackRef.current = nextUndo;
    redoStackRef.current = remaining;
    draftRef.current = target;
    // Stay dirty while a commit is in flight or while an unadopted external
    // revision is ahead of the pinned local base, even if target matches committedBaseRef.
    const stillDirty =
      inFlightCommitRef.current ||
      pendingExternalRevisionRef.current !== undefined ||
      !Object.is(target, committedBaseRef.current);
    dirtyRef.current = stillDirty;
    setUndoStack(nextUndo);
    setRedoStack(remaining);
    setDraft(target);
    setDirty(stillDirty);
    if (stillDirty) scheduleSettle();
    else clearTimer();
  }, [clearTimer, now, options.editable, scheduleSettle, undoLimit]);

  const discard = useCallback(() => {
    clearTimer();
    pendingFlushRef.current = false;
    lastCoalesceRef.current = undefined;
    lastLocalCommitSequenceRef.current = undefined;
    pendingExternalRevisionRef.current = undefined;
    const latestSequence = baseSequenceRef.current;
    const latestValue = baseValueRef.current;
    sequenceRef.current = latestSequence;
    committedBaseRef.current = latestValue;
    syncedBaseRef.current = { value: latestValue, sequence: latestSequence };
    setDraft(latestValue);
    draftRef.current = latestValue;
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoStack([]);
    setRedoStack([]);
    setDirty(false);
    dirtyRef.current = false;
    setStaleConflict(undefined);
    setErrorMessage(undefined);
  }, [clearTimer]);

  const discardIfUnchanged = useCallback(
    (expectedDraft: T): boolean => {
      if (
        !Object.is(draftRef.current, expectedDraft) ||
        inFlightFlushRef.current !== null ||
        inFlightCommitRef.current
      ) {
        return false;
      }
      discard();
      return true;
    },
    [discard],
  );

  const handleKeyDown = useCallback(
    (event: {
      readonly key: string;
      readonly metaKey: boolean;
      readonly ctrlKey: boolean;
      readonly shiftKey: boolean;
      readonly preventDefault: () => void;
    }): boolean => {
      if (!options.editable) return false;
      const primary = event.metaKey || event.ctrlKey;
      if (!primary) return false;
      const lower = event.key.toLowerCase();
      if (lower === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return true;
      }
      if (lower === "y" && event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        redo();
        return true;
      }
      if (lower === "s") {
        event.preventDefault();
        void flush();
        return true;
      }
      return false;
    },
    [flush, options.editable, redo, undo],
  );

  return {
    draft,
    dirty,
    saving,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    staleConflict,
    errorMessage,
    edit,
    undo,
    redo,
    getDraft,
    getBaseSequence,
    hasPendingWork,
    flush,
    takeOwnStep,
    discard,
    discardIfUnchanged,
    handleKeyDown,
  };
}
