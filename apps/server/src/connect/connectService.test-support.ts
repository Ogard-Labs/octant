// The real Octant Connect service, in a process of its own on loopback, for
// the tests that hold a host to it. `apps/connect` runs under Bun, so it is
// started the way its own container starts it.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInMemoryExpoSecureStringStorage } from "@octant/client-runtime/expo-secure-device-key-store";
import { ConnectDevice } from "@octant/client-runtime/connect-device";
import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import { connectNameFrom } from "@octant/domain";
import { recordingFront } from "../hub/recordingFront.test-support";

const SERVICE = fileURLToPath(new URL("../../../connect/src/", import.meta.url));

export interface ConnectServiceProcess {
  readonly address: string;
  /** Runs one of the commands a person has on the server. */
  readonly admin: (...args: ReadonlyArray<string>) => string;
  /** A one-use code the server prints, typed where the app asks for one. */
  readonly code: (email: string) => string;
  /** The codes that were mailed, the newest last; none unless it was started with `mail`. */
  readonly mailed: ReadonlyArray<string>;
  readonly stop: () => Promise<void>;
  readonly start: () => Promise<void>;
  /** Empties every circle, as a data folder restored from before there was one. */
  readonly forgetCircles: () => void;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

/** A mail server on loopback that keeps the codes it is handed and delivers nothing. */
function mailServer(codes: string[]): Server {
  return createServer((socket) => {
    let text = "";
    let inMail = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 mail");
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      text += chunk.toString();
      for (;;) {
        const ending = inMail ? "\r\n.\r\n" : "\r\n";
        const end = text.indexOf(ending);
        if (end < 0) return;
        const said = text.slice(0, end);
        text = text.slice(end + ending.length);
        if (inMail) {
          const words = Buffer.from(said.split("\r\n\r\n")[1] ?? "", "base64").toString();
          const code = /^Your code is (\d{4} \d{4})/.exec(words)?.[1];
          if (code !== undefined) codes.push(code);
        }
        inMail = !inMail && said === "DATA";
        say(inMail ? "354 go on" : "250 ok");
      }
    });
  });
}

export async function startConnectService(
  cleanups: Array<() => Promise<void> | void>,
  options: {
    readonly emails: ReadonlyArray<string>;
    readonly environment?: Readonly<Record<string, string>>;
    /** The front before the service, for a test that looks at what passes it. */
    readonly front?: (servicePort: () => number) => Promise<number>;
    /** What the address calls this computer. A browser makes no passkey for a number. */
    readonly host?: "localhost";
    readonly mail?: true;
  },
): Promise<ConnectServiceProcess> {
  const dataDir = mkdtempSync(join(tmpdir(), "octant-connect-host-"));
  // The front holds the address for the whole test, so nothing else can take it
  // while the service is away. The service listens on a new free port each start.
  let servicePort = 0;
  const front =
    options.front ?? (async (port: () => number) => (await recordingFront(port, cleanups)).port);
  const address = `http://${options.host ?? "127.0.0.1"}:${String(await front(() => servicePort))}`;
  const mailed: string[] = [];
  const mail = options.mail === true ? mailServer(mailed) : undefined;
  if (mail !== undefined) cleanups.push(() => void mail.close());
  const [first = "", ...others] = options.emails;
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: dataDir,
    OCTANT_CONNECT_DATA_DIR: dataDir,
    OCTANT_CONNECT_ADDRESS: address,
    OCTANT_CONNECT_HOST: "127.0.0.1",
    OCTANT_CONNECT_PORT: "0",
    OCTANT_CONNECT_SERVER_CODES: "1",
    OCTANT_CONNECT_FIRST_EMAIL: first,
    ...(mail === undefined
      ? {}
      : {
          OCTANT_CONNECT_SMTP_HOST: "127.0.0.1",
          OCTANT_CONNECT_SMTP_PORT: String(await listen(mail)),
          OCTANT_CONNECT_SMTP_SECURITY: "none",
          OCTANT_CONNECT_SMTP_FROM: "octant@example.com",
        }),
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
        const listening = /listening on http:\/\/127\.0\.0\.1:(\d+)\n/.exec(said)?.[1];
        if (listening === undefined) return;
        servicePort = Number(listening);
        resolve();
      };
      started.stdout.on("data", heard);
      started.stderr.on("data", heard);
      started.once("exit", () => reject(new Error(`Octant Connect did not start: ${said}`)));
    });
  };
  const stop = async () => {
    const running = child;
    child = undefined;
    servicePort = 0;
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
    mailed,
    stop,
    start,
    forgetCircles: () => {
      const database = JSON.stringify(join(dataDir, "connect.sqlite"));
      const script = `import { Database } from "bun:sqlite"; new Database(${database}).run("DELETE FROM circles");`;
      execFileSync("bun", ["-e", script]);
    },
  };
}

/** A key as a paired device holds one. */
export function pairingKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = publicKey.export({ format: "der", type: "spki" });
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  return {
    asCryptoKeyPair: () => ({
      publicKey: publicKey.toCryptoKey(algorithm, true, ["verify"]),
      privateKey: privateKey.toCryptoKey(algorithm, false, ["sign"]),
    }),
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

/** Signs a phone in as the app itself does, with a key of its own. */
export async function signPhoneIn(at: ConnectServiceProcess, email: string) {
  const phone = new ConnectDevice({
    storage: createInMemoryExpoSecureStringStorage(),
    fetch,
    name: () => connectNameFrom("Phone", "Phone"),
    platform: "ios",
  });
  const looked = await phone.look(at.address);
  if (looked.status !== "ok") throw new Error(looked.kind);
  const refusal =
    (await phone.askEmailCode(looked.value, decodeUserEmailAddress(email))) ??
    (await phone.enterCode(at.code(email)));
  if (refusal !== undefined) throw new Error(refusal);
  return phone;
}
