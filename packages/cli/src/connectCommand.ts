import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import {
  CONNECT_HOST_ROUTES,
  UserEmailAddress,
  decodeConnectHostAnswer,
  decodeConnectHostLookAnswer,
  decodeConnectHostStatus,
  type ConnectHostStatus,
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
  | { readonly action: "reach"; readonly reachable: boolean }
  | { readonly action: "allow" | "forget"; readonly deviceId: string }
  | { readonly action: "sign-out" };

/**
 * `octant connect`: a person signs this computer in to their own Octant
 * Connect service, and lets paired devices reach it there, from a terminal on
 * it. For a computer without a window; it reads no list.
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
    case "reach":
      if ((target !== "on" && target !== "off") || !only()) return undefined;
      return { action, reachable: target === "on" };
    case "allow":
    case "forget":
      return target === undefined || !only() ? undefined : { action, deviceId: target };
    case "sign-out":
      return target === undefined && only() ? { action } : undefined;
    default:
      return undefined;
  }
}

export interface RunConnectCliCommandInput {
  readonly command: ConnectCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly commandName: string;
  /** Asks one question on the terminal; absent when no terminal can answer. */
  readonly ask: ((question: string) => Promise<string | undefined>) | undefined;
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
      case "reach": {
        const connect = await run(input.session, { kind: "reach", reachable: command.reachable });
        if (typeof connect === "string") return fail(connect);
        say(statusText(connect, commandName));
        return 0;
      }
      case "allow":
      case "forget": {
        const connect = await run(input.session, {
          kind: "allow-device",
          deviceId: command.deviceId,
          allowed: command.action === "allow",
        });
        if (typeof connect === "string") return fail(connect);
        say(statusText(connect, commandName));
        return 0;
      }
      case "sign-out": {
        const { refused, connect } = await runKeepingState(input.session, { kind: "sign-out" });
        if (connect.signedIn !== undefined && refused !== undefined) return fail(refused);
        say("Signed out of Octant Connect. Paired devices stay paired with this computer.");
        if (refused !== undefined) {
          input.stderr.write(
            "Octant Connect did not confirm it, so this computer may still be on its list. Sign it out there from another device.\n",
          );
        }
        return 0;
      }
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

async function signIn(
  { ask, commandName, session }: RunConnectCliCommandInput,
  command: Extract<ConnectCliCommand, { readonly action: "sign-in" }>,
  say: (line: string) => void,
  fail: (line: string) => number,
): Promise<number> {
  const address = connectAddressFromTyped(command.address);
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
    if (refused === undefined) {
      say(statusText(connect, commandName));
      return 0;
    }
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
  idle: "signed in, and not on the list",
  ended: "this sign-in has ended; sign in again",
};

function statusText(status: ConnectHostStatus, commandName: string): string {
  const { devices, reachable, remoteAccess, signedIn } = status;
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
  if (!reachable) {
    lines.push(
      "Reach when away   off",
      "",
      `Let paired devices reach this computer when away: \`${commandName} connect reach on\`.`,
    );
    return lines.join("\n");
  }
  lines.push(
    `Reach when away   on${
      remoteAccess === "on"
        ? ""
        : remoteAccess === "paused"
          ? ", but remote access is paused, so nothing comes through"
          : ", but remote access is off, so nothing comes through"
    }`,
    "",
  );
  if (devices.length === 0) {
    lines.push(`No device is paired. Pair one with \`${commandName} pair\`, then let it through.`);
    return lines.join("\n");
  }
  lines.push("Paired devices that may come through:");
  for (const device of devices) {
    lines.push(`  ${device.allowed ? "yes" : "no "}  ${device.deviceId}  ${device.label}`);
  }
  lines.push("", `Change one with \`${commandName} connect allow|forget <device-id>\`.`);
  return lines.join("\n");
}
