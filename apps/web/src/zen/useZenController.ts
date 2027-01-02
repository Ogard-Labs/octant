import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { createZenClient, ZenClientFailure } from "@octant/client-runtime/zen-client";
import type {
  ZenAssistantSnapshot,
  ZenAppearance,
  ZenChecklistItemId,
  ZenCommand,
  ZenElementPayload,
  ZenFocusZone,
  ZenFocusZoneCommand,
  ZenSpace,
  ZenSpaceId,
  ZenThreadCatalogEntry,
  ZenThreadCatalogRef,
  ZenThreadContinuationTarget,
  ZenTimerAction,
  ZenViewport,
  ZenSpaceLayout,
} from "@octant/contracts/zen";
import { MAX_ZEN_BACKGROUND_BYTES } from "@octant/contracts/zen";
import { cycleZenSpace } from "@octant/domain";
import type { WindowId } from "@octant/contracts/shell";
import type { CanvasId } from "@octant/contracts/canvas";
import type { CodeCheckoutId, CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import type { ThreadId } from "@octant/contracts/thread-id";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { NavigatorAssistantState } from "../navigator/useNavigatorAssistant";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { LATER_BACKGROUND } from "../theme/laterBackground";
import { isPictureGone, PICTURE_GONE, useZenOwnPicture } from "./useZenOwnPicture";
import {
  changedAppearance,
  isSameBackground,
  type ZenAppearancePatch,
} from "./zenBackgroundChange";

export const ZEN_PRESENTATION_STORAGE_PREFIX = "octant:zen-presentation:";

/** How long a window shows its workspace before it checks that the host has its desk closed. */
export const LEFT_OPEN_CHECK_DELAY_MS = 3_000;

/** How often that check is tried, each wait twice the last, while the host does not answer. */
export const LEFT_OPEN_CHECK_ATTEMPTS = 5;

/** How long one check may go unanswered. Opening the desk waits for a running check, never longer. */
export const LEFT_OPEN_CHECK_ANSWER_MS = 2_000;

/** What a person is told who opened another space before this one had what was meant for it. */
const PICTURE_LEFT_BEHIND = "That picture was not added, because another space opened first.";
const CHANGE_LEFT_BEHIND = "That change was not saved, because another space opened first.";

export interface ZenPresentationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface UseZenControllerOptions {
  readonly client?: ZenClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly windowId?: WindowId;
  readonly storage?: ZenPresentationStorage;
  /**
   * False when the bundled Zen plugin is switched off. Zen then cannot be
   * entered, reports itself inactive and never asks for recovery, and a Zen
   * that was open closes. Layouts and backgrounds stay with the host.
   */
  readonly enabled?: boolean;
  /**
   * The host's current Navigator state. When provided, Zen waits until
   * Navigator is ready before asking the host to bind the conversation and
   * automatically re-ensures when Navigator becomes ready or changes its
   * configured model while the Zen Navigator panel is open.
   */
  readonly navigatorAssistantState?: NavigatorAssistantState;
}

function defaultStorage(): ZenPresentationStorage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function readPresentationActive(
  storage: ZenPresentationStorage | undefined,
  windowId: WindowId | undefined,
): boolean {
  if (storage === undefined || windowId === undefined) return false;
  try {
    return storage.getItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`) === "active";
  } catch {
    return false;
  }
}

function writePresentationActive(
  storage: ZenPresentationStorage | undefined,
  windowId: WindowId | undefined,
  active: boolean,
): void {
  if (storage === undefined || windowId === undefined) return;
  try {
    const key = `${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`;
    if (active) storage.setItem(key, "active");
    else storage.removeItem(key);
  } catch {
    // ignore quota / private-mode failures
  }
}

/**
 * Records a desk the host still has open as closed, for a window that is not
 * showing it. Returns the space as the host now has it, or undefined when the
 * desk may still be open there, a host that does not answer in time included.
 */
async function closeDeskLeftOpen(
  client: ZenClient,
  stillClosed: () => boolean,
): Promise<ZenSpace | null | undefined> {
  let expired = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const unanswered = new Promise<undefined>((resolve) => {
    deadline = setTimeout(() => {
      expired = true;
      resolve(undefined);
    }, LEFT_OPEN_CHECK_ANSWER_MS);
  });
  try {
    return await Promise.race([
      askToCloseDesk(client, () => !expired && stillClosed()),
      unanswered,
    ]);
  } finally {
    clearTimeout(deadline);
  }
}

async function askToCloseDesk(
  client: ZenClient,
  stillClosed: () => boolean,
): Promise<ZenSpace | null | undefined> {
  try {
    const { space } = await client.bootstrap();
    if (space === null || !space.active) return space;
    if (!stillClosed()) return undefined;
    const result = await client.command({
      command: "set-presentation",
      spaceId: space.spaceId,
      expectedVersion: space.version,
      active: false,
    });
    return "result" in result && result.result === "mutation" ? result.space : undefined;
  } catch {
    // Nothing on screen depends on it. The caller asks again.
    return undefined;
  }
}

export function useZenController(options: UseZenControllerOptions) {
  const storage = options.storage ?? defaultStorage();
  const fallbackClient = useMemo(
    () =>
      options.serverUrl !== undefined && options.windowCapability !== undefined
        ? createZenClient({
            baseUrl: options.serverUrl,
            fetch: globalThis.fetch,
            windowCapability: options.windowCapability,
          })
        : undefined,
    [options.serverUrl, options.windowCapability],
  );
  const client = options.client ?? fallbackClient;
  const windowId = options.windowId;
  const enabled = options.enabled ?? true;

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [active, setActive] = useState(false);
  const [space, setSpace] = useState<ZenSpace | null>(null);
  const [focusZone, setFocusZone] = useState<ZenFocusZone | null>(null);
  const presentationSpace = useRef<ZenSpace | null>(null);
  const presentationQueue = useRef<
    Array<{
      readonly next: {
        readonly active?: boolean;
        readonly barCollapsed?: boolean;
        readonly layout?: ZenSpaceLayout;
      };
      readonly exitGate?: boolean;
    }>
  >([]);
  const presentationRunning = useRef(false);
  const [barCollapsed, setBarCollapsedState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recoveryNeeded, setRecoveryNeeded] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [threadPickerOpen, setThreadPickerOpen] = useState(false);
  const [threadEntries, setThreadEntries] = useState<ReadonlyArray<ZenThreadCatalogEntry>>([]);
  const [threadQuery, setThreadQuery] = useState("");
  const [panelBusy, setPanelBusy] = useState(false);
  const activePanelOperations = useRef(0);
  const [assistantOpen, setAssistantOpenState] = useState(false);
  const assistantOpenRef = useRef(false);
  const [assistant, setAssistant] = useState<ZenAssistantSnapshot | null>(null);
  const ensuredNavigatorKey = useRef<string | undefined>(undefined);
  const ensuredSpaceId = useRef<string | undefined>(undefined);
  const assistantEnsureGeneration = useRef(0);
  const releaseAssistantEnsureBusy = useRef<(() => void) | undefined>(undefined);
  const navigatorState = options.navigatorAssistantState;
  const navigatorStateRef = useRef(navigatorState);
  navigatorStateRef.current = navigatorState;
  const navigatorReadyKey =
    navigatorState?.kind === "ready"
      ? navigatorState.snapshot.defaultProvider === null
        ? "ready"
        : `${String(navigatorState.snapshot.defaultProvider.providerInstanceId)}/${String(navigatorState.snapshot.defaultProvider.modelId)}`
      : undefined;
  const activeSpaceId = space === null ? undefined : String(space.spaceId);
  // The look as the person has it, from a press until the host has answered for
  // it: the next press is a change to what is seen, not to what was saved last.
  const [choosing, setChoosing] = useState<Pick<ZenSpace, "spaceId" | "appearance">>();
  const choosingRef = useRef(choosing);
  const seenSpace = useMemo(
    () =>
      space === null || choosing === undefined || choosing.spaceId !== space.spaceId
        ? space
        : { ...space, appearance: choosing.appearance },
    [choosing, space],
  );
  const ownPicture = useZenOwnPicture(client, seenSpace, space);
  const forgetPicture = ownPicture.forget;
  const spaceMutationQueue = useRef<Promise<void>>(Promise.resolve());
  const restoring = useRef(false);
  const closingLeftOpen = useRef<Promise<void>>(Promise.resolve());
  const showsDesk = useRef(false);
  // False while the host may still count the desk as in front of this window.
  const deskClosedOnHost = useRef(false);
  // Closing the desk and removing a card are drawn before the host has them.
  // This moves when it does, for what is asked of the host about the desk.
  const [takenByHost, hostTookDesk] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    presentationSpace.current = space;
  }, [space]);

  /**
   * Keep mutations that replace the whole Zen space in server order. Pointer
   * interaction and focus can finish in the same frame; sending both against
   * one version lets the later response refresh the space back to the older
   * geometry. The ref is updated synchronously so the next queued operation
   * builds on the optimistic or accepted snapshot rather than a render that
   * has not happened yet.
   */
  const enqueueSpaceMutation = useCallback((mutation: () => Promise<void>): Promise<void> => {
    const next = spaceMutationQueue.current.then(mutation, mutation);
    spaceMutationQueue.current = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }, []);

  const adoptSpace = useCallback((next: ZenSpace) => {
    setSpace(next);
    presentationSpace.current = next;
  }, []);

  /**
   * Runs one command after those already on their way, against the space as it
   * is by then. A press on a card that stands behind another first brings it
   * forward, which moves the space's version: a command built from the space as
   * it was drawn was refused, and the press was lost.
   */
  const onCurrentSpace = useCallback(
    (run: (current: ZenSpace) => Promise<void>): Promise<void> =>
      enqueueSpaceMutation(async () => {
        const current = presentationSpace.current;
        if (current !== null) await run(current);
      }),
    [enqueueSpaceMutation],
  );

  const markActive = useCallback(
    (next: boolean) => {
      if (next) deskClosedOnHost.current = false;
      showsDesk.current = next;
      setActive(next);
      writePresentationActive(storage, windowId, next);
    },
    [storage, windowId],
  );

  const applyPresentation = useCallback(
    async (
      next: {
        readonly active?: boolean;
        readonly barCollapsed?: boolean;
        readonly layout?: ZenSpaceLayout;
      },
      exitGate: boolean = false,
    ) => {
      const previousSpace = presentationSpace.current;

      if (client === undefined || previousSpace === null) {
        if (next.active !== undefined) markActive(next.active);
        if (next.barCollapsed !== undefined) setBarCollapsedState(next.barCollapsed);
        return;
      }

      const previousBarCollapsed = previousSpace.barCollapsed;

      const optimistic: ZenSpace = {
        ...previousSpace,
        version: (previousSpace.version + 1) as ZenSpace["version"],
        ...(typeof next.active === "boolean" ? { active: next.active } : {}),
        ...(typeof next.barCollapsed === "boolean" ? { barCollapsed: next.barCollapsed } : {}),
        ...(next.layout === undefined ? {} : { layout: next.layout }),
      };

      // Opening the desk waits for the host. Its cards read their threads the
      // moment they mount, and the host answers for a thread of a Project this
      // window does not otherwise show only while it knows the desk is open.
      if (!optimistic.active || previousSpace.active) {
        markActive(optimistic.active);
        setBarCollapsedState(optimistic.barCollapsed);
        setSpace(optimistic);
        presentationSpace.current = optimistic;
      }
      setMessage(undefined);
      if (optimistic.active) deskClosedOnHost.current = false;

      const keepExit = (base: ZenSpace): ZenSpace => ({
        ...base,
        active: false,
      });

      const failExit = (detail: string) => {
        markActive(false);
        setBarCollapsedState(previousBarCollapsed);
        const safe = keepExit(previousSpace);
        setSpace(safe);
        presentationSpace.current = safe;
        setMessage(`Zen exit could not be saved. ${detail} The workspace is still available.`);
      };

      try {
        const result = await client.command({
          command: "set-presentation",
          spaceId: previousSpace.spaceId,
          expectedVersion: previousSpace.version,
          ...(typeof next.active === "boolean" ? { active: next.active } : {}),
          ...(typeof next.barCollapsed === "boolean" ? { barCollapsed: next.barCollapsed } : {}),
          ...(next.layout === undefined ? {} : { layout: next.layout }),
        });
        if ("result" in result && result.result === "mutation" && mounted.current) {
          deskClosedOnHost.current = !result.space.active;
          hostTookDesk();
          // Reordered or late responses must not overwrite a newer optimistic/server state.
          if (result.space.version >= optimistic.version) {
            const accepted = exitGate ? keepExit(result.space) : result.space;
            setSpace(accepted);
            markActive(accepted.active);
            setBarCollapsedState(accepted.barCollapsed);
            presentationSpace.current = accepted;
          }
        }
      } catch (error) {
        if (mounted.current) {
          if (isZenStaleConflict(error)) {
            try {
              const refreshed = await client.bootstrap().catch(() => null);
              if (refreshed !== null && mounted.current) setFocusZone(refreshed.focusZone);
              if (refreshed?.space !== null && refreshed?.space !== undefined) {
                if (refreshed.space.version >= optimistic.version) {
                  if (exitGate) {
                    markActive(false);
                    const safe = keepExit(refreshed.space);
                    setSpace(safe);
                    setBarCollapsedState(safe.barCollapsed);
                    presentationSpace.current = safe;
                    setMessage(
                      "Zen exit was interrupted by newer state on this computer. The workspace is still available.",
                    );
                  } else {
                    setSpace(refreshed.space);
                    markActive(refreshed.space.active);
                    setBarCollapsedState(refreshed.space.barCollapsed);
                    presentationSpace.current = refreshed.space;
                    setMessage("Zen presentation changed elsewhere; refreshed the current space.");
                  }
                } else if (exitGate) {
                  failExit("This computer is behind the local exit state.");
                } else {
                  setMessage("Zen presentation changed elsewhere; refreshed the current space.");
                }
              } else if (exitGate) {
                failExit("State on this computer could not be refreshed.");
              } else {
                setSpace(previousSpace);
                markActive(previousSpace.active);
                setBarCollapsedState(previousBarCollapsed);
                presentationSpace.current = previousSpace;
                setMessage("Zen presentation changed elsewhere and could not be refreshed.");
              }
            } catch {
              if (exitGate) {
                failExit("State on this computer could not be refreshed.");
              } else {
                setSpace(previousSpace);
                markActive(previousSpace.active);
                setBarCollapsedState(previousBarCollapsed);
                presentationSpace.current = previousSpace;
                setMessage("Zen presentation changed elsewhere and could not be refreshed.");
              }
            }
          } else if (exitGate) {
            failExit(error instanceof Error ? error.message : "This computer rejected the exit.");
          } else {
            const detail =
              error instanceof Error ? error.message : "Zen presentation update failed.";
            try {
              const refreshed = await client.bootstrap();
              if (!mounted.current) return;
              setFocusZone(refreshed.focusZone);
              if (refreshed.space !== null && refreshed.space.version >= optimistic.version) {
                setSpace(refreshed.space);
                markActive(refreshed.space.active);
                setBarCollapsedState(refreshed.space.barCollapsed);
                presentationSpace.current = refreshed.space;
                const presentationMatches =
                  (next.active === undefined || refreshed.space.active === next.active) &&
                  (next.barCollapsed === undefined ||
                    refreshed.space.barCollapsed === next.barCollapsed);
                setMessage(presentationMatches ? undefined : detail);
                return;
              }
            } catch {
              // The original command failure remains the useful message.
            }
            setSpace(previousSpace);
            markActive(previousSpace.active);
            setBarCollapsedState(previousBarCollapsed);
            presentationSpace.current = previousSpace;
            setMessage(detail);
          }
        }
      }
    },
    [client, markActive, setBarCollapsedState, setSpace],
  );

  const processPresentationQueue = useCallback(async () => {
    while (presentationQueue.current.length > 0) {
      const item = presentationQueue.current.shift()!;
      await applyPresentation(item.next, item.exitGate);
    }
    presentationRunning.current = false;
  }, [applyPresentation]);

  const setPresentation = useCallback(
    async (
      next: {
        readonly active?: boolean;
        readonly barCollapsed?: boolean;
        readonly layout?: ZenSpaceLayout;
      },
      options: { readonly exitGate?: boolean } = {},
    ) => {
      presentationQueue.current.push({
        next,
        ...(options.exitGate === true ? { exitGate: true } : {}),
      });
      if (!presentationRunning.current) {
        presentationRunning.current = true;
        await processPresentationQueue();
      }
    },
    [processPresentationQueue],
  );

  const loadOrCreateSpace = useCallback(async (): Promise<ZenSpace | null> => {
    if (client === undefined || windowId === undefined) {
      setMessage("Zen is unavailable for this window.");
      setRecoveryNeeded(true);
      return null;
    }

    setBusy(true);
    setMessage(undefined);
    try {
      await closingLeftOpen.current;
      const bootstrap = await client.bootstrap();
      if (mounted.current) setFocusZone(bootstrap.focusZone);
      if (bootstrap.space !== null) {
        if (mounted.current) {
          setSpace(bootstrap.space);
          presentationSpace.current = bootstrap.space;
          setRecoveryNeeded(false);
        }
        return bootstrap.space;
      }

      // The host opens a window's first desk as it creates it.
      deskClosedOnHost.current = false;
      const created = await client.command({
        command: "create-space",
        windowId,
      });
      if (!("result" in created) || created.result !== "create-space") {
        throw new Error("Zen space creation failed.");
      }
      // The window's first space also opens its focus zone, and only a
      // bootstrap reports the zone, so the switcher is right from the start.
      const opened = await client.bootstrap();
      if (mounted.current) {
        setFocusZone(opened.focusZone);
        setSpace(created.space);
        presentationSpace.current = created.space;
        setRecoveryNeeded(false);
      }
      return created.space;
    } catch (error) {
      if (mounted.current) {
        setSpace(null);
        presentationSpace.current = null;
        setRecoveryNeeded(true);
        setMessage(
          typeof error === "object" && error !== null && "message" in error
            ? String(error.message)
            : "Zen is unavailable. Recover Zen from the main workspace.",
        );
        markActive(false);
      }
      return null;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [client, markActive, windowId]);

  const enterZen = useCallback(async () => {
    if (!enabled) return;
    const next = await loadOrCreateSpace();
    if (next === null || !mounted.current) return;
    if (next.active) {
      markActive(true);
      setBarCollapsedState(next.barCollapsed);
    } else {
      await setPresentation({ active: true });
    }
  }, [enabled, loadOrCreateSpace, markActive, setPresentation]);

  const invalidateAssistantEnsure = useCallback(() => {
    ++assistantEnsureGeneration.current;
    const release = releaseAssistantEnsureBusy.current;
    releaseAssistantEnsureBusy.current = undefined;
    release?.();
  }, []);

  const setAssistantOpen = useCallback(
    (next: boolean) => {
      assistantOpenRef.current = next;
      setAssistantOpenState(next);
      if (!next) {
        ensuredNavigatorKey.current = undefined;
        ensuredSpaceId.current = undefined;
        invalidateAssistantEnsure();
        setAssistant(null);
      }
    },
    [invalidateAssistantEnsure],
  );

  const exitZen = useCallback(() => {
    setMessage(undefined);
    setAssistantOpen(false);
    markActive(false);
    if (presentationSpace.current?.active === true) {
      void setPresentation({ active: false }, { exitGate: true });
    }
  }, [markActive, setAssistantOpen, setPresentation]);

  const recoverZen = useCallback(async () => {
    if (client === undefined || windowId === undefined) {
      setMessage("Zen recovery is unavailable for this window.");
      return;
    }

    setBusy(true);
    setMessage(undefined);
    try {
      await closingLeftOpen.current;
      let current = presentationSpace.current;
      if (current === null) {
        const bootstrap = await client.bootstrap();
        if (mounted.current) setFocusZone(bootstrap.focusZone);
        current = bootstrap.space;
      }
      if (current === null) {
        deskClosedOnHost.current = false;
        const created = await client.command({ command: "create-space", windowId });
        if (!("result" in created) || created.result !== "create-space")
          throw new Error("Zen recovery failed.");
        const opened = await client.bootstrap();
        if (mounted.current) {
          setFocusZone(opened.focusZone);
          setSpace(created.space);
          presentationSpace.current = created.space;
          setRecoveryNeeded(false);
          markActive(true);
          setBarCollapsedState(false);
        }
        return;
      }

      await client.command({
        command: "recover",
        spaceId: current.spaceId,
        expectedVersion: current.version,
      });
      const bootstrap = await client.bootstrap();
      if (mounted.current) setFocusZone(bootstrap.focusZone);
      if (mounted.current && bootstrap.space !== null) {
        setSpace(bootstrap.space);
        presentationSpace.current = bootstrap.space;
        setRecoveryNeeded(false);
        if (bootstrap.space.active && !bootstrap.space.barCollapsed) {
          markActive(true);
          setBarCollapsedState(false);
        } else {
          await setPresentation({ active: true, barCollapsed: false });
        }
      }
    } catch (error) {
      if (mounted.current) {
        setRecoveryNeeded(true);
        markActive(false);
        setMessage(
          typeof error === "object" && error !== null && "message" in error
            ? String(error.message)
            : "Zen recovery failed.",
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [client, markActive, windowId]);

  const updateElement = useCallback(
    async (element: ZenElementPayload) => {
      if (client === undefined || presentationSpace.current === null) return;
      setMessage(undefined);
      await enqueueSpaceMutation(async () => {
        const current = presentationSpace.current;
        if (current === null) return;
        const previous = current;
        const held = current.elements.find((el) => el.elementId === element.elementId);
        if (held === undefined) return;
        // A press or a drag changes where a card stands, never what is in it,
        // and what is in it may have been written while this waited its turn.
        const next = {
          ...held,
          geometry: element.geometry,
          zIndex: element.zIndex,
          minimized: element.minimized,
          locked: element.locked,
        };
        const optimistic: ZenSpace = {
          ...current,
          elements: current.elements.map((el) => (el.elementId === element.elementId ? next : el)),
        };
        setSpace(optimistic);
        presentationSpace.current = optimistic;
        try {
          const result = await client.command({
            command: "update-element",
            spaceId: current.spaceId,
            element: next,
            expectedVersion: current.version,
          });
          if (!mounted.current) return;
          if ("result" in result && result.result === "mutation") {
            setSpace(result.space);
            presentationSpace.current = result.space;
            return;
          }
          if ("status" in result && result.status === "truncated") {
            setSpace(result.space);
            presentationSpace.current = result.space;
            setMessage(result.message);
            return;
          }
          if (
            "status" in result &&
            result.status === "refused" &&
            result.kind === "stale-version"
          ) {
            try {
              const refreshed = await client.bootstrap();
              if (mounted.current) setFocusZone(refreshed.focusZone);
              if (refreshed.space !== null) {
                setSpace(refreshed.space);
                presentationSpace.current = refreshed.space;
              }
              setMessage("Zen changed elsewhere; refreshed the current space.");
            } catch {
              setSpace(previous);
              presentationSpace.current = previous;
              setMessage("Zen changed elsewhere and could not be refreshed.");
            }
            return;
          }
          setSpace(previous);
          presentationSpace.current = previous;
          setMessage(
            "status" in result && (result.status === "refused" || result.status === "failed")
              ? result.message
              : "Zen update was rejected.",
          );
        } catch (error) {
          if (mounted.current) {
            if (isZenStaleConflict(error)) {
              try {
                const refreshed = await client.bootstrap();
                if (mounted.current) setFocusZone(refreshed.focusZone);
                if (refreshed.space !== null) {
                  setSpace(refreshed.space);
                  presentationSpace.current = refreshed.space;
                }
                setMessage("Zen changed elsewhere; refreshed the current space.");
              } catch {
                setSpace(previous);
                presentationSpace.current = previous;
                setMessage("Zen changed elsewhere and could not be refreshed.");
              }
              return;
            }
            setSpace(previous);
            presentationSpace.current = previous;
            setMessage(
              typeof error === "object" && error !== null && "message" in error
                ? String(error.message)
                : "Zen update was rejected.",
            );
          }
        }
      });
    },
    [client, enqueueSpaceMutation],
  );

  const removeElement = useCallback(
    async (elementId: ZenElementPayload["elementId"]) => {
      // The space as last loaded, which can be newer than this callback's
      // render: a restarted terminal pins its replacement and then removes the
      // ended card from the same closure, and the pin moved the version.
      const pressed = presentationSpace.current ?? space;
      if (client === undefined || pressed === null) return;
      const without = (from: ZenSpace): ZenSpace => ({
        ...from,
        elements: from.elements.filter((element) => element.elementId !== elementId),
      });
      // The card goes at once. The host hears of it in turn, because the press
      // that removes a card behind another raised it first, and the answer to
      // that moves the version.
      setSpace(without(pressed));
      presentationSpace.current = without(pressed);
      await enqueueSpaceMutation(async () => {
        const current = presentationSpace.current ?? pressed;
        const previous = current.elements.some((element) => element.elementId === elementId)
          ? current
          : pressed;
        const optimistic = without(current);
        setSpace(optimistic);
        presentationSpace.current = optimistic;
        try {
          const result = await client.command({
            command: "remove-element",
            spaceId: current.spaceId,
            elementId,
            expectedVersion: current.version,
          });
          if ("result" in result && result.result === "mutation" && mounted.current) {
            setSpace(result.space);
            presentationSpace.current = result.space;
            hostTookDesk();
          }
        } catch (error) {
          if (!mounted.current) return;
          if (isZenStaleConflict(error)) {
            try {
              const refreshed = await client.bootstrap();
              if (mounted.current) setFocusZone(refreshed.focusZone);
              if (refreshed.space !== null) {
                setSpace(refreshed.space);
                presentationSpace.current = refreshed.space;
              }
              setMessage("Zen changed elsewhere; refreshed the current space.");
            } catch {
              setSpace(previous);
              presentationSpace.current = previous;
              setMessage("Zen changed elsewhere and could not be refreshed.");
            }
            return;
          }
          setSpace(previous);
          presentationSpace.current = previous;
          setMessage(
            typeof error === "object" && error !== null && "message" in error
              ? String(error.message)
              : "Zen removal was rejected.",
          );
        }
      });
    },
    [client, enqueueSpaceMutation, space],
  );

  const updateViewport = useCallback(
    async (viewport: ZenViewport) => {
      if (client === undefined || space === null) return;
      const previous = space;
      setSpace({ ...space, viewport });
      try {
        const result = await client.command({
          command: "update-viewport",
          spaceId: space.spaceId,
          viewport,
          expectedVersion: space.version,
        });
        if ("result" in result && result.result === "mutation" && mounted.current) {
          setSpace(result.space);
        }
      } catch (error) {
        if (mounted.current) {
          if (isZenStaleConflict(error)) {
            try {
              const refreshed = await client.bootstrap();
              if (mounted.current) setFocusZone(refreshed.focusZone);
              if (refreshed.space !== null) setSpace(refreshed.space);
              setMessage("Zen changed elsewhere; refreshed the current space.");
            } catch {
              setSpace(previous);
              setMessage("Zen changed elsewhere and could not be refreshed.");
            }
            return;
          }
          setSpace(previous);
          setMessage(
            typeof error === "object" && error !== null && "message" in error
              ? String(error.message)
              : "Zen viewport update was rejected.",
          );
        }
      }
    },
    [client, space],
  );

  /**
   * Track overlapping panel and space operations with an idempotent release
   * guard so invalidating an in-flight assistant ensure releases only its own
   * busy hold without leaving panelBusy stuck or clearing another command.
   */
  const beginPanelOperation = useCallback((): (() => void) => {
    let released = false;
    activePanelOperations.current += 1;
    if (mounted.current) setPanelBusy(true);
    return () => {
      if (released) return;
      released = true;
      activePanelOperations.current = Math.max(0, activePanelOperations.current - 1);
      if (mounted.current && activePanelOperations.current === 0) {
        setPanelBusy(false);
      }
    };
  }, []);

  const refreshThreads = useCallback(
    async (query = "") => {
      if (client === undefined) {
        setMessage("Zen thread search is unavailable.");
        return;
      }
      setThreadQuery(query);
      const releaseBusy = beginPanelOperation();
      try {
        const result = await client.searchThreads(query);
        if (mounted.current) setThreadEntries(result.entries);
      } catch (error) {
        if (mounted.current) {
          setMessage(error instanceof Error ? error.message : "Zen thread search failed.");
        }
      } finally {
        releaseBusy();
      }
    },
    [beginPanelOperation, client],
  );

  const openThreads = useCallback(
    async (query = "") => {
      setAssistantOpen(false);
      setThreadPickerOpen(true);
      await refreshThreads(query);
    },
    [refreshThreads, setAssistantOpen],
  );

  const pinThread = useCallback(
    async (catalogRef: ZenThreadCatalogRef) => {
      if (client === undefined) return;
      const releaseBusy = beginPanelOperation();
      try {
        await onCurrentSpace(async (current) => {
          try {
            const result = await client.pinThread({
              catalogRef,
              expectedVersion: current.version,
            });
            if (mounted.current) {
              adoptSpace(result.space);
              setThreadPickerOpen(false);
              // No arrival notice: the card that just appeared says the same
              // thing, and the notice landed on top of it. The message region is
              // for problems a person has to know about.
              setMessage(undefined);
            }
          } catch (error) {
            if (!mounted.current) return;
            if (isZenStaleConflict(error)) {
              const refreshed = await client.bootstrap().catch(() => null);
              if (refreshed !== null && mounted.current) setFocusZone(refreshed.focusZone);
              if (refreshed?.space !== null && refreshed?.space !== undefined)
                adoptSpace(refreshed.space);
              setMessage("Zen changed elsewhere; refreshed before pinning.");
            } else {
              setMessage(
                error instanceof Error ? error.message : "That thread could not be pinned.",
              );
            }
          }
        });
      } finally {
        releaseBusy();
      }
    },
    [adoptSpace, beginPanelOperation, client, onCurrentSpace],
  );

  const continueThread = useCallback(
    async (catalogRef: ZenThreadCatalogRef): Promise<ZenThreadContinuationTarget | undefined> => {
      if (client === undefined) return undefined;
      const releaseBusy = beginPanelOperation();
      try {
        return await client.continueThread(catalogRef);
      } catch (error) {
        if (mounted.current) {
          setMessage(error instanceof Error ? error.message : "Source thread is unavailable.");
        }
        return undefined;
      } finally {
        releaseBusy();
      }
    },
    [beginPanelOperation, client],
  );

  const runEnsureAssistant = useCallback(
    async (readyKey: string | undefined, spaceId: string | undefined) => {
      if (client === undefined) return;
      const releaseBusy = beginPanelOperation();
      invalidateAssistantEnsure();
      const generation = assistantEnsureGeneration.current;
      releaseAssistantEnsureBusy.current = releaseBusy;
      if (readyKey !== undefined) ensuredNavigatorKey.current = readyKey;
      ensuredSpaceId.current = spaceId;
      try {
        const snapshot = await client.ensureAssistant();
        if (!mounted.current || assistantEnsureGeneration.current !== generation) return;
        setAssistant(snapshot);
        setMessage(undefined);
        const refreshed = await client.bootstrap().catch(() => null);
        if (!mounted.current || assistantEnsureGeneration.current !== generation) return;
        if (refreshed !== null) setFocusZone(refreshed.focusZone);
        if (refreshed?.space !== null && refreshed?.space !== undefined) {
          ensuredSpaceId.current = String(refreshed.space.spaceId);
          setSpace(refreshed.space);
        }
      } catch (error) {
        if (!mounted.current || assistantEnsureGeneration.current !== generation) return;
        if (ensuredNavigatorKey.current === readyKey) ensuredNavigatorKey.current = undefined;
        if (ensuredSpaceId.current === spaceId) ensuredSpaceId.current = undefined;
        setMessage(error instanceof Error ? error.message : "Navigator is unavailable.");
      } finally {
        if (releaseAssistantEnsureBusy.current === releaseBusy) {
          releaseAssistantEnsureBusy.current = undefined;
        }
        releaseBusy();
      }
    },
    [beginPanelOperation, client, invalidateAssistantEnsure],
  );

  const openAssistant = useCallback(async () => {
    if (!enabled) return;
    if (client === undefined) {
      setMessage("Navigator is unavailable.");
      return;
    }
    const wasOpen = assistantOpenRef.current;
    setThreadPickerOpen(false);
    setAssistantOpen(true);
    // When Navigator state is tracked and not ready yet (loading/unconfigured),
    // open the panel without asking the host to bind an unconfigured thread;
    // the effect below binds as soon as Navigator becomes ready.
    if (navigatorState !== undefined && navigatorReadyKey === undefined) {
      ensuredNavigatorKey.current = undefined;
      ensuredSpaceId.current = undefined;
      invalidateAssistantEnsure();
      setAssistant(null);
      return;
    }
    // Clear any stale snapshot before runEnsureAssistant records the new
    // ensured key synchronously; otherwise ZenAssistant keeps rendering the
    // prior model or space snapshot (with opening={false}) while pending or
    // after a failed ensure.
    if (
      !wasOpen ||
      navigatorReadyKey !== ensuredNavigatorKey.current ||
      activeSpaceId !== ensuredSpaceId.current
    ) {
      setAssistant(null);
    }
    await runEnsureAssistant(navigatorReadyKey, activeSpaceId);
  }, [
    activeSpaceId,
    client,
    enabled,
    invalidateAssistantEnsure,
    navigatorReadyKey,
    navigatorState,
    runEnsureAssistant,
    setAssistantOpen,
  ]);

  // Retry ensureAssistant automatically whenever Zen's Navigator panel is open
  // and Navigator transitions to ready, switches to a different model, or the
  // active space changes.
  useEffect(() => {
    if (!enabled || !assistantOpen) {
      ensuredNavigatorKey.current = undefined;
      ensuredSpaceId.current = undefined;
      invalidateAssistantEnsure();
      setAssistant(null);
      return;
    }
    if (client === undefined || navigatorState === undefined) return;
    if (navigatorReadyKey === undefined) {
      ensuredNavigatorKey.current = undefined;
      ensuredSpaceId.current = undefined;
      invalidateAssistantEnsure();
      setAssistant(null);
      return;
    }
    if (
      ensuredNavigatorKey.current === navigatorReadyKey &&
      ensuredSpaceId.current === activeSpaceId
    ) {
      return;
    }
    setAssistant(null);
    void runEnsureAssistant(navigatorReadyKey, activeSpaceId);
  }, [
    activeSpaceId,
    assistantOpen,
    client,
    enabled,
    invalidateAssistantEnsure,
    navigatorReadyKey,
    navigatorState,
    runEnsureAssistant,
  ]);

  /**
   * Re-read what is Zen's about the assistant surface.
   *
   * The turn itself belongs to the host's Navigator conversation, but what that
   * turn's tool calls did to this space (a card pinned, a window moved, the
   * dimming changed) is Zen's, and only the host knows it. So a turn sent from
   * either Zen front is followed by this read; without it the desk keeps
   * showing the arrangement from before the turn.
   */
  const refreshAssistant = useCallback(async () => {
    if (client === undefined) return;
    const generation = assistantEnsureGeneration.current;
    try {
      const snapshot = await client.assistant();
      if (
        mounted.current &&
        assistantOpenRef.current &&
        assistantEnsureGeneration.current === generation
      ) {
        setAssistant(snapshot);
      }
      const refreshed = await client.bootstrap().catch(() => null);
      if (refreshed !== null && mounted.current) setFocusZone(refreshed.focusZone);
      if (mounted.current && refreshed?.space !== null && refreshed?.space !== undefined) {
        setSpace(refreshed.space);
      }
    } catch (error) {
      if (mounted.current && assistantEnsureGeneration.current === generation) {
        setMessage(error instanceof Error ? error.message : "Navigator is unavailable.");
      }
    }
  }, [client]);

  /**
   * Sends a change to the space it was made in, as that space is by now, and shows what
   * the host saved. False when another space is in view instead.
   *
   * Opening another space, folding the bar and leaving Zen wait in no line, and each
   * moves the space on. So do Navigator and a timer that ends, and the window does not
   * always hear of those. The host turns down a change to a space that has moved on,
   * and that change goes out again on the space as it is by then.
   */
  const sendToSpace = useCallback(
    async (
      spaceId: ZenSpaceId,
      send: (current: ZenSpace) => Promise<ZenSpace | undefined>,
    ): Promise<boolean> => {
      for (;;) {
        const current = presentationSpace.current;
        if (current === null) throw new Error("Zen background is unavailable.");
        if (current.spaceId !== spaceId) return false;
        const asSent = () => {
          const now = presentationSpace.current;
          return now?.spaceId === spaceId && now.version === current.version;
        };
        try {
          const saved = await send(current);
          // Another may have come into view since, or this one may have moved on again.
          const now = presentationSpace.current;
          if (
            saved !== undefined &&
            mounted.current &&
            now?.spaceId === spaceId &&
            saved.version >= now.version
          ) {
            adoptSpace(saved);
          }
          return true;
        } catch (error) {
          if (!(error instanceof ZenClientFailure && error.status === 409)) throw error;
          if (!asSent()) continue;
          const read = await client?.bootstrap().catch(() => null);
          if (!asSent()) continue;
          if (read?.space === undefined || read.space === null) throw error;
          if (read.space.spaceId === spaceId && read.space.version <= current.version) throw error;
          setFocusZone(read.focusZone);
          adoptSpace(read.space);
        }
      }
    },
    [adoptSpace, client],
  );

  const updateAppearance = useCallback(
    async (patch: ZenAppearancePatch) => {
      const pressed = presentationSpace.current;
      if (client === undefined || pressed === null) return;
      const { spaceId } = pressed;
      const seen = choosingRef.current?.spaceId === spaceId ? choosingRef.current : pressed;
      const from = seen.appearance;
      const chosen = { spaceId, appearance: { ...from, ...patch } };
      const show = (look: typeof chosen | undefined) => {
        choosingRef.current = look;
        if (mounted.current) setChoosing(look);
      };
      show(chosen);
      // What was said about the press before goes with this one, and not as this one is
      // saved: that can be before the refusal of the one before it has been read.
      setMessage(undefined);
      // Another background, and no dial turned on the one that was there.
      const choice =
        patch.background !== undefined && !isSameBackground(from.background, patch.background)
          ? patch.background
          : undefined;
      await enqueueSpaceMutation(async () => {
        try {
          // The host saves the name of a picture whether or not it still has the file. It is
          // asked before the space is read, which can move on while it answers.
          const gone =
            choice?.kind === "image" && (await isPictureGone(client, choice.assetId))
              ? choice.assetId
              : undefined;
          if (gone !== undefined) forgetPicture(gone);
          const sent = await sendToSpace(spaceId, async (current) => {
            if (gone !== undefined) throw new Error(PICTURE_GONE);
            const result = await client.command({
              command: "update-appearance",
              spaceId,
              appearance: changedAppearance(current.appearance, { from, patch }),
              expectedVersion: current.version,
            });
            return "result" in result && result.result === "mutation" ? result.space : undefined;
          });
          // A picture that was left behind as well has been told of by now, and is the
          // greater loss.
          if (!sent && mounted.current) setMessage((said) => said ?? CHANGE_LEFT_BEHIND);
        } catch (error) {
          if (!mounted.current) return;
          const later =
            (choice?.kind === "scene" || choice?.kind === "builtin") &&
            error instanceof ZenClientFailure &&
            error.status === 400;
          setMessage(
            later
              ? LATER_BACKGROUND
              : error instanceof Error
                ? error.message
                : "Zen appearance update failed.",
          );
        }
      });
      // Saved or refused, what the host holds is what is seen from here on.
      if (choosingRef.current === chosen) show(undefined);
    },
    [client, enqueueSpaceMutation, forgetPicture, sendToSpace],
  );

  /**
   * Pin a terminal one of this window's checkout threads owns.
   *
   * The request names the shell; the card is written by the server, so nothing
   * here decides what a terminal card is allowed to be.
   */
  const pinTerminal = useCallback(
    async (request: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly terminalId: CodeTerminalId;
      readonly title?: string;
    }) => {
      if (client === undefined) return;
      const releaseBusy = beginPanelOperation();
      try {
        await onCurrentSpace(async (current) => {
          const result = await client.pinTerminal({
            threadId: request.threadId,
            checkoutId: request.checkoutId,
            terminalId: request.terminalId,
            expectedVersion: current.version,
            ...(request.title === undefined ? {} : { title: request.title }),
          });
          if (mounted.current) {
            adoptSpace(result.space);
            setMessage(undefined);
          }
        });
      } catch (error) {
        if (mounted.current) {
          setMessage(error instanceof Error ? error.message : "That terminal could not be pinned.");
        }
      } finally {
        releaseBusy();
      }
    },
    [adoptSpace, beginPanelOperation, client, onCurrentSpace],
  );

  /**
   * Pin a terminal this window opened for a checkout Project. The card names the
   * Project and the shell; the server writes it once the owner confirms this
   * window holds that shell. Resolves whether the card was written, because a
   * Project shell has no thread to find it by: a caller whose card was not
   * written stops the shell rather than leave it running out of reach.
   */
  const pinProjectTerminal = useCallback(
    async (request: {
      readonly projectId: ProjectId;
      readonly terminalId: CodeTerminalId;
      readonly title?: string;
    }): Promise<boolean> => {
      // The space as last loaded, which can be newer than this callback's
      // render: a caller that has just entered Zen pins before React re-renders.
      const current = presentationSpace.current ?? space;
      if (client === undefined || current === null) return false;
      const releaseBusy = beginPanelOperation();
      try {
        const result = await client.pinProjectTerminal({
          projectId: request.projectId,
          terminalId: request.terminalId,
          expectedVersion: current.version,
          ...(request.title === undefined ? {} : { title: request.title }),
        });
        if (mounted.current) {
          setSpace(result.space);
          presentationSpace.current = result.space;
          setMessage(undefined);
        }
        return true;
      } catch (error) {
        // A failed request is not proof the card is missing: the server may
        // have written it and lost the reply. The space is read again, twice
        // if the first read fails too. If neither read answers, the card is
        // treated as missing: the caller then stops the shell, and a card
        // left naming a stopped shell says so, while a running shell with no
        // card could never be found again.
        const refreshed =
          (await client.bootstrap().catch(() => null)) ??
          (await client.bootstrap().catch(() => null));
        const pinned = refreshed?.space?.elements.some(
          (element) =>
            element.kind === "project-terminal" &&
            String(element.terminalId) === String(request.terminalId),
        );
        if (mounted.current) {
          if (pinned === true && refreshed?.space !== null && refreshed?.space !== undefined) {
            setSpace(refreshed.space);
            presentationSpace.current = refreshed.space;
            setMessage(undefined);
          } else {
            setMessage(
              error instanceof Error ? error.message : "That terminal could not be pinned.",
            );
          }
        }
        return pinned === true;
      } finally {
        releaseBusy();
      }
    },
    [beginPanelOperation, client, space],
  );

  /**
   * Pin a canvas this window may already open.
   *
   * The request names the document; the card is written by the server after
   * Canvas confirms this window may read it, so nothing here decides what a
   * canvas card is allowed to be.
   */
  const pinCanvas = useCallback(
    async (request: { readonly canvasId: CanvasId; readonly title?: string }) => {
      if (client === undefined) return;
      const releaseBusy = beginPanelOperation();
      try {
        await onCurrentSpace(async (current) => {
          const result = await client.pinCanvas({
            canvasId: request.canvasId,
            expectedVersion: current.version,
            ...(request.title === undefined ? {} : { title: request.title }),
          });
          if (mounted.current) {
            adoptSpace(result.space);
            setMessage(undefined);
          }
        });
      } catch (error) {
        if (mounted.current) {
          setMessage(error instanceof Error ? error.message : "That artifact could not be pinned.");
        }
      } finally {
        releaseBusy();
      }
    },
    [adoptSpace, beginPanelOperation, client, onCurrentSpace],
  );

  /**
   * Dock, rearrange, or close this space's research browser.
   *
   * The request names a thread, and the server resolves the source context it
   * writes into the dock, so nothing here decides whose browsing context the
   * dock shows. Passing no thread closes the dock.
   */
  const dockResearch = useCallback(
    async (request: {
      readonly thread: {
        readonly threadId: ThreadId;
        readonly mode: FolderBoundRoute;
      } | null;
      /** A Project's own browser instead of a thread's; the thread is then null. */
      readonly project?: { readonly projectId: ProjectId };
      readonly width?: number;
      readonly collapsed?: boolean;
    }) => {
      if (!enabled || client === undefined) return;
      const releaseBusy = beginPanelOperation();
      try {
        await onCurrentSpace(async (current) => {
          const result = await client.dockResearch({
            thread: request.thread,
            ...(request.project === undefined ? {} : { project: request.project }),
            expectedVersion: current.version,
            ...(request.width === undefined ? {} : { width: request.width }),
            ...(request.collapsed === undefined ? {} : { collapsed: request.collapsed }),
          });
          if (mounted.current) {
            adoptSpace(result.space);
            setMessage(undefined);
          }
        });
      } catch (error) {
        if (mounted.current) {
          setMessage(
            error instanceof Error ? error.message : "That research browser could not be docked.",
          );
        }
      } finally {
        releaseBusy();
      }
    },
    [adoptSpace, beginPanelOperation, client, enabled, onCurrentSpace],
  );

  /**
   * Run one focus-zone command and adopt what came back.
   *
   * A space command changes which space the window is on, so the result
   * carries both the zone and the space now in front; taking them together is
   * what keeps the switcher and the surface from disagreeing.
   */
  const runSpaceCommand = useCallback(
    async (command: ZenFocusZoneCommand, failure: string) => {
      if (client === undefined) return;
      setMessage(undefined);
      const releaseBusy = beginPanelOperation();
      try {
        const result = await client.space(command);
        if (!mounted.current) return;
        const previousSpaceId = presentationSpace.current?.spaceId;
        const spaceChanged =
          previousSpaceId !== undefined && String(previousSpaceId) !== String(result.space.spaceId);
        setFocusZone(result.zone);
        setSpace(result.space);
        presentationSpace.current = result.space;
        if (spaceChanged) {
          ensuredNavigatorKey.current = undefined;
          ensuredSpaceId.current = undefined;
          invalidateAssistantEnsure();
          setAssistant(null);
          if (enabled && assistantOpenRef.current && navigatorStateRef.current === undefined) {
            void runEnsureAssistant(undefined, String(result.space.spaceId));
          }
        }
      } catch (error) {
        if (mounted.current) setMessage(error instanceof Error ? error.message : failure);
      } finally {
        releaseBusy();
      }
    },
    [beginPanelOperation, client, enabled, invalidateAssistantEnsure, runEnsureAssistant],
  );

  const addSpace = useCallback(
    async (name: string) => {
      if (focusZone === null) return;
      await runSpaceCommand(
        { command: "add-space", name, expectedVersion: focusZone.version },
        "This space could not be added.",
      );
    },
    [focusZone, runSpaceCommand],
  );

  const renameSpace = useCallback(
    async (spaceId: ZenSpaceId, name: string) => {
      if (focusZone === null) return;
      await runSpaceCommand(
        { command: "rename-space", spaceId, name, expectedVersion: focusZone.version },
        "This space could not be renamed.",
      );
    },
    [focusZone, runSpaceCommand],
  );

  const removeSpace = useCallback(
    async (spaceId: ZenSpaceId) => {
      if (focusZone === null) return;
      await runSpaceCommand(
        { command: "remove-space", spaceId, expectedVersion: focusZone.version },
        "This space could not be removed.",
      );
    },
    [focusZone, runSpaceCommand],
  );

  const reorderSpace = useCallback(
    async (spaceId: ZenSpaceId, position: number) => {
      if (focusZone === null) return;
      await runSpaceCommand(
        { command: "reorder-space", spaceId, position, expectedVersion: focusZone.version },
        "This space could not be moved.",
      );
    },
    [focusZone, runSpaceCommand],
  );

  const showSpace = useCallback(
    async (spaceId: ZenSpaceId) => {
      if (focusZone === null) return;
      if (String(focusZone.activeSpaceId) === String(spaceId)) return;
      await runSpaceCommand(
        { command: "activate-space", spaceId, expectedVersion: focusZone.version },
        "That space could not be shown.",
      );
    },
    [focusZone, runSpaceCommand],
  );

  /** Step one space along the switcher, wrapping at both ends. */
  const cycleSpace = useCallback(
    async (step: 1 | -1) => {
      if (focusZone === null || focusZone.spaces.length < 2) return;
      await showSpace(cycleZenSpace(focusZone, step));
    },
    [focusZone, showSpace],
  );

  const refreshTimers = useCallback(async () => {
    if (client === undefined) return;
    try {
      const bootstrap = await client.bootstrap();
      if (mounted.current) setFocusZone(bootstrap.focusZone);
      if (mounted.current && bootstrap.space !== null) setSpace(bootstrap.space);
    } catch (error) {
      if (mounted.current) {
        setMessage(error instanceof Error ? error.message : "Timer refresh failed.");
      }
    }
  }, [client]);

  const addTimer = useCallback(
    async (durationMs: number) => {
      if (client === undefined) return;
      const releaseBusy = beginPanelOperation();
      try {
        await onCurrentSpace(async (current) => {
          try {
            const result = await client.command({
              command: "create-timer",
              spaceId: current.spaceId,
              durationMs,
              expectedVersion: current.version,
            });
            // No arrival notice, as for a pinned thread.
            if ("result" in result && result.result === "mutation" && mounted.current) {
              adoptSpace(result.space);
              setMessage(undefined);
            }
          } catch (error) {
            if (!mounted.current) return;
            if (isZenStaleConflict(error)) {
              await refreshTimers();
              setMessage("Zen changed elsewhere; refreshed before adding the timer.");
            } else {
              setMessage(error instanceof Error ? error.message : "Timer creation failed.");
            }
          }
        });
      } finally {
        releaseBusy();
      }
    },
    [adoptSpace, beginPanelOperation, client, onCurrentSpace, refreshTimers],
  );

  const timerAction = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      action: ZenTimerAction,
      durationMs?: number,
    ) => {
      if (client === undefined) return;
      await onCurrentSpace(async (current) => {
        try {
          const result = await client.command({
            command: "timer-action",
            spaceId: current.spaceId,
            elementId,
            action,
            ...(durationMs === undefined ? {} : { durationMs }),
            expectedVersion: current.version,
          });
          if ("result" in result && result.result === "mutation" && mounted.current)
            adoptSpace(result.space);
        } catch (error) {
          if (!mounted.current) return;
          if (isZenStaleConflict(error)) {
            await refreshTimers();
            setMessage("Zen changed elsewhere; refreshed the timer state.");
          } else {
            setMessage(error instanceof Error ? error.message : "Timer action failed.");
          }
        }
      });
    },
    [adoptSpace, client, onCurrentSpace, refreshTimers],
  );

  const runWidgetCommand = useCallback(
    async (build: (current: ZenSpace) => ZenCommand): Promise<void> => {
      if (client === undefined) throw new Error("Zen widgets are unavailable.");
      if (presentationSpace.current === null) throw new Error("Zen space is unavailable.");
      try {
        await onCurrentSpace(async (current) => {
          const result = await client.command(build(current));
          if (!("result" in result && result.result === "mutation"))
            throw new Error("Zen widget mutation failed.");
          if (mounted.current) {
            adoptSpace(result.space);
            setMessage(undefined);
          }
        });
      } catch (error) {
        if (mounted.current) {
          if (isZenStaleConflict(error)) {
            const refreshed = await client.bootstrap().catch(() => null);
            if (refreshed !== null && mounted.current) setFocusZone(refreshed.focusZone);
            if (refreshed?.space !== null && refreshed?.space !== undefined) {
              adoptSpace(refreshed.space);
              setMessage("Zen widget changed elsewhere; refreshed the saved copy.");
            } else {
              setMessage("Zen widget changed elsewhere and could not be refreshed.");
            }
          } else {
            setMessage(error instanceof Error ? error.message : "Zen widget update failed.");
          }
        }
        throw error;
      }
    },
    [adoptSpace, client, onCurrentSpace],
  );

  const createWidget = useCallback(
    async (kind: "notes" | "checklist") => {
      await runWidgetCommand((current) => ({
        command: "create-widget",
        spaceId: current.spaceId,
        kind,
        expectedVersion: current.version,
      }));
    },
    [runWidgetCommand],
  );

  const createReference = useCallback(
    async (url: string, label?: string) => {
      await runWidgetCommand((current) => ({
        command: "create-reference",
        spaceId: current.spaceId,
        url: url as never,
        ...(label === undefined ? {} : { label }),
        expectedVersion: current.version,
      }));
    },
    [runWidgetCommand],
  );

  const uploadBackground = useCallback(
    async (file: File) => {
      const pressed = presentationSpace.current;
      if (client === undefined || pressed === null)
        throw new Error("Zen background is unavailable.");
      // Said where a refusal from the host is said. The caller only learns that it failed.
      const refused = (reason: string): Error => {
        setMessage(reason);
        return new Error(reason);
      };
      const mediaType =
        file.type === "image/png" ||
        file.type === "image/jpeg" ||
        file.type === "image/webp" ||
        file.type === "image/gif"
          ? file.type
          : undefined;
      if (mediaType === undefined) {
        throw refused("That file is not a PNG, JPEG, WebP or GIF picture.");
      }
      if (
        !Number.isSafeInteger(file.size) ||
        file.size < 0 ||
        file.size > MAX_ZEN_BACKGROUND_BYTES
      ) {
        throw refused(
          `That picture is too large. It can be up to ${MAX_ZEN_BACKGROUND_BYTES / 1_048_576} MB.`,
        );
      }
      setMessage(undefined);
      await enqueueSpaceMutation(async () => {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          // It is for the space it was added in, and the host takes one only for the space
          // that is open.
          const sent = await sendToSpace(pressed.spaceId, (current) =>
            client.uploadBackground({
              spaceId: current.spaceId,
              expectedVersion: current.version,
              bytes,
              mediaType,
              displayName: file.name,
            }),
          );
          if (!sent) throw new Error(PICTURE_LEFT_BEHIND);
        } catch (error) {
          if (mounted.current) {
            setMessage(error instanceof Error ? error.message : "Zen background upload failed.");
          }
          throw error;
        }
      });
    },
    [client, enqueueSpaceMutation, sendToSpace],
  );

  const saveNotes = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      content: string,
      expectedWidgetVersion: number,
    ) => {
      await runWidgetCommand((current) => ({
        command: "save-notes",
        spaceId: current.spaceId,
        elementId,
        content,
        expectedVersion: current.version,
        expectedWidgetVersion: expectedWidgetVersion as ZenSpace["version"],
      }));
    },
    [runWidgetCommand],
  );

  const addChecklistItem = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      text: string,
      expectedWidgetVersion: number,
    ) => {
      await runWidgetCommand((current) => ({
        command: "add-checklist-item",
        spaceId: current.spaceId,
        elementId,
        text,
        expectedVersion: current.version,
        expectedWidgetVersion: expectedWidgetVersion as ZenSpace["version"],
      }));
    },
    [runWidgetCommand],
  );

  const setChecklistItemCompleted = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      itemId: ZenChecklistItemId,
      done: boolean,
      expectedWidgetVersion: number,
    ) => {
      await runWidgetCommand((current) => ({
        command: "set-checklist-item-completed",
        spaceId: current.spaceId,
        elementId,
        itemId,
        done,
        expectedVersion: current.version,
        expectedWidgetVersion: expectedWidgetVersion as ZenSpace["version"],
      }));
    },
    [runWidgetCommand],
  );

  const reorderChecklistItem = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      itemId: ZenChecklistItemId,
      beforeItemId: ZenChecklistItemId | null,
      expectedWidgetVersion: number,
    ) => {
      await runWidgetCommand((current) => ({
        command: "reorder-checklist-item",
        spaceId: current.spaceId,
        elementId,
        itemId,
        beforeItemId,
        expectedVersion: current.version,
        expectedWidgetVersion: expectedWidgetVersion as ZenSpace["version"],
      }));
    },
    [runWidgetCommand],
  );

  const removeChecklistItem = useCallback(
    async (
      elementId: ZenElementPayload["elementId"],
      itemId: ZenChecklistItemId,
      expectedWidgetVersion: number,
    ) => {
      await runWidgetCommand((current) => ({
        command: "remove-checklist-item",
        spaceId: current.spaceId,
        elementId,
        itemId,
        expectedVersion: current.version,
        expectedWidgetVersion: expectedWidgetVersion as ZenSpace["version"],
      }));
    },
    [runWidgetCommand],
  );

  // Switching between the wall and a hand-made arrangement is a presentation
  // change like collapsing the bar, not a change to any card: the geometry a
  // card stores is left exactly as it was, so leaving the wall finds the
  // arrangement again.
  const setLayout = useCallback(
    (next: ZenSpaceLayout) => {
      if (presentationSpace.current === null) return;
      void setPresentation({ layout: next });
    },
    [setPresentation],
  );

  const setBarCollapsed = useCallback(
    (next: boolean) => {
      if (presentationSpace.current === null) {
        setBarCollapsedState(next);
        return;
      }
      void setPresentation({ barCollapsed: next });
    },
    [setBarCollapsedState, setPresentation],
  );

  // Switching Zen off while it is open returns the window to its workspace.
  // Local only: the host refuses every Zen route while the plugin is off, so
  // the stored presentation is left as it is and is not restored on its own.
  useEffect(() => {
    if (enabled) return;
    if (active) markActive(false);
    if (assistantOpen) setAssistantOpen(false);
  }, [active, assistantOpen, enabled, markActive, setAssistantOpen]);

  useEffect(() => {
    if (!enabled) return;
    if (restoring.current) return;
    if (!readPresentationActive(storage, windowId)) return;
    if (client === undefined || windowId === undefined) return;
    restoring.current = true;
    void (async () => {
      try {
        const bootstrap = await client.bootstrap();
        if (mounted.current) setFocusZone(bootstrap.focusZone);
        if (!mounted.current) return;
        if (bootstrap.space !== null) {
          setSpace(bootstrap.space);
          presentationSpace.current = bootstrap.space;
          if (bootstrap.space.active) {
            markActive(true);
            setBarCollapsedState(bootstrap.space.barCollapsed);
          } else {
            markActive(false);
          }
          setRecoveryNeeded(false);
        } else {
          presentationSpace.current = null;
          markActive(false);
        }
      } catch (error) {
        if (mounted.current) {
          setMessage(error instanceof Error ? error.message : "Zen is unavailable.");
          setRecoveryNeeded(true);
          markActive(false);
        }
      } finally {
        if (mounted.current) restoring.current = false;
      }
    })();
  }, [client, enabled, markActive, setBarCollapsedState, storage, windowId]);

  // The host answers for the threads on a desk for as long as it has that desk
  // in front of the window. A window that shows its workspace makes sure the
  // host knows: after it closed with the desk open and started again, after
  // Zen was switched off over an open desk, and after an exit the host refused.
  // An accepted exit already settled it, so leaving normally asks nothing.
  useEffect(() => {
    if (!enabled || client === undefined || windowId === undefined || active || busy) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const checkAfter = (delay: number, attemptsLeft: number) => {
      timer = setTimeout(() => {
        if (deskClosedOnHost.current || showsDesk.current) return;
        // The desk is on its way open or closed; what comes of it decides.
        if (presentationRunning.current || restoring.current) {
          checkAfter(delay, attemptsLeft);
          return;
        }
        closingLeftOpen.current = closeDeskLeftOpen(
          client,
          () => !stopped && !showsDesk.current,
        ).then((space) => {
          if (stopped || !mounted.current) return;
          if (space === undefined) {
            if (attemptsLeft > 1) checkAfter(delay * 2, attemptsLeft - 1);
            return;
          }
          deskClosedOnHost.current = true;
          hostTookDesk();
          if (space !== null && presentationSpace.current !== null) {
            setSpace(space);
            presentationSpace.current = space;
          }
        });
      }, delay);
    };
    checkAfter(LEFT_OPEN_CHECK_DELAY_MS, LEFT_OPEN_CHECK_ATTEMPTS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, busy, client, enabled, setSpace, windowId]);

  // One identity while nothing in it moved; see useRetainedRecord.
  const dismissMessage = useCallback(() => setMessage(undefined), []);

  return useRetainedRecord({
    enabled,
    active: active && enabled,
    space: seenSpace,
    takenByHost,
    pinTerminal,
    pinProjectTerminal,
    dockResearch,
    pinCanvas,
    focusZone,
    addSpace,
    renameSpace,
    removeSpace,
    reorderSpace,
    showSpace,
    cycleSpace,
    busy,
    barCollapsed,
    setBarCollapsed,
    setLayout,
    recoveryNeeded: recoveryNeeded && enabled,
    message,
    dismissMessage,
    enterZen,
    exitZen,
    recoverZen,
    removeElement,
    updateElement,
    updateViewport,
    threadPickerOpen,
    setThreadPickerOpen,
    threadEntries,
    threadQuery,
    panelBusy,
    openThreads,
    refreshThreads,
    pinThread,
    continueThread,
    assistantOpen,
    setAssistantOpen,
    assistant,
    openAssistant,
    refreshAssistant,
    updateAppearance,
    addTimer,
    timerAction,
    refreshTimers,
    createWidget,
    createReference,
    uploadBackground,
    ownPicture: ownPicture.picture,
    backgroundObjectUrl: ownPicture.url,
    backgroundStatus: ownPicture.status,
    saveNotes,
    addChecklistItem,
    setChecklistItemCompleted,
    reorderChecklistItem,
    removeChecklistItem,
  });
}

function isZenStaleConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string" &&
    (error.message.includes("stale-version") || error.message.includes("stale-widget-version"))
  );
}
