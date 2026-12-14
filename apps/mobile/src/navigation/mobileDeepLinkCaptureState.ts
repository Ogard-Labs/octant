import type { MobileInboxRow } from "@octant/client-runtime";
import {
  parseMobileThreadDeepLink,
  parseMobileNewDevicesDeepLink,
  parseMobilePromptDeepLink,
  parseMobileQuickActionDeepLink,
  parseMobileShareDeepLink,
  type MobileComputersDeepLinkTarget,
  type MobilePromptLinkTarget,
  type MobileQuickActionTarget,
} from "../notifications/deepLinks";
import { threadEntryFocus } from "../notifications/threadEntryFocus";
import { resolveDeepLinkToInboxRow } from "./deepLinkNavigation";

/**
 * A notification's Review or Reply action opens its thread and asks it to look
 * at the card or the composer. This only carries that request to the thread
 * screen; opening never answers or sends anything.
 */
export function noteThreadFocusFromLink(
  url: string,
  entry: Pick<typeof threadEntryFocus, "note"> = threadEntryFocus,
): void {
  const target = parseMobileThreadDeepLink(url);
  if (target?.focus === undefined) return;
  entry.note({ hostId: target.hostId, threadId: target.threadId }, target.focus);
}

/** At most one navigation link waits, plus a counter for bare `octant://share` signals. */
export interface MobileDeepLinkCaptureState {
  readonly pendingDeepLinkRow?: MobileInboxRow | undefined;
  readonly pendingComputersLink?: MobileComputersDeepLinkTarget | undefined;
  readonly pendingQuickAction?: MobileQuickActionTarget | undefined;
  readonly pendingPromptLink?: MobilePromptLinkTarget | undefined;
  readonly pendingShareSignal?: number | undefined;
}

export function captureMobileDeepLink(
  state: MobileDeepLinkCaptureState,
  url: string,
): MobileDeepLinkCaptureState {
  if (parseMobileShareDeepLink(url)) {
    return {
      ...state,
      pendingShareSignal: (state.pendingShareSignal ?? 0) + 1,
    };
  }
  const quickAction = parseMobileQuickActionDeepLink(url);
  if (quickAction !== undefined) {
    return {
      ...(state.pendingShareSignal === undefined
        ? {}
        : { pendingShareSignal: state.pendingShareSignal }),
      pendingQuickAction: quickAction,
    };
  }
  const promptLink = parseMobilePromptDeepLink(url);
  if (promptLink !== undefined) {
    return {
      ...(state.pendingShareSignal === undefined
        ? {}
        : { pendingShareSignal: state.pendingShareSignal }),
      pendingPromptLink: promptLink,
    };
  }
  const computers = parseMobileNewDevicesDeepLink(url);
  if (computers !== undefined) {
    return {
      ...(state.pendingShareSignal === undefined
        ? {}
        : { pendingShareSignal: state.pendingShareSignal }),
      pendingComputersLink: computers,
    };
  }
  const row = resolveDeepLinkToInboxRow(url);
  return row === undefined
    ? state
    : {
        ...(state.pendingShareSignal === undefined
          ? {}
          : { pendingShareSignal: state.pendingShareSignal }),
        pendingDeepLinkRow: row,
      };
}

export function consumeMobileDeepLink(
  state?: MobileDeepLinkCaptureState,
): MobileDeepLinkCaptureState {
  return state?.pendingShareSignal === undefined
    ? {}
    : { pendingShareSignal: state.pendingShareSignal };
}

export function consumeMobileShareSignal(
  state: MobileDeepLinkCaptureState,
): MobileDeepLinkCaptureState {
  const { pendingShareSignal: _consumed, ...rest } = state;
  return rest;
}
