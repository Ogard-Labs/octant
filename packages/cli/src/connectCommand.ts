import {
  connectAddressName,
  connectAskedAgo,
  connectCodeRefusalWords,
  connectCodeWords,
  connectJoinCodeFrom,
  connectJoinCodeProblem,
  connectLinkedWords,
  connectLinksWords,
  connectRefusalWords,
  connectTermsWords,
} from "@octant/client-runtime/connect-words";
import {
  CONNECT_HOST_ROUTES,
  DEFAULT_CONNECT_THREAD_GROUPS,
  UserEmailAddress,
  decodeConnectHostAnswer,
  decodeConnectHostLookAnswer,
  decodeConnectHostStatus,
  decodeConnectThreadGroups,
  type ConnectHostAsking,
  type ConnectHostCommand,
  type ConnectHostStatus,
  type ConnectTerms,
  type ConnectThreadGroup,
} from "@octant/contracts";
import { connectAddressFromTyped } from "@octant/domain";
import {
  PUBLIC_OCTANT_CONNECT,
  PUBLIC_OCTANT_CONNECT_PAGES,
} from "@octant/domain/public-octant-connect";
import { Schema } from "effect";
import {
  resolveConnectLibraryCliCommand,
  runConnectLibraryCliCommand,
  type ConnectLibraryCliCommand,
} from "./connectLibraryCommand";
import { read, saysYes, send, type Fail, type Say } from "./connectSession";
import type { OpenedLocalControlSession } from "./localControl";

export type ConnectCliCommand =
  | {
      readonly action: "sign-in";
      readonly address: string;
      readonly email?: string;
      /** Signs in with the account provider the service offers, such as Google. */
      readonly provider: boolean;
    }
  | { readonly action: "status"; readonly json: boolean }
  | {
      readonly action: "thread-settings";
      readonly choice: "on";
      readonly groups?: ReadonlyArray<ConnectThreadGroup>;
    }
  | { readonly action: "thread-settings"; readonly choice: "off" | "use-here" | "use-connect" }
  | { readonly action: "reach"; readonly reachable: boolean }
  /** `code` is the one the new device shows; without it, a terminal is asked. */
  | { readonly action: "accept"; readonly code?: string }
  | { readonly action: "decline" | "put-back" | "start-over" }
  | { readonly action: "sign-out"; readonly force?: boolean }
  /** What a person answers about their account: new terms, and a deletion that waits. */
  | { readonly action: "accept-terms" | "keep-account" }
  | { readonly action: "library"; readonly library: ConnectLibraryCliCommand };

/**
 * `octant connect`: a person signs this computer in to their own Octant
 * Connect service, and accepts their other computers and devices, from a
 * terminal on it. For a computer without a window; it reads no list.
 */
export function resolveConnectCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): ConnectCliCommand | undefined {
  const [action, target, ...rest] = positional;
  const only = (...allowed: readonly string[]): boolean =>
    Object.keys(flags).every((flag) => allowed.includes(flag));
  if (action === "library") {
    const library = resolveConnectLibraryCliCommand(target, flags, rest);
    return library === undefined ? undefined : { action, library };
  }
  if (rest.length !== 0) return undefined;
  switch (action) {
    case "sign-in": {
      const { email, provider } = flags;
      const address = target ?? PUBLIC_OCTANT_CONNECT;
      if (address === undefined || !only("email", "provider")) return undefined;
      if (email !== undefined && typeof email !== "string") return undefined;
      if (provider !== undefined && provider !== true) return undefined;
      if (email !== undefined && provider === true) return undefined;
      return {
        action,
        address,
        provider: provider === true,
        ...(email === undefined ? {} : { email }),
      };
    }
    case "status":
      if (target !== undefined || !only("json")) return undefined;
      return flags.json === undefined || flags.json === true
        ? { action, json: flags.json === true }
        : undefined;
    case "thread-settings": {
      if (target !== "on")
        return only() && (target === "off" || target === "use-here" || target === "use-connect")
          ? { action, choice: target }
          : undefined;
      if (!only("groups")) return undefined;
      if (flags.groups === undefined) return { action, choice: target };
      if (typeof flags.groups !== "string") return undefined;
      try {
        const groups = decodeConnectThreadGroups(
          flags.groups.split(",").map((name) => name.trim()),
        );
        return { action, choice: target, groups };
      } catch {
        return undefined;
      }
    }
    case "reach":
      if ((target !== "on" && target !== "off") || !only()) return undefined;
      return { action, reachable: target === "on" };
    case "accept": {
      if (!only()) return undefined;
      if (target === undefined) return { action };
      const code = connectJoinCodeFrom(target);
      return code === undefined ? undefined : { action, code };
    }
    case "sign-out": {
      if (target !== undefined || !only("force")) return undefined;
      if (flags.force !== undefined && flags.force !== true) return undefined;
      return flags.force === true ? { action, force: true } : { action };
    }
    case "decline":
    case "put-back":
    case "start-over":
    case "accept-terms":
    case "keep-account":
      return target === undefined && only() ? { action } : undefined;
    default:
      return undefined;
  }
}

/** How the address is written in help: left out, it is the service Octant comes with. */
export const connectSignInUsage = (): string =>
  PUBLIC_OCTANT_CONNECT === undefined ? "connect sign-in <address>" : "connect sign-in [<address>]";

const LOOK_AGAIN_MS = 2_000;

export interface RunConnectCliCommandInput {
  readonly command: ConnectCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly commandName: string;
  /** Asks one question on the terminal; absent when no terminal can answer. */
  readonly ask: ((question: string) => Promise<string | undefined>) | undefined;
  /** Waits before it looks again; tests pass an instant one. */
  readonly pause?: () => Promise<void>;
  /** `isTTY` where a person reads it, and not a file or another command. */
  readonly stdout: { readonly write: (chunk: string) => unknown; readonly isTTY?: boolean };
  readonly stderr: { readonly write: (chunk: string) => unknown };
}

export async function runConnectCliCommand(input: RunConnectCliCommandInput): Promise<number> {
  const { command, commandName } = input;
  const say: Say = (line) => void input.stdout.write(`${line}\n`);
  const fail: Fail = (line) => {
    input.stderr.write(`${line}\n`);
    return 1;
  };
  try {
    switch (command.action) {
      case "sign-in":
        return await signIn(input, command, say, fail);
      case "status": {
        const status = await readStatus(input.session);
        say(command.json ? JSON.stringify(status, null, 2) : statusText(status, commandName));
        return 0;
      }
      case "thread-settings": {
        const { choice } = command;
        const current = (await readStatus(input.session)).threadSettings;
        if (current === undefined)
          return fail("Update Octant on this computer to sync thread settings.");
        let done: Awaited<ReturnType<typeof run>>;
        if (choice === "on" || choice === "off") {
          done = await run(input.session, {
            kind: "sync-thread-settings",
            enabled: choice === "on",
            ...(choice === "on" ? { groups: command.groups ?? DEFAULT_CONNECT_THREAD_GROUPS } : {}),
          });
        } else {
          if (current.kind !== "choose")
            return fail("There are no thread settings to choose between.");
          // Only the conflicting groups, as read at this revision, go back to the host.
          done = await run(input.session, {
            kind: "choose-thread-settings",
            keep: choice === "use-here" ? "this-computer" : "connect",
            mine: current.mine,
            revision: current.revision,
          });
        }
        const { connect, refused } = done;
        if (refused !== undefined) return fail(refused);
        say(statusText(connect, commandName));
        return connect.threadSettings?.kind === "choose" ? 1 : 0;
      }
      case "reach": {
        const { connect, refused } = await run(input.session, {
          kind: "reach",
          reachable: command.reachable,
        });
        if (refused !== undefined) return fail(refused);
        say(statusText(connect, commandName));
        return 0;
      }
      case "accept":
        return await accept(input, command.code, say, fail);
      case "library":
        return await runConnectLibraryCliCommand(input, command.library, say, fail);
      case "decline":
        return await decline(input, say, fail);
      case "start-over": {
        if (input.ask === undefined) return fail("Starting over needs a terminal, to ask first.");
        say("Every computer and device must then be accepted again. Do it only if none is left.");
        if (!saysYes(await input.ask("Start over with this computer? (yes/no) "))) {
          return fail("Nothing changed.");
        }
        return await changeList(input, { kind: "start-over" }, say, fail);
      }
      case "put-back":
        return await changeList(input, { kind: "put-list-back" }, say, fail);
      case "accept-terms":
        return await acceptTerms(input, say, fail);
      case "keep-account": {
        const { connect, refused } = await run(input.session, { kind: "keep-account" });
        if (connect.signedIn === undefined) return fail(statusText(connect, commandName));
        if (refused !== undefined) return fail(refused);
        say("Your account stays.");
        return 0;
      }
      case "sign-out": {
        const force = command.force === true;
        let outcome = await run(
          input.session,
          force ? { kind: "sign-out" } : { kind: "sign-out", confirmShares: false },
        );
        if (!force && outcome.connect.signedIn !== undefined && outcome.kind === "shares-last") {
          if (input.ask === undefined) {
            return fail(
              "This is your only computer in one or more shared artifacts. Signing out here will close or leave them. Re-run in a terminal to confirm or pass --force.",
            );
          }
          if (
            !saysYes(
              await input.ask(
                "This is your only computer in one or more shared artifacts. Signing out will close or leave them, and nobody can come back afterwards. Continue? (yes/no) ",
              ),
            )
          ) {
            return fail("Nothing changed.");
          }
          outcome = await run(input.session, { kind: "sign-out" });
        }
        let sharesWarned = false;
        if (
          outcome.connect.signedIn !== undefined &&
          (outcome.kind === "shares-incomplete" || outcome.kind === "shares-unchecked")
        ) {
          input.stderr.write(
            `${outcome.refused ?? "Could not finish closing shared artifacts."}\n`,
          );
          if (!force) {
            if (input.ask === undefined) {
              return fail(
                "Could not finish closing or leaving shared artifacts. Re-run in a terminal to sign out anyway or pass --force.",
              );
            }
            if (
              !saysYes(
                await input.ask(
                  "Sign out here anyway? Other people may still have access until another accepted computer stops sharing. (yes/no) ",
                ),
              )
            ) {
              return fail(
                outcome.kind === "shares-incomplete"
                  ? "Still signed in. Earlier share closures or leaves already sent to Octant Connect remain in effect."
                  : "Nothing changed.",
              );
            }
          }
          sharesWarned = true;
          outcome = await run(input.session, { kind: "sign-out", sharesAnyway: true });
        }
        const { connect, kind, refused } = outcome;
        if (connect.signedIn !== undefined && refused !== undefined) return fail(refused);
        say("Signed out of Octant Connect. Only what you paired with a code stays paired.");
        if (refused !== undefined) {
          input.stderr.write(
            `${
              kind === "still-accepted"
                ? STILL_ACCEPTED
                : "Octant Connect did not confirm it, so this computer may still be on its list. Take it off on another of your computers."
            }\n`,
          );
        } else if (sharesWarned) {
          input.stderr.write(
            "Other people may still have access to your shared artifacts until you stop sharing from another accepted computer.\n",
          );
        }
        return 0;
      }
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

const REMOVED_SINCE =
  "Passkeys and linked accounts added since your list was replaced are removed.";

/** Puts a list in place of the one Connect has, which it lets only someone it is sure of do. */
async function changeList(
  { commandName, session }: RunConnectCliCommandInput,
  command: Extract<ConnectHostCommand, { readonly kind: "start-over" | "put-list-back" }>,
  say: Say,
  fail: Fail,
): Promise<number> {
  const { connect, kind, refused } = await run(session, command);
  const putsBack = command.kind === "put-list-back";
  if (kind === "needs-proof") {
    // A new list needs no more than another sign-in then, and one put back always does.
    if (!putsBack && isNobodyLeft(connect)) return fail(NOBODY);
    const { address = "<address>", email = "<email>" } = connect.signedIn ?? {};
    return fail(
      [
        putsBack
          ? "A mailed code is not enough to put a list back."
          : "Another of your computers may still be signed in.",
        `Run \`connect code ${email}\` where Octant Connect runs.`,
        `Sign in here again with \`${commandName} connect sign-in ${address}\` and type the code that was printed there, not a mailed one.`,
        `Then run \`${commandName} connect ${putsBack ? "put-back" : "start-over"}\` again.`,
        ...(putsBack ? [REMOVED_SINCE] : []),
      ].join(" "),
    );
  }
  if (putsBack && kind === "not-found") {
    return fail("No other list took the place of yours, so there is none to put back.");
  }
  if (kind === "list-ended" && connect.standing.kind === "replaced") {
    return fail(ownEndedText(commandName));
  }
  if (refused !== undefined) return fail(refused);
  if (putsBack) say(REMOVED_SINCE);
  say(statusText(connect, commandName));
  return 0;
}

/** Shows both pages first, since what is accepted is what stands there. */
async function acceptTerms(
  { ask, commandName, session }: RunConnectCliCommandInput,
  say: Say,
  fail: Fail,
): Promise<number> {
  const status = await readStatus(session);
  const { signedIn } = status;
  if (signedIn === undefined) return fail(statusText(status, commandName));
  const { terms } = signedIn;
  if (terms === undefined) {
    say(`${connectAddressName(signedIn.address)} has no terms.`);
    return 0;
  }
  say(pagesText(terms));
  if (terms.acceptedAt !== undefined) {
    say(`You have accepted the terms from ${dayText(terms.from)}.`);
    return 0;
  }
  if (ask === undefined) return fail("Accepting terms needs a terminal, to ask first.");
  if (!saysYes(await ask(`Accept the terms from ${dayText(terms.from)}? (yes/no) `))) {
    return fail("Nothing changed.");
  }
  const { refused } = await run(session, { kind: "accept-terms", from: terms.from });
  if (refused !== undefined) return fail(refused);
  say("Accepted.");
  return 0;
}

const pagesText = ({ privacy, terms }: Pick<ConnectTerms, "privacy" | "terms">): string =>
  `  Terms           ${terms}\n  Privacy notice  ${privacy}`;

/** On a computer already in: who asks. On one that is not: its own code, until it is accepted. */
async function accept(
  input: RunConnectCliCommandInput,
  typed: string | undefined,
  say: Say,
  fail: Fail,
): Promise<number> {
  const { ask, commandName, session } = input;
  const status = await readStatus(session);
  if (status.signedIn === undefined) {
    say(statusText(status, commandName));
    return 1;
  }
  if (status.standing.kind !== "in") return await waitToBeAccepted(input, status, say, fail);
  if (typed === undefined) {
    if (status.asking.length === 0) {
      say("Nothing asks to be accepted. Sign in on the new device first.");
      return 0;
    }
    for (const asking of status.asking) say(askingText(asking));
    if (ask === undefined) {
      return fail(`Accept with \`${commandName} connect accept <code>\`, the code on its screen.`);
    }
    say(
      `Only the Octant app on that device shows the code. If it came in a mail or a message, use \`${commandName} connect decline\`.`,
    );
  }
  for (;;) {
    let code = typed;
    if (code === undefined) {
      const answer =
        (await ask?.("Type the eight digits on its screen, or nothing to stop: ")) ?? "";
      if (answer.trim() === "") return fail("Nothing was accepted.");
      code = connectJoinCodeFrom(answer);
      if (code === undefined) {
        say(connectJoinCodeProblem(answer) ?? "");
        continue;
      }
    }
    const { accepted, kind, refused } = await run(session, { kind: "accept", code });
    if (refused !== undefined) {
      if (kind !== "wrong-code" || typed !== undefined) return fail(refused);
      say(refused);
      continue;
    }
    say(
      `${accepted === undefined ? "It" : `The new ${accepted.name}`} is accepted. ${
        accepted?.computer === true
          ? "Go back to it and answer yes, and it can use all your computers."
          : "It can now use all your computers."
      }`,
    );
    return 0;
  }
}

/**
 * Signs out one that asks and is not the person's. Never by a code: a
 * stranger's device shows one this person has not seen.
 */
async function decline(
  { ask, session }: RunConnectCliCommandInput,
  say: Say,
  fail: Fail,
): Promise<number> {
  if (ask === undefined) return fail("Signing one out needs a terminal, to ask which.");
  const { asking } = await readStatus(session);
  let [chosen] = asking;
  if (chosen === undefined) {
    say("Nothing asks to be accepted.");
    return 0;
  }
  if (asking.length > 1) {
    asking.forEach((each, index) =>
      say(`${String(index + 1)}. A new ${each.name}, asked ${askedAgo(each)}`),
    );
    chosen = asking[Number((await ask("Number of the one that is not yours: ")) ?? "") - 1];
  } else {
    const question = `Sign out the new ${chosen.name}, which asked ${askedAgo(chosen)}? (yes/no) `;
    if (!saysYes(await ask(question))) chosen = undefined;
  }
  if (chosen === undefined) return fail("Nothing changed.");
  const { refused } = await run(session, { kind: "decline", joinId: chosen.joinId });
  if (refused !== undefined) return fail(refused);
  say(
    `The new ${chosen.name} is signed out. If you never signed it in, someone else did. Check who can open your mail.`,
  );
  return 0;
}

const askedAgo = ({ askedAt }: ConnectHostAsking): string => connectAskedAgo(askedAt, Date.now());

/** Who asks, without the code: that is read off its own screen, never told by this computer. */
const askingText = (asking: ConnectHostAsking): string =>
  `A new ${asking.name} asks to be accepted, asked ${askedAgo(asking)}.`;

/** Shows this computer's code, and asks what only its person can answer until it is accepted. */
async function waitToBeAccepted(
  input: RunConnectCliCommandInput,
  from: ConnectHostStatus,
  say: Say,
  fail: Fail,
): Promise<number> {
  const { ask, commandName, session } = input;
  const pause =
    input.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, LOOK_AGAIN_MS)));
  let status = from;
  let said: string | undefined;
  let waits = false;
  let problem: string | undefined;
  for (;;) {
    const { signedIn, standing } = status;
    if (signedIn === undefined || signedIn.contact === "ended") {
      return fail("This computer was not accepted, and is signed out.");
    }
    if (standing.kind === "in") {
      say("This computer is one of yours now. Your other computers and devices can use it.\n");
      say(statusText(status, commandName));
      return 0;
    }
    if (standing.kind === "service-older") return fail(SERVICE_OLDER);
    if (isNobodyLeft(status)) return fail(nobodyText(status, commandName));
    const isAnswered =
      standing.kind === "replaced" && (standing.kept || standing.ownEnded === true);
    if (isAnswered) {
      say(replacedText(standing.at));
      say(standing.ownEnded === true ? OWN_ENDED : keptText(commandName));
    }
    const question = questionOf(standing);
    if (question !== undefined) {
      if (ask === undefined) return fail("Answering needs a terminal.");
      const yes = saysYes(await ask(`${question} (yes/no) `));
      if (standing.kind === "stopped" && !yes) {
        return fail(`Go on with \`${commandName} connect accept\` when you like.`);
      }
      if (isAnswered && !yes) return fail("Nothing changed.");
      const command: ConnectHostCommand =
        standing.kind === "confirm"
          ? { kind: "confirm", code: standing.code, matches: yes }
          : standing.kind === "replaced"
            ? { kind: "answer-replaced", mine: yes }
            : { kind: "ask-again" };
      const { connect, kind, refused } = await run(session, command);
      if (kind === "still-accepted") input.stderr.write(`${STILL_ACCEPTED}\n`);
      else if (refused !== undefined) return fail(refused);
      if (standing.kind === "replaced" && !yes) {
        return fail(
          `Nothing changed on this computer. Someone else can sign in as you. Check who can open your mail, then run \`${commandName} connect put-back\`.`,
        );
      }
      status = connect;
      continue;
    }
    if (standing.kind === "waiting" && !waits) {
      waits = true;
      say("Accept this computer in Octant on one you already use, or with");
      say(`\`${commandName} connect accept\` there. Press Ctrl+C to do it later.`);
      say("If it asks for six digits, update Octant there first.");
      if (standing.ownList === true) say(ownListText(commandName));
    }
    if (standing.kind === "waiting" && standing.code !== undefined && standing.code !== said) {
      said = standing.code;
      say(`\n  Code  ${said}\n`);
    }
    if (signedIn.problem !== problem) {
      problem = signedIn.problem;
      if (signedIn.problem !== undefined) say(connectRefusalWords(signedIn.problem));
    }
    await pause();
    status = await readStatus(session);
  }
}

/** What stands between this computer and the person's list that only they can answer. */
function questionOf(standing: ConnectHostStatus["standing"]): string | undefined {
  switch (standing.kind) {
    case "confirm":
      return `Did you just type the code ${standing.code} on one of your other computers?`;
    case "stopped":
      return `${STOPPED} Try again?`;
    case "replaced":
      return standing.kept || standing.ownEnded === true
        ? "Use the other list instead?"
        : `${replacedText(standing.at)} Was it you?`;
    default:
      return undefined;
  }
}

const isNobodyLeft = ({ standing }: ConnectHostStatus): boolean =>
  standing.kind === "waiting" && standing.nobody === true;

const NOBODY =
  "No computer is on your list any more. Sign out here and sign in again, and this one starts a new list.";
const STOPPED = "The code kept changing, so Octant stopped showing new ones.";
const STILL_ACCEPTED =
  "Your other computers may still accept this one. Take it off on one of them.";

const waysOnText = (commandName: string): string =>
  `Put yours back with \`${commandName} connect put-back\`, or start a new list with \`${commandName} connect start-over\`.`;
const ownListText = (commandName: string): string =>
  `This computer still has the list it was on. ${waysOnText(commandName)}`;
/** Signing out would throw away a list this computer still has, so that is not said then. */
const nobodyText = ({ standing }: ConnectHostStatus, commandName: string): string =>
  standing.kind === "waiting" && standing.ownList === true
    ? `No computer is on the other list any more. ${waysOnText(commandName)}`
    : NOBODY;
const keptText = (commandName: string): string =>
  `This computer kept yours. Put it back with \`${commandName} connect put-back\`.`;
const OWN_ENDED = "This computer was signed out of your own list, so it cannot be put back.";
const ownEndedText = (commandName: string): string =>
  `${OWN_ENDED} Use the other one with \`${commandName} connect accept\`.`;

/** "1 February 2027", for a day of the calendar or that of a time on this computer's clock. */
const dayText = (at: string): string =>
  new Date(at.length === 10 ? `${at}T12:00:00` : at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const timeText = (at: string): string =>
  new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "22 December at 14:05", as this computer's clock had it. */
function replacedText(at: string | undefined): string {
  if (at === undefined) return "An earlier list of your computers was put back.";
  const day = new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return `Another computer started your list over on ${day} at ${timeText(at)}.`;
}

async function signIn(
  input: RunConnectCliCommandInput,
  command: Extract<ConnectCliCommand, { readonly action: "sign-in" }>,
  say: Say,
  fail: Fail,
): Promise<number> {
  const address = connectAddressFromTyped(command.address);
  const { ask, session } = input;
  if (address === undefined) {
    return fail("Give the address as https://octant.example.com, with nothing after the name.");
  }
  if (ask === undefined) return fail("Signing in needs a terminal, for the code you are sent.");
  const looked = read(
    decodeConnectHostLookAnswer,
    await send(session, CONNECT_HOST_ROUTES.look, { address }),
  );
  if (looked.status === "refused") return fail(connectRefusalWords(looked.kind));
  // The pages of the service Octant comes with are known here, as its window has them.
  const pages = address === PUBLIC_OCTANT_CONNECT ? PUBLIC_OCTANT_CONNECT_PAGES : looked.terms;
  if (pages !== undefined) {
    const parts = connectLinkedWords(connectTermsWords(address), []);
    say(`${parts.map(({ text }) => text).join("")}\n\n${pagesText(pages)}\n`);
  }
  let way: ConnectHostCommand;
  if (command.provider) {
    way = { kind: "ask-provider", address, windowless: true };
  } else {
    const email = (command.email ?? (await ask("Email address: ")))?.trim() ?? "";
    if (!Schema.is(UserEmailAddress)(email)) return fail("That is not an email address.");
    way = { kind: "ask-email-code", address, email, windowless: true };
  }
  const asked = await run(session, way);
  if (asked.refused !== undefined) return fail(asked.refused);
  const { signIn } = asked.connect;
  if (signIn === undefined) return fail(connectRefusalWords("no-sign-in"));
  if (signIn.via.kind === "provider") {
    say(`Open this page in a browser and sign in with ${signIn.via.name}:\n`);
    say(`  ${signIn.via.openUrl}\n\nIt then shows a code to type here.`);
  } else {
    say(connectCodeWords(signIn));
  }
  for (;;) {
    const code = (await ask("Code: "))?.trim() ?? "";
    if (code === "") {
      await run(session, { kind: "stop-sign-in" });
      return fail("Not signed in.");
    }
    const { connect, kind } = await run(session, { kind: "enter-code", code });
    if (kind === undefined) return await waitToBeAccepted(input, connect, say, fail);
    const words = connectCodeRefusalWords(kind, signIn);
    if (kind !== "code-refused" || (connect.signIn?.triesLeft ?? 0) === 0) return fail(words);
    say(words);
  }
}

async function readStatus(session: OpenedLocalControlSession): Promise<ConnectHostStatus> {
  return read(decodeConnectHostStatus, await send(session, CONNECT_HOST_ROUTES.status));
}

/** The state after the command, and why it was refused if it was. */
async function run(session: OpenedLocalControlSession, command: ConnectHostCommand) {
  const answer = read(
    decodeConnectHostAnswer,
    await send(session, CONNECT_HOST_ROUTES.command, command),
  );
  return answer.status === "ok"
    ? { connect: answer.connect, accepted: answer.accepted }
    : {
        connect: answer.connect,
        kind: answer.kind,
        refused: connectRefusalWords(answer.kind),
      };
}

const CONTACT: Readonly<Record<NonNullable<ConnectHostStatus["signedIn"]>["contact"], string>> = {
  connected: "in contact",
  connecting: "trying to get in contact",
  ended: "this sign-in has ended; sign in again",
};

const SERVICE_OLDER =
  "This Octant Connect is older than this app, so it connects no computers. Update it where it runs.";

function statusText(status: ConnectHostStatus, commandName: string): string {
  const { asking, notDone, reachable, remoteAccess, signedIn, standing } = status;
  if (signedIn === undefined) {
    return `Not signed in to Octant Connect. Sign in with \`${commandName} ${connectSignInUsage()}\`.`;
  }
  const lines = [
    `Octant Connect    ${signedIn.address}`,
    `Signed in as      ${signedIn.email}`,
    `This computer     ${signedIn.name} (${CONTACT[signedIn.contact]})`,
  ];
  if (signedIn.problem !== undefined) {
    lines.push(`                  ${connectRefusalWords(signedIn.problem)}`);
  }
  lines.push(
    `Accepted          ${standing.kind === "in" ? "yes" : standing.kind === "unknown" ? "not known yet" : "no"}`,
    `Reach when away   ${
      !reachable
        ? remoteAccess === "on"
          ? "off, so Connect only lets your devices find it"
          : `off, and remote access is ${remoteAccess}, so nothing can connect`
        : remoteAccess === "on"
          ? "on"
          : `on, but remote access is ${remoteAccess}, so nothing comes through`
    }`,
  );
  const links = connectLinksWords(signedIn.links);
  if (links !== undefined) lines.push(`Public links      ${links}`);
  const sync = status.threadSettings;
  if (sync !== undefined) {
    lines.push(`Thread settings   ${sync.kind === "in-step" ? "on" : sync.kind}`);
    if (sync.kind !== "off") lines.push(`Selected groups   ${sync.groups.join(",")}`);
    if (sync.kind === "paused") lines.push(connectRefusalWords(sync.problem));
    if (sync.kind === "choose") {
      lines.push(
        `Conflicts         ${sync.mine.map((part) => part.group).join(",")}`,
        `This computer     ${JSON.stringify(sync.mine)}`,
        `Octant Connect    ${JSON.stringify(sync.theirs)}`,
        `Choose with \`${commandName} connect thread-settings use-here\` or \`use-connect\`.`,
      );
    }
  }
  if (!reachable) {
    lines.push("", `Turn it on with \`${commandName} connect reach on\`.`);
  }
  if (notDone !== undefined) {
    const isOther = notDone === "another-account";
    lines.push(
      "",
      `${isOther ? "" : "You are signed in, but your list was not changed. "}${connectRefusalWords(notDone)}`,
    );
  }
  if (signedIn.goesAt !== undefined) {
    lines.push(
      "",
      `Your account will be deleted on ${dayText(signedIn.goesAt)} at ${timeText(signedIn.goesAt)}. Stop it with \`${commandName} connect keep-account\`.`,
    );
  }
  if (signedIn.terms !== undefined && signedIn.terms.acceptedAt === undefined) {
    lines.push(
      "",
      `New terms hold from ${dayText(signedIn.terms.from)}. Read and accept them with \`${commandName} connect accept-terms\`.`,
    );
  }
  if (standing.kind === "service-older") lines.push("", SERVICE_OLDER);
  if (isNobodyLeft(status)) {
    lines.push("", nobodyText(status, commandName));
  } else if (standing.kind === "waiting" || standing.kind === "confirm") {
    lines.push("", `Have it accepted with \`${commandName} connect accept\`.`);
    if (standing.kind === "waiting" && standing.ownList === true) {
      lines.push(ownListText(commandName));
    }
  }
  if (standing.kind === "stopped") {
    lines.push("", `${STOPPED} Go on with \`${commandName} connect accept\`.`);
  }
  if (standing.kind === "replaced") {
    lines.push(
      "",
      replacedText(standing.at),
      standing.ownEnded === true
        ? ownEndedText(commandName)
        : standing.kept
          ? keptText(commandName)
          : `Answer whether it was you with \`${commandName} connect accept\`.`,
    );
  }
  if (asking.length > 0) {
    lines.push(
      "",
      ...asking.map(askingText),
      `Answer with \`${commandName} connect accept\`, or \`${commandName} connect decline\` if it is not yours.`,
    );
  }
  return lines.join("\n");
}
