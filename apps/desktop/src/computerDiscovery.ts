// Finding the person's other computers on Tailscale, so pairing starts from a
// name instead of an address typed by hand. It runs only when the person asks.
// Main reads which of their computers are online from the local Tailscale
// command and asks each for the public hello a listener answers before
// sign-in. An answer is a name to show: nothing here pairs, trusts, stages or
// records a computer, and pairing still needs that computer's own code.

import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { askUnpairedHostHello } from "@octant/client-runtime/unpaired-host-hello-node";
import type { DiscoverComputersOutcome } from "@octant/contracts/desktop-bridge";
import type { HostHelloV1 } from "@octant/contracts/remote-access";
import { readTailnetComputers, remoteListenerOrigin, USUAL_LISTENER_PORTS } from "@octant/domain";

const STATUS_TIMEOUT_MS = 10_000;
const STATUS_MAX_BYTES = 16 * 1024 * 1024;
const COMPUTERS_AT_ONCE = 16;

export type TailscaleStatus =
  | { readonly status: "read"; readonly text: string }
  | { readonly status: "not-installed" }
  /** The command ran and could not reach Tailscale, or did not finish. */
  | { readonly status: "failed" };

/**
 * Looks once for computers running Octant on this person's tailnet that this
 * app has not paired with. A computer it already paired with is counted and
 * not asked: its own pinned connection answers for it.
 */
export async function discoverComputers(input: {
  readonly isPaired: (computer: { readonly origin: string; readonly hostId?: string }) => boolean;
  /** The local Tailscale command and the network; replaced only by tests. */
  readonly readStatus?: () => Promise<TailscaleStatus>;
  readonly ask?: (origin: string) => Promise<HostHelloV1 | undefined>;
}): Promise<DiscoverComputersOutcome> {
  const status = await (input.readStatus ?? readTailscaleStatus)();
  if (status.status === "not-installed") return { status: "unavailable", reason: "no-tailscale" };
  if (status.status === "failed") return { status: "unavailable", reason: "not-connected" };
  const tailnet = readTailnetComputers(status.text);
  if (tailnet.status !== "connected") return { status: "unavailable", reason: tailnet.status };

  const ask = input.ask ?? askUnpairedHostHello;
  let alreadyPaired = 0;
  const toAsk: Array<ReadonlyArray<string>> = [];
  for (const address of tailnet.addresses) {
    const origins = USUAL_LISTENER_PORTS.map((port) => remoteListenerOrigin(address, port));
    if (origins.some((origin) => input.isPaired({ origin }))) alreadyPaired += 1;
    else toAsk.push(origins);
  }
  const answers = await eachOf(toAsk, COMPUTERS_AT_ONCE, async (origins) => {
    const hellos = await Promise.all(origins.map((origin) => ask(origin).catch(() => undefined)));
    return hellos.filter((hello): hello is HostHelloV1 => hello !== undefined);
  });
  const found: Array<{ readonly origin: string; readonly displayName: string }> = [];
  for (const hellos of answers) {
    const paired = hellos.some((hello) =>
      input.isPaired({ origin: hello.remoteOrigin, hostId: String(hello.hostId) }),
    );
    if (paired) alreadyPaired += 1;
    else
      for (const { displayName, remoteOrigin: origin } of hellos)
        found.push({ origin, displayName });
  }
  found.sort(
    (a, b) => a.displayName.localeCompare(b.displayName) || a.origin.localeCompare(b.origin),
  );
  return {
    status: "searched",
    computers: found,
    asked: toAsk.length,
    alreadyPaired,
    leftOut: tailnet.leftOut,
  };
}

/** Runs `work` over every item, at most `limit` at a time, keeping their order. */
async function eachOf<Item, Result>(
  items: ReadonlyArray<Item>,
  limit: number,
  work: (item: Item) => Promise<Result>,
): Promise<ReadonlyArray<Result>> {
  const results = new Map<number, Result>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results.set(index, await work(items[index] as Item));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return [...results].sort(([a], [b]) => a - b).map(([, result]) => result);
}

/**
 * Where Tailscale installs its command. Only these places are tried, never the
 * PATH, so a program that merely calls itself `tailscale` is not started.
 */
export function tailscaleCommandPaths(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> {
  if (platform === "darwin") {
    return [
      "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      "/opt/homebrew/bin/tailscale",
      "/usr/local/bin/tailscale",
    ];
  }
  if (platform === "win32") {
    return [win32.join(env["ProgramFiles"] ?? "C:\\Program Files", "Tailscale", "tailscale.exe")];
  }
  return [
    "/usr/bin/tailscale",
    "/usr/local/bin/tailscale",
    "/run/current-system/sw/bin/tailscale",
    "/snap/bin/tailscale",
  ];
}

/** What the command needs to find the person's own Tailscale, and nothing else this app was started with. */
const COMMAND_ENVIRONMENT = [
  "HOME",
  "LANG",
  "PATH",
  "TMPDIR",
  "USER",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "SystemRoot",
  "TEMP",
  "USERPROFILE",
] as const;

/** Runs one command without a shell; a command that is not there says so. */
export type RunTailscale = (
  file: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
) => Promise<TailscaleStatus>;

export async function readTailscaleStatus(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly run?: RunTailscale;
  } = {},
): Promise<TailscaleStatus> {
  const env = options.env ?? process.env;
  const run = options.run ?? runTailscale;
  const kept: Record<string, string> = {
    // The macOS app's own binary opens its window unless it is told to act as the command.
    TAILSCALE_BE_CLI: "1",
  };
  for (const name of COMMAND_ENVIRONMENT) {
    const value = env[name];
    if (value !== undefined) kept[name] = value;
  }
  let answer: TailscaleStatus = { status: "not-installed" };
  for (const file of tailscaleCommandPaths(options.platform ?? process.platform, env)) {
    const each = await run(file, ["status", "--json"], kept);
    if (each.status === "read") return each;
    // A second installation may be the one that is running.
    if (each.status === "failed") answer = each;
  }
  return answer;
}

const runTailscale: RunTailscale = (file, args, env) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        env,
        killSignal: "SIGKILL",
        maxBuffer: STATUS_MAX_BYTES,
        timeout: STATUS_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error === null) return resolve({ status: "read", text: stdout });
        const code: unknown = (error as { readonly code?: unknown }).code;
        resolve({
          status: code === "ENOENT" || code === "ENOTDIR" ? "not-installed" : "failed",
        });
      },
    );
  });
