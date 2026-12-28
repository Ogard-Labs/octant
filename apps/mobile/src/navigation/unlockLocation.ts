import type { KeptPairing } from "../inbox/keptThreads";
import { inboxRowFromDeepLinkTarget } from "./deepLinkNavigation";
import type { CarriedPage, PhoneStack } from "./layoutCrossing";
import type { MobileStackParams } from "./routes";
import { t } from "../language/translate";

/** The active place only, in memory for the next unlock of this running app. */
export interface UnlockLocation {
  readonly stack: PhoneStack;
  readonly pairings: ReadonlyArray<KeptPairing>;
}

export function rememberLocation(
  stack: PhoneStack | undefined,
  hosts: ReadonlyArray<KeptPairing>,
  /** The person chose the overview, which stands on the stage and in no stack. */
  overviewChosen = false,
): UnlockLocation | undefined {
  if (!stack) return undefined;
  const pairings = new Map<string, KeptPairing>();
  function paired(hostId: string) {
    const host = hosts.find((item) => item.hostId === hostId);
    if (!host) return false;
    pairings.set(hostId, {
      hostId,
      keyId: host.keyId,
      hostKeyFingerprint: host.hostKeyFingerprint,
    });
    return true;
  }

  // Never retain a navigation state wholesale. It can hold thread titles,
  // review queues, messages and one-shot instructions to open a file.
  const pages: CarriedPage[] = [];
  for (const { name, params } of stack.pages) {
    switch (name) {
      case "thread": {
        const { row } = params as MobileStackParams["thread"];
        const target = inboxRowFromDeepLinkTarget(row);
        if (target && paired(row.hostId)) {
          const thread = row.toolsOff ? { ...target, toolsOff: true as const } : target;
          pages.push({ name, params: { row: thread } });
        }
        break;
      }
      case "pullRequest": {
        const { hostId, target, forgeHost, initialTab } =
          params as MobileStackParams["pullRequest"];
        if (paired(hostId)) pages.push({ name, params: { hostId, target, forgeHost, initialTab } });
        break;
      }
      case "issue": {
        // An issue's params name it and hold none of its words.
        const { hostId, issue } = params as MobileStackParams["issue"];
        if (paired(hostId)) pages.push({ name, params: { hostId, issue } });
        break;
      }
      case "settings":
      case "settingsTopic": {
        const page = (params as MobileStackParams["settings"] | undefined)?.page;
        if (page?.kind !== "computer" || paired(page.hostId))
          pages.push({ name, params: { page } });
        break;
      }
      case "activity":
      case "counted":
        pages.push({ name, params });
        break;
      case "automation": {
        const { hostId, automationId } = params as MobileStackParams["automation"];
        if (paired(hostId)) pages.push({ name, params: { hostId, automationId } });
        break;
      }
      case "overview":
      case "newThread":
      case "archived":
      case "todos":
      case "artifacts":
      case "automations":
      case "usage":
        pages.push({ name });
        break;
    }
  }
  if (stack.place === "threads" && !pages.length && !overviewChosen) return undefined;
  const rootParams = stack.place === "activity" ? stack.rootParams : undefined;
  return { stack: { place: stack.place, rootParams, pages }, pairings: [...pairings.values()] };
}

export function locationAfterUnlock(
  location: UnlockLocation,
  hosts: ReadonlyArray<KeptPairing>,
): PhoneStack | undefined {
  const stillPaired = location.pairings.every((saved) =>
    hosts.some(
      (host) =>
        host.hostId === saved.hostId &&
        host.keyId === saved.keyId &&
        host.hostKeyFingerprint === saved.hostKeyFingerprint,
    ),
  );
  return stillPaired ? location.stack : undefined;
}

/** A different pairing must never inherit a private destination or its title. */
export function resumeAfterUnlock(
  saved: UnlockLocation | undefined,
  hosts: ReadonlyArray<KeptPairing>,
  pending: boolean,
  unreadable: boolean,
) {
  if (!saved || pending) return undefined;
  const stack = unreadable ? undefined : locationAfterUnlock(saved, hosts);
  return stack === undefined
    ? { notice: t("The previous page is unavailable. Choose where to continue.") }
    : { stack };
}
