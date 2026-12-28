import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  AggregateId,
  ProjectActionDirectory,
  ToolEgressLaunchId,
  type SafeNetworkPlace,
  type ToolEgressLaunch,
} from "@octant/contracts";
import { scriptedWorkflowJsonBytes } from "@octant/contracts/scripted-workflows";
import { forgeShellChanges } from "@octant/domain/forge-shell-change-policy";
import { folderAccessOf } from "@octant/domain/guardrail-policy";
import { remoteHostsNamedBy, registeredServerFor } from "@octant/domain/shield-server-policy";
import { toolEgressRuleLive } from "@octant/domain/tool-egress-policy";
import { Schema } from "effect";
import {
  isRepositoryTestEnvironmentName,
  MAX_REPOSITORY_TEST_TIMEOUT_MS,
} from "../checkout/repositoryTestProcessPort";
import type { RepositoryTestProcessResult } from "../checkout/repositoryTestRunner";
import type { NativeHarnessCompositionOptions } from "../harness/nativeHarnessComposition";
import type { ToolEgressRules } from "../harness/nativeHarnessEgressRules";
import type { ToolEgressProxyEndpointRequest } from "../harness/nativeHarnessEgressProxy";
import { admitNativeHarnessForgeCommand } from "../harness/nativeHarnessForgeCommand";
import {
  createNativeHarnessShell,
  type NativeHarnessShellOptions,
} from "../harness/nativeHarnessShell";
import { shellRunNeverStarted } from "../harness/nativeHarnessTools";
import {
  beginSandboxTurn,
  harnessShellNetwork,
  sandboxSelectionIsCurrent,
  withoutSandboxToolPolicy,
  type SandboxTurnPolicy,
} from "../process/sandboxRuntimePolicy";
import {
  materializeHarnessToolNetwork,
  resolveDefaultThreadEgressPolicy,
} from "../process/threadEgressPolicy";
import { attributeProjectPush } from "../shield/runtimeForgeChanges";
import type { ServerSshAccessServer } from "../shield/serverSshAccess";
import type {
  ScriptedWorkflowCommandEnd,
  ScriptedWorkflowCommandInput,
  ScriptedWorkflowCommandPort,
  ScriptedWorkflowCommandPreparation,
} from "./scriptedWorkflowCommandTypes";
import { redactScriptedWorkflowText } from "./scriptedWorkflowRedaction";

interface Location {
  readonly mode: FolderBoundRoute;
  readonly root: string;
  readonly extraRoots: ReadonlyArray<string>;
  readonly checkoutId?: string;
  /** Verify the actual receipt and external worktree inventory before the synchronous path check. */
  readonly verifyCheckout?: (signal?: AbortSignal) => Promise<boolean>;
  readonly strict: boolean;
  readonly keepSandbox: boolean;
  readonly servers: ReadonlyArray<ServerSshAccessServer>;
}

interface CommandHost {
  readonly location: (input: ScriptedWorkflowCommandInput) => Location | undefined;
  readonly shell: (projectId: string, network: "proxied" | "allow") => NativeHarnessShellOptions;
  readonly egress:
    | {
        readonly rules: Pick<
          ToolEgressRules,
          "sandboxRules" | "startWorkflowLaunch" | "threadTainted"
        >;
        readonly places: (projectId: string) => ReadonlyArray<SafeNetworkPlace>;
        readonly limitsOn: () => boolean;
        readonly endpoint: ToolEgressProxyEndpointRequest;
      }
    | undefined;
  readonly audit?: (
    projectId: string,
  ) => Pick<
    NativeHarnessCompositionOptions,
    "forgeChanges" | "tagSecretEgress" | "recordRemoteCommand"
  >;
}

const decodeId = Schema.decodeUnknownSync(AggregateId);
const decodeLaunch = Schema.decodeUnknownSync(ToolEgressLaunchId);
const directory = Schema.is(ProjectActionDirectory);
const maxOutput = 16 * 1024;

function tail(bytes: Uint8Array) {
  const text = redactScriptedWorkflowText(
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"),
  );
  // The journal and the IPC payload both pay for escapes. Keep the newest
  // complete characters, after redacting across stdout/stderr boundaries.
  let low = Math.max(0, text.length - maxOutput);
  let high = text.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (scriptedWorkflowJsonBytes(text.slice(mid)) > maxOutput) low = mid + 1;
    else high = mid;
  }
  if (low > 0 && text.charCodeAt(low) >= 0xdc00 && text.charCodeAt(low) <= 0xdfff) low++;
  return { output: text.slice(low), truncated: low > 0 };
}

function folderIdentity(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!isAbsolute(path) || !stat.isDirectory() || realpathSync.native(path) !== path)
    throw new Error("The command folder is no longer canonical.");
  return { path, device: String(stat.dev), inode: String(stat.ino) };
}

function placeName(place: SafeNetworkPlace) {
  const name =
    place.kind === "host"
      ? place.host
      : place.kind === "domain"
        ? "*." + place.domain
        : place.kind === "range"
          ? place.range
          : place.tag;
  return place.port === undefined ? name : `${name}:${place.port}`;
}

function policy(
  host: CommandHost,
  input: ScriptedWorkflowCommandInput,
  location: Location,
  turn: SandboxTurnPolicy,
) {
  const { root, extraRoots } = location;
  const { selection } = turn;
  if (!turn.current() || (selection !== undefined && !sandboxSelectionIsCurrent(selection))) return;
  const network = materializeHarnessToolNetwork(
    resolveDefaultThreadEgressPolicy({
      mode: location.mode,
      executionPolicy: folderAccessOf(input.level).executionPolicy,
      fullAccessSandbox:
        location.strict || location.keepSandbox || turn.strict === true || selection !== undefined,
    }),
  );
  if (network === "none" || (network === "proxied" && host.egress === undefined)) return;
  const identities = [folderIdentity(root), ...extraRoots.map(folderIdentity)];
  let cwd = root;
  if (input.folder !== ".") {
    for (const segment of input.folder.split("/")) {
      cwd = join(cwd, segment);
      identities.push(folderIdentity(cwd));
    }
  }
  const launch: ToolEgressLaunch = {
    launchId: decodeLaunch(input.operationId),
    threadId: decodeId(input.threadId ?? input.operationId),
    projectId: decodeId(input.projectId),
  };
  const egress = network === "proxied" ? host.egress : undefined;
  const reach = network === "allow" ? "unrestricted" : harnessShellNetwork(selection);
  const tainted =
    input.outsideContent ||
    (input.threadId !== undefined && egress?.rules.threadTainted(input.threadId) === true);
  const confirmed = input.outsideContent && input.level === "auto";
  const now = new Date().toISOString();
  const rules = (
    reach !== "rules" || (tainted && !confirmed) ? [] : (egress?.rules.sandboxRules(launch) ?? [])
  ).filter((rule) => rule.scope.kind !== "call" && toolEgressRuleLive(rule.expiresAt, now));
  const places = tainted || reach !== "rules" ? [] : (egress?.places(input.projectId) ?? []);
  const servers =
    selection?.policy.hostServices === "blocked" || reach === "none"
      ? []
      : remoteHostsNamedBy(input.command).flatMap((host) => {
          const server = registeredServerFor(location.servers, host);
          return server === undefined ? [] : [server];
        });
  const limits = egress?.limitsOn();
  const destinations = [
    ...new Set([
      ...(reach === "unrestricted" ? ["Unrestricted network"] : []),
      ...(reach === "public" ? ["Public network"] : []),
      ...rules.map((rule) => `${rule.host}:${rule.port}`),
      ...places.map(placeName),
      ...(selection?.policy.approvedDestinations ?? []).map((rule) => `${rule.host}:${rule.port}`),
      ...(selection?.policy.localServices ?? []).map(
        (service) => `${service.host === "::1" ? "[::1]" : service.host}:${service.port}`,
      ),
      ...servers.map((server) => "ssh " + server.alias),
    ]),
  ].sort();
  const policyDigest = createHash("sha256")
    .update(
      JSON.stringify({
        input,
        identities,
        network,
        destinations,
        strict: location.strict,
        kept: location.keepSandbox,
        checkout: location.checkoutId,
        mode: location.mode,
        limits,
        rules,
        places,
        servers,
        policy: selection?.policy,
        grants: selection?.context.rootIdentities,
        tainted,
      }),
    )
    .digest("hex");
  return {
    prepared: { status: "ready" as const, cwd, policyDigest, destinations },
    launch,
    rules,
    places,
    tainted,
    confirmed,
    network,
    egress,
    extraRoots,
  };
}

type Ready = Extract<ScriptedWorkflowCommandPreparation, { status: "ready" }>;
type Lifecycle = Parameters<ScriptedWorkflowCommandPort["execute"]>[2];

function matches(prepared: Ready, current: Ready | undefined): boolean {
  return (
    current?.policyDigest === prepared.policyDigest &&
    current.cwd === prepared.cwd &&
    JSON.stringify(current.destinations) === JSON.stringify(prepared.destinations)
  );
}

function admit(host: CommandHost, input: ScriptedWorkflowCommandInput) {
  if (
    (process.platform !== "linux" && process.platform !== "darwin") ||
    (input.level !== "auto" && input.level !== "full-access") ||
    !directory(input.folder) ||
    !Number.isSafeInteger(input.timeoutMs) ||
    input.timeoutMs <= 0 ||
    input.timeoutMs > MAX_REPOSITORY_TEST_TIMEOUT_MS ||
    !input.command.trim() ||
    input.command.includes("\0") ||
    Buffer.byteLength(input.command) > 8192 ||
    Object.keys(input.environment).length > 32 ||
    Object.entries(input.environment).some(
      ([name, value]) =>
        !isRepositoryTestEnvironmentName(name) ||
        value.includes("\0") ||
        Buffer.byteLength(value) > 4096,
    )
  )
    return;
  const location = host.location(input);
  if (
    !location ||
    (input.threadId !== undefined &&
      (location.mode !== THREAD_ROUTE.checkout ||
        location.checkoutId === undefined ||
        !location.verifyCheckout))
  )
    return;
  const admission = beginSandboxTurn({
    executionRoute: "workflow-command",
    workflowExecutionPolicy: folderAccessOf(input.level).executionPolicy,
    threadId: input.operationId,
    projectId: input.projectId,
    mode: location.mode,
    ...(input.threadId === undefined ? {} : { parentThreadId: input.threadId }),
    root: location.root,
    provider: "workflow-command",
  });
  if (admission.status !== "admitted") return;
  return { turn: admission.turn, location };
}

const refused = {
  status: "refused",
  message: "The reviewed command folder or its execution policy is unavailable.",
} as const;
const uncertain = {
  status: "uncertain",
  message: "The command may have run. Its result could not be verified.",
} as const;
const unsent = (message: string): ScriptedWorkflowCommandEnd => ({ status: "unsent", message });

async function execute(
  host: CommandHost,
  input: ScriptedWorkflowCommandInput,
  prepared: Ready,
  lifecycle: Lifecycle,
): Promise<ScriptedWorkflowCommandEnd> {
  let turn: SandboxTurnPolicy | undefined;
  let admitted = false;
  let spawnRefused = false;
  let started: number | undefined;
  let completed: RepositoryTestProcessResult | undefined;
  let elapsed = 0;
  let output: ReturnType<typeof tail> | undefined;
  let outsideContent = false;
  let refusal = "The host could not prepare the reviewed command.";
  let record:
    | Extract<
        ReturnType<typeof admitNativeHarnessForgeCommand>,
        { status: "admitted" }
      >["recordRan"]
    | undefined;
  const failure = () =>
    admitted ? uncertain : unsent(lifecycle.signal.aborted ? "Cancelled before launch." : refusal);
  try {
    if (lifecycle.signal.aborted) return failure();
    const held = admit(host, input);
    if (!held) return unsent(refused.message);
    turn = held.turn;
    const current = policy(host, input, held.location, turn);
    if (!current || !matches(prepared, current.prepared)) return unsent(refused.message);
    const { network, egress, launch, extraRoots } = current;
    const shell = host.shell(input.projectId, network);
    const audit = host.audit?.(input.projectId);
    const threadId = String(launch.threadId);
    const changes = await attributeProjectPush(
      forgeShellChanges(input.command),
      threadId,
      audit?.forgeChanges?.projectForge,
    );
    const native = createNativeHarnessShell({
      ...shell,
      sandboxPolicy: () => held.turn.selection,
      ...(egress === undefined
        ? {}
        : {
            egress: {
              scope: { threadId: launch.threadId, projectId: launch.projectId },
              launchId: () => launch.launchId,
              startLaunch: async () => {
                const started = await egress.rules.startWorkflowLaunch({
                  launch,
                  endpoint: egress.endpoint,
                  rules: current.rules,
                  places: current.places,
                  tainted: current.tainted,
                  confirmed: current.confirmed,
                  ...(held.turn.selection === undefined ? {} : { selection: held.turn.selection }),
                });
                if (started.status === "refused") return started;
                return {
                  status: "listening",
                  launch: {
                    proxy: started.launch.proxy,
                    finish: async () => {
                      const end = await started.launch.finish();
                      if (end.status === "summarized")
                        outsideContent = end.summary.bytesReceived > 0;
                      return end;
                    },
                  },
                };
              },
            },
          }),
      process: {
        executeShellScript: async (request, signal) => {
          const verify = held.location.verifyCheckout;
          const result = await shell.process.executeShellScript(
            {
              ...request,
              operationId: input.operationId,
              ...(verify === undefined
                ? {}
                : {
                    admitStart: async () => {
                      refusal = "The agent checkout no longer belongs to this command.";
                      return verify(signal);
                    },
                  }),
              onSpawnRefused: () => {
                spawnRefused = true;
              },
              onStarted: () => {
                lifecycle.onStarted();
                started = performance.now();
              },
              onCombinedOutput: (bytes) => {
                output = tail(bytes);
              },
            },
            signal,
          );
          elapsed =
            started === undefined ? 0 : Math.max(0, Math.round(performance.now() - started));
          completed = result;
          return result;
        },
      },
    });
    const run = await native.run({
      command: input.command,
      cwd: prepared.cwd,
      extraRoots,
      environment: input.environment,
      timeoutMs: input.timeoutMs,
      outputRetention: "newest",
      signal: lifecycle.signal,
      beforeLaunch: () => {
        refusal = "The command folder, permissions or destinations changed before launch.";
        const location = host.location(input);
        if (!location || !matches(prepared, policy(host, input, location, held.turn)?.prepared))
          return false;
        const forge = admitNativeHarnessForgeCommand({
          changes,
          threadId,
          command: input.command,
          fullAccess: input.level === "full-access",
          forge: audit?.forgeChanges,
        });
        if (forge.status === "refused") {
          refusal = forge.refusal.message;
          return false;
        }
        refusal = "The workflow no longer authorizes this launch.";
        if (lifecycle.signal.aborted || !lifecycle.beforeSpawn()) return false;
        record = forge.recordRan;
        admitted = true;
        return true;
      },
    });
    if (!admitted) return failure();
    // The public unavailable shape is also used when evidence is missing.
    // Only the OS refusal for this operation proves an admitted spawn failed.
    if (spawnRefused && started === undefined && shellRunNeverStarted(run)) {
      return unsent("The operating system could not start the command.");
    }
    const recorded = record?.(run.exitCode);
    record = undefined;
    if (
      recorded === "unavailable" ||
      audit?.recordRemoteCommand?.({
        threadId,
        command: input.command,
        status: run.status,
        exitCode: run.exitCode,
      }) === "unavailable" ||
      (network === "allow" &&
        audit?.tagSecretEgress?.({
          threadId,
          readerThreadIds: [threadId],
          command: input.command,
          workingDirectory: prepared.cwd,
        }) === "unavailable")
    )
      return uncertain;
    if (
      started === undefined ||
      completed === undefined ||
      output === undefined ||
      completed.termination === "unavailable" ||
      run.status === "unavailable"
    )
      return uncertain;
    return {
      status: "ended",
      outsideContent,
      result: {
        ...output,
        truncated: output.truncated || completed.outputTruncated === true,
        durationMs: elapsed,
        termination: completed.termination,
        exitCode: completed.exitCode,
        cleanupUncertain: completed.cleanupUncertain,
      },
    };
  } catch {
    record?.(undefined);
    return failure();
  } finally {
    await turn?.end();
  }
}

export function createScriptedWorkflowCommandPort(host: CommandHost): ScriptedWorkflowCommandPort {
  return {
    prepare: async (input) => {
      try {
        const held = admit(host, input);
        if (!held) return refused;
        try {
          if (held.location.verifyCheckout && !(await held.location.verifyCheckout()))
            return refused;
          return policy(host, input, held.location, held.turn)?.prepared ?? refused;
        } finally {
          await held.turn.end();
        }
      } catch {
        return refused;
      }
    },
    execute: (input, prepared, lifecycle) =>
      withoutSandboxToolPolicy(() =>
        execute(host, input, prepared, lifecycle).catch(() => uncertain),
      ),
  };
}
