import { readFile } from "node:fs/promises";
import { Schema } from "effect";
import { ListenerKeyTransition } from "@octant/contracts";
import {
  buildPairingCode,
  classifyRemoteListenerAddress,
  COMMAND_LINE_LISTENER_PORT,
  PAIRING_CODE_REFUSAL_COPY,
  refusePairingCodeListener,
  remoteListenerOrigin,
} from "@octant/domain";
import {
  failureMessage,
  type LocalControlResponse,
  type OpenedLocalControlSession,
} from "./localControl";
import { choosePairAddress, type NetworkInterfaceMap } from "./pairAddress";
import { renderTerminalQr } from "./terminalQr";

type PairingSourceClass = "loopback" | "lan-private" | "tailscale";

export type RemoteAccessCliCommand =
  | {
      readonly action: "pair";
      /** Absent: the listener's own network for a pairing code, else loopback. */
      readonly sourceClass?: PairingSourceClass;
    }
  | { readonly action: "list-pairing-requests" }
  | { readonly action: "approve-pairing"; readonly ticketId: string }
  | { readonly action: "deny-pairing"; readonly ticketId: string }
  | { readonly action: "list-devices" }
  | { readonly action: "revoke-device"; readonly deviceId: string }
  | { readonly action: "revoke-all-devices" }
  /**
   * Remote access's pause, over this computer's own channel. A paired device
   * may pause a host but never resume it, so on a host with no window this is
   * how the person resumes.
   */
  | { readonly action: "remote-access-status" }
  | { readonly action: "remote-access-pause"; readonly paused: boolean }
  | { readonly action: "listener-status" }
  | {
      readonly action: "listener-enable";
      readonly hostname: string;
      readonly port: number;
      /** Absent: the host serves the certificate it makes itself. */
      readonly pasted?: { readonly certificatePath: string; readonly privateKeyPath: string };
    }
  /** No flags: the listener is re-enabled with the settings the host saved. */
  | { readonly action: "listener-enable"; readonly saved: true }
  | { readonly action: "listener-disable" }
  | {
      readonly action: "listener-transition";
      readonly operation: "prepare" | "activate" | "cancel";
      readonly newPin?: string;
    };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function resolvePairCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): RemoteAccessCliCommand | undefined {
  const [action, ...rest] = positional;
  if (action === "requests") {
    if (rest.length !== 0 || Object.keys(flags).length !== 0) return undefined;
    return { action: "list-pairing-requests" };
  }
  if (action === "approve" || action === "deny") {
    const [ticketId] = rest;
    if (Object.keys(flags).length !== 0 || rest.length !== 1 || ticketId === undefined) {
      return undefined;
    }
    if (!UUID_PATTERN.test(ticketId)) return undefined;
    return { action: action === "approve" ? "approve-pairing" : "deny-pairing", ticketId };
  }
  if (positional.length !== 0) return undefined;
  if (Object.keys(flags).some((flag) => flag !== "source")) return undefined;
  const source = flags.source;
  if (source === undefined) return { action: "pair" };
  if (source !== "loopback" && source !== "lan-private" && source !== "tailscale") return undefined;
  return { action: "pair", sourceClass: source };
}

export function resolveAuthCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): RemoteAccessCliCommand | undefined {
  const [action, ...rest] = positional;
  if (action === undefined || action === "list") {
    if (rest.length !== 0 || Object.keys(flags).length !== 0) return undefined;
    return { action: "list-devices" };
  }
  if (action === "status" || action === "pause" || action === "resume") {
    if (rest.length !== 0 || Object.keys(flags).length !== 0) return undefined;
    return action === "status"
      ? { action: "remote-access-status" }
      : { action: "remote-access-pause", paused: action === "pause" };
  }
  if (action !== "revoke") return undefined;
  if (Object.keys(flags).some((flag) => flag !== "all")) return undefined;
  if (flags.all === true) {
    return rest.length === 0 ? { action: "revoke-all-devices" } : undefined;
  }
  const [deviceId] = rest;
  if (deviceId === undefined || rest.length !== 1 || !UUID_PATTERN.test(deviceId)) return undefined;
  return { action: "revoke-device", deviceId };
}

export function resolveListenerCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): RemoteAccessCliCommand | undefined {
  const [action, ...rest] = positional;
  if (rest.length !== 0) return undefined;
  if (action === "prepare-key" || action === "cancel-key") {
    return Object.keys(flags).length === 0
      ? {
          action: "listener-transition",
          operation: action === "prepare-key" ? "prepare" : "cancel",
        }
      : undefined;
  }
  if (action === "activate-key") {
    return Object.keys(flags).length === 1 &&
      typeof flags.pin === "string" &&
      /^sha256-[A-Za-z0-9_-]{43}$/.test(flags.pin)
      ? { action: "listener-transition", operation: "activate", newPin: flags.pin }
      : undefined;
  }
  if (action === undefined || action === "status" || action === "disable") {
    if (Object.keys(flags).length !== 0) return undefined;
    return action === "disable" ? { action: "listener-disable" } : { action: "listener-status" };
  }
  if (action !== "enable") return undefined;
  if (Object.keys(flags).length === 0) return { action: "listener-enable", saved: true };
  const allowed = new Set(["hostname", "port", "cert", "key"]);
  if (Object.keys(flags).some((flag) => !allowed.has(flag))) return undefined;
  const { hostname, port, cert, key } = flags;
  if (typeof hostname !== "string" || typeof port !== "string" || !/^\d{1,5}$/.test(port)) {
    return undefined;
  }
  const portNumber = Number(port);
  if (portNumber < 1 || portNumber > 65_535) return undefined;
  // Both files name the person's own certificate; neither asks the host to
  // make one. One without the other is a usage error, never a fallback.
  if (cert === undefined && key === undefined) {
    return { action: "listener-enable", hostname, port: portNumber };
  }
  if (typeof cert !== "string" || typeof key !== "string") return undefined;
  return {
    action: "listener-enable",
    hostname,
    port: portNumber,
    pasted: { certificatePath: cert, privateKeyPath: key },
  };
}

export interface RunRemoteAccessCliCommandInput {
  readonly command: RemoteAccessCliCommand;
  readonly session: OpenedLocalControlSession;
  /** `isTTY` decides whether the QR code sets its own colours. */
  readonly stdout: { readonly write: (chunk: string) => unknown; readonly isTTY?: boolean };
  readonly stderr: { readonly write: (chunk: string) => unknown };
  /** Reads the certificate and key files the person named; defaults to the filesystem. */
  readonly readTextFile?: (path: string) => Promise<string>;
}

export async function runRemoteAccessCliCommand(
  input: RunRemoteAccessCliCommandInput,
): Promise<number> {
  const { command } = input;
  if (
    command.action === "listener-status" ||
    command.action === "listener-enable" ||
    command.action === "listener-disable" ||
    command.action === "listener-transition"
  ) {
    return await runListenerCommand(input, command);
  }
  if (
    command.action === "list-pairing-requests" ||
    command.action === "approve-pairing" ||
    command.action === "deny-pairing"
  ) {
    return await runPairingDecisionCommand(input, command);
  }
  if (command.action === "remote-access-status" || command.action === "remote-access-pause") {
    return await runRemoteAccessPauseCommand(input, command);
  }
  return await runDeviceCommand(input, command);
}

/**
 * Reads or changes the pause on this computer's own channel. The host keeps
 * the pause through a restart, and answers it only while the listener's
 * gateway runs, so a refusal for that names the step that brings it back.
 */
async function runRemoteAccessPauseCommand(
  input: RunRemoteAccessCliCommandInput,
  command: Extract<
    RemoteAccessCliCommand,
    { readonly action: "remote-access-status" | "remote-access-pause" }
  >,
): Promise<number> {
  const response =
    command.action === "remote-access-status"
      ? await input.session.send({ path: "/api/desktop/remote/access-pause", method: "GET" })
      : await input.session.send({
          path: "/api/desktop/remote/access-pause",
          method: "POST",
          body: { paused: command.paused },
        });
  const expected = command.action === "remote-access-status" ? 200 : 201;
  const body = response.body;
  const paused =
    typeof body === "object" && body !== null && "paused" in body ? body.paused : undefined;
  if (response.status !== expected || typeof paused !== "boolean") {
    input.stderr.write(
      response.status === 503
        ? listenerOffMessage()
        : `${failureMessage(response, "Octant refused to change remote access.")}\n`,
    );
    return 1;
  }
  input.stdout.write(
    command.action === "remote-access-status"
      ? paused
        ? "Remote access is paused: every paired device and outside agent is refused. Resume it with `octant auth resume`.\n"
        : "Remote access is on.\n"
      : paused
        ? "Remote access paused. Every paired device and outside agent is refused until you run `octant auth resume`.\n"
        : "Remote access resumed.\n",
  );
  return 0;
}

/**
 * The enable hint: a bare `octant listener enable` re-runs the host's saved
 * settings, and names its own needs when none exist.
 */
function listenerOffMessage(): string {
  return "Remote access answers only while the remote listener is on. Start it with `octant listener enable`, then try again; a pause is kept until you resume it.\n";
}

/** The endpoint the host remembers enabling, from the listener status answer. */
function savedListenerEndpointOf(
  body: unknown,
): { readonly hostname: string; readonly port: number } | undefined {
  const saved = fieldOf(body, "saved");
  const hostname = fieldOf(saved, "hostname");
  const port = fieldOf(saved, "port");
  return typeof hostname === "string" && typeof port === "number" ? { hostname, port } : undefined;
}

export const DEFAULT_PAIR_LISTENER_PORT = COMMAND_LINE_LISTENER_PORT;

export interface ServerPairingOptions {
  /** Absent: the address found on this computer's network interfaces. */
  readonly hostname?: string;
  readonly port: number;
  /** Absent: the host serves the certificate it makes itself. */
  readonly pasted?: { readonly certificatePath: string; readonly privateKeyPath: string };
}

/**
 * Splits the flags `server install` and `server start` take for `--pair` from
 * the rest. Without `--pair` the flags come back untouched, so the pairing
 * flags stay a usage error on a command that does not pair.
 */
export function resolveServerPairingFlags(flags: Readonly<Record<string, string | boolean>>):
  | {
      readonly rest: Readonly<Record<string, string | boolean>>;
      readonly pairing?: ServerPairingOptions;
    }
  | undefined {
  if (flags.pair !== true) return flags.pair === undefined ? { rest: flags } : undefined;
  const { pair: _pair, hostname, port, cert, key, ...rest } = flags;
  if (hostname !== undefined && typeof hostname !== "string") return undefined;
  if (port !== undefined && (typeof port !== "string" || !/^\d{1,5}$/.test(port))) {
    return undefined;
  }
  const portNumber = port === undefined ? DEFAULT_PAIR_LISTENER_PORT : Number(port);
  if (portNumber < 1 || portNumber > 65_535) return undefined;
  if (cert === undefined && key === undefined) {
    return {
      rest,
      pairing: { ...(hostname === undefined ? {} : { hostname }), port: portNumber },
    };
  }
  if (typeof cert !== "string" || typeof key !== "string") return undefined;
  return {
    rest,
    pairing: {
      ...(hostname === undefined ? {} : { hostname }),
      port: portNumber,
      pasted: { certificatePath: cert, privateKeyPath: key },
    },
  };
}

export interface RunServerPairingInput extends Omit<RunRemoteAccessCliCommandInput, "command"> {
  readonly options: ServerPairingOptions;
  readonly networkInterfaces: () => NetworkInterfaceMap;
  /** Asks the person one question; `undefined` when no answer can be read. */
  readonly ask: (question: string) => Promise<string | undefined>;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * The one-line start's host half, once the service is running: enable the
 * listener on the address found here, mint a pairing code, wait for a device
 * to claim it, and approve only on a typed `y`. Every step is the same
 * loopback administration call Settings and `octant listener` / `octant pair`
 * make; nothing here widens what the host allows.
 */
export async function runServerPairing(input: RunServerPairingInput): Promise<number> {
  const { options } = input;
  let hostname = options.hostname;
  if (hostname === undefined) {
    const choice = choosePairAddress(input.networkInterfaces());
    if (choice.status === "refused") {
      input.stderr.write(`${choice.message}\n`);
      return 1;
    }
    hostname = choice.address;
  }
  const reach = classifyRemoteListenerAddress(hostname);
  if (reach !== "tailscale" && reach !== "lan-private") {
    input.stderr.write(
      `${hostname} is not a Tailscale or private network address, so Octant will not listen on it.\n`,
    );
    return 1;
  }
  const enabled = await runRemoteAccessCliCommand({
    ...input,
    command: {
      action: "listener-enable",
      hostname,
      port: options.port,
      ...(options.pasted === undefined ? {} : { pasted: options.pasted }),
    },
  });
  if (enabled !== 0) return enabled;

  const status = await input.session.send({
    path: "/api/desktop/private-listener/status",
    method: "GET",
  });
  const listener = status.status === 200 ? listenerStatusOf(status.body) : undefined;
  if (listener === undefined || listener.state !== "ready") {
    input.stderr.write(
      `${listener?.errorCode === undefined ? "The remote listener did not come up." : `The remote listener did not come up (${listener.errorCode}).`}\n`,
    );
    return 1;
  }
  const asPair = { ...input, command: { action: "pair" } } as const;
  const ticket =
    listener.certificateSource === "self-made"
      ? await printPairingCode(asPair, asPair.command, listener, { approveHint: false })
      : await printBrowserPairing(asPair, listener);
  if (ticket === undefined) return 1;

  const now = input.now ?? Date.now;
  const sleep =
    input.sleep ??
    ((milliseconds: number) => new Promise<void>((r) => setTimeout(r, milliseconds)));
  input.stdout.write("Waiting for a device to use the pairing code...\n");
  let request: PendingPairingOutput | undefined;
  while (request === undefined && now() < ticket.expiresAt) {
    const listed = await input.session.send({
      path: "/api/desktop/remote/pairing-requests",
      method: "GET",
    });
    if (listed.status === 200) {
      request = pendingRequestsOf(listed.body).find((entry) => entry.ticketId === ticket.ticketId);
    }
    if (request === undefined) await sleep(1_000);
  }
  if (request === undefined) {
    input.stderr.write(
      "No device used the pairing code within five minutes. Run the command again for a new one.\n",
    );
    return 1;
  }
  input.stdout.write(
    [
      `Device ${request.deviceLabel}`,
      `Key fingerprint ${request.deviceKeyFingerprint}`,
      `Comparison code ${request.comparisonCode}`,
      "Approve only if the comparison code matches the one shown on the device.",
      "",
    ].join("\n"),
  );
  const answer = await input.ask("Approve? [y/N] ");
  if (answer === undefined) {
    input.stderr.write(
      `No answer was read. The request stays pending; decide with \`octant pair approve ${ticket.ticketId}\` or \`octant pair deny ${ticket.ticketId}\`.\n`,
    );
    return 1;
  }
  const approved = /^y(es)?$/i.test(answer.trim());
  return await runRemoteAccessCliCommand({
    ...input,
    command: {
      action: approved ? "approve-pairing" : "deny-pairing",
      ticketId: ticket.ticketId,
    },
  });
}

/** A pasted certificate keeps the browser link: a browser can check that one. */
async function printBrowserPairing(
  input: RunRemoteAccessCliCommandInput,
  listener: ListenerStatusOutput,
): Promise<PairingTicketOutput | undefined> {
  if (listener.origin === null || listener.exposureClass === null) {
    input.stderr.write("Octant returned an unusable remote listener status.\n");
    return undefined;
  }
  const response = await input.session.send({
    path: "/api/desktop/remote/pairing-tickets",
    method: "POST",
    body: { sourceClass: listener.exposureClass },
  });
  if (response.status !== 201) {
    input.stderr.write(`${failureMessage(response, "Octant refused to mint a pairing token.")}\n`);
    return undefined;
  }
  const ticket = pairingTicketOf(response.body);
  if (ticket === undefined) {
    input.stderr.write("Octant returned an unusable pairing token.\n");
    return undefined;
  }
  input.stdout.write(
    `Open ${listener.origin}/#ticketId=${ticket.ticketId}&ticketProof=${ticket.ticketProof}\n`,
  );
  input.stdout.write(`Expires ${new Date(ticket.expiresAt).toISOString()}\n`);
  return ticket;
}

async function runDeviceCommand(
  input: RunRemoteAccessCliCommandInput,
  command: Extract<
    RemoteAccessCliCommand,
    { readonly action: "pair" | "list-devices" | "revoke-device" | "revoke-all-devices" }
  >,
): Promise<number> {
  const { session } = input;
  if (command.action === "pair") {
    const listened = await session.send({
      path: "/api/desktop/private-listener/status",
      method: "GET",
    });
    if (listened.status !== 200) {
      input.stderr.write(
        `${failureMessage(listened, "Octant refused to read the remote listener.")}\n`,
      );
      return 1;
    }
    const listener = listenerStatusOf(listened.body);
    if (listener === undefined) {
      input.stderr.write("Octant returned an unusable remote listener status.\n");
      return 1;
    }
    if (listener.state === "ready" && listener.certificateSource === "self-made") {
      const ticket = await printPairingCode(input, command, listener, { approveHint: true });
      return ticket === undefined ? 1 : 0;
    }
    // A listener serving a pasted certificate gets the link the one-line start
    // prints: a browser opens it, and the phone app reads it whole. A token and
    // proof on lines of their own fit neither; the phone has no fields for them.
    if (
      listener.state === "ready" &&
      (command.sourceClass === undefined || command.sourceClass === listener.exposureClass)
    ) {
      const ticket = await printBrowserPairing(input, listener);
      if (ticket === undefined) return 1;
      input.stdout.write(
        `The link is single-use. Approve the device's request on this host with \`octant pair approve ${ticket.ticketId}\`.\n`,
      );
      return 0;
    }
    const sourceClass = command.sourceClass ?? "loopback";
    const response = await session.send({
      path: "/api/desktop/remote/pairing-tickets",
      method: "POST",
      body: { sourceClass },
    });
    if (response.status !== 201) {
      input.stderr.write(
        `${failureMessage(response, "Octant refused to mint a pairing token.")}\n`,
      );
      return 1;
    }
    const ticket = pairingTicketOf(response.body);
    if (ticket === undefined) {
      input.stderr.write("Octant returned an unusable pairing token.\n");
      return 1;
    }
    input.stdout.write(`Pairing token ${ticket.ticketId}\n`);
    input.stdout.write(`Proof ${ticket.ticketProof}\n`);
    input.stdout.write(`Expires ${new Date(ticket.expiresAt).toISOString()}\n`);
    input.stdout.write(
      `The device must claim it over ${sourceClass}, and you approve the request on this host.\n`,
    );
    return 0;
  }
  if (command.action === "list-devices") {
    const response = await session.send({
      path: "/api/desktop/remote/devices",
      method: "GET",
    });
    if (response.status !== 200) {
      input.stderr.write(`${failureMessage(response, "Octant refused to list paired devices.")}\n`);
      return 1;
    }
    const devices = deviceListOf(response.body);
    if (devices.length === 0) {
      input.stdout.write("No devices are paired with this host.\n");
      return 0;
    }
    for (const device of devices) {
      input.stdout.write(`${device.deviceId}  ${device.state}  ${device.deviceLabel}\n`);
    }
    return 0;
  }
  const response = await session.send({
    path:
      command.action === "revoke-all-devices"
        ? "/api/desktop/remote/devices/revoke-all"
        : "/api/desktop/remote/devices/revoke",
    method: "POST",
    body: command.action === "revoke-all-devices" ? {} : { deviceId: command.deviceId },
  });
  if (response.status !== 201) {
    input.stderr.write(`${failureMessage(response, "Octant refused to revoke this access.")}\n`);
    return 1;
  }
  input.stdout.write(
    command.action === "revoke-all-devices"
      ? "Revoked every paired device.\n"
      : `Revoked device ${command.deviceId}.\n`,
  );
  return 0;
}

/**
 * A listener serving its own certificate gets an app pairing code instead of a
 * bare ticket: no browser can check that certificate, and the code carries the
 * key pin an Octant app checks it against.
 */
async function printPairingCode(
  input: RunRemoteAccessCliCommandInput,
  command: Extract<RemoteAccessCliCommand, { readonly action: "pair" }>,
  listener: ListenerStatusOutput,
  options: { readonly approveHint: boolean },
): Promise<PairingTicketOutput | undefined> {
  const { origin, tlsPin, exposureClass } = listener;
  if (
    origin === null ||
    tlsPin === null ||
    (exposureClass !== "lan-private" && exposureClass !== "tailscale")
  ) {
    input.stderr.write("Octant returned an unusable remote listener status.\n");
    return undefined;
  }
  // The device claims the ticket over the listener itself, so a ticket for any
  // other network could never be claimed.
  if (command.sourceClass !== undefined && command.sourceClass !== exposureClass) {
    input.stderr.write(
      `A pairing code is claimed over the listener's own network (${exposureClass}). Leave out --source.\n`,
    );
    return undefined;
  }
  // A listener no code can name is refused before a ticket exists, so a
  // refusal never leaves a live, unprinted ticket on the host.
  const refusal = refusePairingCodeListener({ origin, pin: tlsPin });
  if (refusal !== undefined) {
    input.stderr.write(`${PAIRING_CODE_REFUSAL_COPY[refusal]}\n`);
    return undefined;
  }
  const response = await input.session.send({
    path: "/api/desktop/remote/pairing-tickets",
    method: "POST",
    body: { sourceClass: exposureClass },
  });
  if (response.status !== 201) {
    input.stderr.write(`${failureMessage(response, "Octant refused to mint a pairing code.")}\n`);
    return undefined;
  }
  const ticket = pairingTicketOf(response.body);
  if (ticket === undefined) {
    input.stderr.write("Octant returned an unusable pairing token.\n");
    return undefined;
  }
  const built = buildPairingCode({
    origin,
    ticketId: ticket.ticketId,
    ticketProof: ticket.ticketProof,
    pin: tlsPin,
  });
  if (built.status === "refused") {
    input.stderr.write(`${PAIRING_CODE_REFUSAL_COPY[built.reason]}\n`);
    return undefined;
  }
  input.stdout.write(renderTerminalQr(built.code, { color: input.stdout.isTTY === true }));
  input.stdout.write(`Pairing code ${built.code}\n`);
  input.stdout.write(`Ticket ${ticket.ticketId}\n`);
  input.stdout.write(`Expires ${new Date(ticket.expiresAt).toISOString()}\n`);
  input.stdout.write(
    [
      ...(options.approveHint
        ? [
            "The code is single-use. Approve the device's request on this host with `octant pair approve <ticket-id>`.",
          ]
        : []),
      "A browser can't check this computer's own certificate, so there is no browser link.",
      "Paste the code into Octant's desktop app (Settings, Computers & devices, Other computers), or scan the QR code with the phone app.",
      "",
    ].join("\n"),
  );
  return ticket;
}

async function runListenerCommand(
  input: RunRemoteAccessCliCommandInput,
  command: Extract<
    RemoteAccessCliCommand,
    {
      readonly action:
        | "listener-status"
        | "listener-enable"
        | "listener-disable"
        | "listener-transition";
    }
  >,
): Promise<number> {
  let response: LocalControlResponse;
  if (command.action === "listener-enable" && "saved" in command) {
    const status = await input.session.send({
      path: "/api/desktop/private-listener/status",
      method: "GET",
    });
    if (status.status !== 200 || savedListenerEndpointOf(status.body) === undefined) {
      input.stderr.write(
        "`octant listener enable` needs --hostname and --port: no listener settings are saved on this host.\n",
      );
      return 1;
    }
    response = await input.session.send({
      path: "/api/desktop/private-listener/enable",
      method: "POST",
      body: { saved: true },
    });
  } else if (command.action === "listener-enable") {
    const read = input.readTextFile ?? ((path: string) => readFile(path, "utf8"));
    let pems: { certificatePem: string; privateKeyPem: string } | undefined;
    if (command.pasted !== undefined) {
      let certificatePem: string;
      let privateKeyPem: string;
      try {
        certificatePem = await read(command.pasted.certificatePath);
      } catch {
        input.stderr.write(
          `Could not read the certificate at ${command.pasted.certificatePath}.\n`,
        );
        return 1;
      }
      try {
        privateKeyPem = await read(command.pasted.privateKeyPath);
      } catch {
        input.stderr.write(`Could not read the private key at ${command.pasted.privateKeyPath}.\n`);
        return 1;
      }
      pems = { certificatePem, privateKeyPem };
    }
    response = await input.session.send({
      path: "/api/desktop/private-listener/enable",
      method: "POST",
      body: {
        hostname: command.hostname,
        port: command.port,
        // The listener's own address and port, as Settings derives it, which
        // the host refuses unless they match the bind; an IPv6 address must be
        // bracketed to be a valid URL authority.
        origin: remoteListenerOrigin(command.hostname, command.port),
        ...pems,
      },
    });
  } else if (command.action === "listener-transition") {
    response = await input.session.send({
      path: "/api/desktop/private-listener/key-transition",
      method: "POST",
      body: {
        action: command.operation,
        ...(command.newPin === undefined ? {} : { newPin: command.newPin }),
      },
    });
  } else if (command.action === "listener-disable") {
    response = await input.session.send({
      path: "/api/desktop/private-listener/disable",
      method: "POST",
    });
  } else {
    response = await input.session.send({
      path: "/api/desktop/private-listener/status",
      method: "GET",
    });
  }
  if (response.status !== 200) {
    input.stderr.write(
      `${failureMessage(response, "Octant refused to change the remote listener.")}\n`,
    );
    return 1;
  }
  const status = listenerStatusOf(response.body);
  if (status === undefined) {
    input.stderr.write("Octant returned an unusable remote listener status.\n");
    return 1;
  }
  input.stdout.write(`Remote listener ${status.state}\n`);
  if (status.origin !== null) input.stdout.write(`Origin ${status.origin}\n`);
  if (status.exposureClass !== null) input.stdout.write(`Reach ${status.exposureClass}\n`);
  if (status.certificateFingerprint !== null) {
    input.stdout.write(`Certificate ${status.certificateFingerprint}\n`);
  }
  if (status.certificateSource !== null) {
    input.stdout.write(`Certificate source ${status.certificateSource}\n`);
  }
  if (status.tlsPin !== null) input.stdout.write(`Key pin ${status.tlsPin}\n`);
  if (status.keyTransition !== undefined) {
    const transition = status.keyTransition;
    input.stdout.write(
      `Listener key transition ${transition.oldPin} → ${transition.newPin}\nSeven-day window ${transition.preparedAt} to ${transition.expiresAt}\n`,
    );
    input.stdout.write(
      status.tlsPin === transition.oldPin
        ? `Reconnect each paired app before activation so it records the signed transition. Activate explicitly with octant listener activate-key --pin ${transition.newPin}\n`
        : "The new key is active. Apps that missed the signed window must be explicitly re-paired; unknown pins are never accepted.\n",
    );
  }
  if (status.addresses.length > 0) {
    input.stdout.write(
      [
        status.state === "ready" ? "Addresses" : "Addresses it would serve",
        ...status.addresses.map(
          (each) =>
            `  ${each.address} ${each.addressClass}${each.primary ? " primary" : ""} ${
              SERVING_WORDS[each.serving] ?? each.serving
            }`,
        ),
        "",
      ].join("\n"),
    );
  }
  if (status.errorCode !== undefined) input.stdout.write(`Error ${status.errorCode}\n`);
  return 0;
}

async function runPairingDecisionCommand(
  input: RunRemoteAccessCliCommandInput,
  command: Extract<
    RemoteAccessCliCommand,
    { readonly action: "list-pairing-requests" | "approve-pairing" | "deny-pairing" }
  >,
): Promise<number> {
  const listed = await input.session.send({
    path: "/api/desktop/remote/pairing-requests",
    method: "GET",
  });
  if (listed.status !== 200) {
    input.stderr.write(
      `${pairingFailureMessage(listed, "Octant refused to list pairing requests.")}\n`,
    );
    return 1;
  }
  const pending = pendingRequestsOf(listed.body);
  if (command.action === "list-pairing-requests") {
    if (pending.length === 0) {
      input.stdout.write("No pairing requests are waiting for approval.\n");
      return 0;
    }
    for (const request of pending) {
      input.stdout.write(
        [
          `Request ${request.ticketId}`,
          `  Device ${request.deviceLabel}`,
          `  From ${request.origin} (${request.sourceClass})`,
          `  Comparison code ${request.comparisonCode}`,
          `  Key fingerprint ${request.deviceKeyFingerprint}`,
          `  Expires ${request.expiresAt}`,
          "",
        ].join("\n"),
      );
    }
    input.stdout.write(
      "Approve only if the comparison code matches the one shown on the device.\n",
    );
    return 0;
  }
  // Deciding goes through the same listing Settings shows, so the person sees
  // the device and comparison code they are deciding on, and a ticket that is
  // no longer pending is refused here instead of as a bare `invalid`.
  const request = pending.find((entry) => entry.ticketId === command.ticketId);
  if (request === undefined) {
    input.stderr.write(`No pending pairing request has the ticket ${command.ticketId}.\n`);
    return 1;
  }
  const approving = command.action === "approve-pairing";
  const response = await input.session.send({
    path: approving
      ? "/api/desktop/remote/pairing-requests/approve"
      : "/api/desktop/remote/pairing-requests/deny",
    method: "POST",
    body: approving
      ? { ticketId: command.ticketId }
      : { ticketId: command.ticketId, reasonCode: "user-denied" },
  });
  if (response.status !== 201) {
    input.stderr.write(
      `${pairingFailureMessage(response, "The pairing decision was not applied.")}\n`,
    );
    return 1;
  }
  input.stdout.write(
    `${approving ? "Approved" : "Denied"} ${request.deviceLabel} (comparison code ${request.comparisonCode}).\n`,
  );
  return 0;
}

/** Pairing lives on the remote gateway, so a host with the listener off has none to ask. */
function pairingFailureMessage(response: LocalControlResponse, fallback: string): string {
  const message = failureMessage(response, fallback);
  return response.status === 503
    ? `${message} Turn the remote listener on first with \`octant listener enable\`.`
    : message;
}

interface ListenerStatusOutput {
  readonly state: string;
  readonly hostname: string | null;
  readonly port: number | null;
  readonly origin: string | null;
  readonly exposureClass: string | null;
  readonly certificateFingerprint: string | null;
  readonly certificateSource: string | null;
  readonly tlsPin: string | null;
  readonly errorCode?: string;
  readonly keyTransition?: ListenerKeyTransition;
  readonly addresses: ReadonlyArray<ListenerAddressOutput>;
}

interface ListenerAddressOutput {
  readonly address: string;
  readonly addressClass: string;
  readonly primary: boolean;
  readonly serving: string;
}

/** The addresses a status lists; an entry that does not read is left out. */
function listenerAddressesOf(value: unknown): ReadonlyArray<ListenerAddressOutput> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const address = fieldOf(entry, "address");
    const addressClass = fieldOf(entry, "addressClass");
    const primary = fieldOf(entry, "primary");
    const serving = fieldOf(entry, "serving");
    return typeof address === "string" &&
      typeof addressClass === "string" &&
      typeof primary === "boolean" &&
      typeof serving === "string"
      ? [{ address, addressClass, primary, serving }]
      : [];
  });
}

const SERVING_WORDS: Readonly<Record<string, string>> = {
  served: "served",
  "not-named": "not served: the certificate does not name it",
  "not-served": "not served yet",
};

function listenerStatusOf(body: unknown): ListenerStatusOutput | undefined {
  const status = fieldOf(body, "status");
  const state = fieldOf(status, "state");
  const hostname = fieldOf(status, "hostname");
  const port = fieldOf(status, "port");
  const origin = fieldOf(status, "origin");
  const exposureClass = fieldOf(status, "exposureClass");
  const certificateFingerprint = fieldOf(status, "certificateFingerprint");
  // A host from before self-made certificates sends neither field.
  const certificateSource = fieldOf(status, "certificateSource") ?? null;
  const tlsPin = fieldOf(status, "tlsPin") ?? null;
  const errorCode = fieldOf(status, "errorCode");
  const rawTransition = fieldOf(status, "keyTransition");
  let keyTransition: ListenerKeyTransition | undefined;
  if (rawTransition !== undefined) {
    try {
      keyTransition = Schema.decodeUnknownSync(ListenerKeyTransition)(rawTransition);
    } catch {
      return undefined;
    }
  }
  if (
    typeof state !== "string" ||
    // A host from before the remembered setting was reported sends neither.
    !(hostname === undefined || nullableString(hostname)) ||
    !(port === undefined || port === null || typeof port === "number") ||
    !nullableString(origin) ||
    !nullableString(exposureClass) ||
    !nullableString(certificateFingerprint) ||
    !nullableString(certificateSource) ||
    !nullableString(tlsPin)
  ) {
    return undefined;
  }
  return {
    state,
    hostname: hostname ?? null,
    port: port ?? null,
    origin,
    exposureClass,
    certificateFingerprint,
    certificateSource,
    tlsPin,
    ...(keyTransition === undefined ? {} : { keyTransition }),
    ...(typeof errorCode === "string" ? { errorCode } : {}),
    addresses: listenerAddressesOf(fieldOf(status, "addresses")),
  };
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

interface PendingPairingOutput {
  readonly ticketId: string;
  readonly deviceLabel: string;
  readonly origin: string;
  readonly sourceClass: string;
  readonly comparisonCode: string;
  readonly deviceKeyFingerprint: string;
  readonly expiresAt: string;
}

function pendingRequestsOf(body: unknown): ReadonlyArray<PendingPairingOutput> {
  const pending = fieldOf(body, "pending");
  if (!Array.isArray(pending)) return [];
  const listed: PendingPairingOutput[] = [];
  for (const entry of pending) {
    const ticketId = fieldOf(entry, "ticketId");
    const deviceLabel = fieldOf(entry, "deviceLabel");
    const origin = fieldOf(entry, "origin");
    const sourceClass = fieldOf(entry, "sourceClass");
    const comparisonCode = fieldOf(entry, "comparisonCode");
    const deviceKeyFingerprint = fieldOf(entry, "deviceKeyFingerprint");
    const expiresAt = fieldOf(entry, "expiresAt");
    if (
      typeof ticketId === "string" &&
      typeof deviceLabel === "string" &&
      typeof origin === "string" &&
      typeof sourceClass === "string" &&
      typeof comparisonCode === "string" &&
      typeof deviceKeyFingerprint === "string" &&
      typeof expiresAt === "string"
    ) {
      listed.push({
        ticketId,
        deviceLabel,
        origin,
        sourceClass,
        comparisonCode,
        deviceKeyFingerprint,
        expiresAt,
      });
    }
  }
  return listed;
}

function pairingTicketOf(body: unknown): PairingTicketOutput | undefined {
  const ticket = fieldOf(body, "ticket");
  const ticketId = fieldOf(ticket, "ticketId");
  const ticketProof = fieldOf(ticket, "ticketProof");
  const expiresAt = fieldOf(ticket, "expiresAt");
  if (
    typeof ticketId !== "string" ||
    typeof ticketProof !== "string" ||
    typeof expiresAt !== "number"
  ) {
    return undefined;
  }
  return { ticketId, ticketProof, expiresAt };
}

interface PairingTicketOutput {
  readonly ticketId: string;
  readonly ticketProof: string;
  readonly expiresAt: number;
}

interface PairedDeviceOutput {
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly state: string;
}

function deviceListOf(body: unknown): ReadonlyArray<PairedDeviceOutput> {
  const devices = fieldOf(body, "devices");
  if (!Array.isArray(devices)) return [];
  const listed: PairedDeviceOutput[] = [];
  for (const device of devices) {
    const deviceId = fieldOf(device, "deviceId");
    const deviceLabel = fieldOf(device, "deviceLabel");
    const state = fieldOf(device, "state");
    if (
      typeof deviceId === "string" &&
      typeof deviceLabel === "string" &&
      typeof state === "string"
    ) {
      listed.push({ deviceId, deviceLabel, state });
    }
  }
  return listed;
}

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}
