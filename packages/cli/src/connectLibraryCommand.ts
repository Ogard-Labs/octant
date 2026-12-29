// `octant connect library`: the artifacts that a person's computers keep in
// step through Octant Connect, for a computer without a window. A recovery code
// is typed at a question and never as an argument, where a shell would keep it.
// Rules: docs/design/connect-artifact-library.md, "Where it appears".

import {
  connectLibraryArtifactName,
  connectLibraryCodeWords,
  connectLibraryDeletionAsks,
  connectLibraryDeletionWords,
  connectLibraryNothingListed,
  connectLibraryOtherRoom,
  connectLibraryRefusalWords,
  connectLibraryRoomWords,
  connectLibrarySizeWords,
  connectLibraryStandingWords,
  connectLibraryVersionsWords,
  connectLibraryWaitsFor,
} from "@octant/client-runtime/connect-library-words";
import {
  CONNECT_LIBRARY_HOST_ROUTES,
  decodeConnectLibraryHostAnswer,
  decodeConnectLibraryHostStatus,
  type ConnectLibraryHostCommand,
  type ConnectLibraryHostComputer,
  type ConnectLibraryHostQuestion,
  type ConnectLibraryHostRoom,
  type ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import type { RunConnectCliCommandInput } from "./connectCommand";
import { read, saysYes, send, type Fail, type Say } from "./connectSession";

type SendKind = "new" | "everything";

export type ConnectLibraryCliCommand =
  | { readonly do: "status" | "room"; readonly json: boolean }
  /** Without `send`, a terminal is asked, and told how much there is. */
  | { readonly do: "on"; readonly send?: SendKind }
  /** One artifact, by how its id begins. */
  | { readonly do: "delete-artifact"; readonly id: string }
  | { readonly do: "off" | "code" | "use-code" | "go-on" | "delete" | "stop-deletion" };

export function resolveConnectLibraryCliCommand(
  target: string | undefined,
  flags: Readonly<Record<string, string | boolean>>,
  more: ReadonlyArray<string> = [],
): ConnectLibraryCliCommand | undefined {
  const given = Object.keys(flags);
  if (target === "delete-artifact") {
    const [id = ""] = more;
    return given.length === 0 && more.length === 1 && BEGINS_AN_ID.test(id)
      ? { do: target, id: id.toLowerCase() }
      : undefined;
  }
  if (more.length > 0) return undefined;
  switch (target) {
    case undefined:
    case "room":
      return given.length === 0 || (given.length === 1 && flags.json === true)
        ? { do: target ?? "status", json: flags.json === true }
        : undefined;
    case "on": {
      if (given.length === 0) return { do: target };
      const { send: chosen } = flags;
      return given.length === 1 && (chosen === "new" || chosen === "everything")
        ? { do: target, send: chosen }
        : undefined;
    }
    case "off":
    case "code":
    case "use-code":
    case "go-on":
    case "delete":
    case "stop-deletion":
      return given.length === 0 ? { do: target } : undefined;
    default:
      return undefined;
  }
}

/** The list shows eight characters of each, or more where two begin alike. */
const SHOWN_OF_AN_ID = 8;
const BEGINS_AN_ID = /^[0-9a-f]{8}[0-9a-f-]{0,28}$/i;

type Session = RunConnectCliCommandInput["session"];

async function run(session: Session, command: ConnectLibraryHostCommand) {
  const answer = read(
    decodeConnectLibraryHostAnswer,
    await send(session, CONNECT_LIBRARY_HOST_ROUTES.command, command),
  );
  if (answer.status === "ok") return answer;
  const { kind, library } = answer;
  return { library, kind, refused: connectLibraryRefusalWords(kind) };
}

interface Stands {
  readonly status: ConnectLibraryHostStatus;
  /** Why it is not known what is there. */
  readonly refused?: string;
}

/**
 * How it stands, also on a computer that has not asked the service yet what it
 * keeps. While it is off, what is known may be old, and before it is turned on
 * `anew` asks again.
 */
async function standing(session: Session, options: { readonly anew?: true } = {}): Promise<Stands> {
  const status = read(
    decodeConnectLibraryHostStatus,
    await send(session, CONNECT_LIBRARY_HOST_ROUTES.status),
  );
  const isKnown = status.offered !== undefined;
  const isOld = options.anew === true && status.standing === "off";
  if (status.address === undefined || (isKnown && !isOld)) return { status };
  const looked = await run(session, { kind: "look" });
  return {
    status: looked.library,
    ...("refused" in looked ? { refused: looked.refused } : {}),
  };
}

export async function runConnectLibraryCliCommand(
  input: RunConnectCliCommandInput,
  command: ConnectLibraryCliCommand,
  say: Say,
  fail: Fail,
): Promise<number> {
  const { ask, commandName, session } = input;
  /** Runs one, and says how it stands after that. */
  const change = async (asked: ConnectLibraryHostCommand): Promise<number> => {
    const done = await run(session, asked);
    if ("refused" in done) return fail(done.refused);
    say(statusText(done.library, commandName));
    return 0;
  };
  switch (command.do) {
    case "status": {
      const { refused, status } = await standing(session);
      say(command.json ? jsonText(status) : statusText(status, commandName, refused));
      return 0;
    }
    case "room": {
      const listed = await run(session, { kind: "list-room" });
      if ("refused" in listed) return fail(listed.refused);
      const { library, room } = listed;
      if (room === undefined) return fail("Octant did not say what takes room.");
      // The mark is for whoever deletes one from this very list.
      const artifacts = room.artifacts.map(({ mark: _, ...artifact }) => artifact);
      say(
        command.json
          ? jsonText({ space: library.space, ...room, artifacts })
          : roomText(library, room, commandName),
      );
      return 0;
    }
    case "delete-artifact":
      return await deleteOne(input, command.id, say, fail);
    case "on":
      return await turnOn(input, command.send, say, fail);
    case "off":
      return await change({ kind: "turn-off" });
    case "go-on": {
      if (ask === undefined) return fail("Going on needs a terminal, to ask first.");
      const { status } = await standing(session);
      if (status.standing !== "needs-list") return fail(whyNotGoOn(status));
      say(
        "Another of your computers saw a change to your list of computers that this one was not shown. It usually arrives by itself.",
      );
      if (!saysYes(await ask("Go on without it? (yes/no) "))) return fail("Nothing changed.");
      return await change({ kind: "go-on" });
    }
    case "code":
      return await makeCode(input, say, fail);
    case "use-code":
      return await openWithCode(input, say, fail);
    case "delete":
      return await deleteAll(input, say, fail);
    case "stop-deletion":
      return await change({ kind: "stop-deletion" });
  }
}

/** What stands in the way of turning it on, before the person is asked or types anything. */
function whyNotOn({ refused, status }: Stands): string | undefined {
  if (status.address === undefined) return connectLibraryRefusalWords("no-sign-in");
  if (refused !== undefined) return refused;
  if (status.otherStore === "joined") return connectLibraryRefusalWords("other-store");
  return status.offered === false ? connectLibraryRefusalWords("not-offered") : undefined;
}

/** Where something else stands in the way first, it is not known whether a change is missing. */
function whyNotGoOn(status: ConnectLibraryHostStatus): string {
  switch (status.standing) {
    case "off":
      return connectLibraryRefusalWords("library-off");
    case "in-step":
    case "sending":
    case "missing":
      return "No change to your list of computers is missing here.";
    default:
      return onOneLine(standingSaid(status).detail);
  }
}

const standingSaid = (status: ConnectLibraryHostStatus) => {
  const waitsFor = connectLibraryWaitsFor(status);
  return connectLibraryStandingWords(status, waitsFor === undefined ? undefined : nameOf(waitsFor));
};

async function turnOn(
  { ask, commandName, session }: RunConnectCliCommandInput,
  given: SendKind | undefined,
  say: Say,
  fail: Fail,
): Promise<number> {
  if (given === undefined && ask === undefined) {
    return fail("Say what to send, with --send new or --send everything.");
  }
  const stands = await standing(session, { anew: true });
  const stopped = whyNotOn(stands);
  if (stopped !== undefined) return fail(stopped);
  const { otherStore, space } = stands.status;
  let chosen = given;
  let bytes = 0;
  if (chosen !== "new") {
    const counted = await run(session, { kind: "count" });
    if ("refused" in counted) return fail(counted.refused);
    bytes = counted.count?.bytes ?? 0;
    if (chosen === undefined) {
      const { versions = 0 } = counted.count ?? {};
      say(
        "Artifacts, their versions and comments, and your answers to decision forms are locked on this computer before they are sent. Only your own computers can open them. Whoever runs Octant Connect cannot.",
      );
      say(
        "Comments and answers from before now stay here. If you lose every computer and have no recovery code, nobody can open what you sent.",
      );
      say(
        versions === 0
          ? "Nothing here is left to send."
          : `Already here and not sent: ${countWords(versions, "version")}, ${connectLibrarySizeWords(bytes)}.`,
      );
    }
  }
  // Said to a script as well, which chose beforehand.
  if (otherStore === "in-use") say(OTHER_STORE_STOPS);
  if (chosen === undefined) {
    const answer = (await ask?.('Send "new" versions only, or "everything" here too? ')) ?? "";
    const typed = answer.trim().toLowerCase();
    if (typed !== "new" && typed !== "everything") return fail("Nothing changed.");
    chosen = typed;
  }
  const left = space === undefined ? undefined : Math.max(0, space.mostBytes - space.bytes);
  if (chosen === "everything" && left !== undefined && bytes > left) {
    say(
      `There is room for ${connectLibrarySizeWords(left)}. What does not fit waits on this computer.`,
    );
    if (given === undefined && !saysYes(await ask?.("Turn it on? (yes/no) "))) {
      return fail("Nothing changed.");
    }
  }
  const done = await run(session, { kind: "turn-on", send: chosen });
  if ("refused" in done) return fail(done.refused);
  say(statusText(done.library, commandName));
  // Nothing was there, so no other computer has made one.
  if (space?.bytes === 0) {
    say(`\nMake a recovery code with \`${commandName} connect library code\`.`);
  }
  return 0;
}

const OTHER_STORE_STOPS =
  "This computer syncs through a folder or a bucket now. That stops when this is turned on.";

/** Shown once, and in use only when its end was typed back. */
async function makeCode(
  { ask, commandName, session, stdout }: RunConnectCliCommandInput,
  say: Say,
  fail: Fail,
): Promise<number> {
  // In a file or another command it would stay where nobody looks after it.
  if (ask === undefined || stdout.isTTY !== true) {
    return fail("A recovery code needs a terminal, to be shown on.");
  }
  const { status } = await standing(session);
  if (status.standing === "off") return fail(connectLibraryRefusalWords("library-off"));
  if (status.standing === "signed-out") return fail(standingSaid(status).detail);
  if (status.code.kind !== "none") {
    say(
      status.code.kind === "unread"
        ? "This computer has not read yet whether you have a code. If you do, it stops working for everything sent from then on."
        : "The code you have now stops working for everything sent from then on.",
    );
    if (!saysYes(await ask("Make a new one? (yes/no) "))) return fail("Nothing changed.");
  }
  const made = await run(session, { kind: "make-code" });
  if ("refused" in made) return fail(made.refused);
  say("It opens your artifacts if you lose every computer that has them. It is shown only now.");
  say(`\n  ${made.code ?? ""}\n`);
  for (;;) {
    const typed = (await ask("Keep it, and type its last two groups: "))?.trim() ?? "";
    if (typed === "") return fail("The code is not in use. Nothing changed.");
    const done = await run(session, { kind: "keep-code", typed });
    if (!("refused" in done)) {
      say("The code is in use. An earlier one opens nothing that is sent from now on.");
      return 0;
    }
    if (done.kind === "not-found") {
      return fail(
        `That took too long, so the code is not in use. Run \`${commandName} connect library code\` again.`,
      );
    }
    if (done.kind !== "code-mistyped") return fail(done.refused);
    say("Those are not the last two groups of the code above.");
  }
}

async function openWithCode(
  input: RunConnectCliCommandInput,
  say: Say,
  fail: Fail,
): Promise<number> {
  const { ask, commandName, session, stdout } = input;
  if (ask === undefined || stdout.isTTY !== true) {
    return fail("Using a recovery code needs a terminal, to type it on.");
  }
  const stands = await standing(session, { anew: true });
  const stopped = whyNotOn(stands);
  if (stopped !== undefined) return fail(stopped);
  say("It opens your artifacts on this computer and turns sync on here. The code works once.");
  if (stands.status.otherStore === "in-use") say(OTHER_STORE_STOPS);
  const code = (await ask("Recovery code: "))?.trim() ?? "";
  if (code === "") return fail("Nothing changed.");
  let done = await run(session, { kind: "use-code", code });
  if (!("refused" in done) && done.asks !== undefined) {
    say("These computers were taken off your list. Answer no for any that was lost or stolen.");
    const had: Array<ConnectLibraryHostQuestion["member"]> = [];
    for (const each of done.asks) {
      const answer = await ask(`${questionText(each)} (yes/no) `);
      if (answer === undefined) return fail("Nothing changed.");
      if (saysYes(answer)) had.push(each.member);
    }
    done = await run(session, { kind: "use-code", code, had });
  }
  if ("refused" in done) return fail(done.refused);
  say(statusText(done.library, commandName));
  say(`\nThat code is spent. Make a new one with \`${commandName} connect library code\`.`);
  return 0;
}

const questionText = ({ name, offAt, offBy }: ConnectLibraryHostQuestion): string =>
  onOneLine(
    `Did you still have ${name ?? "a computer with no name"} after it was taken off${
      offBy === undefined ? "" : ` on ${offBy}`
    }${offAt === undefined ? "" : `, ${dayText(offAt)}`}?`,
  );

/** At once where this computer has a part in it, and otherwise ordered for later. */
async function deleteAll(
  { ask, commandName, session }: RunConnectCliCommandInput,
  say: Say,
  fail: Fail,
): Promise<number> {
  if (ask === undefined) return fail("Deleting needs a terminal, to ask first.");
  const { refused, status } = await standing(session);
  if (status.address === undefined) return fail(connectLibraryRefusalWords("no-sign-in"));
  if (refused !== undefined) return fail(refused);
  // It is on, and the service has not said yet what is there.
  if (status.space === undefined) return fail(onOneLine(standingSaid(status).detail));
  const hasPart = hasPartIn(status);
  if (status.earlier === 0 && (!hasPart || status.space.bytes === 0)) {
    return fail("There is nothing on Octant Connect that this computer may delete.");
  }
  say(
    hasPart
      ? "Every version and comment there is deleted now, and sync turns off on all your computers. The artifacts on your computers stay as they are."
      : "This computer cannot open what is there. All of it is deleted in seven days. Until then, each of your computers says so and can stop it.",
  );
  if (!saysYes(await ask("Delete everything on Octant Connect? (yes/no) "))) {
    return fail("Nothing changed.");
  }
  const done = await run(session, { kind: hasPart ? "delete-everything" : "order-deletion" });
  if ("refused" in done) return fail(done.refused);
  say(statusText(done.library, commandName));
  return 0;
}

/** One artifact with every version there, after a yes. */
async function deleteOne(
  { ask, commandName, session }: RunConnectCliCommandInput,
  id: string,
  say: Say,
  fail: Fail,
): Promise<number> {
  if (ask === undefined) return fail("Deleting needs a terminal, to ask first.");
  const listed = await run(session, { kind: "list-room" });
  if ("refused" in listed) return fail(listed.refused);
  const found = (listed.room?.artifacts ?? []).filter(({ canvasId }) => canvasId.startsWith(id));
  const [artifact] = found;
  if (artifact === undefined) {
    return fail(
      `No artifact on the list has that id. See \`${commandName} connect library room\`.`,
    );
  }
  if (found.length > 1) return fail("More than one artifact has an id that begins like that.");
  const { detail, title } = connectLibraryDeletionAsks(artifact);
  say(onOneLine(detail));
  if (!saysYes(await ask(`${onOneLine(title)} (yes/no) `))) return fail("Nothing changed.");
  const { canvasId, mark } = artifact;
  const done = await run(session, { kind: "delete-artifact", canvasId, mark });
  if ("refused" in done) return fail(done.refused);
  say(onOneLine(connectLibraryDeletionWords(done.deletion ?? "done", artifact).detail));
  return 0;
}

/** The largest first, with what `delete-artifact` takes for each. */
function roomText(
  status: ConnectLibraryHostStatus,
  room: ConnectLibraryHostRoom,
  commandName: string,
): string {
  const { artifacts } = room;
  const shown = shownOfIds(artifacts.map(({ canvasId }) => canvasId));
  const rows = [
    ...artifacts.map((artifact) => ({
      size: connectLibrarySizeWords(artifact.bytes),
      versions: connectLibraryVersionsWords(artifact),
      what: `${artifact.canvasId.slice(0, shown)}  ${connectLibraryArtifactName(artifact)}`,
    })),
    ...connectLibraryOtherRoom(room).map(({ bytes, label }) => ({
      size: connectLibrarySizeWords(bytes),
      versions: "",
      what: label,
    })),
  ];
  const widthOf = (each: (row: (typeof rows)[number]) => string) =>
    Math.max(0, ...rows.map((row) => each(row).length));
  const sizes = widthOf(({ size }) => size);
  const versions = widthOf((row) => row.versions);
  return [
    ...spaceLines(status, commandName),
    "",
    ...rows.map((row) =>
      `${row.size.padStart(sizes)}  ${row.versions.padStart(versions)}  ${row.what}`.trimEnd(),
    ),
    ...(artifacts.length === 0
      ? [connectLibraryNothingListed(room)]
      : ["", `Delete one there with \`${commandName} connect library delete-artifact <id>\`.`]),
  ]
    .map(onOneLine)
    .join("\n");
}

/** How much of each id is shown, so that no two of them look alike. */
function shownOfIds(ids: ReadonlyArray<string>): number {
  let shown = SHOWN_OF_AN_ID;
  while (shown < 36 && new Set(ids.map((id) => id.slice(0, shown))).size < ids.length) shown += 1;
  return shown;
}

function spaceLines(
  { space }: ConnectLibraryHostStatus,
  commandName: string,
  hint = false,
): ReadonlyArray<string> {
  if (space === undefined) return [];
  const { bytes, mostBytes } = space;
  const said = connectLibraryRoomWords(space);
  return [
    `Space used        ${connectLibrarySizeWords(bytes)} of ${connectLibrarySizeWords(mostBytes)}${
      said === undefined ? "" : `, ${said.state.toLowerCase()}`
    }`,
    ...(said === undefined ? [] : [`                  ${said.detail}`]),
    ...(said === undefined || !hint
      ? []
      : [`                  See what takes it with \`${commandName} connect library room\`.`]),
  ];
}

/** Names come from other computers, and must not steer this terminal. */
const STEERS = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu;
const onOneLine = (text: string): string => text.replace(STEERS, " ");
/** JSON writes only some of them as an escape by itself, and its own line breaks stay. */
const jsonText = (value: unknown): string =>
  JSON.stringify(value, null, 2).replace(STEERS, (each) =>
    each === "\n" ? each : `\\u${each.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

const nameOf = ({ name, own }: ConnectLibraryHostComputer): string =>
  name ?? (own === true ? "This computer" : "A computer with no name");

/** This computer sent something there or can read it, also while sync is off here. */
const hasPartIn = ({ computers, standing: now }: ConnectLibraryHostStatus): boolean =>
  now !== "off" || computers.some((each) => each.own === true && each.standing !== "none");

const COMPUTERS: Readonly<Record<ConnectLibraryHostComputer["standing"], string>> = {
  "in-step": "in step",
  "needs-digits": "never matched eight digits with this computer",
  "needs-keys": "has not let this computer read everything yet",
  none: "does not sync artifacts",
};

function statusText(
  status: ConnectLibraryHostStatus,
  commandName: string,
  /** Why it is not known what is there. */
  refused?: string,
): string {
  const { code, computers, deleted, earlier, goesAt, offered, space } = status;
  const isOn = status.standing !== "off";
  if (!isOn && status.address === undefined) {
    return `Not signed in to Octant Connect. Sign in with \`${commandName} connect sign-in <address>\`.`;
  }
  const said = standingSaid(status);
  const lines = [
    `Artifact sync     ${said.state.toLowerCase()}`,
    `                  ${said.detail}`,
  ];
  if (status.standing === "needs-list") {
    lines.push(`                  Go on without it with \`${commandName} connect library go-on\`.`);
  }
  if (isOn) {
    const isAlone = computers.every((each) => each.own === true || each.standing === "none");
    if (code.kind !== "unread") {
      const codeSaid = connectLibraryCodeWords(code, { alone: isAlone, day: dayText });
      lines.push(`Recovery code     ${codeSaid.state.toLowerCase()}. ${codeSaid.detail}`);
    }
    lines.push(...spaceLines(status, commandName, true));
    for (const each of computers) {
      const what = [
        COMPUTERS[each.standing],
        ...(each.missing === true ? ["something it sent is missing"] : []),
        ...(each.copied === true ? ["something else sent files as this computer"] : []),
      ];
      lines.push(`Computer          ${nameOf(each)}: ${what.join(", ")}`);
    }
  } else if (refused !== undefined) {
    lines.push("", refused);
  } else if (offered === false) {
    lines.push("", connectLibraryRefusalWords("not-offered"));
  } else if (offered === true) {
    lines.push("", `Turn it on with \`${commandName} connect library on\`.`);
  }
  if (deleted !== undefined && !isOn) {
    lines.push(
      "",
      `Everything there was deleted ${dayText(deleted.at)}${
        deleted.here === true
          ? " on this computer"
          : deleted.doubted === true
            ? " by a computer that is not on your list now"
            : ` on ${deleted.on ?? "another of your computers"}`
      }. The artifacts on this computer are still here.${
        deleted.doubted === true
          ? " If it was not you, turn sync on and send everything again."
          : ""
      }`,
    );
  }
  const isKept = hasPartIn(status);
  if (
    earlier === 0 &&
    (status.standing === "needs-keys" ||
      status.standing === "needs-digits" ||
      (!isKept && (space?.bytes ?? 0) > 0))
  ) {
    lines.push(
      "",
      `If you lost the computers that could open what is there, use your recovery code with \`${commandName} connect library use-code\`.`,
    );
  }
  if (earlier > 0) {
    lines.push(
      "",
      "Some of what is there was sent before your list of computers was started over, and this computer cannot open it.",
      `Open it with \`${commandName} connect library use-code\`${
        isKept || goesAt !== undefined
          ? ""
          : `, or delete it with \`${commandName} connect library delete\``
      }.`,
    );
  }
  if (goesAt !== undefined) {
    lines.push(
      "",
      `Everything there is deleted ${dayText(goesAt)}. Stop that with \`${commandName} connect library stop-deletion\`.`,
    );
  }
  return lines.map(onOneLine).join("\n");
}

/** "on 22 December at 14:05", as this computer's clock has it. */
function dayText(at: string): string {
  const moment = new Date(at);
  const day = moment.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const time = moment.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `on ${day} at ${time}`;
}

const countWords = (count: number, what: string): string =>
  `${count.toLocaleString("en-US")} ${count === 1 ? what : `${what}s`}`;
