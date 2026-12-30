import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHmac, randomBytes } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { Effect, Schema } from "effect";
import {
  ProviderFileReviewPath,
  type ProviderFileReviewSnapshot,
  type ProviderFileReviewRead,
} from "@octant/contracts/provider-file-review";
import type { ThreadWithCheckout, WindowId, ThreadId } from "@octant/contracts";
import type {
  CodeProviderFileReviewCall,
  CodeProviderFileReviewDecisionRequest,
  CodeProviderFileReviewResult,
} from "@octant/contracts/code-provider-file-review";
import type { GitService } from "./gitService";
import type { CodeOperationEventStore } from "./codeOperationEventStore";
import type { CodeOperationRuntimeOptions } from "./codeOperationRuntime";
import { liveCodeTestSourcePort } from "./codeDirectoryPort";
import { joinCodePath, parentCodePath, resolveContainedPath } from "./codePathConfinement";
import { secretGuardRefusal } from "../process/secretGuard";
import { sandboxCommandState } from "../process/sandboxRuntimePolicy";
import type {
  ProviderAcquireInput,
  ProviderDriver,
  ProviderSessionResume,
} from "@octant/provider-sdk/driver";

export interface CodeProviderFileReviewSession {
  readonly driver: ProviderDriver;
  readonly acquire: ProviderAcquireInput;
  readonly resume: ProviderSessionResume;
  readonly path: string;
  readonly scopeId?: string;
  readonly current: () => boolean;
  readonly decision?: CodeProviderFileReviewDecisionRequest;
  readonly revisionFor?: (
    file: ProviderFileReviewSnapshot,
  ) => Promise<{ revision: string; current: () => boolean } | undefined>;
}

type Source = {
  readonly thread: ThreadWithCheckout;
  readonly sessionId: ProviderSessionResume["sessionId"];
  readonly resumeCursor: ProviderSessionResume["resumeCursor"];
};

// The native operation addresses a path, so reject aliases, linked files and
// edits since the displayed comparison. Check metadata again at dispatch.
function fileVersion(path: string, deleted: boolean): string | undefined {
  try {
    const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    const name = deleted ? parentCodePath(path) : path;
    if (deleted ? file !== undefined : !file?.isFile() || file.nlink !== 1n) return undefined;
    const stat = deleted ? lstatSync(name, { bigint: true }) : file;
    if (!stat || (deleted && !stat.isDirectory()) || realpathSync.native(name) !== name)
      return undefined;
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
  } catch {
    return undefined;
  }
}

async function matchingFile(
  path: string,
  file: ProviderFileReviewSnapshot,
  source: "provider-turn" | "checkout-turn" = "provider-turn",
) {
  const edit = file.comparison;
  if (
    !edit ||
    edit.change === "opaque" ||
    !file.scopes.some((scope) => scope.id === edit.scopeId && scope.source === source)
  )
    return;
  const deleted = edit.change === "deleted";
  const stamp = fileVersion(path, deleted);
  if (stamp === undefined) return;
  if (!deleted) {
    const bytes = Buffer.from(edit.after);
    const handle = await liveCodeTestSourcePort.openFile(path);
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile ||
        stat.size !== bytes.length ||
        !bytes.equals(await handle.read(bytes.length + 1))
      )
        return;
    } finally {
      await handle.close();
    }
  }
  const current = () => fileVersion(path, deleted) === stamp;
  return current() ? { stamp, current } : undefined;
}

/** Host authority and the session lease stay outside every provider adapter. */
export function createCodeProviderFileReview(options: {
  readonly host: Pick<
    CodeOperationRuntimeOptions,
    | "persistence"
    | "windowAccess"
    | "resolveCheckoutRoot"
    | "resolveProviderDriver"
    | "isProviderModelAllowed"
    | "assignmentModelRefusal"
    | "acpPathPort"
    | "resolveProviderNativeSetup"
    | "resolveStrict"
    | "sessionAuthority"
  >;
  readonly saved?: { readonly git: GitService; readonly events: CodeOperationEventStore };
  readonly source: (threadId: ThreadId) => Source | undefined;
  readonly busy: (threadId: ThreadId) => boolean;
  readonly leases: Set<string>;
  readonly extraFoldersForThread: (thread: ThreadWithCheckout) => Promise<ReadonlyArray<string>>;
  readonly harnessAutoReview: (thread: ThreadWithCheckout) => boolean;
}) {
  const revisionKey = randomBytes(32);
  return async (
    windowId: WindowId,
    request: CodeProviderFileReviewCall,
    admissionCurrent: () => boolean,
    signal?: AbortSignal,
  ): Promise<CodeProviderFileReviewResult> => {
    const { host } = options;
    const deadline = Date.now() + 20_000;
    let timedOut = false;
    const wait = async <T>(value: PromiseLike<T> | T): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          Promise.resolve(value),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => {
                timedOut = true;
                reject(new Error("Provider read deadline"));
              },
              Math.max(0, deadline - Date.now()),
            );
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    const thread = host.persistence.readThreadWithCheckout(request.threadId);
    const access = host.windowAccess.currentProjectAccess;
    const refused = (
      reason: Extract<ProviderFileReviewRead, { status: "refused" }>["reason"],
    ): Extract<ProviderFileReviewRead, { status: "refused" }> => ({ status: "refused", reason });
    if (
      thread === undefined ||
      access === undefined ||
      !admissionCurrent() ||
      signal?.aborted ||
      !(await wait(host.windowAccess.canAccessProject(windowId, thread.projectId)).catch(
        () => false,
      ))
    )
      return refused("unauthorized");
    const effective = () => host.sessionAuthority?.effectiveThread(windowId, thread) ?? thread;
    const threadIdentity = JSON.stringify(thread);
    const current = () =>
      Date.now() < deadline &&
      admissionCurrent() &&
      !signal?.aborted &&
      access(windowId, thread.projectId) &&
      JSON.stringify(host.persistence.readThreadWithCheckout(thread.id)) === threadIdentity &&
      host.isProviderModelAllowed?.(thread) !== false &&
      host.assignmentModelRefusal?.(thread) === undefined;
    if (!current() || String(thread.checkoutId) !== String(request.checkoutId))
      return refused("stale");
    const driver = await wait(host.resolveProviderDriver(thread)).catch(() => undefined);
    if (!current()) return refused("stale");
    const cursor = options.source(thread.id)?.resumeCursor;
    const native =
      driver !== undefined &&
      (driver.fileReviewReads === true || driver.fileReview !== undefined) &&
      (!driver.fileReview?.available || (!!cursor && driver.fileReview.available(cursor)));
    const saved = options.saved;
    const snapshots = () => saved?.events.finalReviewCaptures(thread.id, thread.checkoutId) ?? [];
    const missing = () =>
      refused(driver?.fileReview?.available ? "cold-unavailable" : "unsupported");
    if (request.kind === "decide" && effective().executionPolicy === "plan")
      return refused("unauthorized");
    if (request.kind === "availability")
      return native || snapshots().some(({ capture }) => capture.changedFiles.total > 0)
        ? { status: "available" }
        : missing();
    const useSaved = !native || request.scopeId?.startsWith("checkout:") === true;
    if (useSaved && !saved) return missing();
    if (!Schema.is(ProviderFileReviewPath)(request.path)) return refused("path-refused");
    if (options.busy(thread.id) || options.leases.has(String(thread.id)))
      return refused("turn-running");
    options.leases.add(String(thread.id));
    try {
      const found = options.source(thread.id);
      const binding = found?.resumeCursor.binding;
      if (!useSaved && (!found || !binding)) return refused("no-session");
      const checkout = host.persistence.readCodeCheckout(request.checkoutId);
      if (
        checkout === undefined ||
        checkout.kind === "remote-root" ||
        checkout.availability !== "available"
      )
        return refused("unavailable");
      const checkoutIdentity = JSON.stringify(checkout);
      const sourceIdentity = JSON.stringify(found);
      const identityCurrent = () =>
        current() &&
        !options.busy(thread.id) &&
        JSON.stringify(options.source(thread.id)) === sourceIdentity &&
        JSON.stringify(host.persistence.readCodeCheckout(request.checkoutId)) === checkoutIdentity;
      const root = await wait(host.resolveCheckoutRoot(windowId, thread, checkout));
      if (
        !identityCurrent() ||
        root === undefined ||
        root === null ||
        root.rootCurrent?.() === false
      )
        return refused("stale");
      const providerRoot =
        thread.workingFolderId === undefined ? root.checkoutRoot : root.workingDirectory;
      if (
        providerRoot === undefined ||
        (!useSaved &&
          (!driver ||
            !binding ||
            !found ||
            binding.projectRoot !== providerRoot ||
            binding.mode !== THREAD_ROUTE.checkout ||
            String(binding.instanceId) !== String(thread.providerInstanceId) ||
            String(binding.sessionId) !== String(found.sessionId) ||
            String(binding.modelId) !== String(thread.modelId) ||
            found.resumeCursor.driverKind !== driver.kind))
      )
        return refused("stale");
      const paths = host.acpPathPort ?? liveCodeTestSourcePort;
      const pathRead = async <A>(read: () => Promise<A>): Promise<A> => {
        if (!identityCurrent()) throw new Error("Code file admission changed");
        const answer = await wait(read());
        if (!identityCurrent()) throw new Error("Code file admission changed");
        return answer;
      };
      const pathPort = {
        realpath: (path: string) => pathRead(() => paths.realpath(path)),
        lstat: (path: string) => pathRead(() => paths.lstat(path)),
        stat: (path: string) => pathRead(() => paths.stat(path)),
        readlink: (path: string) => pathRead(() => paths.readlink(path)),
      };
      const canonicalRoot = await pathPort.realpath(providerRoot).catch(() => undefined);
      if (!identityCurrent() || canonicalRoot === undefined || canonicalRoot !== providerRoot)
        return refused("path-refused");
      const absolute = joinCodePath(root.checkoutRoot, request.path);
      // The session is never reopened at a wider root to serve a file outside
      // its working-folder binding. Deleted files still need a contained parent.
      const pathProof = async () => {
        if (
          !identityCurrent() ||
          root.rootCurrent?.() === false ||
          secretGuardRefusal(absolute) !== undefined
        )
          return undefined;
        const existing = await resolveContainedPath(pathPort, canonicalRoot, absolute);
        if (!identityCurrent()) return undefined;
        if (existing !== undefined)
          return existing.stat.isFile && secretGuardRefusal(existing.canonical) === undefined
            ? JSON.stringify(existing)
            : undefined;
        try {
          await pathPort.lstat(absolute);
          return undefined;
        } catch (error) {
          if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT")
            return undefined;
        }
        const parent = await resolveContainedPath(
          pathPort,
          canonicalRoot,
          parentCodePath(absolute),
        );
        if (
          !identityCurrent() ||
          parent?.stat.isDirectory !== true ||
          secretGuardRefusal(parent.canonical) !== undefined
        )
          return undefined;
        return JSON.stringify({ missing: absolute, parent });
      };
      const proof = await pathProof();
      if (proof === undefined || !identityCurrent()) return refused("path-refused");
      const relativePath = absolute.slice(canonicalRoot.length + 1);
      if (
        !Schema.is(ProviderFileReviewPath)(relativePath) ||
        !absolute.startsWith(`${canonicalRoot}/`)
      )
        return refused("path-refused");
      if (useSaved && saved) {
        const scopesForFile = () =>
          snapshots()
            .reverse()
            .filter(({ capture }) =>
              capture.changedFiles.files.some(
                (file) =>
                  file.path === request.path && !file.binary && file.repository === undefined,
              ),
            )
            .slice(0, 64);
        const turns = scopesForFile();
        const scopes = turns.map(({ operationId, at }) => ({
          id: "checkout:" + operationId,
          label: "Checkout · " + new Date(at).toISOString().replace("T", " ").slice(0, 19) + " UTC",
          source: "checkout-turn" as const,
        }));
        const index =
          request.scopeId === undefined
            ? 0
            : scopes.findIndex((scope) => scope.id === request.scopeId);
        const turn = turns[index];
        const scope = scopes[index];
        if (!turn || !scope) return missing();
        const { capture, operationId } = turn;
        const snapshot = await wait(
          saved.git.readCapturedFile(
            {
              checkoutRoot: root.checkoutRoot,
              path: request.path,
              from: capture.baseline,
              to: capture.tree,
            },
            signal,
          ),
        );
        if (!snapshot || !identityCurrent() || (await pathProof()) !== proof)
          return refused("unavailable");
        const { before, after, change } = snapshot;
        const file: ProviderFileReviewSnapshot = {
          path: request.path,
          scopes,
          checkpoint: before,
          anchors: [],
          comparison: { scopeId: scope.id, change, before, after },
        };
        const disk = await matchingFile(absolute, file, "checkout-turn").catch(() => undefined);
        const reviewed = turn.reviewed.has(request.path);
        const policy = effective().executionPolicy;
        const modeMatches = () =>
          change === "deleted" || Boolean(lstatSync(absolute).mode & 0o111) === snapshot.executable;
        const stillCurrent = () =>
          identityCurrent() &&
          root.rootCurrent?.() !== false &&
          secretGuardRefusal(absolute) === undefined &&
          effective().executionPolicy === policy;
        if (!stillCurrent() || (await pathProof()) !== proof || !stillCurrent())
          return refused("stale");
        const revision =
          disk && modeMatches() && policy !== "plan" && !reviewed
            ? createHmac("sha256", revisionKey)
                .update(
                  JSON.stringify([
                    windowId,
                    threadIdentity,
                    checkoutIdentity,
                    operationId,
                    capture,
                    absolute,
                    proof,
                    disk.stamp,
                    policy,
                    snapshot,
                  ]),
                )
                .digest("hex")
            : undefined;
        if (request.kind !== "decide")
          return {
            status: "ready",
            file,
            ...(reviewed ? { reviewed: true as const } : {}),
            ...(revision ? { revision } : {}),
          };
        const valid = () =>
          stillCurrent() &&
          disk?.current() === true &&
          modeMatches() &&
          scopesForFile().some((t) => t.operationId === operationId && t.cursor === turn.cursor);
        if (!revision || revision !== request.revision || !valid()) return refused("stale");
        if (request.decision === "approve") {
          saved.events.append({
            threadId: thread.id,
            operationId,
            expectedCursor: turn.cursor,
            journaledAs: "host",
            event: { kind: "conversation-turn-file-reviewed", path: request.path },
          });
          return { status: "applied" };
        }
        const result = await saved.git.reverseCapturedFile(
          String(thread.checkoutId),
          {
            checkoutRoot: root.checkoutRoot,
            executionPolicy: policy,
            action: "reverse",
            patch: snapshot.patch,
            current: valid,
            beforeApply: async () => valid() && (await pathProof()) === proof && valid(),
          },
          signal,
        );
        return result?.status === "applied" ? { status: "applied" } : refused("stale");
      }
      if (!driver || !found || !binding) return refused("no-session");
      const posture = () => {
        const active = effective();
        // Match CheckoutTurnRunner even on legacy sandbox settings. A legacy
        // sandbox still confines Full access but launches without Strict.
        const sandbox = sandboxCommandState(thread.id);
        const strict =
          sandbox === undefined
            ? (host.resolveStrict?.(thread.id) ?? true)
            : sandbox.strict && !sandbox.legacy;
        const nativeSetup = host.resolveProviderNativeSetup?.(active);
        return {
          sandbox,
          resume: {
            executionPolicy: active.executionPolicy,
            strict,
            fullAccessSandbox: sandbox?.strict ?? active.fullAccessSandbox === true,
            autoApprove: options.harnessAutoReview(active),
            ...(nativeSetup === undefined ? {} : { nativeSetup }),
          },
        };
      };
      const live = driver.fileReview !== undefined;
      const extraFolders = live
        ? [
            ...new Set([...(await wait(options.extraFoldersForThread(thread))), root.checkoutRoot]),
          ].filter((folder) => folder !== providerRoot)
        : [];
      if (!identityCurrent()) return refused("stale");
      const launch = live ? posture() : { resume: { executionPolicy: "plan" as const } };
      const launchIdentity = JSON.stringify(launch);
      const answer = await readCodeProviderFileReviewSession(
        {
          driver,
          acquire: {
            instanceId: thread.providerInstanceId,
            mode: THREAD_ROUTE.checkout,
            projectRoot: providerRoot,
            extraFolders,
            permissionPersistence: thread.permissionPersistence,
          },
          resume: {
            sessionId: found.sessionId,
            resumeCursor: found.resumeCursor,
            ...launch.resume,
            modelId: thread.modelId,
            ...(thread.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: thread.modelOptionValues }),
            tools: [],
          },
          path: relativePath,
          ...(request.scopeId === undefined ? {} : { scopeId: request.scopeId }),
          ...(request.kind === "decide" ? { decision: request } : {}),
          revisionFor: async (file) => {
            const disk = await matchingFile(absolute, file).catch(() => undefined);
            if (!disk || (await pathProof()) !== proof) return;
            const revision = createHmac("sha256", revisionKey)
              .update(
                JSON.stringify([
                  windowId,
                  sourceIdentity,
                  checkoutIdentity,
                  launchIdentity,
                  extraFolders,
                  absolute,
                  proof,
                  disk.stamp,
                  file,
                ]),
              )
              .digest("hex");
            return { revision, current: disk.current };
          },
          current: () =>
            identityCurrent() &&
            (!live || JSON.stringify(posture()) === launchIdentity) &&
            root.rootCurrent?.() !== false &&
            secretGuardRefusal(absolute) === undefined,
        },
        signal,
      );
      if (
        !identityCurrent() ||
        (answer.status !== "applied" && (await pathProof()) !== proof) ||
        !identityCurrent()
      )
        return refused("stale");
      // The wire path names the selected checkout file, even when the native
      // session names it relative to a narrower working folder.
      return answer.status === "ready"
        ? { ...answer, file: { ...answer.file, path: request.path } }
        : answer;
    } catch {
      return refused(signal?.aborted ? "cancelled" : timedOut ? "timeout" : "unavailable");
    } finally {
      options.leases.delete(String(thread.id));
    }
  };
}

/** A live review borrows the bound session. A private read-only connection is
 * permitted only for providers whose checkpoint survives a cold resume. */
export async function readCodeProviderFileReviewSession(
  input: CodeProviderFileReviewSession,
  signal?: AbortSignal,
): Promise<CodeProviderFileReviewResult> {
  const controller = new AbortController();
  const cancelled = () => controller.abort();
  signal?.addEventListener("abort", cancelled, { once: true });
  if (signal?.aborted) controller.abort();
  const current = () => !controller.signal.aborted && input.current();
  const stale = (): Extract<ProviderFileReviewRead, { status: "refused" }> => ({
    status: "refused",
    reason: signal?.aborted ? "cancelled" : "stale",
  });
  const program = Effect.gen(function* () {
    if (!current()) return stale();
    const live = input.driver.fileReview;
    const decision = input.decision;
    if (live !== undefined) {
      if (decision && input.resume.executionPolicy === "plan")
        return { status: "refused", reason: "unauthorized" } as const;
      const target = {
        acquire: input.acquire,
        resume: input.resume,
        sessionId: input.resume.sessionId,
        path: input.path,
        signal: controller.signal,
        current,
      };
      const answer = yield* live.read({
        ...target,
        ...(input.scopeId === undefined ? {} : { scopeId: input.scopeId }),
      });
      if (!current()) return stale();
      if (answer.status === "refused") return answer;
      const file = answer.file;
      if (
        file.path !== input.path ||
        (input.scopeId !== undefined && input.scopeId !== file.comparison?.scopeId)
      )
        return stale();
      const revisionFor = input.revisionFor;
      const signed =
        answer.decidable && input.resume.executionPolicy !== "plan" && revisionFor
          ? yield* Effect.promise(() => revisionFor(file))
          : undefined;
      if (!current()) return stale();
      if (!decision)
        return { status: "ready", file, ...(signed ? { revision: signed.revision } : {}) } as const;
      if (
        !signed ||
        decision.scopeId !== file.comparison?.scopeId ||
        signed.revision !== decision.revision ||
        !signed.current()
      )
        return stale();
      const result = yield* live.decide({
        ...target,
        decision: decision.decision,
        scopeId: decision.scopeId,
        expected: file,
        current: () => current() && signed.current(),
      });
      return current() ? result : stale();
    }
    if (input.driver.kind === "mistral-vibe")
      return { status: "refused", reason: "cold-unavailable" } as const;
    if (decision) return { status: "refused", reason: "unsupported" } as const;
    if (input.driver.fileReviewReads !== true)
      return { status: "refused", reason: "unsupported" } as const;
    const connection = yield* input.driver.acquire({
      instanceId: input.acquire.instanceId,
      projectRoot: input.acquire.projectRoot,
      mode: THREAD_ROUTE.checkout,
      extraFolders: [],
    });
    // Register cleanup before checking a late acquire's authority. Resume can
    // partially open a native session even when it subsequently refuses.
    yield* Effect.addFinalizer(() =>
      connection.stop(input.resume.sessionId).pipe(
        Effect.timeoutOption(3_000),
        Effect.catchCause(() => Effect.void),
      ),
    );
    if (!current()) return stale();
    const read = connection.readFileReview;
    if (read === undefined) return { status: "refused", reason: "unsupported" } as const;
    const resumed = yield* connection
      .resume({
        ...input.resume,
        // A read never inherits Full access or native startup code from the
        // task it inspects. Plan also confines writes and child execution.
        executionPolicy: "plan",
        current,
        autoApprove: false,
        tools: [],
        nativeSetup: {
          subagents: false,
          webTools: false,
          skills: false,
          toolServers: false,
          hooks: false,
          projectCode: false,
        },
      })
      .pipe(Effect.catch(() => Effect.succeed(undefined)));
    if (!current()) return stale();
    if (resumed === undefined || String(resumed.sessionId) !== String(input.resume.sessionId))
      return { status: "refused", reason: "cold-unavailable" } as const;
    const answer = yield* read({
      sessionId: input.resume.sessionId,
      path: input.path,
      ...(input.scopeId === undefined ? {} : { scopeId: input.scopeId }),
      signal: controller.signal,
      current,
    });
    if (!current()) return stale();
    return answer.status === "ready" ? ({ status: "ready", file: answer.file } as const) : answer;
  });
  try {
    return await Effect.runPromise(
      program.pipe(
        Effect.timeout(12_000),
        Effect.catchTag("TimeoutError", () => {
          return Effect.succeed({ status: "refused", reason: "timeout" } as const);
        }),
        Effect.catchCause(() =>
          Effect.succeed(
            signal?.aborted
              ? ({ status: "refused", reason: "cancelled" } as const)
              : ({ status: "refused", reason: "unavailable" } as const),
          ),
        ),
        Effect.scoped,
      ),
      { signal: controller.signal },
    );
  } catch {
    return { status: "refused", reason: signal?.aborted ? "cancelled" : "unavailable" };
  } finally {
    controller.abort();
    signal?.removeEventListener("abort", cancelled);
  }
}
