import { PLATFORM_NAMES, connectRefusalWords } from "@octant/client-runtime/connect-words";
import {
  CONNECT_HOST_ROUTES,
  DEFAULT_CONNECT_THREAD_GROUPS,
  UserEmailAddress,
  decodeConnectHostAnswer,
  decodeConnectHostLookAnswer,
  decodeConnectHostStatus,
  decodeConnectThreadGroups,
  type ConnectHostAsking,
  type ConnectHostStatus,
  type ConnectThreadGroup,
} from "@octant/contracts";
import { connectAddressFromTyped } from "@octant/domain";
import { Schema } from "effect";
import { failureMessage, type OpenedLocalControlSession } from "./localControl";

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
  | { readonly action: "decline"; readonly code: string }
  | { readonly action: "start-over" | "sign-out" };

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
  if (rest.length !== 0) return undefined;
  switch (action) {
    case "sign-in": {
      const { email, provider } = flags;
      if (target === undefined || !only("email", "provider")) return undefined;
      if (email !== undefined && typeof email !== "string") return undefined;
      if (provider !== undefined && provider !== true) return undefined;
      if (email !== undefined && provider === true) return undefined;
      return {
        action,
        address: target,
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
    case "accept":
    case "decline": {
      if (!only()) return undefined;
      if (target === undefined) return action === "accept" ? { action } : undefined;
      const code = joinCode(target);
      return code === undefined ? undefined : { action, code };
    }
    case "start-over":
    case "sign-out":
      return target === undefined && only() ? { action } : undefined;
    default:
      return undefined;
  }
}

/** `123456` or `123 456`, as the other device shows it. */
function joinCode(typed: string): string | undefined {
  const digits = typed.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? `${digits.slice(0, 3)} ${digits.slice(3)}` : undefined;
}

const LOOK_AGAIN_MS = 2_000;

export interface RunConnectCliCommandInput {
  readonly command: ConnectCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly commandName: string;
  /** Asks one question on the terminal; absent when no terminal can answer. */
  readonly ask: ((question: string) => Promise<string | undefined>) | undefined;
  /** Waits before it looks again; tests pass an instant one. */
  readonly pause?: () => Promise<void>;
  readonly stdout: { readonly write: (chunk: string) => unknown };
  readonly stderr: { readonly write: (chunk: string) => unknown };
}

export async function runConnectCliCommand(input: RunConnectCliCommandInput): Promise<number> {
  const { command, commandName } = input;
  const say = (line: string) => void input.stdout.write(`${line}\n`);
  const fail = (line: string): number => {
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
        let connect: ConnectHostStatus | string;
        if (choice === "on" || choice === "off") {
          connect = await run(input.session, {
            kind: "sync-thread-settings",
            enabled: choice === "on",
            ...(choice === "on" ? { groups: command.groups ?? DEFAULT_CONNECT_THREAD_GROUPS } : {}),
          });
        } else {
          if (current.kind !== "choose")
            return fail("There are no thread settings to choose between.");
          // Only the conflicting groups, as read at this revision, go back to the host.
          connect = await run(input.session, {
            kind: "choose-thread-settings",
            keep: choice === "use-here" ? "this-computer" : "connect",
            mine: current.mine,
            revision: current.revision,
          });
        }
        if (typeof connect === "string") return fail(connect);
        say(statusText(connect, commandName));
        return connect.threadSettings?.kind === "choose" ? 1 : 0;
      }
      case "reach": {
        const connect = await run(input.session, { kind: "reach", reachable: command.reachable });
        if (typeof connect === "string") return fail(connect);
        say(statusText(connect, commandName));
        return 0;
      }
      case "accept":
        return await accept(input, command.code, say, fail);
      case "decline": {
        const { asking } = await readStatus(input.session);
        const asks = asking.find(({ code }) => code === command.code);
        if (asks === undefined) return fail(nobodyShows(command.code));
        const connect = await run(input.session, { kind: "decline", joinId: asks.joinId });
        if (typeof connect === "string") return fail(connect);
        say(`${asks.name} is signed out. If you never signed it in, someone else did.`);
        return 0;
      }
      case "start-over": {
        if (input.ask === undefined) return fail("Starting over needs a terminal, to ask first.");
        say("Every computer and device must then be accepted again. Do it only if none is left.");
        if (!saysYes(await input.ask("Start over with this computer? (yes/no) "))) {
          return fail("Nothing changed.");
        }
        const connect = await run(input.session, { kind: "start-over" });
        if (typeof connect === "string") return fail(connect);
        say(statusText(connect, commandName));
        return 0;
      }
      case "sign-out": {
        const { refused, connect } = await runKeepingState(input.session, { kind: "sign-out" });
        if (connect.signedIn !== undefined && refused !== undefined) return fail(refused);
        say("Signed out of Octant Connect. Only what you paired with a code stays paired.");
        if (refused !== undefined) {
          input.stderr.write(
            "Octant Connect did not confirm it, so this computer may still be on its list. Take it off on another of your computers.\n",
          );
        }
        return 0;
      }
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/** On a computer already in: who asks. On one that is not: its own code, until it is accepted. */
async function accept(
  input: RunConnectCliCommandInput,
  typed: string | undefined,
  say: (line: string) => void,
  fail: (line: string) => number,
): Promise<number> {
  const { ask, commandName, session } = input;
  const status = await readStatus(session);
  if (status.signedIn === undefined) {
    say(statusText(status, commandName));
    return 1;
  }
  if (status.standing.kind !== "in") return await waitToBeAccepted(input, status, say, fail);
  let code = typed;
  if (code === undefined) {
    if (status.asking.length === 0) {
      say("Nothing asks to be accepted. Sign in on the new device first.");
      return 0;
    }
    // Without the code, which the person reads off the other screen.
    for (const { name, platform } of status.asking) {
      say(`${name} (${PLATFORM_NAMES[platform]}) asks to be accepted.`);
    }
    if (ask === undefined) {
      return fail(`Accept with \`${commandName} connect accept <code>\`, the code it shows.`);
    }
    const answer = (await ask("Type the code its screen shows, or nothing to stop: ")) ?? "";
    if (answer.trim() === "") return fail("Nothing was accepted.");
    code = joinCode(answer);
    if (code === undefined) return fail("A code has six digits. Nothing was accepted.");
  }
  const asks = status.asking.find((each) => each.code === code);
  if (asks === undefined) return fail(nobodyShows(code));
  const connect = await run(session, { kind: "accept", joinId: asks.joinId, code });
  if (typeof connect === "string") return fail(connect);
  say(`${asks.name} is accepted. It can now use all your computers.`);
  if (asks.computer) say("It asks there whether the codes were the same. Answer it there.");
  return 0;
}

const nobodyShows = (code: string): string =>
  `Nothing asks with the code ${code}. If its screen shows it, do not accept it.`;

const askingText = ({ code, name, platform }: ConnectHostAsking): string =>
  `${name} (${PLATFORM_NAMES[platform]}) asks to be accepted, with the code ${code}`;

const saysYes = (answer: string | undefined): boolean =>
  ["y", "yes"].includes(answer?.trim().toLowerCase() ?? "");

/** Shows this computer's code, then asks whether the one that accepted it showed the same. */
async function waitToBeAccepted(
  input: RunConnectCliCommandInput,
  from: ConnectHostStatus,
  say: (line: string) => void,
  fail: (line: string) => number,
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
    if (standing.kind === "confirm") {
      if (ask === undefined) return fail("Answering needs a terminal.");
      const same = saysYes(
        await ask(`Did the computer that accepted this one show ${standing.code}? (yes/no) `),
      );
      const connect = await run(session, { kind: "confirm", code: standing.code, matches: same });
      if (typeof connect === "string") return fail(connect);
      status = connect;
      continue;
    }
    if (standing.kind === "waiting" && !waits) {
      waits = true;
      say("Accept this computer in Octant on one you already use, or with");
      say(`\`${commandName} connect accept\` there. Press Ctrl+C to do it later.`);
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

async function signIn(
  input: RunConnectCliCommandInput,
  command: Extract<ConnectCliCommand, { readonly action: "sign-in" }>,
  say: (line: string) => void,
  fail: (line: string) => number,
): Promise<number> {
  const address = connectAddressFromTyped(command.address);
  const { ask, session } = input;
  if (address === undefined) {
    return fail("Give the address as https://octant.example.com, with nothing after the name.");
  }
  if (ask === undefined) return fail("Signing in needs a terminal, for the code you are sent.");
  const looked = decodeConnectHostLookAnswer(
    await send(session, CONNECT_HOST_ROUTES.look, { address }),
  );
  if (looked.status === "refused") return fail(connectRefusalWords(looked.kind));
  let asked: ConnectHostStatus | string;
  if (command.provider) {
    asked = await run(session, { kind: "ask-provider", address, windowless: true });
  } else {
    const email = (command.email ?? (await ask("Email address: ")))?.trim() ?? "";
    if (!Schema.is(UserEmailAddress)(email)) return fail("That is not an email address.");
    asked = await run(session, { kind: "ask-email-code", address, email, windowless: true });
  }
  if (typeof asked === "string") return fail(asked);
  const via = asked.signIn?.via;
  if (via?.kind === "provider") {
    say(`Open this page in a browser and sign in with ${via.name}:\n\n  ${via.openUrl}\n`);
    say("It then shows a code to type here.");
  } else if (via?.delivery === "mail") {
    say(`If ${via.email} may sign in here, a code is on its way to it.`);
  } else {
    say("No mail is sent. Print a code where Octant Connect runs, and type it here.");
  }
  for (;;) {
    const code = (await ask("Code: "))?.trim() ?? "";
    if (code === "") {
      await run(session, { kind: "stop-sign-in" });
      return fail("Not signed in.");
    }
    const { refused, kind, connect } = await runKeepingState(session, { kind: "enter-code", code });
    if (refused === undefined) return await waitToBeAccepted(input, connect, say, fail);
    if (kind !== "code-refused" || (connect.signIn?.triesLeft ?? 0) === 0) return fail(refused);
    say(refused);
  }
}

async function send(session: OpenedLocalControlSession, path: string, body?: unknown) {
  const response = await session.send(
    body === undefined ? { path, method: "GET" } : { path, method: "POST", body },
  );
  if (response.status === 200) return response.body;
  if (response.status === 404) {
    throw new Error("The Octant running here has no Octant Connect. Update it and try again.");
  }
  if (response.status === 400) throw new Error("Octant could not read that.");
  throw new Error(failureMessage(response, "Octant could not do that right now."));
}

async function readStatus(session: OpenedLocalControlSession): Promise<ConnectHostStatus> {
  return decodeConnectHostStatus(await send(session, CONNECT_HOST_ROUTES.status));
}

async function runKeepingState(session: OpenedLocalControlSession, command: unknown) {
  const answer = decodeConnectHostAnswer(await send(session, CONNECT_HOST_ROUTES.command, command));
  return answer.status === "ok"
    ? { connect: answer.connect }
    : {
        connect: answer.connect,
        kind: answer.kind,
        refused: connectRefusalWords(answer.kind),
      };
}

/** The state after the command, or why it was refused. */
async function run(
  session: OpenedLocalControlSession,
  command: unknown,
): Promise<ConnectHostStatus | string> {
  const { connect, refused } = await runKeepingState(session, command);
  return refused ?? connect;
}

const CONTACT: Readonly<Record<NonNullable<ConnectHostStatus["signedIn"]>["contact"], string>> = {
  connected: "in contact",
  connecting: "trying to get in contact",
  ended: "this sign-in has ended; sign in again",
};

const SERVICE_OLDER =
  "This Octant Connect is older than this app, so it connects no computers. Update it where it runs.";

function statusText(status: ConnectHostStatus, commandName: string): string {
  const { asking, reachable, remoteAccess, signedIn, standing } = status;
  if (signedIn === undefined) {
    return `Not signed in to Octant Connect. Sign in with \`${commandName} connect sign-in <address>\`.`;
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
        ? "off"
        : remoteAccess === "on"
          ? "on"
          : `on, but remote access is ${remoteAccess}, so nothing comes through`
    }`,
  );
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
  if (standing.kind === "service-older") lines.push("", SERVICE_OLDER);
  if (standing.kind === "waiting" || standing.kind === "confirm") {
    lines.push("", `Have it accepted with \`${commandName} connect accept\`.`);
  }
  if (asking.length > 0) {
    lines.push(
      "",
      ...asking.map(askingText),
      `Accept one with \`${commandName} connect accept\`, if its screen shows that code.`,
    );
  }
  return lines.join("\n");
}
