// What a person reads about the artifacts they keep in step through Octant
// Connect: how it goes, and why something was not done. Settings and `octant
// connect library` say it in the same words.
// Rules: docs/design/connect-artifact-library.md, "Where it appears".

import type { ConnectLibraryCodeGone } from "@octant/contracts/connect-library";
import type {
  ConnectLibraryHostAnswer,
  ConnectLibraryHostCode,
  ConnectLibraryHostComputer,
  ConnectLibraryHostEnclosures,
  ConnectLibraryHostRefusalKind,
  ConnectLibraryHostRoom,
  ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { connectRefusalWords } from "./connectWords";

type LibraryRefusalKind = Exclude<ConnectLibraryHostRefusalKind, ConnectHostRefusalKind>;

const REFUSALS: Readonly<Record<LibraryRefusalKind, string>> &
  Readonly<Partial<Record<ConnectHostRefusalKind, string>>> = {
  "other-store": "This computer syncs through a folder or a bucket. Leave that first.",
  "library-off": "Artifact sync through Octant Connect is off on this computer.",
  "library-busy": "Octant is still reading. Try again in a moment.",
  "library-failed":
    "Something went wrong on this computer. Check that its disk has room, and restart Octant if this stays.",
  "library-full": "There is no room left on Octant Connect.",
  "library-paused": "Whoever runs Octant Connect lets nothing new in right now.",
  "library-waits": "Something else has to arrive first. Try again in a moment.",
  "library-needs-keys":
    "This computer cannot read all that the others sent yet, so it cannot tell what is part of it. Open Octant on the computer that it waits for, or delete it there.",
  "library-artifact-changed":
    "It changed on Octant Connect after the list was read. Look at it again before you delete it.",
  "code-mistyped": "That is not the code. Check each group of it.",
  "code-unknown":
    "Nothing on Octant Connect opens with that code. A newer one may have taken its place.",
  "no-sign-in": "Sign in to Octant Connect first.",
  "not-allowed": "Octant Connect has not accepted this computer, or it may not do that.",
  "not-offered": "This Octant Connect does not keep artifacts. Whoever runs it can turn that on.",
  "needs-proof":
    "Sign in to Octant Connect again first, with a passkey or with a code that was printed where it runs. A mailed code is not enough for this.",
  "no-key-storage": "There is no protected place on this computer to keep the keys.",
};

export function connectLibraryRefusalWords(kind: ConnectLibraryHostRefusalKind): string {
  return REFUSALS[kind] ?? connectRefusalWords(kind as ConnectHostRefusalKind);
}

/** What a person has to do something about, what only takes time, and what is well. */
export type ConnectLibraryTone = "well" | "going" | "held";

export interface ConnectLibraryStandingSaid {
  readonly tone: ConnectLibraryTone;
  /** Two or three words, for a mark beside a control. */
  readonly state: string;
  /** What that means here, and what there is to do. */
  readonly detail: string;
}

/** The computer that has to do its part before the rest can go on. */
export const connectLibraryWaitsFor = ({
  computers,
  standing,
}: Pick<ConnectLibraryHostStatus, "computers" | "standing">):
  | ConnectLibraryHostComputer
  | undefined => computers.find((each) => each.standing === standing && standing !== "in-step");

/** `other` is what the person calls the computer it waits for, where that is known. */
export function connectLibraryStandingWords(
  status: Pick<
    ConnectLibraryHostStatus,
    "standing" | "waiting" | "reading" | "problem" | "enclosures"
  >,
  other = "another of your computers",
): ConnectLibraryStandingSaid {
  switch (status.standing) {
    case "off":
      return { tone: "well", state: "Off", detail: "Nothing is sent from this computer." };
    case "signed-out":
      return {
        tone: "held",
        state: "Signed out",
        detail: `Sign in to Octant Connect, and accept this computer if it asks, to go on.${andWait(status.waiting)}`,
      };
    case "reading": {
      const { reading } = status;
      return {
        tone: "going",
        state: "Reading",
        detail: `Reading what your other computers sent${
          reading === undefined || reading.total === 0
            ? ""
            : `, ${String(reading.done)} of ${String(reading.total)}`
        }.${andWait(status.waiting)}`,
      };
    }
    case "sending": {
      const { toSend } = status.enclosures ?? {};
      const what = [
        ...(status.waiting === 0 ? [] : [changes(status.waiting)]),
        ...(toSend === undefined ? [] : [shown(toSend)]),
      ];
      return {
        tone: "going",
        state: "Sending",
        detail: `Sending ${what.length === 0 ? "what is on this computer" : what.join(", and then ")}.`,
      };
    }
    case "in-step":
      return (
        notInPlace(status.enclosures) ?? {
          tone: "well",
          state: "Up to date",
          detail: "Nothing is waiting to be sent or read.",
        }
      );
    case "trouble":
      return {
        tone: "held",
        state: "Not syncing",
        detail: `${connectLibraryRefusalWords(status.problem ?? "unavailable")}${andWait(status.waiting)}`,
      };
    case "needs-digits":
      return {
        tone: "held",
        state: "Needs you",
        detail: `This computer and ${other} never matched eight digits, so they do not open what the other sends. Sign one of them out of Octant Connect, and accept it again on the other.${andWait(status.waiting)}`,
      };
    case "needs-keys":
      return {
        tone: "going",
        state: "Waiting",
        detail: `Waiting for ${other} to let this computer read what is there. Open Octant on it.${andWait(status.waiting)}`,
      };
    case "needs-list":
      return {
        tone: "held",
        state: "Waiting",
        detail: `Another of your computers has seen a change to your list of computers that Octant Connect has not shown this one.${andWait(status.waiting)}`,
      };
    case "full":
      return {
        tone: "held",
        state: "No room left",
        detail: `${waitHere(status.waiting)} until there is room on Octant Connect.${
          status.enclosures?.withoutRoom === undefined
            ? ""
            : ` So ${status.enclosures.withoutRoom.things === 1 ? "does" : "do"} ${shown(status.enclosures.withoutRoom)}.`
        }`,
      };
    case "paused":
      return {
        tone: "held",
        state: "Paused",
        detail: `Whoever runs Octant Connect lets nothing new in right now. ${waitHere(status.waiting)}.`,
      };
    case "missing":
      return {
        tone: "held",
        state: "Something is missing",
        detail: `Something one of your computers sent is not on Octant Connect. If that computer still has it, it sends it again.${andWait(status.waiting)}`,
      };
  }
}

/**
 * Every change to an artifact is where it should be, and something that
 * artifacts show is not. Nothing where that is all there too.
 */
function notInPlace({
  isDiskFull,
  toCome,
  unkept,
  withoutRoom,
}: NonNullable<ConnectLibraryHostStatus["enclosures"]> = {}):
  | ConnectLibraryStandingSaid
  | undefined {
  if (withoutRoom !== undefined) {
    return {
      tone: "held",
      state: "No room left",
      detail: `Changes to artifacts are sent. ${shown(withoutRoom)} ${withoutRoom.things === 1 ? "waits" : "wait"} on this computer until there is room on Octant Connect.`,
    };
  }
  const lacksSpace = [
    ...(toCome === undefined || isDiskFull !== true
      ? []
      : [`for ${shown(toCome)} that your other computers sent`]),
    ...(unkept === undefined ? [] : [`to send ${shown(unkept)}`]),
  ];
  if (lacksSpace.length > 0) {
    return {
      tone: "held",
      state: "Disk nearly full",
      detail: `This computer has too little free space ${lacksSpace.join(", and ")}.`,
    };
  }
  if (toCome === undefined) return undefined;
  return {
    tone: "going",
    state: "Receiving",
    detail: `Changes to artifacts are here. ${shown(toCome)} ${toCome.things === 1 ? "is" : "are"} still to come from your other computers, which send while Octant is open on them.`,
  };
}

const shown = ({ bytes, things }: ConnectLibraryHostEnclosures): string =>
  `${
    things === 1
      ? "1 picture, video or font"
      : `${things.toLocaleString("en-US")} pictures, videos and fonts`
  } (${connectLibrarySizeWords(bytes)})`;

/** A size in English figures, as every size of the library reads. */
export function connectLibrarySizeWords(bytes: number): string {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  return bytes < 1024 ** 3
    ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
    : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export interface ConnectLibraryRoomSaid {
  /** What a notice is headed, which stands by itself. */
  readonly title: string;
  /** One or two words, beside the figures. */
  readonly state: string;
  readonly detail: string;
}

/** What a person is told once little room is left, and nothing before that. */
export function connectLibraryRoomWords({
  bytes,
  level,
  mostBytes,
}: NonNullable<ConnectLibraryHostStatus["space"]>): ConnectLibraryRoomSaid | undefined {
  switch (level) {
    case undefined:
      return undefined;
    case "low":
      return {
        title: "Little room left on Octant Connect",
        state: "Nearly full",
        detail: `${connectLibrarySizeWords(Math.max(0, mostBytes - bytes))} is left for your artifacts. After that, new versions wait on the computer that made them.`,
      };
    case "full":
      return {
        title: "No room left on Octant Connect",
        state: "Full",
        detail:
          "What does not fit waits on the computer that made it. Delete an artifact from Octant Connect to make room.",
      };
  }
}

/**
 * What may be on Octant Connect and not on this computer, for a person about
 * to have all of it deleted there. Nothing where this computer has it all.
 */
export function connectLibraryNotHereWords(
  library: ConnectLibraryHostStatus | undefined,
): string | undefined {
  const { computers, earlier, enclosures, offered, space, standing } = library ?? {};
  if (offered === false || space?.bytes === 0) return undefined;
  const lost = "Whatever is on none of your computers is lost.";
  if (space === undefined || standing === undefined || computers === undefined) {
    return `Octant cannot tell whether this computer has every artifact that is kept there. ${lost}`;
  }
  const size = connectLibrarySizeWords(space.bytes);
  if (standing === "off") {
    return `${size} of artifacts is kept there, and artifact sync is off on this computer. ${lost}`;
  }
  const hasAll =
    (standing === "in-step" ||
      standing === "sending" ||
      standing === "full" ||
      standing === "paused") &&
    earlier === 0 &&
    enclosures?.toCome === undefined &&
    computers.every((each) => each.missing === undefined && each.standing !== "needs-keys");
  return hasAll
    ? undefined
    : `${size} of artifacts is kept there, and this computer may not have all of it. ${lost}`;
}

type RoomOfArtifact = ConnectLibraryHostRoom["artifacts"][number];

/** What an artifact is called there. One that is not on this computer has no name to show. */
export const connectLibraryArtifactName = ({ isPurged, title }: RoomOfArtifact): string =>
  title ?? (isPurged === true ? "Deleted for good on this computer" : "Not on this computer");

export const connectLibraryVersionsWords = ({ versions }: RoomOfArtifact): string =>
  versions === 1 ? "1 version" : `${versions.toLocaleString("en-US")} versions`;

/** What says that an artifact was deleted takes up that much itself. */
const NOTE_BYTES = 4 * 1024;

/** What a person is asked before one artifact goes from there. */
export function connectLibraryDeletionAsks(artifact: RoomOfArtifact): {
  readonly title: `${string}?`;
  readonly detail: string;
} {
  const { bytes, title, versions } = artifact;
  const what =
    versions === 0
      ? "What is there of it goes"
      : versions === 1
        ? "The one version there goes, with its comments and what it shows"
        : `All ${connectLibraryVersionsWords(artifact)} there go, with their comments and what they show`;
  const room = bytes - NOTE_BYTES;
  const makes = room > 0 ? `, which makes ${connectLibrarySizeWords(room)} of room` : "";
  return {
    title: `Delete ${title === undefined ? "this artifact" : `“${title}”`} from Octant Connect?`,
    detail: `${what}${makes}. ${
      title === undefined ? "It is not on this computer. Your other" : "Your"
    } computers keep what they have and show it as deleted. Restoring or changing it sends it again. Backups of Octant Connect may keep it a while longer, still locked.`,
  };
}

/** What became of it, once the person said yes. */
export function connectLibraryDeletionWords(
  deletion: NonNullable<Extract<ConnectLibraryHostAnswer, { readonly status: "ok" }>["deletion"]>,
  { title }: Pick<RoomOfArtifact, "title">,
): { readonly tone: ConnectLibraryTone; readonly detail: string } {
  const name = title === undefined ? undefined : `“${title}”`;
  switch (deletion) {
    case "done":
      return {
        tone: "well",
        detail: `${name ?? "The artifact"} is deleted from Octant Connect.`,
      };
    case "waits":
      return {
        tone: "going",
        detail: `${name ?? "The artifact"} is deleted as soon as Octant Connect answers. Until then it still takes up room there.`,
      };
    case "partly":
      return {
        tone: "held",
        // Everywhere it is deleted by now, so no other list has it to delete the rest from.
        detail: `Some of ${name ?? "the artifact"} is still there. Another computer sent that, and only “Delete everything” on that computer removes it.`,
      };
  }
}

/** In place of a list with no artifact on it. */
export const connectLibraryNothingListed = ({ shutBytes }: ConnectLibraryHostRoom): string =>
  shutBytes > 0
    ? "This computer cannot read the artifacts that are there."
    : "None of your artifacts are on Octant Connect.";

/** What else takes up room, for whoever adds the list up. */
export function connectLibraryOtherRoom({
  goingBytes,
  keptBytes = 0,
  others,
  ownBytes,
  shutBytes,
}: ConnectLibraryHostRoom): ReadonlyArray<{ readonly label: string; readonly bytes: number }> {
  return [
    {
      label:
        others?.artifacts === 1
          ? "1 smaller artifact"
          : `${(others?.artifacts ?? 0).toLocaleString("en-US")} smaller artifacts`,
      bytes: others?.bytes ?? 0,
    },
    { label: "Deleted, but still there", bytes: goingBytes },
    { label: "Deleted, but only the computer that sent it can remove it", bytes: keptBytes },
    { label: "This computer cannot read", bytes: shutBytes },
    { label: "Keys, and notes about what was deleted", bytes: ownBytes },
  ].filter(({ bytes }) => bytes > 0);
}

const changes = (count: number): string =>
  count === 1 ? "1 change" : `${count.toLocaleString("en-US")} changes`;
const waitHere = (count: number): string =>
  `${count === 0 ? "New changes" : changes(count)} ${count === 1 ? "waits" : "wait"} on this computer`;
/** After what stands in the way, where something waits for that. */
const andWait = (count: number): string => (count === 0 ? "" : ` ${waitHere(count)}.`);

/**
 * Whether a recovery code would help, and what became of the last one. There
 * is nothing to say before this computer has read whether there is one.
 */
export function connectLibraryCodeWords(
  code: Exclude<ConnectLibraryHostCode, { readonly kind: "unread" }>,
  { alone, day }: { readonly alone: boolean; readonly day: (at: string) => string },
): { readonly ok: boolean; readonly state: string; readonly detail: string } {
  if (code.kind === "waits") {
    return {
      ok: false,
      state: "Not in use yet",
      detail:
        "The code you made here has not reached Octant Connect. It is sent by itself, and an earlier one stops then.",
    };
  }
  if (code.kind === "stands") {
    const made =
      code.here === true
        ? "Made on this computer"
        : code.on === undefined
          ? "Made on another of your computers"
          : `Made on ${code.on}`;
    return code.reaches
      ? {
          ok: true,
          state: "In use",
          detail: `${made}${code.at === undefined ? "" : `, ${day(code.at)}`}.`,
        }
      : {
          ok: false,
          state: "Out of date",
          detail: `${made}, but it would not bring back what this computer has. Make a new one.`,
        };
  }
  const without = alone
    ? "This computer is the only way in. If you lose it, nobody can open your artifacts there."
    : "If you lose all your computers, nobody can open your artifacts there.";
  const went = code.gone === undefined ? "" : `${GONE[code.gone]} `;
  return { ok: false, state: "None", detail: `${went}${without}` };
}

const GONE: Readonly<Record<ConnectLibraryCodeGone, string>> = {
  replaced: "The last code was replaced.",
  used: "The last code was used, so it is spent.",
  "taken-off": "The last code went with a computer that you took off.",
};
