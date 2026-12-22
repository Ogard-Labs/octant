// The real Octant Connect service, in a process of its own on loopback, for
// the tests that hold a host to it. `apps/connect` runs under Bun and no app
// imports another, so it is started the way its own container starts it.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONNECT_ROUTES,
  decodeConnectEmailSignInStarted,
  decodeConnectSignedIn,
} from "@octant/contracts/octant-connect";
import { ConnectClient } from "./connectClient";
import { ConnectKey } from "./connectKey";

const SERVICE = fileURLToPath(new URL("../../../connect/src/", import.meta.url));

export interface ConnectServiceProcess {
  readonly address: string;
  /** Runs one of the commands a person has on the server. */
  readonly admin: (...args: ReadonlyArray<string>) => string;
  /** A one-use code the server prints, typed where the app asks for one. */
  readonly code: (email: string) => string;
  readonly stop: () => Promise<void>;
  readonly start: () => Promise<void>;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

export async function startConnectService(
  cleanups: Array<() => Promise<void> | void>,
  options: {
    readonly emails: ReadonlyArray<string>;
    readonly environment?: Readonly<Record<string, string>>;
    /** Puts a front before the service; its port is the one the address names. */
    readonly front?: (port: number) => Promise<number>;
  },
): Promise<ConnectServiceProcess> {
  const dataDir = mkdtempSync(join(tmpdir(), "octant-connect-host-"));
  const port = await freePort();
  const address = `http://127.0.0.1:${String((await options.front?.(port)) ?? port)}`;
  const [first = "", ...others] = options.emails;
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: dataDir,
    OCTANT_CONNECT_DATA_DIR: dataDir,
    OCTANT_CONNECT_ADDRESS: address,
    OCTANT_CONNECT_HOST: "127.0.0.1",
    OCTANT_CONNECT_PORT: String(port),
    OCTANT_CONNECT_SERVER_CODES: "1",
    OCTANT_CONNECT_FIRST_EMAIL: first,
    ...options.environment,
  };
  let child: ChildProcess | undefined;
  const start = async () => {
    const started = spawn("bun", [join(SERVICE, "main.ts")], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = started;
    await new Promise<void>((resolve, reject) => {
      let said = "";
      const heard = (chunk: Buffer) => {
        said += chunk.toString();
        if (said.includes("listening on")) resolve();
      };
      started.stdout.on("data", heard);
      started.stderr.on("data", heard);
      started.once("exit", () => reject(new Error(`Octant Connect did not start: ${said}`)));
    });
  };
  const stop = async () => {
    const running = child;
    child = undefined;
    if (running === undefined || running.exitCode !== null) return;
    const ended = new Promise((resolve) => running.once("exit", resolve));
    running.kill("SIGTERM");
    await ended;
  };
  const admin = (...args: ReadonlyArray<string>) =>
    execFileSync("bun", [join(SERVICE, "adminCli.ts"), ...args], { env, encoding: "utf8" }).trim();
  cleanups.push(async () => {
    await stop();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await start();
  for (const email of others) admin("add", email);
  return {
    address,
    admin,
    code: (email) => admin("code", email).split("\n")[0] ?? "",
    stop,
    start,
  };
}

/** A key as a paired device holds one. */
export function pairingKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = publicKey.export({ format: "der", type: "spki" });
  return {
    pem: String(publicKey.export({ format: "pem", type: "spki" })).trim(),
    spki: der.toString("base64url"),
    fingerprint: createHash("sha256").update(der).digest("hex"),
    sign: (payload: string) =>
      sign("sha256", Buffer.from(payload), {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
  };
}
export type PairingKey = ReturnType<typeof pairingKey>;

/** Signs a phone in with a Connect key of its own, as the app does. */
export async function signPhoneIn(at: ConnectServiceProcess, email: string): Promise<ConnectKey> {
  const client = new ConnectClient({ fetch, now: Date.now });
  const { key } = ConnectKey.make();
  const started = await client.ask({
    address: at.address,
    method: "POST",
    path: CONNECT_ROUTES.signInEmail,
    body: {
      registration: { publicKey: key.publicKey, name: "Phone", platform: "ios", role: "device" },
      email,
    },
    decode: decodeConnectEmailSignInStarted,
  });
  if (started.status !== "ok") throw new Error(started.kind);
  const done = await client.ask({
    address: at.address,
    method: "POST",
    path: CONNECT_ROUTES.signInComplete,
    body: { requestId: started.value.requestId, code: at.code(email) },
    key,
    decode: decodeConnectSignedIn,
  });
  if (done.status !== "ok") throw new Error(done.kind);
  return key;
}
