import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { isOutsideDriverHostConfined } from "@octant/plugin-host/activation";
import type { CloudMachineHttpsPort } from "@octant/plugin-api/cloud-machine-target";
import {
  CLOUD_MACHINE_WORKER_MESSAGE_BYTES,
  CLOUD_MACHINE_WORKER_PROTOCOL,
  CLOUD_MACHINE_WORKER_REQUEST_BYTES,
  CloudMachineWorkerMessage,
  CloudMachineWorkerRequest,
  type CloudMachineWorkerActResult,
  type CloudMachineWorkerCreateResult,
  type CloudMachineWorkerHttpsResponse,
} from "@octant/plugin-api/cloud-machine-worker";
import type {
  ExtensionPackageStore,
  ExtensionVersionReference,
} from "../extensions/extensionPackageStore";
import type { ExtensionSupervisor, OutsideDriverRuntime } from "../extensions/extensionSupervisor";

const decodeMessage = Schema.decodeUnknownSync(CloudMachineWorkerMessage);
const decodeRequest = Schema.decodeUnknownSync(CloudMachineWorkerRequest);

const DEFAULT_CREATE_DEADLINE_MS = 180_000;
const DEFAULT_ACT_DEADLINE_MS = 120_000;
const MAX_CONCURRENT_HTTPS_REQUESTS = 4;

type CloudMachineWorkerActRequest =
  | Omit<Extract<CloudMachineWorkerRequest, { readonly act: "create" }>, "protocol">
  | Omit<Exclude<CloudMachineWorkerRequest, { readonly act: "create" }>, "protocol">;

export interface CloudMachineWorkerProcessOptions {
  readonly store: Pick<ExtensionPackageStore, "verifiedModuleEntry">;
  readonly supervisor: Pick<ExtensionSupervisor, "startInteractive"> | undefined;
  readonly runtime: OutsideDriverRuntime | undefined;
  readonly workerEntryPoint: string;
  readonly platform: NodeJS.Platform;
  /**
   * Required on Windows (`win32`): third-party `cloud-machine-target` workers
   * never launch unconfined there, so `win32` fails closed unless the packaged
   * AppContainer + Job Object launcher (`octant-windows-confine.exe`) is
   * available.
   */
  readonly windowsConfinementAvailable?: boolean;
  readonly createDeadlineMs?: number;
  readonly actDeadlineMs?: number;
}

export type CloudMachineWorkerOutcome =
  | { readonly kind: "create-result"; readonly result: CloudMachineWorkerCreateResult }
  | { readonly kind: "act-result"; readonly result: CloudMachineWorkerActResult }
  | { readonly kind: "failed" };

/**
 * Runs one finite confined cloud-machine act in an out-of-process worker
 * (macOS Seatbelt, Linux Bubblewrap + Landlock + process-deny seccomp, or
 * Windows AppContainer + kill-on-close Job Object) with no direct network,
 * exec, or fork. Provider calls pass through the host's
 * `CloudMachineHttpsPort`, which enforces declared hosts and attaches
 * credential values on the host side so secrets never reach the worker
 * process.
 */
export async function runCloudMachineWorker(
  options: CloudMachineWorkerProcessOptions,
  input: {
    readonly reference: ExtensionVersionReference;
    readonly componentId: string;
    readonly current: () => boolean;
    readonly https: CloudMachineHttpsPort;
    readonly request: CloudMachineWorkerActRequest;
  },
): Promise<CloudMachineWorkerOutcome> {
  const failed = { kind: "failed" } as const;
  let request: CloudMachineWorkerRequest;
  try {
    request = decodeRequest({
      ...input.request,
      protocol: CLOUD_MACHINE_WORKER_PROTOCOL,
    });
  } catch {
    return failed;
  }
  const serializedRequest = JSON.stringify(request);
  if (Buffer.byteLength(serializedRequest) > CLOUD_MACHINE_WORKER_REQUEST_BYTES) return failed;
  const runtime = options.runtime;
  const supervisor = options.supervisor;
  const platformSupported = isOutsideDriverHostConfined(
    options.platform,
    options.windowsConfinementAvailable === undefined
      ? undefined
      : { windowsConfinementAvailable: options.windowsConfinementAvailable },
  );
  if (!platformSupported || supervisor === undefined || runtime === undefined || !input.current()) {
    return failed;
  }
  const entry = await options.store.verifiedModuleEntry(
    input.reference,
    input.componentId,
    "cloud-machine-target",
  );
  if (entry === undefined || !input.current()) return failed;
  const temporaryBase =
    process.platform === "win32" ? realpathSync.native(tmpdir()) : await realpath(tmpdir());
  const rawTemporaryDirectory = await mkdtemp(join(temporaryBase, "octant-cloud-machine-worker-"));
  const temporaryDirectory =
    process.platform === "win32"
      ? realpathSync.native(rawTemporaryDirectory)
      : rawTemporaryDirectory;
  const controller = new AbortController();
  let stop: (() => Promise<void>) | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let authorityPoll: ReturnType<typeof setInterval> | undefined;
  const requests = new Set<Promise<void>>();
  try {
    if (!input.current()) return failed;
    const started = await supervisor.startInteractive(
      {
        ...input.reference,
        componentId: input.componentId,
        entryPoint: entry.entryPoint,
        command: runtime.path,
        args: [options.workerEntryPoint, entry.entryPoint],
        cwd: entry.packageRoot,
        env: {},
        effective: true,
        approved: true,
        authority: { kind: "trusted-extension", extensionId: input.reference.extensionId },
        sandbox: {
          kind: "cloud-machine",
          runtime: runtime.kind,
          instanceId: randomUUID(),
          packageRoot: entry.packageRoot,
          temporaryDirectory,
          workerEntryPoint: options.workerEntryPoint,
        },
      },
      controller.signal,
    );
    stop = started.process.stop;
    const stdin = started.process.stdin;
    const stdout = started.process.stdout;
    if (stdin === undefined || stdout === undefined || !input.current()) return failed;
    return await new Promise<CloudMachineWorkerOutcome>((resolve) => {
      let finished = false;
      let buffer = "";
      let totalBytes = 0;
      const seen = new Set<number>();
      const requestControllers = new Map<number, AbortController>();
      const finish = (value: CloudMachineWorkerOutcome) => {
        if (finished) return;
        finished = true;
        controller.abort();
        resolve(value);
      };
      const send = (value: unknown) => {
        if (!finished && !stdin.destroyed) stdin.write(`${JSON.stringify(value)}\n`);
      };
      const timeoutMs =
        request.act === "create"
          ? (options.createDeadlineMs ?? DEFAULT_CREATE_DEADLINE_MS)
          : (options.actDeadlineMs ?? DEFAULT_ACT_DEADLINE_MS);
      deadline = setTimeout(() => finish(failed), timeoutMs);
      authorityPoll = setInterval(() => {
        if (!input.current()) finish(failed);
      }, 100);
      stdin.on("error", () => finish(failed));
      stdout.on("error", () => finish(failed));
      stdout.setEncoding("utf8");
      stdout.on("data", (chunk: string) => {
        if (finished) return;
        totalBytes += Buffer.byteLength(chunk);
        buffer += chunk;
        if (
          totalBytes > CLOUD_MACHINE_WORKER_MESSAGE_BYTES * 2 ||
          Buffer.byteLength(buffer) > CLOUD_MACHINE_WORKER_MESSAGE_BYTES
        ) {
          finish(failed);
          return;
        }
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0 && !finished) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          let message: CloudMachineWorkerMessage;
          try {
            message = decodeMessage(JSON.parse(line));
          } catch {
            finish(failed);
            return;
          }
          if (!input.current()) {
            finish(failed);
            return;
          }
          if (message.kind === "https-cancel") {
            requestControllers.get(message.id)?.abort();
            continue;
          }
          if (message.kind !== "https-request") {
            finish(
              (request.act === "create" && message.kind === "create-result") ||
                (request.act !== "create" && message.kind === "act-result")
                ? message
                : failed,
            );
            return;
          }
          if (seen.has(message.id) || requests.size >= MAX_CONCURRENT_HTTPS_REQUESTS) {
            finish(failed);
            return;
          }
          seen.add(message.id);
          const requestController = new AbortController();
          const abortRequest = () => requestController.abort();
          if (controller.signal.aborted) {
            requestController.abort();
          } else {
            controller.signal.addEventListener("abort", abortRequest, { once: true });
          }
          requestControllers.set(message.id, requestController);
          const body =
            message.bodyBase64 === undefined
              ? undefined
              : new Uint8Array(Buffer.from(message.bodyBase64, "base64"));
          const call = input.https
            .request({
              method: message.method,
              url: message.url,
              ...(message.headers === undefined ? {} : { headers: message.headers }),
              ...(body === undefined ? {} : { body }),
              ...(message.credential === undefined ? {} : { credential: message.credential }),
              maxResponseBytes: message.maxResponseBytes,
              signal: requestController.signal,
            })
            .then(
              (result): CloudMachineWorkerHttpsResponse => ({
                kind: "https-response",
                id: message.id,
                result:
                  result.status === "answered"
                    ? {
                        status: "answered",
                        httpStatus: result.httpStatus,
                        headers: result.headers,
                        bodyBase64: Buffer.from(result.body).toString("base64"),
                      }
                    : result,
              }),
              (): CloudMachineWorkerHttpsResponse => ({
                kind: "https-response",
                id: message.id,
                result: { status: "failed", reason: "unreachable" },
              }),
            )
            .then((response) => {
              if (input.current()) send(response);
            })
            .finally(() => {
              controller.signal.removeEventListener("abort", abortRequest);
              requestControllers.delete(message.id);
              requests.delete(call);
            });
          requests.add(call);
        }
      });
      stdout.once("end", () => finish(failed));
      started.process.wait.then(
        () => finish(failed),
        () => finish(failed),
      );
      send(request);
    });
  } catch {
    return failed;
  } finally {
    controller.abort();
    if (deadline !== undefined) clearTimeout(deadline);
    if (authorityPoll !== undefined) clearInterval(authorityPoll);
    await stop?.();
    await Promise.allSettled(requests);
    await rm(temporaryDirectory, {
      recursive: true,
      force: true,
      ...(process.platform === "win32" ? { maxRetries: 10, retryDelay: 100 } : {}),
    });
  }
}
