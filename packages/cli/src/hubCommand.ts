import { threadRouteOption } from "./threadBinding";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import {
  PUBLIC_FUNNEL_PORTS,
  publicEntranceDropsHeader,
  signatureHeaderDroppedMessage,
  type AppReleaseRing,
} from "@octant/contracts";
import { publicFrontOrigin } from "@octant/domain";
import {
  failureMessage,
  type LocalControlRequest,
  type LocalControlResponse,
  type OpenedLocalControlSession,
} from "./localControl";
export type HubCliCommand =
  | { readonly action: "leave" }
  | { readonly action: "setup"; readonly mode: "status" | "on" | "off" }
  | {
      readonly action: "setup";
      readonly mode: "offer";
      readonly computerId: string;
      readonly offer: OfferSource;
    }
  | { readonly action: "setup"; readonly mode: "withdraw"; readonly offerId: string }
  /** Applies or dismisses a proposal a linked computer sent. */
  | { readonly action: "apply"; readonly offerId: string; readonly projectId?: string }
  | { readonly action: "dismiss"; readonly offerId: string }
  /**
   * This host's public entrance. `on` turns it on and then the built-in Funnel
   * front on one public port, or with the person's own front only the entrance;
   * `off` turns Funnel off and then the entrance.
   */
  | {
      readonly action: "public";
      readonly mode: "on";
      readonly front: "funnel";
      readonly port: 443 | 10000;
    }
  | { readonly action: "public"; readonly mode: "on"; readonly front: "own" }
  | { readonly action: "public"; readonly mode: "off" }
  | { readonly action: "public"; readonly mode: "status" }
  /**
   * The Tailscale addresses of the person's own proxy on another machine; the
   * entrance then binds this computer's Tailscale address. Empty clears them.
   */
  | {
      readonly action: "public";
      readonly mode: "fronts";
      readonly addresses: ReadonlyArray<string>;
    }
  /**
   * The public address the person's own front answers on, so paired
   * devices learn where the relay is; `clear` forgets it.
   */
  | { readonly action: "public"; readonly mode: "address"; readonly url?: string }
  /**
   * This computer's webhook endpoints; a new or rotated endpoint's secret is
   * printed once. Stripe mints its own secret, which `secret` reads from
   * standard input; a signed-body (`hmac-sha256`) endpoint takes its sender's
   * the same way, and names the header, encoding and prefix it checks.
   */
  | {
      readonly action: "webhook";
      readonly mode: "create";
      readonly scheme: "standard-webhooks" | "github" | "stripe" | "hmac-sha256";
      readonly label: string;
      readonly signature?: {
        readonly header: string;
        readonly encoding: "hex" | "base64";
        readonly prefix: string;
      };
    }
  | { readonly action: "webhook"; readonly mode: "list" }
  | {
      readonly action: "webhook";
      readonly mode: "rotate" | "remove" | "secret";
      readonly endpointId: string;
    }
  /** The visitor-link switch, and this computer's read-only links. */
  | { readonly action: "visitor"; readonly mode: "on" | "off" | "list" }
  | {
      readonly action: "visitor";
      readonly mode: "share";
      readonly threadMode: ThreadRoute;
      readonly threadId: string;
      readonly scope: "read";
      readonly hours?: number;
    }
  | { readonly action: "visitor"; readonly mode: "stop"; readonly id: string }
  /** The device relay switch, and which of this computer's paired devices may come through it. */
  | { readonly action: "relay"; readonly mode: "on" | "off" | "list" }
  | { readonly action: "relay"; readonly mode: "allow" | "forget"; readonly deviceId: string }
  | {
      readonly action: "certificate";
      readonly mode: "status" | "disable" | "enable";
      /** Turning the certificate on needs the person to have read the transparency note. */
      readonly acknowledgeTransparency: boolean;
    };

/**
 * `octant setup offer` takes an update channel with an optional signed feed to
 * mirror, or a JSON file containing a profile, endpoint row, or routine.
 */
export type OfferSource =
  | {
      readonly kind: "update-channel";
      readonly channel: AppReleaseRing;
      readonly mirrorFeedFile?: string;
    }
  | { readonly kind: "agent-profile" | "model-endpoint" | "routine"; readonly file: string };

/** What an old `octant hub` command prints now that groups of computers are gone. */
export function groupsEndedNotice(commandName: string, [action]: readonly string[] = []): string {
  const setup =
    action !== undefined && FORMER_SETUP_ACTIONS.has(action)
      ? ` To send a setup to a linked computer, or to apply one, use \`${commandName} setup\`.`
      : "";
  return `Groups of computers are gone. Pair each computer directly with \`${commandName} pair\`, then review the link in Settings → Computers & devices → Connections. Existing pairings stay in place.${setup}\n`;
}

/** The old `octant hub` commands that `octant setup` replaced. */
const FORMER_SETUP_ACTIONS: ReadonlySet<string> = new Set([
  "provision",
  "offer",
  "offer-withdraw",
  "apply",
  "dismiss",
  "auto-apply",
]);

/** The parts of `octant hub` that never needed a group, and still answer. */
const KEPT_HUB_ACTIONS: ReadonlySet<string> = new Set([
  "public",
  "webhook",
  "visitor",
  "relay",
  "certificate",
]);

/** Whether `octant hub <action>` administered a group. */
export function isRetiredHubAction(positional: readonly string[]): boolean {
  const [action] = positional;
  return action !== undefined && !KEPT_HUB_ACTIONS.has(action);
}

/**
 * `octant hub leave` still answers, because an older computer runs it here over
 * SSH before it removes Octant, and goes on only when it is told that this
 * computer is in no group.
 */
export function isLeaveGroupCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, unknown>>,
): boolean {
  return positional.length === 1 && positional[0] === "leave" && Object.keys(flags).length === 0;
}

/** A standalone entrance uses the owner's front unless Funnel was requested. */
export function resolvePublicCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [mode] = positional;
  if (mode === "visitor" || mode === "webhook" || mode === "relay") {
    return resolveHubCliCommand(positional, flags);
  }
  if (mode !== "on") return resolveHubCliCommand(["public", ...positional], flags);
  const { funnel, ...rest } = flags;
  if (funnel !== undefined && funnel !== true) return undefined;
  if ("own-front" in rest) return undefined;
  return resolveHubCliCommand(
    ["public", ...positional],
    funnel ? rest : { ...rest, "own-front": true },
  );
}

export function resolveSetupCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [mode, id, ...rest] = positional;
  if (mode === "apply" || mode === "dismiss")
    return resolveProposalCommand(mode, positional, flags);
  if (mode === "on" || mode === "off" || mode === "status")
    return positional.length === 1 && Object.keys(flags).length === 0
      ? { action: "setup", mode }
      : undefined;
  if (!id?.trim()) return;
  if (mode === "withdraw" && rest.length === 0 && Object.keys(flags).length === 0)
    return { action: "setup", mode, offerId: id };
  if (mode !== "offer") return;
  const offer = resolveOfferSource(rest, flags);
  return offer === undefined ? undefined : { action: "setup", mode, computerId: id, offer };
}

function resolveProposalCommand(
  action: "apply" | "dismiss",
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [, offerId, ...rest] = positional;
  const allowed = action === "apply" ? ["project"] : [];
  if (offerId === undefined || rest.length !== 0) return undefined;
  if (!Object.keys(flags).every((flag) => allowed.includes(flag))) return undefined;
  if (action === "dismiss") return { action, offerId };
  const project = flags.project;
  if (project !== undefined && typeof project !== "string") return undefined;
  return { action, offerId, ...(project === undefined ? {} : { projectId: project }) };
}

function resolveOfferSource(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): OfferSource | undefined {
  const [kind, value, ...rest] = positional;
  if (value === undefined || rest.length !== 0) return undefined;
  if (kind === "update-channel") {
    if (!Object.keys(flags).every((flag) => flag === "mirror") || !isRing(value)) return undefined;
    const mirror = flags.mirror;
    if (mirror !== undefined && typeof mirror !== "string") return undefined;
    return { kind, channel: value, ...(mirror === undefined ? {} : { mirrorFeedFile: mirror }) };
  }
  if (kind !== "agent-profile" && kind !== "model-endpoint" && kind !== "routine") return undefined;
  return Object.keys(flags).length === 0 ? { kind, file: value } : undefined;
}

export function resolveHubCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [action, ...rest] = positional;
  const only = (...allowed: readonly string[]) =>
    Object.keys(flags).every((flag) => allowed.includes(flag));
  switch (action) {
    case "public": {
      const [mode, choice] = rest;
      if (mode === "fronts") {
        if (!only("clear") || !isSwitch(flags.clear)) return undefined;
        const addresses = rest.slice(1);
        if (flags.clear === true) {
          return addresses.length === 0 ? { action, mode, addresses: [] } : undefined;
        }
        return addresses.length > 0 && addresses.length <= 8
          ? { action, mode, addresses }
          : undefined;
      }
      if (mode === "address") {
        if (rest.length !== 2 || !only() || choice === undefined) return undefined;
        if (choice === "clear") return { action, mode };
        return publicFrontOrigin(choice) === undefined ? undefined : { action, mode, url: choice };
      }
      if (rest.length !== 1) return undefined;
      if (mode === "off") return only() ? { action, mode } : undefined;
      if (mode === "status") return only() ? { action, mode } : undefined;
      if (mode !== "on" || !only("port", "own-front") || !isSwitch(flags["own-front"])) {
        return undefined;
      }
      if (flags["own-front"] === true) {
        return flags.port === undefined ? { action, mode, front: "own" } : undefined;
      }
      // 8443 is where the private listener serves by default, so it is not offered here.
      const port = flags.port === undefined ? "443" : flags.port;
      if (port !== "443" && port !== "10000") return undefined;
      return { action, mode, front: "funnel", port: port === "443" ? 443 : 10000 };
    }
    case "webhook": {
      const [mode, endpointId] = rest;
      if (mode === "list") return rest.length === 1 && only() ? { action, mode } : undefined;
      if (mode === "rotate" || mode === "remove" || mode === "secret") {
        return rest.length === 2 &&
          only() &&
          endpointId !== undefined &&
          /^[A-Za-z0-9_-]{22}$/.test(endpointId)
          ? { action, mode, endpointId }
          : undefined;
      }
      if (
        mode !== "create" ||
        rest.length !== 1 ||
        !only("scheme", "label", "signature-header", "signature-encoding", "signature-prefix")
      ) {
        return undefined;
      }
      const scheme = flags.scheme ?? "standard-webhooks";
      const label = flags.label ?? "Webhook";
      if (
        (scheme !== "standard-webhooks" &&
          scheme !== "github" &&
          scheme !== "stripe" &&
          scheme !== "hmac-sha256") ||
        typeof label !== "string"
      ) {
        return undefined;
      }
      const header = flags["signature-header"];
      const encoding = flags["signature-encoding"] ?? "hex";
      const prefix = flags["signature-prefix"] ?? "";
      if (scheme !== "hmac-sha256") {
        return header === undefined &&
          flags["signature-encoding"] === undefined &&
          flags["signature-prefix"] === undefined
          ? { action, mode, scheme, label }
          : undefined;
      }
      if (
        typeof header !== "string" ||
        !/^[A-Za-z0-9!#$%&'*+^_`|~.-]{1,128}$/.test(header) ||
        (encoding !== "hex" && encoding !== "base64") ||
        typeof prefix !== "string" ||
        !/^[\x21-\x7e]{0,32}$/.test(prefix)
      ) {
        return undefined;
      }
      return {
        action,
        mode,
        scheme,
        label,
        signature: { header: header.toLowerCase(), encoding, prefix },
      };
    }
    case "relay": {
      const [mode, deviceId] = rest;
      if (mode === "on" || mode === "off" || mode === "list") {
        return rest.length === 1 && only() ? { action, mode } : undefined;
      }
      return (mode === "allow" || mode === "forget") &&
        rest.length === 2 &&
        only() &&
        deviceId !== undefined &&
        deviceId.length <= 128
        ? { action, mode, deviceId }
        : undefined;
    }
    case "visitor": {
      const [mode, first, second] = rest;
      if (mode === "on" || mode === "off" || mode === "list") {
        return rest.length === 1 && only() ? { action, mode } : undefined;
      }
      if (mode === "stop") {
        return rest.length === 2 &&
          only() &&
          first !== undefined &&
          /^[A-Za-z0-9_-]{22}$/.test(first)
          ? { action, mode, id: first }
          : undefined;
      }
      if (mode !== "share" || rest.length !== 3 || !only("hours")) return undefined;
      const threadMode = threadRouteOption(first);
      if (threadMode === undefined || second === undefined) {
        return undefined;
      }
      // A bare --hours parses as true, which Number would read as one hour.
      if (flags.hours !== undefined && typeof flags.hours !== "string") return undefined;
      const hours = flags.hours === undefined ? undefined : Number(flags.hours);
      // A link lasts a day unless the person says otherwise, and never more than a week.
      if (hours !== undefined && !(Number.isInteger(hours) && hours >= 1 && hours <= 168)) {
        return undefined;
      }
      return {
        action,
        mode,
        threadMode,
        threadId: second,
        scope: "read",
        ...(hours === undefined ? {} : { hours }),
      };
    }
    case "certificate": {
      if (rest.length !== 0 || !only("enable", "disable", "status", "acknowledge-transparency")) {
        return undefined;
      }
      const modes = (["enable", "disable", "status"] as const).filter(
        (mode) => flags[mode] === true,
      );
      if (modes.length > 1) return undefined;
      if (
        ["enable", "disable", "status", "acknowledge-transparency"].some((f) => !isSwitch(flags[f]))
      ) {
        return undefined;
      }
      const mode = modes[0] ?? "status";
      const acknowledgeTransparency = flags["acknowledge-transparency"] === true;
      // The acknowledgement means something only with --enable.
      if (acknowledgeTransparency && mode !== "enable") return undefined;
      return { action, mode, acknowledgeTransparency };
    }
    default:
      return undefined;
  }
}

function isRing(value: string | undefined): value is AppReleaseRing {
  return value === "stable" || value === "preview" || value === "candidate";
}

/** A switch is given bare or not at all; a value after it is a usage error. */
function isSwitch(flag: string | boolean | undefined): boolean {
  return flag === undefined || flag === true;
}

export interface RunHubCliCommandInput {
  readonly command: HubCliCommand;
  /** Where `webhook secret` reads the secret: one line, never from the command line. */
  readonly stdin?: NodeJS.ReadableStream;
  readonly session: OpenedLocalControlSession;
  readonly stdout: { readonly write: (chunk: string) => unknown };
  readonly stderr: { readonly write: (chunk: string) => unknown };
  /** Reads an offer's file; absent, the file system. */
  readonly readFile?: (path: string) => Promise<string>;
}

type Input = RunHubCliCommandInput;

export async function runHubCliCommand(input: Input): Promise<number> {
  const { command } = input;
  switch (command.action) {
    case "leave":
      return await runLeave(input);
    case "setup":
      if (command.mode === "status") return await printSetupStatus(input);
      if (!(await hostTakesDirectSetups(input))) return 1;
      if (command.mode === "withdraw") return await runOfferWithdraw(input, command.offerId);
      if (command.mode === "offer") return await runOffer(input, command.offer, command.computerId);
      return await runProvision(input, command.mode === "on");
    case "apply":
      if (!(await hostTakesDirectSetups(input))) return 1;
      return await runApply(input, command.offerId, command.projectId);
    case "dismiss":
      if (!(await hostTakesDirectSetups(input))) return 1;
      return await runDismiss(input, command.offerId);
    case "certificate":
      return await runCertificate(input, command.mode, command.acknowledgeTransparency);
    case "public":
      return await runPublic(input, command);
    case "webhook": {
      if (command.mode !== "secret") return await runWebhook(input, command);
      const secret = await readOneLine(input.stdin);
      if (secret === undefined || secret.trim() === "") {
        input.stderr.write("No secret arrived on standard input.\n");
        return 1;
      }
      return await runWebhookSecret(input, command.endpointId, secret.trim());
    }
    case "visitor":
      return await runVisitor(input, command);
    case "relay":
      return await runRelay(input, command);
  }
}

async function runRelay(
  input: Input,
  command: Extract<HubCliCommand, { action: "relay" }>,
): Promise<number> {
  if (command.mode === "on" || command.mode === "off") {
    const response = await post(input, "/api/desktop/hub/relay", {
      enabled: command.mode === "on",
    });
    if (!isOk(response, "changed")) return refusal(input, response, "Octant refused that.");
    input.stdout.write(
      command.mode === "on"
        ? "Device relay is on. Only listed devices can use it.\n"
        : "Device relay is off. All open relays ended.\n",
    );
    return 0;
  }
  if (command.mode === "list") {
    const response = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
    const devices = field(field(response.body, "relay"), "devices");
    if (response.status !== 200 || !Array.isArray(devices)) {
      input.stderr.write(`${failureMessage(response, "Octant could not read the devices.")}\n`);
      return 1;
    }
    input.stdout.write(
      devices.length === 0
        ? "This computer has no paired device.\n"
        : `${devices
            .map(
              (device: unknown) =>
                `${String(field(device, "deviceId"))}  ${field(device, "allowed") === true ? "relay allowed" : "private network only"}`,
            )
            .join("\n")}\n`,
    );
    return 0;
  }
  if (!("deviceId" in command)) return 1;
  const response = await post(input, "/api/desktop/hub/relay/devices", {
    deviceId: command.deviceId,
    allowed: command.mode === "allow",
  });
  if (!isOk(response, "changed")) return refusal(input, response, "Octant refused that.");
  input.stdout.write(
    command.mode === "allow"
      ? "That device can reach this computer when the relay is available.\n"
      : "That device reaches this computer only on the private network now.\n",
  );
  return 0;
}

const CERTIFICATE_TRANSPARENCY_NOTE =
  "Tailscale gets this certificate from a public authority, so this computer's tailnet name will appear in public certificate-transparency logs. Run again with --acknowledge-transparency to turn it on.";

async function runCertificate(
  input: Input,
  mode: "status" | "disable" | "enable",
  acknowledgeTransparency: boolean,
): Promise<number> {
  const path = "/api/desktop/hub/certificate";
  if (mode === "enable") {
    if (!acknowledgeTransparency) {
      input.stderr.write(`${CERTIFICATE_TRANSPARENCY_NOTE}\n`);
      return 1;
    }
    const enabled = await post(input, path, {
      action: "enable",
      acknowledgedCertificateTransparency: true,
    });
    if (!isOk(enabled, "enabled"))
      return refusal(input, enabled, "Octant refused to turn the certificate on.");
    // Turning it on only records the choice; asking for the certificate now
    // shows the person at once whether this computer can get one.
    const renewed = await post(input, path, { action: "renew" });
    if (renewed.status !== 200) {
      return refusal(input, renewed, "Octant could not get the certificate.");
    }
    input.stdout.write("Tailscale certificate on.\n");
    return 0;
  }
  if (mode === "disable") {
    const disabled = await post(input, path, { action: "disable" });
    if (!isOk(disabled, "disabled")) {
      return refusal(input, disabled, "Octant refused to turn the certificate off.");
    }
    input.stdout.write("Tailscale certificate off.\n");
    return 0;
  }
  const response = await input.session.send({ path, method: "GET" });
  if (response.status !== 200 || typeof field(response.body, "enabled") !== "boolean") {
    input.stderr.write(`${failureMessage(response, "Octant refused to read the certificate.")}\n`);
    return 1;
  }
  const domain = field(response.body, "domain");
  const renewal = field(response.body, "renewal");
  input.stdout.write(
    `Tailscale certificate ${field(response.body, "enabled") === true ? "on" : "off"}\n`,
  );
  if (typeof domain === "string") input.stdout.write(`  name ${domain}\n`);
  if (typeof renewal === "string") input.stdout.write(`  ${renewal}\n`);
  return 0;
}

async function runPublic(
  input: Input,
  command: Extract<HubCliCommand, { action: "public" }>,
): Promise<number> {
  if (command.mode === "status") return await printPublicStatus(input);
  if (command.mode === "fronts") {
    const response = await post(input, "/api/desktop/hub/public/fronts", {
      addresses: command.addresses,
    });
    if (!isOk(response, "changed")) {
      return refusal(
        input,
        response,
        "Octant refused those fronts. Each must be a Tailscale address of your own proxy, and Funnel must be off.",
      );
    }
    input.stdout.write(
      command.addresses.length === 0
        ? "No front on another machine is listed; the entrance listens on this computer only.\n"
        : "Only these addresses reach the entrance now. Point your proxy at this computer's tailnet name, which its certificate covers:\n",
    );
    return await printPublicStatus(input);
  }
  if (command.mode === "address") {
    const response = await post(
      input,
      "/api/desktop/hub/public/address",
      command.url === undefined ? {} : { url: command.url },
    );
    if (!isOk(response, "changed")) {
      return refusal(input, response, "Octant refused that public address.");
    }
    const origin = field(response.body, "ownFrontOrigin");
    input.stdout.write(
      typeof origin === "string"
        ? `Paired devices that may use the relay will look for this computer at ${origin}.\n`
        : "This computer no longer names a public address of its own front.\n",
    );
    return 0;
  }
  if (command.mode === "off") {
    const funnel = await post(input, "/api/desktop/hub/public/funnel", { enabled: false });
    if (!isOk(funnel, "changed")) {
      return await funnelOffRefusal(input, funnel, "Octant could not turn Funnel off.");
    }
    const entrance = await post(input, "/api/desktop/hub/public", { enabled: false });
    if (!isOk(entrance, "changed")) {
      return await funnelOffRefusal(
        input,
        entrance,
        "Octant refused to close the public entrance.",
      );
    }
    input.stdout.write("The public entrance is closed, and Funnel is off.\n");
    return 0;
  }
  const entrance = await post(input, "/api/desktop/hub/public", { enabled: true });
  if (!isOk(entrance, "changed")) {
    return refusal(input, entrance, "Octant refused to open the public entrance.");
  }
  if (command.front === "own") {
    input.stdout.write(
      "The public entrance is open on this computer only. Point your own tunnel or proxy at it:\n",
    );
    return await printPublicStatus(input);
  }
  const port = command.port;
  const funnel = await post(input, "/api/desktop/hub/public/funnel", { enabled: true, port });
  if (!isOk(funnel, "changed")) {
    return refusal(input, funnel, "Octant could not turn Funnel on.");
  }
  input.stdout.write(
    `The public entrance is open, and Tailscale Funnel carries it on port ${port} of this computer's tailnet name. Visitor links, webhooks and the device relay each stay off until you turn them on.\n`,
  );
  return 0;
}

async function runWebhookSecret(input: Input, endpointId: string, secret: string): Promise<number> {
  const response = await post(input, "/api/desktop/hub/webhooks/secret", { endpointId, secret });
  if (!isOk(response, "set")) {
    return refusal(input, response, "Octant refused that secret.");
  }
  input.stdout.write(
    field(response.body, "published") === true
      ? "The endpoint checks its deliveries with this secret now.\n"
      : "The secret is kept. The public entrance does not take deliveries for this endpoint yet; Octant tries again shortly.\n",
  );
  return 0;
}

async function runWebhook(
  input: Input,
  command: Exclude<Extract<HubCliCommand, { action: "webhook" }>, { mode: "secret" }>,
): Promise<number> {
  if (command.mode === "list") {
    const response = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
    const endpoints = field(field(field(response.body, "webhooks"), "spoke"), "endpoints");
    if (response.status !== 200 || !Array.isArray(endpoints)) {
      input.stderr.write(`${failureMessage(response, "Octant could not read the webhooks.")}\n`);
      return 1;
    }
    input.stdout.write(
      endpoints.length === 0
        ? "This computer has no webhook endpoints.\n"
        : endpoints
            .map(
              (endpoint: unknown) =>
                `${String(field(endpoint, "label"))}  ${String(field(endpoint, "scheme"))}  ${String(field(endpoint, "path"))}  ${String(field(endpoint, "deliveries"))} deliveries`,
            )
            .join("\n") + "\n",
    );
    return 0;
  }
  if (command.mode === "remove") {
    const response = await post(input, "/api/desktop/hub/webhooks/remove", {
      endpointId: command.endpointId,
    });
    if (!isOk(response, "removed")) {
      return refusal(input, response, "Octant refused to remove that endpoint.");
    }
    input.stdout.write("The endpoint is removed; its URL answers nothing now.\n");
    return 0;
  }
  if (command.mode === "create" && command.signature !== undefined) {
    const header = command.signature.header;
    if (publicEntranceDropsHeader(header)) {
      input.stderr.write(`${signatureHeaderDroppedMessage(header)}\n`);
      return 1;
    }
  }
  const response =
    command.mode === "create"
      ? await post(input, "/api/desktop/hub/webhooks/create", {
          scheme: command.scheme,
          label: command.label,
          ...(command.signature === undefined ? {} : { signature: command.signature }),
        })
      : await post(input, "/api/desktop/hub/webhooks/rotate", { endpointId: command.endpointId });
  if (isOk(response, "awaiting-secret")) {
    const endpointId = String(field(response.body, "endpointId"));
    input.stdout.write(
      [
        `Path on your public address  ${String(field(response.body, "path"))}`,
        "Add the full URL as an endpoint in Stripe, then copy the signing secret Stripe shows and run:",
        `  octant public webhook secret ${endpointId}`,
        "It reads the secret from standard input. The endpoint takes no delivery until then.",
      ].join("\n") + "\n",
    );
    return 0;
  }
  if (!isOk(response, "created")) {
    return refusal(input, response, "Octant refused to make the endpoint.");
  }
  input.stdout.write(
    [
      `Path on your public address  ${String(field(response.body, "path"))}`,
      `Secret  ${String(field(response.body, "secret"))}`,
      "Give the sender the full URL and this secret now. Octant does not show the secret again.",
      ...(command.mode === "create" && command.scheme === "hmac-sha256"
        ? [
            "If the sender makes its own secret instead, run this and paste it on standard input:",
            `  octant public webhook secret ${String(field(response.body, "endpointId"))}`,
          ]
        : []),
      ...(field(response.body, "published") === true
        ? []
        : [
            "The public entrance does not answer for this endpoint yet; Octant tries again shortly.",
          ]),
    ].join("\n") + "\n",
  );
  return 0;
}

async function runVisitor(
  input: Input,
  command: Extract<HubCliCommand, { action: "visitor" }>,
): Promise<number> {
  switch (command.mode) {
    case "on":
    case "off": {
      const response = await post(input, "/api/desktop/hub/visitors", {
        enabled: command.mode === "on",
      });
      if (!isOk(response, "changed")) return refusal(input, response, "Octant refused that.");
      input.stdout.write(
        command.mode === "on"
          ? "Visitor links are on for this public entrance.\n"
          : "Visitor links are off; every visitor route answers nothing.\n",
      );
      return 0;
    }
    case "list": {
      const response = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
      const spoke = field(field(response.body, "visitors"), "spoke");
      const links = field(spoke, "links");
      if (response.status !== 200 || !Array.isArray(links)) {
        input.stderr.write(`${failureMessage(response, "Octant could not read the links.")}\n`);
        return 1;
      }
      const lines = links.map(
        (link: unknown) =>
          `${String(field(link, "linkId"))}  ${String(field(link, "mode"))} ${String(field(link, "threadId"))}  ${String(field(link, "scope"))}  until ${new Date(Number(field(link, "expiresAt"))).toISOString()}${field(link, "opened") === true ? "  opened" : ""}`,
      );
      input.stdout.write(
        lines.length === 0
          ? "This computer shares no thread with a visitor.\n"
          : `${lines.join("\n")}\n`,
      );
      return 0;
    }
    case "share": {
      const response = await post(input, "/api/desktop/hub/visitors/share", {
        mode: command.threadMode,
        threadId: command.threadId,
        scope: command.scope,
        ...(command.hours === undefined ? {} : { lifetimeMs: command.hours * 3_600_000 }),
      });
      if (!isOk(response, "shared")) {
        return refusal(input, response, "Octant refused to share that thread.");
      }
      // A whole link when this computer knows its public address, else the path alone.
      const url = String(field(response.body, "url"));
      input.stdout.write(
        [
          url.startsWith("https://")
            ? `Link  ${url}`
            : `Path  ${url}\nPut your public address in front of this path.`,
          "The part after # is the link's secret. Octant does not show it again; send the whole link to your visitor now.",
          ...(field(response.body, "published") === true
            ? []
            : [
                "The public entrance does not answer for this link yet; Octant tries again shortly.",
              ]),
        ].join("\n") + "\n",
      );
      return 0;
    }
    case "stop": {
      const response = await post(input, "/api/desktop/hub/visitors/stop", { linkId: command.id });
      if (!isOk(response, "stopped")) return refusal(input, response, "Octant refused that.");
      input.stdout.write("The link is stopped; its next request is refused.\n");
      return 0;
    }
  }
}

async function printPublicStatus(input: Input): Promise<number> {
  const response = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  const entrance = field(response.body, "publicEntrance");
  if (response.status !== 200 || entrance === undefined) {
    input.stderr.write(
      `${failureMessage(response, "Octant could not read the public entrance.")}\n`,
    );
    return 1;
  }
  const address = field(entrance, "address");
  const funnel = field(entrance, "funnel");
  input.stdout.write(
    [
      `Public entrance ${field(entrance, "enabled") === true ? "on" : "off"}${
        field(entrance, "listening") === true ? ", listening" : ""
      }${field(entrance, "paused") === true ? " (remote access is paused)" : ""}`,
      ...(typeof address === "string" ? [`  Address on this computer  ${address}`] : []),
      ...frontLines(field(entrance, "fronts")),
      `  Funnel  ${
        field(funnel, "enabled") === true ? `on, port ${String(field(funnel, "port"))}` : "off"
      }`,
      ...(typeof field(entrance, "ownFrontOrigin") === "string"
        ? [`  Your front's public address  ${String(field(entrance, "ownFrontOrigin"))}`]
        : []),
    ].join("\n") + "\n",
  );
  return 0;
}

/** The listed front addresses on another machine, when there are any. */
function frontLines(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value) || value.length === 0) return [];
  return [`  Fronts on another machine  ${value.map(String).join(", ")}`];
}

const UPDATE_OCTANT_FIRST =
  "Octant on this computer runs an older version. Update and restart it, then try again.";

/**
 * Whether the running host takes setups for directly linked computers in this
 * version's shape. An older one reads the same requests as choices for a whole
 * group of computers, so nothing is sent to it.
 */
async function hostTakesDirectSetups(input: Input): Promise<boolean> {
  const reply = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  if (reply.status !== 200) {
    refusal(input, reply, "Octant could not read setup offers.");
    return false;
  }
  if (typeof field(field(field(reply.body, "provision"), "sent"), "enabled") === "boolean") {
    return true;
  }
  input.stderr.write(`${UPDATE_OCTANT_FIRST} Nothing was changed.\n`);
  return false;
}

/**
 * Says that this computer is in no group, once that is so. The words
 * `not-a-spoke` are what an older computer looks for.
 */
async function runLeave(input: Input): Promise<number> {
  const reply = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  if (reply.status !== 200) {
    return refusal(input, reply, "Octant could not tell whether this computer is in a group.");
  }
  if (field(reply.body, "groupUnfinished") === true) {
    input.stderr.write(
      "Octant could not finish ending the old group of computers on this one. Restart Octant here, then try again.\n",
    );
    return 1;
  }
  // Only a host from before groups ended describes its own part in one.
  const membership = field(field(reply.body, "spoke"), "membership");
  if (
    (membership !== undefined && membership !== "none") ||
    field(field(reply.body, "hub"), "enabled") === true
  ) {
    input.stderr.write(`${UPDATE_OCTANT_FIRST} That ends the group on this computer.\n`);
    return 1;
  }
  input.stderr.write("This computer is not in a group of computers. (not-a-spoke)\n");
  return 0;
}

async function printSetupStatus(input: Input): Promise<number> {
  const reply = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  if (reply.status !== 200) return refusal(input, reply, "Octant could not read setup offers.");
  const provision = field(reply.body, "provision");
  const sent = field(provision, "sent");
  const enabled = field(sent, "enabled");
  const proposals = field(field(provision, "received"), "proposals");
  if (typeof enabled !== "boolean" || !Array.isArray(proposals)) {
    input.stderr.write(`${UPDATE_OCTANT_FIRST}\n`);
    return 1;
  }
  input.stdout.write(`Send setup offers ${enabled ? "on" : "off"}\n`);
  for (const target of list(field(provision, "targets"))) {
    const id = field(target, "memberId");
    const name = field(target, "name");
    if (typeof id === "string" && typeof name === "string")
      input.stdout.write(`  ${id}  ${name}\n`);
  }
  for (const offer of list(field(sent, "offers"))) {
    const [delivery] = list(field(offer, "deliveries"));
    input.stdout.write(
      `Sent  ${text(offer, "offerId")}  ${text(offer, "kind")}  ${text(delivery, "memberId")}  ${text(delivery, "result", "pending")}\n`,
    );
  }
  for (const proposal of proposals) {
    input.stdout.write(
      `From ${text(proposal, "from")}  ${text(proposal, "offerId")}  ${text(field(proposal, "offer"), "kind")}  until ${text(proposal, "expiresAt")}\n`,
    );
  }
  return 0;
}

async function runProvision(input: Input, enabled: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision", { enabled, direct: true });
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change offers.");
  }
  input.stdout.write(
    enabled
      ? "Setup offers are on. Choose a computer with `octant setup status`.\n"
      : "Setup offers are off. This computer has removed its offers and mirrors.\n",
  );
  return 0;
}

/** The offer's fields as the server's schema wants them; the server refuses anything it does not define. */
async function offerBody(
  input: Input,
  offer: OfferSource,
): Promise<{ readonly offer: unknown; readonly mirrorFeed?: unknown } | undefined> {
  const read = input.readFile ?? ((path: string) => readFile(path, "utf8"));
  try {
    switch (offer.kind) {
      case "update-channel":
        return offer.mirrorFeedFile === undefined
          ? { offer: { kind: offer.kind, channel: offer.channel } }
          : {
              offer: { kind: offer.kind, channel: offer.channel, mirror: true },
              mirrorFeed: JSON.parse(await read(offer.mirrorFeedFile)),
            };
      default: {
        const fields: unknown = JSON.parse(await read(offer.file));
        if (typeof fields !== "object" || fields === null || Array.isArray(fields)) {
          throw new Error("not an object");
        }
        return { offer: { ...fields, kind: offer.kind } };
      }
    }
  } catch {
    input.stderr.write("Octant could not read that offer file as JSON.\n");
    return undefined;
  }
}

async function runOffer(input: Input, source: OfferSource, computerId: string): Promise<number> {
  const body = await offerBody(input, source);
  if (body === undefined) return 1;
  const response = await post(input, "/api/desktop/hub/provision/offers", { ...body, computerId });
  if (!isOk(response, "offered"))
    return refusal(input, response, "Octant refused to make that offer.");
  if (field(response.body, "delivered") !== 1) {
    input.stderr.write(
      "Offer could not be delivered. Check the connection and permissions with `octant setup status`.\n",
    );
    return 1;
  }
  input.stdout.write(`Sent ${String(field(response.body, "offerId"))} to ${computerId}.\n`);
  return 0;
}

async function runOfferWithdraw(input: Input, offerId: string): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision/offers/withdraw", { offerId });
  if (!isOk(response, "withdrawn"))
    return refusal(input, response, "Octant refused to withdraw that offer.");
  input.stdout.write(
    "The offer is withdrawn. Each computer keeps proposals it already received.\n",
  );
  return 0;
}

async function runApply(
  input: Input,
  offerId: string,
  projectId: string | undefined,
): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision/apply", {
    offerId,
    ...(projectId === undefined ? {} : { projectId }),
  });
  if (!isOk(response, "applied"))
    return refusal(input, response, "Octant refused to apply that proposal.");
  input.stdout.write("Applied. Nothing was trusted or switched on, and no key was added.\n");
  return 0;
}

async function runDismiss(input: Input, offerId: string): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision/dismiss", { offerId });
  if (!isOk(response, "dismissed"))
    return refusal(input, response, "Octant refused to dismiss that proposal.");
  input.stdout.write("Dismissed.\n");
  return 0;
}

/** The first line a stream carries, or undefined when it ends without one. */
async function readOneLine(stream: NodeJS.ReadableStream | undefined): Promise<string | undefined> {
  if (stream === undefined) return undefined;
  const lines = createInterface({ input: stream, terminal: false });
  try {
    for await (const line of lines) return line;
    return undefined;
  } finally {
    lines.close();
  }
}

const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "too-many-replaced-secrets":
    "This endpoint still holds two replaced secrets: each takes new deliveries for a day after it was replaced and is kept a day more for deliveries still waiting, and another would drop one early. Run this again two days after the oldest was replaced. Rotating the endpoint instead retires its URL, drops the deliveries it has not run yet, and needs the new URL given to Stripe and the secret Stripe then shows pasted with `octant public webhook secret`.",
  "listener-not-running":
    "The remote listener is not running. Turn it on first with `octant listener enable`.",
  "acknowledgement-required": "Read the certificate-transparency note and acknowledge it first.",
  "not-a-tailnet-name": "The remote listener is not served at a Tailscale name (*.ts.net).",
  "turned-off": "The Tailscale certificate is off.",
  "daemon-not-reachable":
    "Octant could not reach Tailscale. Check that it is installed and signed in.",
  "https-not-enabled":
    "HTTPS certificates are not turned on for this tailnet in the Tailscale admin console.",
  "name-not-served": "Tailscale does not serve a certificate for this computer's name.",
  "invalid-certificate":
    "The certificate Tailscale sent did not check out (bad key, expired, wrong name, or unreadable), so nothing was installed.",
  "could-not-apply":
    "The remote listener could not restart with that certificate, so it was dropped and the listener is using its own again.",
  "could-not-remove":
    "The remote listener could not restart without the Tailscale certificate, so it is still on. Try turning it off again.",
  "unknown-member":
    "This computer has no direct link with that id. List them with `octant setup status`.",
  "not-in-a-hub": "Check this computer's identity and any previous public entrance settings.",
  "entrance-off": "The public entrance is off. Turn it on with `octant public on`.",
  "remote-access-paused": "Remote access is paused. Resume it first.",
  "port-shadows-private-listener":
    "The private listener serves on that port, and Funnel would hide it. Use 443 or 10000.",
  "funnel-not-allowed":
    "Tailscale refused Funnel. Turn on HTTPS and MagicDNS, and add the funnel node attribute in your tailnet policy.",
  "funnel-off-failed":
    "Tailscale did not turn Funnel off. Run `tailscale funnel --https=<port> off` yourself, with the port `octant public status` shows.",
  "listener-failed": "The public entrance could not open a port on this computer.",
  "no-front-in-address-family":
    "None of those fronts can reach the entrance: it listens on this computer's IPv4 Tailscale address when it has one, otherwise its IPv6 one. List a front of the same kind.",
  "public-not-granted": "Check the public entrance and this computer's permission to use it.",
  "unknown-endpoint": "This computer has no endpoint with that id.",
  "unknown-thread": "This computer has no live thread with that id in that mode.",
  "provision-service-off": "Turn on setup offers with `octant setup on`.",
  "needs-person":
    "That proposal needs you: a routine is applied with --project <project-id>, and a routine or an endpoint row never applies on its own.",
  "unknown-offer": "This computer holds no such proposal or offer (it may have lapsed).",
  "mirror-untrusted":
    "The mirrored update feed did not carry a signature this build trusts, so nothing changed.",
  "mirror-unreachable":
    "The computer that sent this could not be asked for the mirrored update feed.",
  "mirror-unverifiable": "This build holds no release key to check a mirrored update feed with.",
  "kind-unsupported": "This computer cannot apply that kind of offer.",
  "channel-not-allowed": "This computer does not follow that release channel on an offer.",
  "apply-failed": "The service that applies it refused, so the proposal stays.",
  "invalid-address": "That is not an address Octant can use.",
};

/**
 * A refusal that may be Tailscale keeping Funnel on. Funnel can be on 443 or
 * 10000, so the command to turn it off by hand names the port status shows.
 */
async function funnelOffRefusal(
  input: Input,
  response: LocalControlResponse,
  fallback: string,
): Promise<number> {
  if (field(response.body, "kind") !== "funnel-off-failed") {
    return refusal(input, response, fallback);
  }
  const status = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  const port = field(field(field(status.body, "publicEntrance"), "funnel"), "port");
  if (status.status !== 200 || !PUBLIC_FUNNEL_PORTS.some((known) => known === port)) {
    return refusal(input, response, fallback);
  }
  input.stderr.write(
    `Tailscale did not turn Funnel off. Run \`tailscale funnel --https=${port} off\` yourself. (funnel-off-failed)\n`,
  );
  return 1;
}

function refusal(input: Input, response: LocalControlResponse, fallback: string): number {
  const kind = field(response.body, "kind");
  if (field(response.body, "status") === "refused" && typeof kind === "string") {
    input.stderr.write(`${REFUSAL_COPY[kind] ?? "Octant refused."} (${kind})\n`);
  } else {
    input.stderr.write(`${failureMessage(response, fallback)}\n`);
  }
  return 1;
}

function isOk(response: LocalControlResponse, status: string): boolean {
  return response.status === 200 && field(response.body, "status") === status;
}

function post(input: Input, path: string, body?: unknown): Promise<LocalControlResponse> {
  const request: LocalControlRequest =
    body === undefined ? { path, method: "POST" } : { path, method: "POST", body };
  return input.session.send(request);
}

function list(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}

/** One text field of an answer, or the fallback when it carries none. */
function text(value: unknown, key: string, fallback = ""): string {
  const found = field(value, key);
  return typeof found === "string" ? found : fallback;
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}
