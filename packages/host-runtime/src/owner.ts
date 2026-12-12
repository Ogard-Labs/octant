import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import type { Stats } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  decodeOwnerReceipt,
  encodeOwnerReceipt,
  type HostRuntimeOwnerReceipt,
  type HostRuntimeServiceMode,
} from "./ownerReceipt";
import type { HostRuntimePaths } from "./paths";
import type { HostLogReadResult } from "./logs";
import type { HostRuntimeDiagnostics } from "./diagnostics";

import { MAX_CONTROL_MESSAGE_BYTES, respondToHostControlLine } from "./ownerControlProtocol";
const execFileAsync = promisify(execFile);

export type HostRuntimeOwnershipErrorCode =
  | "ambiguous-owner-node"
  | "owner-unhealthy"
  | "owner-incompatible"
  | "owner-bind-failed"
  | "unsafe-owner-artifact";

export class HostRuntimeOwnershipError extends Error {
  readonly code: HostRuntimeOwnershipErrorCode;
  readonly path: string | undefined;

  constructor(code: HostRuntimeOwnershipErrorCode, message: string, path?: string) {
    super(message);
    this.name = "HostRuntimeOwnershipError";
    this.code = code;
    this.path = path;
  }
}

export interface AcquireHostRuntimeOwnerOptions {
  readonly paths: HostRuntimePaths;
  readonly hostId: string;
  readonly instanceId: string;
  readonly serverVersion: string;
  readonly wireVersion: string;
  readonly serviceMode: HostRuntimeServiceMode;
  readonly processStart: string;
  readonly pid?: number;
  readonly now?: () => string;
  readonly afterSocketBound?: () => void | Promise<void>;
  readonly afterStaleArtifactsQuarantined?: () => void | Promise<void>;
  readonly beforePersistence?: () => void | Promise<void>;
  /** Test seam: runs after a socket-less secret is seen and before it is moved. */
  readonly beforeSocketlessSecretQuarantine?: () => void | Promise<void>;
  readonly onStopRequested?: () => void | Promise<void>;
  readonly onControlRequest?: (
    request: HostRuntimeLocalControlRequest,
  ) => HostRuntimeControlPayload | undefined | Promise<HostRuntimeControlPayload | undefined>;
  readonly processAlive?: (pid: number, processStart: string) => boolean | Promise<boolean>;
}

export type HostRuntimeLocalControlRequest =
  | { readonly type: "status"; readonly principal: "local" }
  | { readonly type: "stop"; readonly principal: "local" }
  | { readonly type: "diagnostics"; readonly principal: "local" }
  | {
      readonly type: "logs";
      readonly principal: "local";
      readonly since?: string;
      readonly limit?: number;
      readonly follow?: boolean;
    }
  | { readonly type: "backup"; readonly principal: "local"; readonly label?: string }
  | { readonly type: "restore"; readonly principal: "local" };

export type HostRuntimeBackupOutcome =
  | {
      readonly outcome: "created";
      readonly path: string;
      readonly migrationVersion: number;
      readonly journalHead: number;
      readonly byteLength: number;
    }
  | { readonly outcome: "failed"; readonly code: string };

export interface HostRuntimeRestoreOutcome {
  readonly outcome: "refused-online";
  readonly guidance: string;
}

export interface HostRuntimeControlPayload {
  readonly diagnostics?: HostRuntimeDiagnostics;
  readonly logs?: HostLogReadResult;
  readonly backup?: HostRuntimeBackupOutcome;
  readonly restore?: HostRuntimeRestoreOutcome;
}

export interface HostRuntimeControlResponse extends HostRuntimeControlPayload {
  readonly ok?: boolean;
  readonly owner?: unknown;
  readonly error?: string;
}

export interface HostRuntimeOwner {
  readonly kind: "owner";
  readonly receipt: HostRuntimeOwnerReceipt;
  release(): Promise<void>;
}

export interface HostRuntimeAttachment {
  readonly kind: "attached";
  readonly owner: HostRuntimeOwnerReceipt;
  request(request: HostRuntimeLocalControlRequest): Promise<HostRuntimeControlResponse | undefined>;
  requestStop(): Promise<boolean>;
}

export type HostRuntimeOwnerResult = HostRuntimeOwner | HostRuntimeAttachment;

export async function acquireHostRuntimeOwner(
  options: AcquireHostRuntimeOwnerOptions,
): Promise<HostRuntimeOwnerResult> {
  const expectedOwner = { hostId: options.hostId, wireVersion: options.wireVersion };
  const processAlive = options.processAlive ?? defaultProcessAlive;
  const existing = await safeLstat(options.paths.socketPath);
  if (existing !== undefined) {
    if (!existing.isSocket() || existing.uid !== options.paths.uid) {
      throw new HostRuntimeOwnershipError(
        "ambiguous-owner-node",
        "Octant found an unsafe or ambiguous control-socket path.",
        options.paths.socketPath,
      );
    }
    const attached = await tryAttach(options.paths, expectedOwner);
    if (attached !== undefined) return attached;
    // The attachment wait exists for an owner still initializing. A new owner
    // listens before it writes its secret, and quarantine moves the receipt
    // first, so a contender that finds the receipt missing still waits and
    // attaches to the winner — only a socket already proven dead skips it.
    if (!(await ownerIsProvablyDead(options.paths, expectedOwner, processAlive))) {
      const initializingOwner = await waitForAttachment(options.paths, expectedOwner);
      if (initializingOwner !== undefined) return initializingOwner;
    }
    // A shutting-down owner may finish unlinking its socket while we waited;
    // re-stat before treating a missing receipt as an unhealthy live socket.
    const remainingSocket = await safeLstat(options.paths.socketPath);
    if (remainingSocket === undefined) {
      await recoverSocketlessStaleOwner(
        options.paths,
        expectedOwner,
        processAlive,
        options.beforeSocketlessSecretQuarantine,
      );
    } else {
      if (!remainingSocket.isSocket() || remainingSocket.uid !== options.paths.uid) {
        throw new HostRuntimeOwnershipError(
          "ambiguous-owner-node",
          "Octant found an unsafe or ambiguous control-socket path.",
          options.paths.socketPath,
        );
      }
      const staleReceipt = await readVerifiedStaleReceipt(options.paths, expectedOwner);
      if (staleReceipt === undefined) {
        throw new HostRuntimeOwnershipError(
          "owner-unhealthy",
          "Octant found an unreachable owner socket without a valid receipt.",
          options.paths.socketPath,
        );
      }
      if (await processAlive(staleReceipt.receipt.pid, staleReceipt.receipt.processStart)) {
        throw new HostRuntimeOwnershipError(
          "owner-unhealthy",
          "Octant owner is present but its authenticated control endpoint is unavailable.",
          options.paths.socketPath,
        );
      }
      await quarantineStaleOwner(
        options.paths,
        staleReceipt,
        fileIdentity(remainingSocket),
        options.afterStaleArtifactsQuarantined,
      );
    }
  } else {
    await recoverSocketlessStaleOwner(
      options.paths,
      expectedOwner,
      processAlive,
      options.beforeSocketlessSecretQuarantine,
    );
  }

  const controlSecret = randomBytes(32).toString("base64url");
  const receipt: HostRuntimeOwnerReceipt = {
    schemaVersion: 1,
    hostId: options.hostId,
    instanceId: options.instanceId,
    endpoint: options.paths.socketPath,
    pid: options.pid ?? process.pid,
    processStart: options.processStart,
    serverVersion: options.serverVersion,
    wireVersion: options.wireVersion,
    serviceMode: options.serviceMode,
    nonceDigest: createHash("sha256").update(controlSecret).digest("hex"),
    createdAt: (options.now ?? (() => new Date().toISOString()))(),
  };
  const server = createControlServer(
    receipt,
    controlSecret,
    options.onStopRequested,
    options.onControlRequest,
  );
  let socketIdentity: FileIdentity | undefined;
  let secretIdentity: FileIdentity | undefined;
  let secretWritten = false;
  try {
    await listen(server, options.paths.socketPath);
    socketIdentity = fileIdentity(await lstat(options.paths.socketPath));
    await options.afterSocketBound?.();
    secretIdentity = await writeExclusiveSecret(options.paths.controlSecretPath, controlSecret);
    secretWritten = true;
    await chmod(options.paths.socketPath, 0o600);
    socketIdentity = fileIdentity(await lstat(options.paths.socketPath));
    await writeReceipt(options.paths.ownerReceiptPath, receipt);
    await options.beforePersistence?.();
  } catch (error) {
    await close(server);
    await unlinkIfSame(options.paths.socketPath, socketIdentity);
    await unlinkReceiptIfOwned(options.paths.ownerReceiptPath, receipt.instanceId);
    if (secretWritten) await unlinkIfSame(options.paths.controlSecretPath, secretIdentity);
    if (isAddressInUse(error)) {
      const attached = await waitForAttachment(options.paths, expectedOwner);
      if (attached !== undefined) return attached;
      throw new HostRuntimeOwnershipError(
        "owner-unhealthy",
        "Octant lost the owner race but could not attach to the winning process.",
        options.paths.socketPath,
      );
    }
    if (error instanceof HostRuntimeOwnershipError) throw error;
    throw new HostRuntimeOwnershipError(
      "owner-bind-failed",
      `Octant could not acquire runtime ownership: ${safeMessage(error)}`,
      options.paths.socketPath,
    );
  }

  let released = false;
  return Object.freeze({
    kind: "owner" as const,
    receipt: Object.freeze(receipt),
    release: async () => {
      if (released) return;
      released = true;
      await close(server);
      await unlinkIfSame(options.paths.socketPath, socketIdentity);
      await unlinkReceiptIfOwned(options.paths.ownerReceiptPath, receipt.instanceId);
      await unlinkIfSame(options.paths.controlSecretPath, secretIdentity);
    },
  });
}

export async function readHostRuntimeProcessStart(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const fact = await tryReadProcessStart(pid, platform);
  if (fact === undefined) {
    throw new HostRuntimeOwnershipError(
      "owner-unhealthy",
      "Octant could not determine the local process-start identity.",
    );
  }
  return fact;
}

interface ExpectedOwnerFacts {
  readonly hostId: string;
  readonly wireVersion: string;
}

interface VerifiedStaleReceipt {
  readonly receipt: HostRuntimeOwnerReceipt;
  readonly receiptIdentity: FileIdentity;
}

interface VerifiedStaleOwner extends VerifiedStaleReceipt {
  readonly secretIdentity: FileIdentity;
}

type ProcessAlive = (pid: number, processStart: string) => boolean | Promise<boolean>;

async function tryAttach(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
): Promise<HostRuntimeAttachment | undefined> {
  let secret: string;
  try {
    const metadata = await lstat(paths.controlSecretPath);
    if (!metadata.isFile() || metadata.uid !== paths.uid || (metadata.mode & 0o077) !== 0) {
      throw new HostRuntimeOwnershipError(
        "unsafe-owner-artifact",
        "Octant found an unsafe control-secret artifact.",
        paths.controlSecretPath,
      );
    }
    secret = (await readFile(paths.controlSecretPath, "utf8")).trim();
  } catch (error) {
    if (error instanceof HostRuntimeOwnershipError) throw error;
    return undefined;
  }
  const status = await sendControlRequest(paths.socketPath, secret, {
    type: "status",
    principal: "local",
  });
  if (status === undefined) return undefined;
  if (status.ok !== true) {
    throw new HostRuntimeOwnershipError(
      "owner-unhealthy",
      "Octant found a live owner socket that rejected the persisted control authority.",
      paths.socketPath,
    );
  }
  if (status.owner === undefined) return undefined;
  const owner = decodeOwnerReceipt(JSON.stringify(status.owner));
  if (
    owner.endpoint !== paths.socketPath ||
    owner.hostId !== expected.hostId ||
    owner.wireVersion !== expected.wireVersion
  ) {
    throw new HostRuntimeOwnershipError(
      "owner-incompatible",
      "Octant owner identity, wire version, or control endpoint is incompatible.",
      paths.socketPath,
    );
  }
  return Object.freeze({
    kind: "attached" as const,
    owner,
    request: (request: HostRuntimeLocalControlRequest) =>
      sendControlRequest(paths.socketPath, secret, request),
    requestStop: async () => {
      const response = await sendControlRequest(paths.socketPath, secret, {
        type: "stop",
        principal: "local",
      });
      return response?.ok === true;
    },
  });
}

export async function requestHostRuntimeControl(
  paths: HostRuntimePaths,
  request: HostRuntimeLocalControlRequest,
): Promise<HostRuntimeControlResponse | undefined> {
  let secret: string;
  try {
    const metadata = await lstat(paths.controlSecretPath);
    if (!metadata.isFile() || metadata.uid !== paths.uid || (metadata.mode & 0o077) !== 0) {
      return { ok: false, error: "unauthorized" };
    }
    secret = (await readFile(paths.controlSecretPath, "utf8")).trim();
  } catch (error) {
    if (isMissing(error)) return undefined;
    return { ok: false, error: "unavailable" };
  }
  return sendControlRequest(paths.socketPath, secret, request);
}

async function waitForAttachment(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
): Promise<HostRuntimeAttachment | undefined> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const attached = await tryAttach(paths, expected);
    if (attached !== undefined) return attached;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return undefined;
}

/**
 * True only when every artifact agrees the recorded owner is gone: the secret
 * it wrote is still there, the socket refuses connections rather than timing
 * out, its receipt verifies, and its pid is dead. Anything less could be an
 * owner mid-initialization and still deserves the attachment wait.
 */
async function ownerIsProvablyDead(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
  processAlive: ProcessAlive,
): Promise<boolean> {
  if ((await safeLstat(paths.controlSecretPath)) === undefined) return false;
  if (!(await ownerSocketRefusesConnections(paths.socketPath))) return false;
  const stale = await readVerifiedStaleReceipt(paths, expected);
  if (stale === undefined) return false;
  return !(await processAlive(stale.receipt.pid, stale.receipt.processStart));
}

/**
 * True only when the kernel reports nothing listening on the socket —
 * connection refused, or the path gone between stat and connect — as distinct
 * from a timeout or any other failure, where a listener could still appear.
 */
async function ownerSocketRefusesConnections(path: string): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = createConnection(path);
    let settled = false;
    const finish = (refused: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(refused);
    };
    socket.setTimeout(1_000, () => finish(false));
    socket.once("error", (error: { readonly code?: unknown }) => {
      finish(error.code === "ECONNREFUSED" || error.code === "ENOENT");
    });
    socket.once("connect", () => finish(false));
  });
}

function createControlServer(
  receipt: HostRuntimeOwnerReceipt,
  secret: string,
  onStopRequested: (() => void | Promise<void>) | undefined,
  onControlRequest:
    | ((
        request: HostRuntimeLocalControlRequest,
      ) => HostRuntimeControlPayload | undefined | Promise<HostRuntimeControlPayload | undefined>)
    | undefined,
): Server {
  return createServer((socket) => {
    let buffer = "";
    let handled = false;
    socket.setEncoding("utf8");
    // A client that times out and closes its end before an async handler
    // replies raises EPIPE/ECONNRESET when we write back; swallow socket
    // errors so a disconnected control peer can never crash the host.
    socket.on("error", () => undefined);
    socket.setTimeout(2_000, () => socket.destroy());
    socket.on("data", (chunk) => {
      if (handled) return;
      buffer += chunk;
      if (Buffer.byteLength(buffer) > MAX_CONTROL_MESSAGE_BYTES) {
        handled = true;
        socket.destroy();
        return;
      }
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      handled = true;
      const line = buffer.slice(0, newline);
      void respondToHostControlLine(
        (value) => respond(socket, value),
        line,
        receipt,
        secret,
        onStopRequested,
        onControlRequest,
      ).catch(() => {
        if (!socket.destroyed) socket.destroy();
      });
    });
  });
}

function respond(socket: Socket, value: unknown): void {
  if (socket.destroyed || socket.writableEnded) return;
  const encoded = JSON.stringify(value);
  socket.end(
    Buffer.byteLength(encoded) > MAX_CONTROL_MESSAGE_BYTES
      ? `${JSON.stringify({ ok: false, error: "response-too-large" })}\n`
      : `${encoded}\n`,
  );
}

async function sendControlRequest(
  path: string,
  secret: string,
  request: HostRuntimeLocalControlRequest,
): Promise<HostRuntimeControlResponse | undefined> {
  return await new Promise((resolve) => {
    const socket = createConnection(path);
    let settled = false;
    let buffer = "";
    const finish = (value: HostRuntimeControlResponse | undefined) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setEncoding("utf8");
    socket.setTimeout(1_000, () => finish(undefined));
    socket.once("error", () => finish(undefined));
    socket.once("connect", () => {
      socket.write(`${JSON.stringify({ version: 1, secret, ...request })}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > MAX_CONTROL_MESSAGE_BYTES) {
        finish(undefined);
        return;
      }
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      try {
        finish(JSON.parse(buffer.slice(0, newline)) as HostRuntimeControlResponse);
      } catch {
        finish(undefined);
      }
    });
  });
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

async function writeExclusiveSecret(path: string, secret: string): Promise<FileIdentity> {
  await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
  let identity: FileIdentity | undefined;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(path, "wx", 0o600);
    identity = fileIdentity(await handle.stat());
    await handle.writeFile(`${secret}\n`, { encoding: "utf8" });
    await handle.chmod(0o600);
    identity = fileIdentity(await handle.stat());
    return identity;
  } catch (error) {
    if (handle !== undefined) {
      try {
        identity = fileIdentity(await handle.stat());
      } catch {
        // The exclusive handle no longer identifies a path we can safely remove.
      }
    }
    await unlinkIfSame(path, identity);
    throw new HostRuntimeOwnershipError(
      "unsafe-owner-artifact",
      `Octant could not create its exclusive control secret: ${safeMessage(error)}`,
      path,
    );
  } finally {
    await handle?.close();
  }
}

async function writeReceipt(path: string, receipt: HostRuntimeOwnerReceipt): Promise<void> {
  const directory = join(path, "..");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `.owner-${receipt.instanceId}.tmp`);
  await writeFile(temporary, encodeOwnerReceipt(receipt), { encoding: "utf8", mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}

async function readReceipt(path: string): Promise<HostRuntimeOwnerReceipt | undefined> {
  try {
    return decodeOwnerReceipt(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

async function readVerifiedStaleReceipt(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
): Promise<VerifiedStaleOwner | undefined> {
  try {
    const [receiptFile, secretFile] = await Promise.all([
      readPrivateOwnedFile(paths.ownerReceiptPath, paths.uid),
      readPrivateOwnedFile(paths.controlSecretPath, paths.uid),
    ]);
    const receipt = decodeOwnerReceipt(receiptFile.content);
    if (
      receipt.endpoint !== paths.socketPath ||
      receipt.hostId !== expected.hostId ||
      receipt.wireVersion !== expected.wireVersion ||
      receipt.nonceDigest !== createHash("sha256").update(secretFile.content.trim()).digest("hex")
    ) {
      return undefined;
    }
    return {
      receipt,
      receiptIdentity: receiptFile.identity,
      secretIdentity: secretFile.identity,
    };
  } catch {
    return undefined;
  }
}

async function readVerifiedReceipt(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
): Promise<VerifiedStaleReceipt | undefined> {
  try {
    const receiptFile = await readPrivateOwnedFile(paths.ownerReceiptPath, paths.uid);
    const receipt = decodeOwnerReceipt(receiptFile.content);
    if (
      receipt.endpoint !== paths.socketPath ||
      receipt.hostId !== expected.hostId ||
      receipt.wireVersion !== expected.wireVersion
    ) {
      return undefined;
    }
    return { receipt, receiptIdentity: receiptFile.identity };
  } catch {
    return undefined;
  }
}

async function readPrivateOwnedFile(
  path: string,
  uid: number,
): Promise<{ readonly content: string; readonly identity: FileIdentity }> {
  const handle = await open(path, "r");
  try {
    const metadata = await handle.stat();
    if (!metadata.isFile() || metadata.uid !== uid || (metadata.mode & 0o077) !== 0) {
      throw new HostRuntimeOwnershipError(
        "unsafe-owner-artifact",
        "Octant found an unsafe owner artifact.",
        path,
      );
    }
    return { content: await handle.readFile("utf8"), identity: fileIdentity(metadata) };
  } finally {
    await handle.close();
  }
}

async function quarantineStaleOwner(
  paths: HostRuntimePaths,
  stale: VerifiedStaleOwner,
  expectedSocket: FileIdentity,
  afterArtifactsQuarantined: (() => void | Promise<void>) | undefined,
): Promise<void> {
  try {
    // Move authority artifacts while the stale socket still excludes competing
    // owners. The receipt move is the recovery claim: any second contender then
    // fails closed before the socket pathname can be exposed.
    const { quarantine, suffix } = await quarantineStaleAuthority(paths, stale);
    await afterArtifactsQuarantined?.();
    await renameIfSame(paths.socketPath, join(quarantine, `owner-${suffix}.sock`), expectedSocket);
  } catch (error) {
    if (error instanceof HostRuntimeOwnershipError) throw error;
    throw new HostRuntimeOwnershipError(
      "ambiguous-owner-node",
      `Octant could not quarantine stale owner artifacts: ${safeMessage(error)}`,
      paths.socketPath,
    );
  }
}

async function recoverSocketlessStaleOwner(
  paths: HostRuntimePaths,
  expected: ExpectedOwnerFacts,
  processAlive: ProcessAlive,
  beforeSocketlessSecretQuarantine?: () => void | Promise<void>,
): Promise<void> {
  const [receiptNode, secretNode] = await Promise.all([
    safeLstat(paths.ownerReceiptPath),
    safeLstat(paths.controlSecretPath),
  ]);
  if (receiptNode === undefined && secretNode === undefined) return;
  if (receiptNode === undefined && secretNode !== undefined) {
    // A secret with no receipt and no socket names no live owner: only the
    // receipt can verify authority, and a live owner would hold the socket.
    // Whoever wrote it died mid-startup or mid-quarantine, so it is moved
    // aside rather than left to refuse every later start.
    await quarantineSocketlessSecret(paths, secretNode, beforeSocketlessSecretQuarantine);
    return;
  }
  if (receiptNode !== undefined && secretNode === undefined) {
    const staleReceipt = await readVerifiedReceipt(paths, expected);
    if (staleReceipt === undefined) {
      throw new HostRuntimeOwnershipError(
        "owner-unhealthy",
        "Octant found a socket-less owner receipt without verifiable identity.",
        paths.ownerReceiptPath,
      );
    }
    if (await processAlive(staleReceipt.receipt.pid, staleReceipt.receipt.processStart)) {
      throw new HostRuntimeOwnershipError(
        "owner-unhealthy",
        "Octant found a live owner whose runtime authority artifacts are unavailable.",
        paths.ownerReceiptPath,
      );
    }
    await quarantineStaleReceipt(paths, staleReceipt);
    return;
  }
  const stale = await readVerifiedStaleReceipt(paths, expected);
  if (stale === undefined) {
    throw new HostRuntimeOwnershipError(
      "owner-unhealthy",
      "Octant found socket-less owner artifacts without verifiable authority.",
      paths.ownerReceiptPath,
    );
  }
  if (await processAlive(stale.receipt.pid, stale.receipt.processStart)) {
    throw new HostRuntimeOwnershipError(
      "owner-unhealthy",
      "Octant found a live owner whose control socket is unavailable.",
      paths.ownerReceiptPath,
    );
  }
  await quarantineStaleAuthority(paths, stale);
}

async function quarantineStaleAuthority(
  paths: HostRuntimePaths,
  stale: VerifiedStaleOwner,
): Promise<{ readonly quarantine: string; readonly suffix: string }> {
  const { quarantine, suffix } = await quarantineStaleReceipt(paths, stale);
  await renameIfSame(
    paths.controlSecretPath,
    join(quarantine, `owner-${suffix}.secret`),
    stale.secretIdentity,
  );
  return { quarantine, suffix };
}

async function quarantineSocketlessSecret(
  paths: HostRuntimePaths,
  secretNode: Stats,
  beforeMove?: () => void | Promise<void>,
): Promise<void> {
  const quarantine = join(paths.runtimeDirectory, "quarantine");
  await mkdir(quarantine, { recursive: true, mode: 0o700 });
  // No receipt survives to name the instance, so the suffix carries a random
  // tag instead; orphans from several killed starts can coexist.
  const suffix = `${Date.now()}-orphan-${randomBytes(4).toString("hex")}`;
  const quarantined = join(quarantine, `owner-${suffix}.secret`);
  await beforeMove?.();
  // A peer may have bound the socket and written this secret since the
  // caller's first look. Moving it then would leave that owner unable to
  // authenticate status, stop, and attachment.
  if ((await safeLstat(paths.socketPath)) !== undefined) return;
  try {
    // A stopping owner removes its secret after its socket and receipt. If
    // that cleanup finishes here, the contender can proceed to the socket bind.
    const moved = await renameIfSame(
      paths.controlSecretPath,
      quarantined,
      fileIdentity(secretNode),
      {
        allowMissingSource: true,
      },
    );
    if (!moved) return;
  } catch (error) {
    if (error instanceof HostRuntimeOwnershipError) throw error;
    throw new HostRuntimeOwnershipError(
      "ambiguous-owner-node",
      `Octant could not quarantine a stale control secret: ${safeMessage(error)}`,
      paths.controlSecretPath,
    );
  }
  if ((await safeLstat(paths.socketPath)) === undefined) return;
  if ((await safeLstat(paths.controlSecretPath)) !== undefined) return;
  try {
    // link fails if the peer already replaced the secret, so this cannot
    // overwrite a newer file the way rename would.
    await link(quarantined, paths.controlSecretPath);
    await safeUnlink(quarantined);
  } catch (error) {
    if (isFileExists(error) || isMissing(error)) return;
    throw new HostRuntimeOwnershipError(
      "ambiguous-owner-node",
      `Octant could not restore a control secret a peer still owns: ${safeMessage(error)}`,
      paths.controlSecretPath,
    );
  }
}

function isFileExists(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "EEXIST"
  );
}

async function quarantineStaleReceipt(
  paths: HostRuntimePaths,
  stale: VerifiedStaleReceipt,
): Promise<{ readonly quarantine: string; readonly suffix: string }> {
  const quarantine = join(paths.runtimeDirectory, "quarantine");
  await mkdir(quarantine, { recursive: true, mode: 0o700 });
  // The receipt is the atomic recovery claim. Its data directory may be on
  // another filesystem from the fixed socket root, where rename would fail.
  const receiptQuarantine = join(dirname(paths.ownerReceiptPath), "quarantine");
  await mkdir(receiptQuarantine, { recursive: true, mode: 0o700 });
  const node = await lstat(receiptQuarantine);
  if (!node.isDirectory() || node.uid !== process.getuid?.() || (node.mode & 0o077) !== 0) {
    throw new HostRuntimeOwnershipError(
      "unsafe-owner-artifact",
      "Octant found an unsafe receipt quarantine directory.",
      receiptQuarantine,
    );
  }
  const suffix = `${Date.now()}-${stale.receipt.instanceId}`;
  await renameIfSame(
    paths.ownerReceiptPath,
    join(receiptQuarantine, `owner-${suffix}.json`),
    stale.receiptIdentity,
  );
  return { quarantine, suffix };
}

async function defaultProcessAlive(pid: number, expectedProcessStart: string): Promise<boolean> {
  if (!processExists(pid)) return false;
  const observed = await tryReadProcessState(pid, process.platform);
  // ps fails when the process exited after the signal probe; only a second
  // probe proves that, so any other failure keeps the owner counted as live.
  if (observed === undefined) return processExists(pid);
  // An aborted owner whose parent has not reaped it yet stays a zombie with
  // its original start time. Exit already closed its socket, so it can never
  // answer again and must not block the next start.
  if (observed.zombie) return false;
  // A recycled pid, including one now held by another user's process (where
  // the signal probe reports EPERM), carries a different start time.
  return observed.processStart === expectedProcessStart;
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { readonly code?: unknown }).code === "ESRCH"
    );
  }
}

async function tryReadProcessStart(
  pid: number,
  platform: NodeJS.Platform,
): Promise<string | undefined> {
  return (await tryReadProcessState(pid, platform))?.processStart;
}

async function tryReadProcessState(
  pid: number,
  platform: NodeJS.Platform,
): Promise<{ readonly processStart: string; readonly zombie: boolean } | undefined> {
  if (!Number.isSafeInteger(pid) || pid < 1 || (platform !== "darwin" && platform !== "linux")) {
    return undefined;
  }
  try {
    const { stdout } = await execFileAsync("/bin/ps", ["-o", "stat=,lstart=", "-p", String(pid)], {
      timeout: 1_000,
      maxBuffer: 4_096,
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    });
    const [state = "", ...startedAt] = stdout.trim().split(/\s+/);
    if (state === "" || startedAt.length === 0) return undefined;
    return { processStart: `${platform}:${startedAt.join(" ")}`, zombie: state.startsWith("Z") };
  } catch {
    return undefined;
  }
}

function isAddressInUse(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "EADDRINUSE"
  );
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

async function safeLstat(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { readonly code?: unknown }).code === "ENOENT"
    ) {
      return undefined;
    }
    throw error;
  }
}

interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
  readonly size: number;
}

function fileIdentity(stats: Stats): FileIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    // ctime alone has millisecond granularity, so an in-place replacement
    // written within the same tick could still match; the byte length keeps
    // cleanup bound to the exact artifact this owner published.
    ctimeMs: stats.ctimeMs,
    birthtimeMs: stats.birthtimeMs,
    size: stats.size,
  };
}

async function unlinkIfSame(path: string, expected: FileIdentity | undefined): Promise<void> {
  if (expected === undefined) return;
  const current = await safeLstat(path);
  if (sameFileIdentity(current, expected)) await safeUnlink(path);
}

function sameFileIdentity(current: Stats | undefined, expected: FileIdentity): boolean {
  return (
    current?.dev === expected.dev &&
    current.ino === expected.ino &&
    current.ctimeMs === expected.ctimeMs &&
    current.birthtimeMs === expected.birthtimeMs &&
    current.size === expected.size
  );
}

async function renameIfSame(
  from: string,
  to: string,
  expected: FileIdentity,
  options?: { readonly allowMissingSource: boolean },
): Promise<boolean> {
  const current = await safeLstat(from);
  if (current === undefined && options?.allowMissingSource) return false;
  if (!sameFileIdentity(current, expected)) {
    throw new HostRuntimeOwnershipError(
      "ambiguous-owner-node",
      "Octant owner artifacts changed during stale-owner verification.",
      from,
    );
  }
  try {
    await rename(from, to);
  } catch (error) {
    if (options?.allowMissingSource && isMissing(error) && (await safeLstat(from)) === undefined) {
      return false;
    }
    throw error;
  }
  return true;
}

async function unlinkReceiptIfOwned(path: string, instanceId: string): Promise<void> {
  const receipt = await readReceipt(path);
  if (receipt?.instanceId === instanceId) await safeUnlink(path);
}

async function safeUnlink(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (
      typeof error !== "object" ||
      error === null ||
      !("code" in error) ||
      (error as { readonly code?: unknown }).code !== "ENOENT"
    ) {
      throw error;
    }
  }
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown runtime failure";
}
