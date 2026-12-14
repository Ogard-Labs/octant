import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import {
  HUB_AUTO_APPLY_KINDS,
  HUB_GRANT_ITEMS,
  PEER_READ_THREADS_DEPTHS,
  PUBLIC_FUNNEL_PORTS,
  publicEntranceDropsHeader,
  signatureHeaderDroppedMessage,
  type AppReleaseRing,
  type HubAutoApplyKind,
  type HubGrantItem,
  type PeerReadThreadsDepth,
} from "@octant/contracts";
import { publicFrontOrigin } from "@octant/domain";
import { diskEncryptionWarning, type DiskEncryption } from "./diskEncryption";
import {
  failureMessage,
  type LocalControlRequest,
  type LocalControlResponse,
  type OpenedLocalControlSession,
} from "./localControl";
import type { HubBootService, HubBootServicePlan, ServiceCommandRunner } from "./serviceManager";
import { renderTerminalQr } from "./terminalQr";

export type HubCliCommand =
  | { readonly action: "setup"; readonly mode: "status" | "on" | "off" }
  | {
      readonly action: "setup";
      readonly mode: "offer";
      readonly computerId: string;
      readonly offer: OfferSource;
    }
  | { readonly action: "setup"; readonly mode: "withdraw"; readonly offerId: string }
  | { readonly action: "status" }
  | { readonly action: "enable"; readonly installService: boolean }
  | { readonly action: "disable"; readonly removeService: boolean }
  | { readonly action: "join-code"; readonly owner: boolean }
  | {
      readonly action: "join";
      readonly code: string;
      /** Absent: keep the default grant, or ask when a person is at the terminal. */
      readonly items?: ReadonlyArray<HubGrantItem>;
    }
  | { readonly action: "grant"; readonly items?: ReadonlyArray<HubGrantItem> }
  /** Shows or sets which Projects other hub members may read threads from on this host. */
  | {
      readonly action: "read-threads";
      readonly member?: string;
      readonly projects: ReadonlyArray<string>;
      readonly depth?: PeerReadThreadsDepth;
      readonly clear: boolean;
    }
  | { readonly action: "leave" }
  | { readonly action: "remove"; readonly member: string }
  /** Shows the standby order, or sets it to the members given, or clears it. */
  | { readonly action: "standby"; readonly members: ReadonlyArray<string>; readonly clear: boolean }
  | { readonly action: "promote"; readonly confirm: boolean }
  /** On a spoke: accept the named standby that was promoted to hub. */
  | { readonly action: "accept-hub"; readonly member: string }
  /** On the hub: turns the wake service on or off. It is off until a person turns it on. */
  | { readonly action: "wake"; readonly enabled: boolean }
  /** On the hub: turns the push sender on or off. It is off until a person turns it on. */
  | { readonly action: "push"; readonly enabled: boolean }
  /** On the hub: turns offers on or off. They are off until a person turns them on. */
  | { readonly action: "provision"; readonly enabled: boolean }
  /** On the hub: offers every spoke one piece of configuration, which each holds as a proposal. */
  | { readonly action: "offer"; readonly offer: OfferSource }
  | { readonly action: "offer-withdraw"; readonly offerId: string }
  /** On a spoke: applies or dismisses a proposal, and sets which kinds apply on arrival. */
  | { readonly action: "apply"; readonly offerId: string; readonly projectId?: string }
  | { readonly action: "dismiss"; readonly offerId: string }
  | { readonly action: "auto-apply"; readonly kind: HubAutoApplyKind; readonly enabled: boolean }
  | { readonly action: "stand-in"; readonly step: "join-code" }
  | { readonly action: "stand-in"; readonly step: "remove"; readonly member: string }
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
  /** As a standby, serve the entrance while standing in for the hub, or stop. */
  | { readonly action: "public"; readonly mode: "standby"; readonly serve: boolean }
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
   * The public address the person's own front answers on, so the hub can tell
   * paired devices where its relay is; `clear` forgets it.
   */
  | { readonly action: "public"; readonly mode: "address"; readonly url?: string }
  /**
   * This spoke's webhook endpoints; a new or rotated endpoint's secret is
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
  /** The hub's visitor-link switch, and this spoke's read-only links. */
  | { readonly action: "visitor"; readonly mode: "on" | "off" | "list" }
  | {
      readonly action: "visitor";
      readonly mode: "share";
      readonly threadMode: "code" | "chat" | "work";
      readonly threadId: string;
      readonly scope: "read";
      readonly hours?: number;
    }
  | { readonly action: "visitor"; readonly mode: "stop"; readonly id: string }
  /** The hub's device relay switch, and which of this host's paired devices may come through it. */
  | { readonly action: "relay"; readonly mode: "on" | "off" | "list" }
  | { readonly action: "relay"; readonly mode: "allow" | "forget"; readonly deviceId: string }
  | {
      readonly action: "certificate";
      readonly mode: "status" | "disable" | "enable";
      /** Turning the certificate on needs the person to have read the transparency note. */
      readonly acknowledgeTransparency: boolean;
    };

/**
 * What `octant hub offer` is given: an update channel (with, if wanted, the file
 * holding the signed feed document to mirror), a catalog plugin by reference, or
 * a JSON file of the profile, endpoint row, or routine fields.
 */
export type OfferSource =
  | {
      readonly kind: "update-channel";
      readonly channel: AppReleaseRing;
      readonly mirrorFeedFile?: string;
    }
  | {
      readonly kind: "plugin";
      readonly catalogId: string;
      readonly entryId: string;
      readonly digest: string;
    }
  | { readonly kind: "agent-profile" | "model-endpoint" | "routine"; readonly file: string };

/** What the hub role asks of the hub itself, as opposed to a computer that joins one. */
const HUB_SIDE_ACTIONS: ReadonlySet<HubCliCommand["action"]> = new Set([
  "enable",
  "disable",
  "join-code",
  "remove",
  "certificate",
  "standby",
  "promote",
  "accept-hub",
  "stand-in",
  "wake",
  "push",
  "provision",
  "offer",
  "offer-withdraw",
]);

const JOIN_APPROVAL_WINDOW_MS = 5 * 60_000;

/** A standalone entrance uses the owner's front unless Funnel was requested. */
export function resolvePublicCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [mode] = positional;
  if (mode === "visitor" || mode === "webhook" || mode === "relay") {
    return resolveHubCliCommand(positional, flags);
  }
  if (mode === "standby") return undefined;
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
  if (mode === "apply" || mode === "dismiss") return resolveHubCliCommand(positional, flags);
  if (mode === "on" || mode === "off" || mode === "status")
    return positional.length === 1 && Object.keys(flags).length === 0
      ? { action: "setup", mode }
      : undefined;
  if (!id?.trim()) return;
  if (mode === "withdraw" && rest.length === 0 && Object.keys(flags).length === 0)
    return { action: "setup", mode, offerId: id };
  if (mode !== "offer") return;
  const parsed = resolveHubCliCommand(["offer", ...rest], flags);
  if (parsed?.action === "offer")
    return { action: "setup", mode, computerId: id, offer: parsed.offer };
}

export function resolveHubCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): HubCliCommand | undefined {
  const [action, ...rest] = positional;
  const only = (...allowed: readonly string[]) =>
    Object.keys(flags).every((flag) => allowed.includes(flag));
  switch (action) {
    case "status":
    case "leave":
      if (rest.length !== 0 || !only()) return undefined;
      return { action };
    case "enable":
      if (rest.length !== 0 || !only("install-service") || !isSwitch(flags["install-service"])) {
        return undefined;
      }
      return { action, installService: flags["install-service"] === true };
    case "disable":
      if (rest.length !== 0 || !only("remove-service") || !isSwitch(flags["remove-service"])) {
        return undefined;
      }
      return { action, removeService: flags["remove-service"] === true };
    case "join-code":
      if (rest.length !== 0 || !only("owner") || !isSwitch(flags.owner)) return undefined;
      return { action, owner: flags.owner === true };
    case "join": {
      const [code] = rest;
      if (code === undefined || rest.length !== 1 || !only("items")) return undefined;
      const items = itemsFromFlag(flags.items);
      if (items === "invalid") return undefined;
      return { action, code, ...(items === undefined ? {} : { items }) };
    }
    case "grant": {
      if (rest.length !== 0 || !only("items")) return undefined;
      const items = itemsFromFlag(flags.items);
      if (items === "invalid") return undefined;
      return { action, ...(items === undefined ? {} : { items }) };
    }
    case "read-threads": {
      if (!only("member", "depth", "clear") || !isSwitch(flags.clear)) return undefined;
      const member = flags.member;
      if (member !== undefined && (typeof member !== "string" || member.trim() === "")) {
        return undefined;
      }
      const clear = flags.clear === true;
      const rawDepth = flags.depth;
      if (rawDepth !== undefined && typeof rawDepth !== "string") return undefined;
      const depth =
        rawDepth === undefined
          ? undefined
          : PEER_READ_THREADS_DEPTHS.find((candidate) => candidate === rawDepth);
      if (rawDepth !== undefined && depth === undefined) return undefined;
      if (clear && (rest.length !== 0 || depth !== undefined)) return undefined;
      if (depth !== undefined && rest.length === 0) return undefined;
      return {
        action,
        projects: rest,
        clear,
        ...(member === undefined ? {} : { member }),
        ...(depth === undefined ? {} : { depth }),
      };
    }
    case "remove": {
      const [member] = rest;
      if (member === undefined || rest.length !== 1 || !only()) return undefined;
      return { action, member };
    }
    case "standby": {
      if (!only("clear") || !isSwitch(flags.clear)) return undefined;
      const clear = flags.clear === true;
      // Clearing names no one; naming someone is not clearing.
      if (clear && rest.length !== 0) return undefined;
      return { action, members: rest, clear };
    }
    case "promote":
      if (rest.length !== 0 || !only("confirm") || !isSwitch(flags.confirm)) return undefined;
      return { action, confirm: flags.confirm === true };
    case "accept-hub": {
      const [member] = rest;
      if (member === undefined || rest.length !== 1 || !only()) return undefined;
      return { action, member };
    }
    case "wake":
    case "push": {
      const [setting] = rest;
      if (rest.length !== 1 || !only() || (setting !== "on" && setting !== "off")) return undefined;
      return { action, enabled: setting === "on" };
    }
    case "provision": {
      const [setting] = rest;
      if (rest.length !== 1 || !only() || (setting !== "on" && setting !== "off")) return undefined;
      return { action, enabled: setting === "on" };
    }
    case "offer": {
      const [kind, first, second, third] = rest;
      if (kind === "update-channel") {
        if (rest.length !== 2 || !only("mirror") || !isRing(first)) return undefined;
        const mirror = flags.mirror;
        if (mirror !== undefined && typeof mirror !== "string") return undefined;
        return {
          action,
          offer: {
            kind,
            channel: first,
            ...(mirror === undefined ? {} : { mirrorFeedFile: mirror }),
          },
        };
      }
      if (kind === "plugin") {
        if (rest.length !== 4 || !only() || second === undefined || third === undefined) {
          return undefined;
        }
        if (first === undefined) return undefined;
        return { action, offer: { kind, catalogId: first, entryId: second, digest: third } };
      }
      if (kind === "agent-profile" || kind === "model-endpoint" || kind === "routine") {
        if (rest.length !== 2 || !only() || first === undefined) return undefined;
        return { action, offer: { kind, file: first } };
      }
      return undefined;
    }
    case "offer-withdraw": {
      const [offerId] = rest;
      if (offerId === undefined || rest.length !== 1 || !only()) return undefined;
      return { action, offerId };
    }
    case "apply": {
      const [offerId] = rest;
      if (offerId === undefined || rest.length !== 1 || !only("project")) return undefined;
      const project = flags.project;
      if (project !== undefined && typeof project !== "string") return undefined;
      return { action, offerId, ...(project === undefined ? {} : { projectId: project }) };
    }
    case "dismiss": {
      const [offerId] = rest;
      if (offerId === undefined || rest.length !== 1 || !only()) return undefined;
      return { action, offerId };
    }
    case "auto-apply": {
      const [kind, setting] = rest;
      const known = HUB_AUTO_APPLY_KINDS.find((candidate) => candidate === kind);
      if (known === undefined || rest.length !== 2 || !only()) return undefined;
      if (setting !== "on" && setting !== "off") return undefined;
      return { action, kind: known, enabled: setting === "on" };
    }
    case "stand-in": {
      const [step, member] = rest;
      if (!only()) return undefined;
      if (step === "join-code" && rest.length === 1) return { action, step };
      if (step === "remove" && member !== undefined && rest.length === 2) {
        return { action, step, member };
      }
      return undefined;
    }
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
      if (mode === "standby") {
        return rest.length === 2 && only() && (choice === "on" || choice === "off")
          ? { action, mode, serve: choice === "on" }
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
      if ((first !== "code" && first !== "chat" && first !== "work") || second === undefined) {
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
        threadMode: first,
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

/** `--items roster,status`, or `--items none`; absent means the flag was not given. */
function itemsFromFlag(
  flag: string | boolean | undefined,
): ReadonlyArray<HubGrantItem> | undefined | "invalid" {
  if (flag === undefined) return undefined;
  if (typeof flag !== "string") return "invalid";
  return parseGrantItems(flag) ?? "invalid";
}

function parseGrantItems(text: string): ReadonlyArray<HubGrantItem> | undefined {
  const names = text
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  if (names.length === 1 && names[0] === "none") return [];
  const items: HubGrantItem[] = [];
  for (const name of names) {
    const item = HUB_GRANT_ITEMS.find((candidate) => candidate === name);
    if (item === undefined) return undefined;
    if (!items.includes(item)) items.push(item);
  }
  return items.length === 0 ? undefined : items;
}

export interface RunHubCliCommandInput {
  readonly command: HubCliCommand;
  /**
   * Where `octant hub join -` reads its code: one line, so a code passed by
   * another program never appears in the computer's process list.
   */
  readonly stdin?: NodeJS.ReadableStream;
  readonly session: OpenedLocalControlSession;
  /** `isTTY` decides whether the QR code sets its own colours. */
  readonly stdout: { readonly write: (chunk: string) => unknown; readonly isTTY?: boolean };
  readonly stderr: { readonly write: (chunk: string) => unknown };
  readonly platform: NodeJS.Platform;
  /** Absent where the hub role has no boot service. */
  readonly bootService?: HubBootService;
  /** The ordinary login service, which the boot service replaces while the hub role is on. */
  readonly loginService: {
    readonly install: () => Promise<void>;
    readonly enable: () => Promise<void>;
  };
  /**
   * Runs the one administrator command. Only an explicit flag reaches it, and
   * it must let the person answer the password prompt.
   */
  readonly administrator: ServiceCommandRunner;
  readonly diskEncryption: () => Promise<DiskEncryption>;
  /** Present only when a person is at the terminal. */
  readonly ask?: (question: string) => Promise<string | undefined>;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /** Reads an offer's file; absent, the file system. */
  readonly readFile?: (path: string) => Promise<string>;
}

type Input = RunHubCliCommandInput;

export async function runHubCliCommand(input: Input): Promise<number> {
  const { command } = input;
  if (HUB_SIDE_ACTIONS.has(command.action) && input.platform === "win32") {
    input.stderr.write("The hub role is not available on Windows yet.\n");
    return 1;
  }
  switch (command.action) {
    case "setup":
      if (command.mode === "status") return await printSetupStatus(input);
      if (command.mode === "withdraw") return await runOfferWithdraw(input, command.offerId);
      if (command.mode === "offer") return await runOffer(input, command.offer, command.computerId);
      return await runProvision(input, command.mode === "on", true);
    case "status":
      return await runStatus(input);
    case "enable":
      return await runEnable(input, command.installService);
    case "disable":
      return await runDisable(input, command.removeService);
    case "join-code":
      return await runJoinCode(input, command.owner);
    case "join": {
      const code = command.code === "-" ? await readOneLine(input.stdin) : command.code;
      if (code === undefined || code.trim() === "") {
        input.stderr.write("No join code arrived on standard input.\n");
        return 1;
      }
      return await runJoin(input, code.trim(), command.items);
    }
    case "grant":
      return await runGrant(input, command.items);
    case "read-threads":
      return await runReadThreads(input, command);
    case "leave":
      return await runLeave(input);
    case "remove":
      return await runRemove(input, command.member);
    case "standby":
      return await runStandby(input, command.members, command.clear);
    case "promote":
      return await runPromote(input, command.confirm);
    case "accept-hub":
      return await runAcceptHub(input, command.member);
    case "wake":
      return await runWake(input, command.enabled);
    case "push":
      return await runPush(input, command.enabled);
    case "provision":
      return await runProvision(input, command.enabled);
    case "offer":
      return await runOffer(input, command.offer);
    case "offer-withdraw":
      return await runOfferWithdraw(input, command.offerId);
    case "apply":
      return await runApply(input, command.offerId, command.projectId);
    case "dismiss":
      return await runDismiss(input, command.offerId);
    case "auto-apply":
      return await runAutoApply(input, command.kind, command.enabled);
    case "stand-in":
      return command.step === "join-code"
        ? await runStandInJoinCode(input)
        : await runStandInRemove(input, command.member);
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

async function runWake(input: Input, enabled: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/wake", { enabled });
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change the wake service.");
  }
  input.stdout.write(
    enabled
      ? "The wake service is on. A spoke takes part only if its person ticked Wake in its hub grant.\n"
      : "The wake service is off, and the hub forgot every time it held.\n",
  );
  return 0;
}

async function runPush(input: Input, enabled: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/push", { enabled });
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change the push sender.");
  }
  input.stdout.write(
    enabled
      ? "The push sender is on. A spoke uses it only if its person ticked Push in its hub grant, and the hub forwards only to the gateway in its own Notifications setting.\n"
      : "The push sender is off, and the hub forgot its counts.\n",
  );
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
  if (command.mode === "standby") {
    const response = await post(input, "/api/desktop/hub/public/standby", {
      enabled: command.serve,
    });
    if (!isOk(response, "changed")) {
      return refusal(input, response, "Octant refused to change what this standby serves.");
    }
    input.stdout.write(
      command.serve
        ? "While this computer stands in for the hub, its public entrance serves webhooks and visitor links. It forwards to the hub the rest of the time.\n"
        : "This computer's public entrance only forwards to the hub, even while it stands in.\n",
    );
    return 0;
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
        ? `Paired devices that choose to reach this hub's computers when away will open its relay at ${origin}.\n`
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
      : "The secret is kept; the hub has not taken it yet, and this computer tries again shortly.\n",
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
        : ["The hub has not taken the endpoint yet; this computer tries again shortly."]),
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
      // A whole link when this computer knows the hub's public address, else the path alone.
      const url = String(field(response.body, "url"));
      input.stdout.write(
        [
          url.startsWith("https://")
            ? `Link  ${url}`
            : `Path  ${url}\nPut your public address in front of this path.`,
          "The part after # is the link's secret. Octant does not show it again; send the whole link to your visitor now.",
          ...(field(response.body, "published") === true
            ? []
            : ["The hub has not taken the link yet; this computer tries again shortly."]),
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
      ...(field(entrance, "role") === "local"
        ? []
        : [
            `  Serve while standing in  ${field(entrance, "serveWhileStandingIn") === true ? "on" : "off"}`,
          ]),
      ...(typeof field(entrance, "ownFrontOrigin") === "string"
        ? [`  Your front's public address  ${String(field(entrance, "ownFrontOrigin"))}`]
        : []),
      ...standbyUrlLines(field(response.body, "publicStandbyUrls")),
    ].join("\n") + "\n",
  );
  return 0;
}

/** The listed front addresses on another machine, when there are any. */
function frontLines(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value) || value.length === 0) return [];
  return [`  Fronts on another machine  ${value.map(String).join(", ")}`];
}

/** The standbys' public URLs, for senders that accept a fallback address. */
function standbyUrlLines(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value) || value.length === 0) return [];
  return [
    "  Standby addresses for senders that accept a fallback:",
    ...value.map(
      (entry: unknown) =>
        `    ${String(field(entry, "name"))}  ${String(field(entry, "url"))}${
          field(entry, "portKnown") === true
            ? ""
            : "  (port 443 unless that computer's Funnel uses 8443 or 10000)"
        }`,
    ),
  ];
}

async function printSetupStatus(input: Input) {
  const reply = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  if (reply.status !== 200) return refusal(input, reply, "Octant could not read setup offers.");
  const value = field(reply.body, "provision");
  const spoke = field(value, "spoke");
  const provision = provisionOf({ hub: field(value, "direct"), spoke });
  if (!provision) {
    input.stderr.write("This host does not support direct setup offers.\n");
    return 1;
  }
  input.stdout.write(`Send setup offers ${provision.hub.enabled ? "on" : "off"}\n`);
  const targets = field(value, "targets");
  if (Array.isArray(targets))
    for (const target of targets) {
      const id = field(target, "memberId"),
        name = field(target, "name");
      if (typeof id === "string" && typeof name === "string")
        input.stdout.write(`  ${id}  ${name}\n`);
    }
  for (const offer of provision.hub.offers) {
    const delivery = offer.deliveries[0];
    input.stdout.write(
      `Sent  ${offer.offerId}  ${offer.kind}  ${delivery?.memberId ?? ""}  ${delivery?.result ?? "pending"}\n`,
    );
  }
  for (const proposal of provision.spoke.proposals) {
    if (proposal.from)
      input.stdout.write(
        `From ${proposal.from}  ${proposal.offerId}  ${proposal.kind}  until ${proposal.expiresAt}\n`,
      );
  }
  return 0;
}

async function runProvision(input: Input, enabled: boolean, direct = false): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision", {
    enabled,
    ...(direct ? { direct: true } : {}),
  });
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change offers.");
  }
  input.stdout.write(
    direct
      ? enabled
        ? "Setup offers are on. Choose a computer with `octant setup status`.\n"
        : "Setup offers are off. This computer has removed its offers and mirrors.\n"
      : enabled
        ? "Offers are on. A spoke holds an offer only if its person ticked Provision in its hub grant, and applies it only when that person says so.\n"
        : "Offers are off, and the hub forgot the offers it held.\n",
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
      case "plugin":
        return {
          offer: {
            kind: offer.kind,
            catalogId: offer.catalogId,
            entryId: offer.entryId,
            expectedDigest: offer.digest,
          },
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

async function runOffer(input: Input, source: OfferSource, computerId?: string): Promise<number> {
  const body = await offerBody(input, source);
  if (body === undefined) return 1;
  const response = await post(
    input,
    "/api/desktop/hub/provision/offers",
    computerId ? { ...body, computerId } : body,
  );
  if (computerId && field(response.body, "kind") === "provision-service-off") {
    input.stderr.write("Turn on setup offers with `octant setup on`.\n");
    return 1;
  }
  if (!isOk(response, "offered"))
    return refusal(input, response, "Octant refused to make that offer.");
  const delivered = field(response.body, "delivered");
  if (computerId) {
    if (delivered !== 1) {
      input.stderr.write(
        "Offer could not be delivered. Check the connection and permissions with `octant setup status`.\n",
      );
      return 1;
    }
    input.stdout.write(`Sent ${String(field(response.body, "offerId"))} to ${computerId}.\n`);
    return 0;
  }
  input.stdout.write(
    `Offered ${String(field(response.body, "offerId"))}. ${typeof delivered === "number" ? delivered : 0} spoke(s) hold it as a proposal; see \`octant hub status\` for the rest.\n`,
  );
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

async function runAutoApply(
  input: Input,
  kind: HubAutoApplyKind,
  enabled: boolean,
): Promise<number> {
  const response = await post(input, "/api/desktop/hub/provision/auto-apply", { kind, enabled });
  if (!isOk(response, "changed")) return refusal(input, response, "Octant refused to change that.");
  input.stdout.write(
    enabled
      ? `A ${kind} offer now applies when it arrives, exactly as Apply would.\n`
      : `A ${kind} offer now waits for you.\n`,
  );
  return 0;
}

function writeOffers(input: Input, status: HubStatusOutput): void {
  const provision = status.provision?.hub;
  if (provision === undefined) return;
  input.stdout.write(`Offers ${provision.enabled ? "on" : "off"}\n`);
  for (const offer of provision.offers) {
    input.stdout.write(
      `  ${offer.offerId}  ${offer.kind}${offer.mirrored ? " (mirrors a feed)" : ""}\n`,
    );
    for (const delivery of offer.deliveries) {
      const name = status.members.find((member) => member.memberId === delivery.memberId)?.name;
      input.stdout.write(
        `    ${name ?? delivery.memberId}  ${delivery.result}${delivery.reason === undefined ? "" : ` (${delivery.reason})`}\n`,
      );
    }
  }
}

function writeProposals(input: Input, status: HubStatusOutput): void {
  const spoke = status.provision?.spoke;
  if (spoke === undefined) return;
  if (!spoke.offering) {
    input.stdout.write(
      "Offers: this computer holds none (Provision is not ticked in its hub grant).\n",
    );
    return;
  }
  input.stdout.write(
    `Offers: applying on arrival ${spoke.autoApply.length === 0 ? "off for every kind" : spoke.autoApply.join(", ")}\n`,
  );
  for (const proposal of spoke.proposals) {
    if (proposal.from) continue;
    input.stdout.write(`  ${proposal.offerId}  ${proposal.kind}  until ${proposal.expiresAt}\n`);
  }
}

function writePushSender(input: Input, status: HubStatusOutput): void {
  const push = status.push?.hub;
  if (push === undefined) return;
  input.stdout.write(`Push sender ${push.enabled ? "on" : "off"}\n`);
  for (const spoke of push.spokes) {
    const name = status.members.find((member) => member.memberId === spoke.memberId)?.name;
    const last =
      spoke.lastResult === undefined
        ? ""
        : `, last ${spoke.lastResult.result} ${new Date(spoke.lastResult.at).toISOString()}`;
    input.stdout.write(
      `  ${name ?? spoke.memberId}  ${spoke.forwarded} forwarded, ${spoke.refused} refused${last}\n`,
    );
  }
}

function writeWakeService(input: Input, status: HubStatusOutput): void {
  const wake = status.wake?.hub;
  if (wake === undefined) return;
  input.stdout.write(`Wake service ${wake.enabled ? "on" : "off"}\n`);
  for (const spoke of wake.spokes) {
    const name = status.members.find((member) => member.memberId === spoke.memberId)?.name;
    const last =
      spoke.lastResult === undefined
        ? ""
        : `, last ${spoke.lastResult.result} ${new Date(spoke.lastResult.at).toISOString()}`;
    input.stdout.write(`  ${name ?? spoke.memberId}  ${spoke.upcoming} wake(s) ahead${last}\n`);
  }
}

async function runStatus(input: Input): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub status.");
  if (status === undefined) return 1;
  input.stdout.write(`Hub role ${status.hubEnabled ? "on" : "off"}\n`);
  for (const member of status.members) {
    input.stdout.write(
      `  ${member.memberId}  ${member.role}${member.owner ? " (owner)" : ""}  ${member.name}\n`,
    );
  }
  if (status.hubEnabled && status.standbyOrder.length > 0) writeStandbyOrder(input, status);
  if (status.hubEnabled) writeWakeService(input, status);
  if (status.hubEnabled) writePushSender(input, status);
  if (status.hubEnabled) writeOffers(input, status);
  if (status.link === undefined) {
    input.stdout.write("This computer has not joined a hub.\n");
    return 0;
  }
  input.stdout.write(
    `Joined ${status.link.hubName}${status.link.membership === "removed" ? " (the hub removed this computer)" : ""}\n`,
  );
  if (status.link.standIn !== undefined) {
    input.stdout.write(
      `This computer is standing in for the hub since ${new Date(status.link.standIn.startedAt).toISOString()} ` +
        `(added ${status.link.standIn.added}, removed ${status.link.standIn.removed}). ` +
        "It hands those changes back when the hub answers.\n",
    );
  } else if (status.link.followsStandby && status.link.membership === "member") {
    input.stdout.write(
      "The hub is unreachable: this computer follows the standby that is standing in.\n",
    );
  }
  writeGrant(input, status.link.grant);
  const sharing = status.wake?.spoke;
  if (sharing !== undefined) {
    input.stdout.write(
      sharing.sharing
        ? `Wake: this computer tells the hub when its routines are due (${sharing.reported} now).${sharing.hardwareAddress === undefined ? "" : " It also shares the hardware address you entered."}\n`
        : "Wake: this computer shares no routine times (Wake is not ticked in its hub grant).\n",
    );
  }
  const handing = status.push?.spoke;
  if (handing !== undefined) {
    input.stdout.write(
      handing.handing
        ? "Push: this computer hands its sealed phone notifications to the hub, and sends them itself if the hub cannot.\n"
        : "Push: this computer sends its own phone notifications (Push is not ticked in its hub grant).\n",
    );
  }
  writeProposals(input, status);
  return 0;
}

async function runEnable(input: Input, installService: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/enable");
  if (!isOk(response, "enabled"))
    return refusal(input, response, "Octant refused to turn on the hub role.");
  input.stdout.write("The hub role is on.\n");

  const warning = diskEncryptionWarning(input.platform, await input.diskEncryption());
  if (warning !== undefined) input.stdout.write(`${warning}\n`);

  const boot = input.bootService;
  if (boot === undefined) {
    if (input.platform === "darwin" && installService) {
      await input.loginService.install();
      await input.loginService.enable();
      input.stdout.write("The per-user login service is enabled.\n");
    }
    return 0;
  }
  if (await boot.installed()) {
    input.stdout.write("This computer already starts the server at boot.\n");
  } else {
    const plan = boot.installPlan();
    if (installService) {
      const failed = await runAdministratorStep(input, plan);
      if (failed) return 1;
      if (plan.userServiceFollowUp === "install-and-enable") {
        await input.loginService.install();
        await input.loginService.enable();
      }
      input.stdout.write("The server now starts at boot, with no one logged in.\n");
    } else {
      input.stdout.write(
        [
          "To start the hub at boot, with no one logged in, run this once. It needs your administrator password:",
          `  ${shellJoin(plan.administratorCommand)}`,
          ...(plan.userServiceFollowUp === "install-and-enable"
            ? ["Then make sure the service is installed: `octant server enable`."]
            : []),
          "Or run `octant hub enable --install-service` and Octant runs that command for you.",
          "",
        ].join("\n"),
      );
    }
  }
  if (input.platform === "darwin") {
    input.stdout.write(
      ["To start again after a power failure, run:", "  sudo pmset -a autorestart 1", ""].join(
        "\n",
      ),
    );
  }
  return 0;
}

async function runDisable(input: Input, removeService: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/disable");
  if (!isOk(response, "disabled"))
    return refusal(input, response, "Octant refused to turn off the hub role.");
  input.stdout.write("The hub role is off.\n");

  const boot = input.bootService;
  if (boot === undefined || !(await boot.installed())) return 0;
  const plan = boot.removalPlan();
  if (removeService) {
    const failed = await runAdministratorStep(input, plan);
    if (failed) return 1;
    if (plan.userServiceFollowUp === "install-and-enable") {
      await input.loginService.install();
      await input.loginService.enable();
    }
    input.stdout.write("The server is back to the ordinary login service.\n");
    return 0;
  }
  input.stdout.write(
    [
      "This computer still starts the server at boot. To go back to the ordinary login service, run this once. It needs your administrator password:",
      `  ${shellJoin(plan.administratorCommand)}`,
      ...(plan.userServiceFollowUp === "install-and-enable"
        ? ["Then run `octant server enable`."]
        : []),
      "Or run `octant hub disable --remove-service` and Octant runs that command for you.",
      "",
    ].join("\n"),
  );
  return 0;
}

/** Runs the administrator command the person asked for; true when it failed. */
async function runAdministratorStep(input: Input, plan: HubBootServicePlan): Promise<boolean> {
  const [program, ...args] = plan.administratorCommand;
  if (program === undefined) return true;
  try {
    await input.administrator.run(program, args);
    return false;
  } catch {
    input.stderr.write(
      `The administrator step did not finish. Nothing else was changed. To run it yourself:\n  ${shellJoin(plan.administratorCommand)}\n`,
    );
    return true;
  }
}

async function runJoinCode(input: Input, owner: boolean): Promise<number> {
  const response = await post(input, "/api/desktop/hub/join-codes", { owner });
  if (!isOk(response, "minted"))
    return refusal(input, response, "Octant refused to make a join code.");
  const code = field(response.body, "code");
  const expiresAt = field(response.body, "expiresAt");
  if (typeof code !== "string" || typeof expiresAt !== "number") {
    input.stderr.write("Octant returned an unusable join code.\n");
    return 1;
  }
  const now = (input.now ?? Date.now)();
  const minutes = Math.max(1, Math.round((expiresAt - now) / 60_000));
  input.stdout.write(renderTerminalQr(code, { color: input.stdout.isTTY === true }));
  input.stdout.write(`Join code ${code}\n`);
  input.stdout.write(
    `Expires ${new Date(expiresAt).toISOString()} (in about ${minutes} ${minutes === 1 ? "minute" : "minutes"})\n`,
  );
  input.stdout.write(
    [
      owner
        ? "The computer or phone that joins with this code becomes an owner of this hub."
        : "The code is single-use.",
      "On the other computer, run `octant hub join <code>`, or scan the QR code with the phone app. Compare the short code, then approve on this hub.",
      "",
    ].join("\n"),
  );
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

async function runJoin(
  input: Input,
  code: string,
  chosen: ReadonlyArray<HubGrantItem> | undefined,
): Promise<number> {
  const started = await post(input, "/api/desktop/hub/join", { code });
  if (!isOk(started, "awaiting-approval")) {
    return refusal(input, started, "Octant could not start joining that hub.");
  }
  const hubName = field(started.body, "hubName");
  const fingerprint = field(started.body, "hubKeyFingerprint");
  const comparison = field(started.body, "comparisonCode");
  if (
    typeof hubName !== "string" ||
    typeof fingerprint !== "string" ||
    typeof comparison !== "string"
  ) {
    input.stderr.write("Octant returned an unusable join answer.\n");
    return 1;
  }
  input.stdout.write(
    [
      `Hub ${hubName}`,
      `Key fingerprint ${fingerprint}`,
      `Comparison code ${comparison}`,
      "Approve on the hub only if the comparison code matches. Waiting for approval...",
      "",
    ].join("\n"),
  );

  const now = input.now ?? Date.now;
  const sleep =
    input.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const deadline = now() + JOIN_APPROVAL_WINDOW_MS;
  let finished = await post(input, "/api/desktop/hub/join/finish");
  while (isOk(finished, "awaiting-approval") && now() < deadline) {
    await sleep(1_000);
    finished = await post(input, "/api/desktop/hub/join/finish");
  }
  if (isOk(finished, "awaiting-approval")) {
    input.stderr.write(
      "The hub did not approve within five minutes. Run `octant hub join` again with a new code.\n",
    );
    return 1;
  }
  if (!isOk(finished, "joined")) return refusal(input, finished, "Joining the hub failed.");

  input.stdout.write(`Joined ${hubName}.\nWhat the hub may do here:\n`);
  const current = grantOf(field(finished.body, "grant"));
  if (current === undefined) {
    input.stderr.write("Octant returned an unusable hub grant.\n");
    return 1;
  }
  writeGrant(input, current);

  const items = chosen ?? (await askForItems(input, current.items));
  if (items === "invalid") {
    input.stderr.write(
      "Those are not hub grant items. The defaults stay. Change them with `octant hub grant --items <list>`.\n",
    );
    return 1;
  }
  if (items === undefined) {
    if (input.ask === undefined) {
      input.stdout.write(
        "The defaults stay. Change them with `octant hub grant --items <list>` (items: " +
          `${HUB_GRANT_ITEMS.join(", ")}; or none).\n`,
      );
    }
    return 0;
  }
  return await applyGrant(input, items, current.actProjects);
}

/** Keeps the defaults on Enter or `y`; otherwise reads the items the person wants. */
async function askForItems(
  input: Input,
  defaults: ReadonlyArray<HubGrantItem>,
): Promise<ReadonlyArray<HubGrantItem> | "invalid" | undefined> {
  if (input.ask === undefined) return undefined;
  const keep = await input.ask("Keep these? [Y/n] ");
  if (keep === undefined || keep.trim() === "" || /^y(es)?$/i.test(keep.trim())) return undefined;
  const answer = await input.ask(
    `Items the hub may use (${HUB_GRANT_ITEMS.join(", ")}; comma-separated, or none) [${defaults.join(",")}]: `,
  );
  if (answer === undefined || answer.trim() === "") return undefined;
  return parseGrantItems(answer) ?? "invalid";
}

async function runGrant(
  input: Input,
  items: ReadonlyArray<HubGrantItem> | undefined,
): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub grant.");
  if (status === undefined) return 1;
  if (status.link === undefined) {
    input.stderr.write("This computer has not joined a hub.\n");
    return 1;
  }
  if (items === undefined) {
    writeGrant(input, status.link.grant);
    return 0;
  }
  return await applyGrant(input, items, status.link.grant.actProjects);
}

async function runReadThreads(
  input: Input,
  command: Extract<HubCliCommand, { action: "read-threads" }>,
): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub status.");
  if (status === undefined) return 1;
  if (command.member !== undefined) {
    if (status.link === undefined) {
      input.stderr.write("This computer has not joined a hub.\n");
      return 1;
    }
    const target = resolveMember(input, status.heldMembers, command.member);
    if (target === undefined) return 1;
    if (!command.clear && command.projects.length === 0) {
      const current = status.link.peerReadThreads.find(
        (entry) => entry.memberId === target.memberId,
      );
      input.stdout.write(
        current === undefined
          ? `${target.name}: off\n`
          : `${target.name}: ${current.depth} (${current.projects.join(", ")})\n`,
      );
      return 0;
    }
    const body = command.clear
      ? { memberId: target.memberId, projects: [], depth: "status" }
      : {
          memberId: target.memberId,
          projects: command.projects,
          depth: command.depth ?? "status",
        };
    const response = await post(input, "/api/desktop/hub/peer-read-threads", body);
    if (!isOk(response, "changed")) {
      return refusal(input, response, "Octant refused to change thread-read sharing.");
    }
    input.stdout.write(
      command.clear
        ? `${target.name} can no longer read threads on this computer.\n`
        : `${target.name} may read ${command.depth ?? "status"} for: ${command.projects.join(", ")}.\n`,
    );
    return 0;
  }
  if (!command.clear && command.projects.length === 0) {
    if (status.hubEnabled) {
      const scope = status.hubReadThreads;
      input.stdout.write(
        scope === undefined
          ? "Hub thread-read sharing is off.\n"
          : `Hub thread-read sharing: ${scope.depth} (${scope.projects.join(", ")})\n`,
      );
      return 0;
    }
    if (status.link === undefined) {
      input.stderr.write(
        "Check this computer's identity and any previous public entrance settings.\n",
      );
      return 1;
    }
    if (status.link.peerReadThreads.length === 0) {
      input.stdout.write("No hub member may read threads on this computer.\n");
      return 0;
    }
    for (const entry of status.link.peerReadThreads) {
      const name =
        status.heldMembers.find((member) => member.memberId === entry.memberId)?.name ??
        entry.memberId;
      input.stdout.write(`  ${name}  ${entry.depth}  ${entry.projects.join(", ")}\n`);
    }
    return 0;
  }
  if (!status.hubEnabled) {
    input.stderr.write("Pass --member <member-id-or-name> on a spoke.\n");
    return 1;
  }
  const body = command.clear
    ? { projects: [], depth: "status" }
    : { projects: command.projects, depth: command.depth ?? "status" };
  const response = await post(input, "/api/desktop/hub/read-threads", body);
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change hub thread-read sharing.");
  }
  input.stdout.write(
    command.clear
      ? "Other hub members can no longer read threads on this hub.\n"
      : `Full hub members may read ${command.depth ?? "status"} on this hub for: ${command.projects.join(", ")}.\n`,
  );
  return 0;
}

async function applyGrant(
  input: Input,
  items: ReadonlyArray<HubGrantItem>,
  currentActProjects: ReadonlyArray<string>,
): Promise<number> {
  // Projects may be named only while Act is ticked.
  const actProjects = items.includes("act") ? currentActProjects : [];
  const response = await post(input, "/api/desktop/hub/grant", { items, actProjects });
  if (!isOk(response, "changed")) {
    return refusal(input, response, "Octant refused to change the hub grant.");
  }
  const grant = grantOf(field(response.body, "grant"));
  input.stdout.write("The hub grant is now:\n");
  if (grant !== undefined) writeGrant(input, grant);
  return 0;
}

async function runLeave(input: Input): Promise<number> {
  const response = await post(input, "/api/desktop/hub/leave");
  if (!isOk(response, "left")) return refusal(input, response, "Octant refused to leave the hub.");
  input.stdout.write(
    field(response.body, "hubNotified") === true
      ? "Left the hub. The hub was told and drops this computer from its roster.\n"
      : "Left the hub. The hub could not be reached, so remove this computer from its roster there with `octant hub remove`.\n",
  );
  return 0;
}

/** A member by id or by name; writes why and answers undefined when the reference names none or several. */
function resolveMember(
  input: Input,
  pool: ReadonlyArray<HubMemberOutput>,
  reference: string,
): HubMemberOutput | undefined {
  const byId = pool.filter((entry) => entry.memberId === reference);
  const matches =
    byId.length > 0
      ? byId
      : pool.filter((entry) => entry.name.toLowerCase() === reference.toLowerCase());
  const [target] = matches;
  if (target === undefined) {
    input.stderr.write(
      `No hub member is called ${reference}. List them with \`octant hub status\`.\n`,
    );
    return undefined;
  }
  if (matches.length > 1) {
    input.stderr.write(
      `More than one member is called ${reference}. Use the member id from \`octant hub status\`.\n`,
    );
    return undefined;
  }
  return target;
}

async function runStandby(
  input: Input,
  references: ReadonlyArray<string>,
  clear: boolean,
): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub members.");
  if (status === undefined) return 1;
  if (references.length === 0 && !clear) {
    writeStandbyOrder(input, status);
    return 0;
  }
  const memberIds: string[] = [];
  for (const reference of references) {
    const target = resolveMember(input, status.members, reference);
    if (target === undefined) return 1;
    memberIds.push(target.memberId);
  }
  const response = await post(input, "/api/desktop/hub/standby-order", { memberIds });
  if (!isOk(response, "ordered")) {
    return refusal(input, response, "Octant refused to set the standby order.");
  }
  input.stdout.write(
    memberIds.length === 0
      ? "No standby hub is named now.\n"
      : "Standby order set. Each named computer's person ticked Standby, and members try them in this order.\n",
  );
  return 0;
}

const PROMOTE_NOTE =
  "This makes this computer the hub for good. The old hub leaves the roster, and each computer still has to accept this one from its own window. Run again with --confirm to do it.";

async function runPromote(input: Input, confirm: boolean): Promise<number> {
  let confirmed = confirm;
  if (!confirmed && input.ask !== undefined) {
    const answer = await input.ask(
      "Make this computer the hub for good? The old hub leaves the roster. Type promote to confirm: ",
    );
    confirmed = answer?.trim().toLowerCase() === "promote";
  }
  if (!confirmed) {
    input.stderr.write(`${PROMOTE_NOTE}\n`);
    return 1;
  }
  const response = await post(input, "/api/desktop/hub/promote", { confirmed: true });
  if (!isOk(response, "promoted")) {
    return refusal(input, response, "Octant refused to make this computer the hub.");
  }
  input.stdout.write(
    "This computer is now the hub. On each other computer, run `octant hub accept-hub <this computer>`.\n",
  );
  return 0;
}

async function runAcceptHub(input: Input, reference: string): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub members.");
  if (status === undefined) return 1;
  const target = resolveMember(input, status.heldMembers, reference);
  if (target === undefined) return 1;
  const response = await post(input, "/api/desktop/hub/accept-new-hub", {
    hubMemberId: target.memberId,
  });
  if (!isOk(response, "accepted")) {
    return refusal(input, response, "Octant refused to accept that hub.");
  }
  input.stdout.write(`${target.name} is now this computer's hub.\n`);
  return 0;
}

async function runStandInJoinCode(input: Input): Promise<number> {
  const response = await post(input, "/api/desktop/hub/stand-in/join-codes");
  if (!isOk(response, "minted")) {
    return refusal(input, response, "Octant refused to make a join code.");
  }
  const code = field(response.body, "code");
  if (typeof code !== "string") {
    input.stderr.write("Octant returned an unusable join code.\n");
    return 1;
  }
  input.stdout.write(renderTerminalQr(code, { color: input.stdout.isTTY === true }));
  input.stdout.write(
    `Join code ${code}\nThis computer is standing in for the hub. On the other computer, run \`octant hub join <code>\`, compare the short code, then approve here.\n`,
  );
  return 0;
}

async function runStandInRemove(input: Input, reference: string): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub members.");
  if (status === undefined) return 1;
  const target = resolveMember(input, status.heldMembers, reference);
  if (target === undefined) return 1;
  const response = await post(input, "/api/desktop/hub/stand-in/members/remove", {
    memberId: target.memberId,
  });
  if (!isOk(response, "removed")) {
    return refusal(input, response, "Octant refused to remove that member.");
  }
  input.stdout.write(`Removed ${target.name}. The hub takes the removal back when it returns.\n`);
  return 0;
}

function writeStandbyOrder(input: Input, status: HubStatusOutput): void {
  const order = status.standbyOrder;
  if (order.length === 0) {
    input.stdout.write("No standby hub is named.\n");
    return;
  }
  input.stdout.write("Standby order:\n");
  order.forEach((memberId, index) => {
    const name = status.heldMembers.find((entry) => entry.memberId === memberId)?.name ?? memberId;
    input.stdout.write(`  ${index + 1}. ${name}  ${memberId}\n`);
  });
}

async function runRemove(input: Input, member: string): Promise<number> {
  const status = await readStatus(input, "Octant refused to read the hub members.");
  if (status === undefined) return 1;
  const target = resolveMember(input, status.members, member);
  if (target === undefined) return 1;
  const response = await post(input, "/api/desktop/hub/members/remove", {
    memberId: target.memberId,
  });
  if (!isOk(response, "removed")) {
    return refusal(input, response, "Octant refused to remove that member.");
  }
  input.stdout.write(
    `Removed ${target.name}. Every other member drops what it held for it at the next roster.\n`,
  );
  return 0;
}

const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "too-many-replaced-secrets":
    "This endpoint still holds two replaced secrets: each takes new deliveries for a day after it was replaced and is kept a day more for deliveries the hub still holds, and another would drop one early. Run this again two days after the oldest was replaced. Rotating the endpoint instead retires its URL (a standby standing in for the hub stops taking it once it hears), drops the deliveries it has not run yet, and needs the new URL given to Stripe and the secret Stripe then shows pasted with `octant public webhook secret`.",
  "hub-role-off": "The hub role is off. Turn it on with `octant hub enable`.",
  "listener-not-running":
    "The remote listener is not running. Turn it on first with `octant listener enable`.",
  "listener-not-private":
    "The remote listener is not on a private network address, so the hub will not use it.",
  "listener-has-no-pin":
    "The remote listener serves a certificate Octant cannot pin, so a join code cannot name it.",
  "pairing-unavailable": "Pairing is not available on this host right now.",
  "not-a-join-code": "That is not a join code.",
  "identity-mismatch": "The hub does not match the code.",
  "member-origin-not-private": "That device's address is not on a private network.",
  "not-approved": "The hub has not approved this device.",
  "already-member": "That device is already a member.",
  "already-joined":
    "This computer already belongs to a hub. Leave it first with `octant hub leave`.",
  "hub-unreachable":
    "Octant could not reach the hub. Check that both computers are on the same private network.",
  "no-join-in-progress": "No join is in progress. Start one with `octant hub join <code>`.",
  "hub-declined": "The hub declined this computer.",
  "hub-refused-join": "The hub refused this computer.",
  "hub-answer-invalid": "The hub's answer did not check out, so nothing was saved.",
  "not-a-member": "That is not a member of this hub.",
  "cannot-remove-the-hub": "The hub cannot remove itself.",
  "not-a-spoke": "This computer has not joined a hub.",
  "hub-revoked": "The hub removed this computer.",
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
  "standby-not-granted":
    "That computer's person has not ticked Standby in its hub grant (`octant hub grant --items ...,standby` there).",
  "member-unreachable": "Octant could not reach that computer to ask it.",
  "unknown-member": "That is not a member of this hub.",
  "duplicate-member": "A computer can be named only once.",
  "not-a-named-standby": "The hub has not named this computer a standby.",
  "already-hub": "This computer is already the hub.",
  "not-standing-in": "This computer is not standing in for the hub.",
  "cannot-remove-hub-or-standby":
    "A standby that stands in cannot remove the hub or a standby; the hub's window changes those.",
  "roster-not-newer": "That hub's roster is not newer than the one this computer holds.",
  "wake-service-off": "The wake service is off. Turn it on with `octant hub wake on`.",
  "push-service-off": "The push sender is off. Turn it on with `octant hub push on`.",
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
  "provision-service-off": "Offers are off. Turn them on with `octant hub provision on`.",
  "needs-person":
    "That proposal needs you: a routine is applied with --project <project-id>, and a routine or an endpoint row never applies on its own.",
  "unknown-offer": "This computer holds no such proposal or offer (it may have lapsed).",
  "mirror-untrusted":
    "The mirrored update feed did not carry a signature this build trusts, so nothing changed.",
  "mirror-unreachable": "The hub could not be asked for the mirrored update feed.",
  "mirror-unverifiable": "This build holds no release key to check a mirrored update feed with.",
  "kind-unsupported": "This computer cannot apply that kind of offer.",
  "channel-not-allowed": "This computer does not follow that release channel on an offer.",
  "apply-failed": "The service that applies it refused, so the proposal stays.",
  "invalid-address": "That is not a hardware address (six hex pairs, such as aa:bb:cc:00:11:22).",
  "not-a-full-member": "Only a full hub member may be granted thread-read access.",
  "cannot-grant-self": "A computer does not grant thread-read access to itself.",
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

interface HubMemberOutput {
  readonly memberId: string;
  readonly name: string;
  readonly role: string;
  readonly owner: boolean;
}

interface GrantOutput {
  readonly items: ReadonlyArray<HubGrantItem>;
  readonly actProjects: ReadonlyArray<string>;
}

interface ReadThreadsScopeOutput {
  readonly projects: ReadonlyArray<string>;
  readonly depth: PeerReadThreadsDepth;
}

interface PeerReadThreadsOutput extends ReadThreadsScopeOutput {
  readonly memberId: string;
}

interface HubStatusOutput {
  readonly hubEnabled: boolean;
  readonly hubReadThreads?: ReadThreadsScopeOutput;
  readonly members: ReadonlyArray<HubMemberOutput>;
  /** The members of the roster this computer holds, as the hub or as a member of one. */
  readonly heldMembers: ReadonlyArray<HubMemberOutput>;
  /** The standby hubs the latest roster this computer holds names, in order. */
  readonly standbyOrder: ReadonlyArray<string>;
  readonly wake?: {
    readonly hub: {
      readonly enabled: boolean;
      readonly spokes: ReadonlyArray<{
        readonly memberId: string;
        readonly upcoming: number;
        readonly lastResult?: { readonly at: number; readonly result: string };
      }>;
    };
    readonly spoke: {
      readonly sharing: boolean;
      readonly reported: number;
      readonly hardwareAddress?: string;
    };
  };
  readonly push?: {
    readonly hub: {
      readonly enabled: boolean;
      readonly spokes: ReadonlyArray<{
        readonly memberId: string;
        readonly forwarded: number;
        readonly refused: number;
        readonly lastResult?: { readonly at: number; readonly result: string };
      }>;
    };
    readonly spoke: { readonly handing: boolean };
  };
  readonly provision?: {
    readonly hub: {
      readonly enabled: boolean;
      readonly offers: ReadonlyArray<{
        readonly offerId: string;
        readonly kind: string;
        readonly mirrored: boolean;
        readonly deliveries: ReadonlyArray<{
          readonly memberId: string;
          readonly result: string;
          readonly reason?: string;
        }>;
      }>;
    };
    readonly spoke: {
      readonly offering: boolean;
      readonly autoApply: ReadonlyArray<string>;
      readonly proposals: ReadonlyArray<{
        readonly from?: string;
        readonly offerId: string;
        readonly kind: string;
        readonly expiresAt: string;
      }>;
    };
  };
  readonly link?: {
    readonly membership: "member" | "removed";
    readonly hubName: string;
    readonly grant: GrantOutput;
    readonly peerReadThreads: ReadonlyArray<PeerReadThreadsOutput>;
    /** The held roster was signed by a standby while the hub was unreachable. */
    readonly followsStandby: boolean;
    readonly standIn?: {
      readonly startedAt: number;
      readonly added: number;
      readonly removed: number;
    };
  };
}

async function readStatus(input: Input, fallback: string): Promise<HubStatusOutput | undefined> {
  const response = await input.session.send({ path: "/api/desktop/hub/status", method: "GET" });
  if (response.status !== 200) {
    input.stderr.write(`${failureMessage(response, fallback)}\n`);
    return undefined;
  }
  const hub = field(response.body, "hub");
  const spoke = field(response.body, "spoke");
  const enabled = field(hub, "enabled");
  if (typeof enabled !== "boolean") {
    input.stderr.write("Octant returned an unusable hub status.\n");
    return undefined;
  }
  const members = rosterMembersOf(field(field(hub, "roster"), "roster"));
  const hubReadThreads = readThreadsScopeOf(field(hub, "readThreads"));
  const membership = field(spoke, "membership");
  const hubName = field(field(spoke, "hub"), "name");
  const grant = grantOf(field(spoke, "grant"));
  const peerReadThreads = peerReadThreadsListOf(field(spoke, "peerReadThreads"));
  // A computer is the hub or a member of one, so one roster is the one it holds.
  const heldRoster = enabled
    ? field(field(hub, "roster"), "roster")
    : field(field(spoke, "roster"), "roster");
  const heldMembers = rosterMembersOf(heldRoster);
  const standbyOrder = stringList(field(heldRoster, "standbyOrder"));
  const wake = wakeOf(field(response.body, "wake"));
  const push = pushOf(field(response.body, "push"));
  const provision = provisionOf(field(response.body, "provision"));
  if (
    (membership === "member" || membership === "removed") &&
    typeof hubName === "string" &&
    grant !== undefined
  ) {
    const standIn = field(spoke, "standIn");
    const startedAt = field(standIn, "startedAt");
    const added = field(standIn, "added");
    const removed = field(standIn, "removed");
    return {
      hubEnabled: enabled,
      ...(hubReadThreads === undefined ? {} : { hubReadThreads }),
      members,
      heldMembers,
      standbyOrder,
      ...(wake === undefined ? {} : { wake }),
      ...(push === undefined ? {} : { push }),
      ...(provision === undefined ? {} : { provision }),
      link: {
        membership,
        hubName,
        grant,
        peerReadThreads,
        followsStandby: field(spoke, "rosterSignedBy") === "standby",
        ...(typeof startedAt === "number" &&
        typeof added === "number" &&
        typeof removed === "number"
          ? { standIn: { startedAt, added, removed } }
          : {}),
      },
    };
  }
  return {
    hubEnabled: enabled,
    ...(hubReadThreads === undefined ? {} : { hubReadThreads }),
    members,
    heldMembers,
    standbyOrder,
    ...(wake === undefined ? {} : { wake }),
    ...(push === undefined ? {} : { push }),
    ...(provision === undefined ? {} : { provision }),
  };
}

function readThreadsScopeOf(value: unknown): ReadThreadsScopeOutput | undefined {
  const rawProjects = field(value, "projects");
  const rawDepth = field(value, "depth");
  const depth = PEER_READ_THREADS_DEPTHS.find((candidate) => candidate === rawDepth);
  if (!Array.isArray(rawProjects) || depth === undefined) return undefined;
  return { projects: stringList(rawProjects), depth };
}

function peerReadThreadsListOf(value: unknown): ReadonlyArray<PeerReadThreadsOutput> {
  if (!Array.isArray(value)) return [];
  const entries: PeerReadThreadsOutput[] = [];
  for (const entry of value) {
    const memberId = field(entry, "memberId");
    const scope = readThreadsScopeOf(entry);
    if (typeof memberId === "string" && scope !== undefined) {
      entries.push({ memberId, ...scope });
    }
  }
  return entries;
}

function provisionOf(value: unknown): HubStatusOutput["provision"] {
  const hub = field(value, "hub");
  const spoke = field(value, "spoke");
  const enabled = field(hub, "enabled");
  const rawOffers = field(hub, "offers");
  const offering = field(spoke, "offering");
  const rawProposals = field(spoke, "proposals");
  if (
    typeof enabled !== "boolean" ||
    !Array.isArray(rawOffers) ||
    typeof offering !== "boolean" ||
    !Array.isArray(rawProposals)
  ) {
    return undefined;
  }
  const offers: Array<NonNullable<HubStatusOutput["provision"]>["hub"]["offers"][number]> = [];
  for (const entry of rawOffers) {
    const offerId = field(entry, "offerId");
    const kind = field(entry, "kind");
    const rawDeliveries = field(entry, "deliveries");
    if (typeof offerId !== "string" || typeof kind !== "string" || !Array.isArray(rawDeliveries)) {
      continue;
    }
    const deliveries = rawDeliveries.flatMap((delivery: unknown) => {
      const memberId = field(delivery, "memberId");
      const result = field(delivery, "result");
      const reason = field(delivery, "reason");
      return typeof memberId === "string" && typeof result === "string"
        ? [{ memberId, result, ...(typeof reason === "string" ? { reason } : {}) }]
        : [];
    });
    offers.push({ offerId, kind, mirrored: field(entry, "mirrored") === true, deliveries });
  }
  const proposals = rawProposals.flatMap((proposal: unknown) => {
    const offerId = field(proposal, "offerId");
    const from = field(proposal, "from");
    const kind = field(field(proposal, "offer"), "kind");
    const expiresAt = field(proposal, "expiresAt");
    return typeof offerId === "string" && typeof kind === "string" && typeof expiresAt === "string"
      ? [{ offerId, kind, expiresAt, ...(typeof from === "string" ? { from } : {}) }]
      : [];
  });
  return {
    hub: { enabled, offers },
    spoke: { offering, autoApply: stringList(field(spoke, "autoApply")), proposals },
  };
}

function pushOf(value: unknown): HubStatusOutput["push"] {
  const hub = field(value, "hub");
  const enabled = field(hub, "enabled");
  const rawSpokes = field(hub, "spokes");
  const handing = field(field(value, "spoke"), "handing");
  if (typeof enabled !== "boolean" || !Array.isArray(rawSpokes) || typeof handing !== "boolean") {
    return undefined;
  }
  const spokes: Array<NonNullable<HubStatusOutput["push"]>["hub"]["spokes"][number]> = [];
  for (const entry of rawSpokes) {
    const memberId = field(entry, "memberId");
    const forwarded = field(entry, "forwarded");
    const refused = field(entry, "refused");
    const at = field(field(entry, "lastResult"), "at");
    const result = field(field(entry, "lastResult"), "result");
    if (typeof memberId !== "string" || typeof forwarded !== "number") continue;
    if (typeof refused !== "number") continue;
    spokes.push({
      memberId,
      forwarded,
      refused,
      ...(typeof at === "number" && typeof result === "string"
        ? { lastResult: { at, result } }
        : {}),
    });
  }
  return { hub: { enabled, spokes }, spoke: { handing } };
}

function wakeOf(value: unknown): HubStatusOutput["wake"] {
  const hub = field(value, "hub");
  const spoke = field(value, "spoke");
  const enabled = field(hub, "enabled");
  const rawSpokes = field(hub, "spokes");
  const sharing = field(spoke, "sharing");
  const reported = field(spoke, "reported");
  if (
    typeof enabled !== "boolean" ||
    !Array.isArray(rawSpokes) ||
    typeof sharing !== "boolean" ||
    typeof reported !== "number"
  ) {
    return undefined;
  }
  const spokes: Array<NonNullable<HubStatusOutput["wake"]>["hub"]["spokes"][number]> = [];
  for (const entry of rawSpokes) {
    const memberId = field(entry, "memberId");
    const upcoming = field(entry, "upcoming");
    const at = field(field(entry, "lastResult"), "at");
    const result = field(field(entry, "lastResult"), "result");
    if (typeof memberId !== "string" || typeof upcoming !== "number") continue;
    spokes.push({
      memberId,
      upcoming,
      ...(typeof at === "number" && typeof result === "string"
        ? { lastResult: { at, result } }
        : {}),
    });
  }
  const hardwareAddress = field(spoke, "hardwareAddress");
  return {
    hub: { enabled, spokes },
    spoke: {
      sharing,
      reported,
      ...(typeof hardwareAddress === "string" ? { hardwareAddress } : {}),
    },
  };
}

function rosterMembersOf(roster: unknown): ReadonlyArray<HubMemberOutput> {
  const entries = field(roster, "members");
  const members: HubMemberOutput[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const memberId = field(entry, "memberId");
    const name = field(entry, "name");
    const role = field(entry, "role");
    if (typeof memberId === "string" && typeof name === "string" && typeof role === "string") {
      members.push({ memberId, name, role, owner: field(entry, "owner") === true });
    }
  }
  return members;
}

function stringList(value: unknown): ReadonlyArray<string> {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function grantOf(value: unknown): GrantOutput | undefined {
  const rawItems = field(value, "items");
  const rawProjects = field(value, "actProjects");
  if (!Array.isArray(rawItems) || !Array.isArray(rawProjects)) return undefined;
  const items = HUB_GRANT_ITEMS.filter((item) => rawItems.includes(item));
  const actProjects = rawProjects.filter(
    (project): project is string => typeof project === "string",
  );
  return { items, actProjects };
}

function writeGrant(input: Input, grant: GrantOutput): void {
  for (const item of HUB_GRANT_ITEMS) {
    input.stdout.write(`  [${grant.items.includes(item) ? "x" : " "}] ${item}\n`);
  }
  if (grant.items.includes("owners")) {
    input.stdout.write(
      "Owners is on: the owner devices of this hub may act here with a window's powers after a fresh unlock.\n",
    );
  }
}

/** The command as a person would type it into a shell. */
function shellJoin(argv: readonly string[]): string {
  return argv
    .map((argument) =>
      /^[A-Za-z0-9_./:@%+=,-]+$/.test(argument)
        ? argument
        : `'${argument.replaceAll("'", "'\\''")}'`,
    )
    .join(" ");
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}
