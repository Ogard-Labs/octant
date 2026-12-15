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
  type MobileThreadFocus,
} from "../notifications/deepLinks";
import { inboxRowFromDeepLinkTarget } from "./deepLinkNavigation";

/** The last alert keeps its destination and requested action together until unlock. */
export type PendingThreadLink = MobileInboxRow & {
  readonly entryFocus?: MobileThreadFocus | "snooze";
};

/** At most one navigation link waits, plus a counter for bare `octant://share` signals. */
export interface MobileDeepLinkCaptureState {
  readonly pendingDeepLinkRow?: PendingThreadLink | undefined;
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
  const target = parseMobileThreadDeepLink(url);
  const row = target === undefined ? undefined : inboxRowFromDeepLinkTarget(target);
  return row === undefined
    ? state
    : {
        ...(state.pendingShareSignal === undefined
          ? {}
          : { pendingShareSignal: state.pendingShareSignal }),
        pendingDeepLinkRow:
          target?.focus === undefined ? row : { ...row, entryFocus: target.focus },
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
