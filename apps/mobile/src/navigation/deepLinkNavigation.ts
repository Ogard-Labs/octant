import type { MobileInboxRow } from "@octant/client-runtime";
import {
  parseMobileThreadDeepLink,
  type MobileDeepLinkTarget,
  type MobileComputersDeepLinkTarget,
} from "../notifications/deepLinks";
import { t } from "../language/translate";

/**
 * Resolve a deep-link URL into an inbox row the navigator can open.
 * Title is a placeholder until ThreadScreen loads host truth.
 */
export function resolveDeepLinkToInboxRow(
  url: string,
  knownRows: ReadonlyArray<MobileInboxRow> = [],
): MobileInboxRow | undefined {
  const target = parseMobileThreadDeepLink(url);
  if (target === undefined) return undefined;
  return inboxRowFromDeepLinkTarget(target, knownRows);
}

const PLACEHOLDER_FRESHNESS = new Date(0).toISOString();

function knownThread(target: MobileDeepLinkTarget, rows: ReadonlyArray<MobileInboxRow>) {
  return rows.find(
    (row) =>
      row.hostId === target.hostId && row.threadId === target.threadId && row.mode === target.mode,
  );
}

/** Links and unlocks can open a thread before the new session has its list. */
export function threadRowForScreen(row: MobileInboxRow, rows: ReadonlyArray<MobileInboxRow>) {
  if (row.freshness !== PLACEHOLDER_FRESHNESS) return row;
  return knownThread(row, rows) ?? row;
}

/**
 * A link without a mode is refused rather than opened as Chat: guessing the
 * mode opened folder and checkout threads in the wrong screen.
 */
export function inboxRowFromDeepLinkTarget(
  target: MobileDeepLinkTarget,
  knownRows: ReadonlyArray<MobileInboxRow> = [],
): MobileInboxRow | undefined {
  const { mode } = target;
  if (mode === undefined) return undefined;
  const known = knownThread(target, knownRows);
  if (known !== undefined) return known;
  return {
    hostId: target.hostId,
    threadId: target.threadId,
    mode,
    title: t("Thread"),
    status: "active",
    freshness: PLACEHOLDER_FRESHNESS,
  };
}

// Defined here because the shared copy file is owned elsewhere in this change.
export const DEEP_LINK_HOST_NOT_PAIRED = t("That computer isn't paired on this phone.");

export const DEEP_LINK_HOSTS_UNREADABLE = t(
  "Couldn't read the computers paired on this phone, so that link wasn't opened.",
);

/**
 * A link to a computer this phone never paired would open a thread screen that
 * can only fail. The navigator shows this reason instead of opening it.
 */
export function deepLinkRefusal(
  row: Pick<MobileInboxRow, "hostId">,
  pairedHostIds: ReadonlyArray<string>,
  registryUnreadable = false,
): string | undefined {
  // An unreadable registry looks like an empty one; saying "not paired" then is false.
  if (registryUnreadable) return DEEP_LINK_HOSTS_UNREADABLE;
  return pairedHostIds.some((hostId) => hostId === row.hostId)
    ? undefined
    : DEEP_LINK_HOST_NOT_PAIRED;
}

/**
 * Where a tapped held-move or new-device notification lands: the Computers
 * screen, whose Moves waiting for you and New devices lists read every
 * computer and so show what any computer raised. A link from a computer this phone never
 * paired still opens that screen, with the reason beside it.
 */
export function computersLinkOpening(
  link: MobileComputersDeepLinkTarget,
  pairedHostIds: ReadonlyArray<string>,
  registryUnreadable = false,
): { readonly route: "hosts"; readonly entryMode: "manage"; readonly notice?: string } {
  const notice = deepLinkRefusal(link, pairedHostIds, registryUnreadable);
  return notice === undefined
    ? { route: "hosts", entryMode: "manage" }
    : { route: "hosts", entryMode: "manage", notice };
}
