// What a person reads about artifacts shared with other people through Octant
// Connect: refusals, standing, concurrent edits, held-back content, kept work,
// and the plain-text invitation message.
// Rules: docs/design/connect-shared-artifacts.md.

import type {
  ConnectSharedHostBoth,
  ConnectSharedHostHeldBack,
  ConnectSharedHostMissingMedia,
  ConnectSharedHostOwn,
  ConnectSharedHostRefusalKind,
  ConnectSharedHostStanding,
  ConnectSharedHostWork,
} from "@octant/contracts/connect-shared-host";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { connectLibrarySizeWords } from "./connectLibraryWords";
import { connectAddressName, connectRefusalWords } from "./connectWords";

type SharedOnlyRefusalKind = Exclude<ConnectSharedHostRefusalKind, ConnectHostRefusalKind>;

const REFUSALS: Readonly<Record<SharedOnlyRefusalKind, string>> &
  Readonly<Partial<Record<ConnectHostRefusalKind, string>>> = {
  "shares-off": "Whoever runs Octant Connect lets no new shares, people or versions in right now.",
  "shares-full":
    "There is no room left on Octant Connect for new changes to this share. Delete something from your library or make room first.",
  "shares-people":
    "You already share with as many people as your plan allows. Stop sharing with someone or change plans first.",
  "shares-limit":
    "This share or your account reached a limit for now. Wait a while, or begin the share anew if its book is full.",
  "shares-wait": "Something else has to arrive first. Try again in a moment.",
  "shares-busy": "Octant is still working on your shares. Try again in a moment.",
  "shares-failed":
    "Something went wrong on this computer. Check that its disk has room, and try again.",
  "share-held":
    "The service came back from a backup. The owner has to begin this share anew before changes can be saved.",
  "share-over": "This share has ended.",
  "share-wrong":
    "Octant Connect sent something for this share that does not check out. Octant stopped reading it.",
  "share-later": "Update Octant before opening or changing this shared artifact.",
  "not-compared":
    "Compare both 20-digit numbers with the other person first and confirm that they match.",
  "not-met":
    "This computer no longer shares another artifact with them, so sharing with them again takes a new invitation.",
  "is-in": "They are already in this share.",
  "invitation-mistyped":
    "That does not hold a valid invitation code. Copy the whole invitation and paste it again.",
  "invitation-elsewhere": "That invitation belongs to another Octant Connect.",
  "invitation-own": "That is your own invitation.",
  "invitation-over": "That invitation was already used, taken back, or has expired.",
  "artifact-elsewhere": "This artifact is not on this computer.",
  "artifact-in-plan":
    "This artifact's thread is in Plan mode. Leave Plan mode before sharing or syncing changes.",
  "artifact-stays": "This artifact cannot take changes right now.",
  "artifact-held-back": "Something in this artifact cannot be shared as written.",
  "artifact-too-large": "This artifact is too large to share.",
  "membership-changed":
    "Who is in this share changed while you were reviewing it. Review the list again before beginning anew.",
  "media-missing":
    "Some pictures, videos or fonts in this copy are not on this computer and cannot be fetched.",
  "media-changed":
    "Which pictures, videos or fonts are missing changed. Review the list and try again.",
  "no-sign-in": "Sign in to Octant Connect first.",
  "not-allowed": "Octant Connect has not accepted this computer yet, or it may not do that.",
  "not-offered":
    "This Octant Connect does not offer sharing between people. Whoever runs it can turn that on.",
  "no-key-storage": "There is no protected place on this computer to keep sharing keys.",
  "service-older":
    "This Octant Connect is older than this app and cannot share between people yet. Update it where it runs.",
};

export function connectSharedRefusalWords(
  kind: ConnectSharedHostRefusalKind,
  options?: { readonly address?: string | undefined },
): string {
  if (kind === "invitation-elsewhere" && options?.address !== undefined) {
    const where = connectAddressName(options.address);
    return `That invitation is for ${where}. Sign in to ${where} to use it; what you share on your current Octant Connect waits until you come back.`;
  }
  return REFUSALS[kind] ?? connectRefusalWords(kind as ConnectHostRefusalKind);
}

export function connectSharedRightLabel(may: "own" | "view" | "edit"): string {
  switch (may) {
    case "own":
      return "Owner";
    case "view":
      return "Can view";
    case "edit":
      return "Can edit";
  }
}

export function connectSharedHeldBackWords(why: ConnectSharedHostHeldBack): string {
  const where = why.blockId === undefined ? "" : ` (block ${String(why.blockId)})`;
  switch (why.reason) {
    case "acts":
      return `An artifact with an action block cannot be shared${where}. Remove it to share this version.`;
    case "private-text":
      return `Text that looks like a secret or a path on this computer holds this version back${where}.`;
    case "refused":
      return `This version did not pass Octant's sharing check${where}.`;
  }
}

export type ConnectSharedTone = "well" | "going" | "held";

export interface ConnectSharedStandingSaid {
  readonly tone: ConnectSharedTone;
  readonly state: string;
  readonly detail?: string;
}

export function connectSharedStandingWords(
  standing: ConnectSharedHostStanding,
  options?: {
    readonly isOwner?: boolean;
    readonly computerName?: (entryId: string) => string | undefined;
  },
): ConnectSharedStandingSaid {
  switch (standing.kind) {
    case "in-step":
      return { tone: "well", state: "Up to date" };
    case "elsewhere":
      return {
        tone: "going",
        state: "On another computer",
        detail:
          "The artifact is not in any thread on this computer. You can still manage who is in it or stop sharing.",
      };
    case "plan":
      return {
        tone: "held",
        state: "In Plan mode",
        detail: "Nothing goes in or out while this artifact's thread is in Plan mode.",
      };
    case "thread":
      return {
        tone: "held",
        state: "Waiting",
        detail: "This artifact's thread cannot take changes right now.",
      };
    case "later":
      return {
        tone: "held",
        state: "Update Octant",
        detail:
          "A newer version of Octant wrote the latest version here. Update Octant to read it.",
      };
    case "no-key":
      return {
        tone: "going",
        state: "Waiting for key",
        detail: "None of the computers that hold the current key have sealed it to this one yet.",
      };
    case "too-large":
      return {
        tone: "held",
        state: "Too large",
        detail: "The latest version is larger than a shared artifact may be.",
      };
    case "not-taken":
      return {
        tone: "held",
        state: "Not taken in",
        detail: "This computer could not take in the newest shared version.",
      };
    case "held":
      return {
        tone: "held",
        state: "Held after restore",
        detail:
          options?.isOwner === true
            ? "Octant Connect came back from a backup. Begin this share anew to go on."
            : "Octant Connect came back from a backup. You can still read it; the owner has to begin it anew before changes can be saved.",
      };
    case "gone":
      return {
        tone: "held",
        state: "No longer on service",
        detail:
          "This share is no longer kept on Octant Connect. What you already have stays on this computer and you can keep a copy.",
      };
    case "wrong":
      return {
        tone: "held",
        state: "Stopped",
        detail:
          "Octant Connect sent an entry that did not check out. Octant stopped reading this share.",
      };
    case "behind": {
      const other =
        standing.on === undefined
          ? "another of your computers"
          : (options?.computerName?.(String(standing.on)) ?? "another of your computers");
      return {
        tone: "going",
        state: "Waiting for sync",
        detail: `This artifact is waiting for a newer version from ${other} before taking in or sending changes.`,
      };
    }
    case "waits-for": {
      const names = standing.computers
        .map((id) => options?.computerName?.(String(id)))
        .filter((name): name is string => name !== undefined && name.trim() !== "");
      const which = names.length === 0 ? "another of your computers" : names.join(", ");
      if (standing.isStranger === true) {
        return {
          tone: "held",
          state: "Needs acceptance",
          detail: `This computer and ${which} never matched eight digits, so waiting will not let it in. Sign one of them out of Octant Connect and accept it on the other with eight digits.`,
        };
      }
      return {
        tone: "going",
        state: "Waiting for computer",
        detail: `Waiting for ${which} to let this computer into this share. Open Octant there.`,
      };
    }
    case "held-back":
      return {
        tone: "held",
        state: "Held back",
        detail: connectSharedHeldBackWords(standing),
      };
    case "refused":
      return {
        tone: "held",
        state: "Waiting",
        detail: connectSharedRefusalWords(standing.why),
      };
  }
}

export function connectSharedBothWords(both: ConnectSharedHostBoth): string {
  if (both.isAside === true) {
    return "Two changes happened at once and could not be combined cleanly. The version in the share stayed; your change was kept aside on this computer.";
  }
  const parts: string[] = [];
  if (both.twice.length > 0) {
    parts.push(
      both.twice.length === 1
        ? `1 block (${String(both.twice[0])}) was edited by both and stands twice`
        : `${String(both.twice.length)} blocks were edited by both and stand twice`,
    );
  }
  if (both.aside.length > 0) {
    parts.push(
      both.aside.length === 1
        ? `your change to 1 block (${String(both.aside[0])}) was kept aside`
        : `your changes to ${String(both.aside.length)} blocks were kept aside`,
    );
  }
  return parts.length === 0
    ? "Two changes happened at once and were combined into one version."
    : `Two changes happened at once: ${parts.join("; ")}.`;
}

export function connectSharedLacksWords(
  lacks: NonNullable<ConnectSharedHostOwn["lacks"]>,
): string | undefined {
  const parts: string[] = [];
  if (lacks.coming !== undefined) {
    const { bytes, things } = lacks.coming;
    parts.push(
      `${things === 1 ? "1 picture, video or font" : `${String(things)} pictures, videos and fonts`} (${connectLibrarySizeWords(bytes)}) still on the way`,
    );
  }
  if (lacks.missing !== undefined) {
    parts.push(
      lacks.missing === 1
        ? "1 picture, video or font not on this computer"
        : `${String(lacks.missing)} pictures, videos or fonts not on this computer`,
    );
  }
  if (lacks.tooLarge !== undefined) {
    parts.push(
      lacks.tooLarge === 1
        ? "1 item too large to send"
        : `${String(lacks.tooLarge)} items too large to send`,
    );
  }
  return parts.length === 0 ? undefined : `Others do not see: ${parts.join(", ")}.`;
}

export function connectSharedWorkWords(kind: ConnectSharedHostWork["kind"]): string {
  switch (kind) {
    case "unsent":
      return "Unsent edits kept on this computer for 30 days.";
    case "sent":
      return "Your last sent version, kept on this computer for 30 days.";
    case "merge-aside":
      return "Your version kept aside after a conflicting edit, kept for 30 days.";
    case "close-unkept":
      return "Shared version kept for 30 days because the artifact could not take it in when the share closed.";
  }
}

/** Human-readable count of missing pictures, videos, and fonts in a kept work item. */
export function connectSharedMissingMediaWords(missing: ConnectSharedHostMissingMedia): string {
  const parts: string[] = [];
  if (missing.videos > 0) {
    parts.push(missing.videos === 1 ? "1 video" : `${String(missing.videos)} videos`);
  }
  if (missing.images > 0) {
    parts.push(missing.images === 1 ? "1 picture" : `${String(missing.images)} pictures`);
  }
  if (missing.fonts > 0) {
    parts.push(missing.fonts === 1 ? "1 font" : `${String(missing.fonts)} fonts`);
  }
  const other = missing.total - missing.videos - missing.images - missing.fonts;
  if (other > 0) {
    parts.push(other === 1 ? "1 file" : `${String(other)} files`);
  }
  const [first, second] = parts;
  if (first === undefined) return "some media";
  if (second === undefined) return first;
  if (parts.length === 2) return `${first} and ${second}`;
  const last = parts.at(-1);
  return last === undefined ? parts.join(", ") : `${parts.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * Plain-text invitation message ready to paste in mail or chat. The code itself
 * is bracketed and carries no URL scheme so messaging apps do not turn it into
 * a clickable link.
 */
export function connectSharedInvitationMessage(input: {
  readonly inviterName: string;
  readonly code: string;
}): string {
  const name = input.inviterName.trim() || "Someone";
  return [
    `${name} wants to share an artifact with you in Octant.`,
    "",
    "Open Octant on a computer, go to Artifacts › Shared, choose Paste an invitation, and paste this message:",
    "",
    input.code,
    "",
    "Don't have Octant yet? Download it at octant.sh",
  ].join("\n");
}
