import type { ProjectWorkingFolderId } from "@octant/contracts";
import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import { Schema } from "effect";
import {
  ActorId,
  ContentSha256,
  EventActor,
  PreviewHostId,
  PreviewTarget,
  UtcTimestamp,
  decodeWorkArtifactId,
  decodeWorkArtifactRef,
  decodeThreadWorkingDirectory,
  decodeWorkArtifactVersionId,
  type ThreadWorkingDirectory,
  type WorkArtifactFormat,
  type WorkArtifactId,
  type WorkArtifactIdentity,
  type WorkArtifactMutationFrame,
  type WorkArtifactVersion,
  type WorkCapabilityReport,
  type WorkExportHandoff,
  type WorkMutationOutcome,
  WorkMutationReply,
  type WorkMutationRequest,
  type WorkMutationSuccessOutcome,
  type ProjectId,
  type PreviewSourceVersion,
} from "@octant/contracts";
import {
  canonicalizeWorkRelativePath,
  classifyDestructiveChange,
  classifyMutationAuthority,
  classifyWorkSourceAvailability,
  detectMovedRoot,
  detectRevokedRoot,
  type WorkMutationPosture,
} from "@octant/domain";
import { readConfinedWorkFile } from "./workConfinedRead";
import { writeConfinedWorkFile } from "./workConfinedWrite";
import { joinWorkPath } from "./workPathConfinement";
import { OfficePackage } from "./workOfficePackage";
import { reviseWord, reviseSlides } from "./workOfficeTextRevision";
import { reviseWorkbook } from "./workOfficeWorkbookRevision";
import { isOfficeXmlText, requireOffice } from "./workOfficeXml";
import { officeRootCurrent, officeSave } from "./workOfficeSave";
import type { WorkFileIdentity, WorkFileStat, WorkFilesystemPort } from "./workFilesystemPort";
import {
  WorkResolutionService,
  type WorkResolutionOutcome,
  type WorkRootBinding,
} from "./workResolutionService";
import type { WorkArtifactEntry, WorkArtifactProjection } from "./workArtifactProjection";
import { WorkMutationEventStoreError } from "./workMutationEventStore";
import { baseWorkCapabilityReport } from "./workCapabilityCatalog";
import {
  MAX_WORK_INPUT_BYTES,
  validateWorkInputBudget,
  validateWorkDisplayNameBudget,
  validateWorkOutputBudget,
} from "./workBudget";
import {
  WorkAdapterBudgetError,
  WorkAdapterUnsupportedInputError,
  getWorkFormatAdapter,
  type WorkFormatAdapter,
} from "./workFormatAdapter";
import "./workFormatAdapters";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeSha256 = Schema.decodeUnknownSync(ContentSha256);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeHostId = Schema.decodeUnknownSync(PreviewHostId);
const decodePreviewTarget = Schema.decodeUnknownSync(PreviewTarget);
const decodeReply = Schema.decodeUnknownSync(WorkMutationReply);
const decodeDisplayName = (value: string): string => value;

/**
 * Export formats whose adapters declare external-application handoff. A
 * same-format export to one of these formats materializes the file and hands
 * it to the native host (Finder reveal / Quick Look / open-external) through
 * an opaque `external-handoff` export ref instead of an in-app preview
 * version. All other export formats keep the in-app preview version handoff.
 */
const EXTERNAL_HANDOFF_EXPORT_FORMATS: ReadonlySet<WorkArtifactFormat> = new Set([
  "docx",
  "pdf",
  "image",
]);

export interface WorkMutationContext {
  readonly workingFolderId?: ProjectWorkingFolderId;
  /** Rechecks the current Project binding/add identity before reads, writes and journal commit. */
  readonly isCurrent?: () => boolean;
  readonly binding: WorkRootBinding;
  readonly posture: WorkMutationPosture;
  readonly approved: boolean;
  readonly signal?: AbortSignal;
  /**
   * The folder, relative to the Project root, a new artifact is placed in.
   * Absent places it in the root. The host sets it from a thread's working
   * directory; a request never supplies it.
   */
  readonly directory?: string;
}

export interface WorkMutationEventStorePort {
  append(input: {
    readonly artifactId: WorkArtifactId;
    readonly expectedSequence: number;
    readonly frame: WorkArtifactMutationFrame;
  }): WorkArtifactMutationFrame;
  replay(input: {
    readonly artifactId: WorkArtifactId;
    readonly afterSequence: number;
    readonly limit: number;
  }):
    | {
        readonly status: "ok";
        readonly frames: ReadonlyArray<WorkArtifactMutationFrame>;
        readonly nextCursor: number;
      }
    | { readonly status: "snapshot-required"; readonly reason: string };
}

export interface WorkMutationServiceOptions {
  readonly filesystem: WorkFilesystemPort;
  readonly resolution: WorkResolutionService;
  readonly projection: WorkArtifactProjection;
  readonly eventStore: WorkMutationEventStorePort;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly actor: typeof EventActor.Type;
  readonly hostId: typeof PreviewHostId.Type;
}

type UnauthorizedReason =
  | "revoked-root"
  | "moved-root"
  | "escapes-root"
  | "symlink-escape"
  | "unknown-artifact"
  | "approval-required"
  | "authority-denied";

/**
 * Server-authoritative Work mutation service. Resolves opaque artifact
 * references inside the bound Project root, re-runs confinement authority
 * (canonicalization, symlink containment, moved-root, revoked-root,
 * stale-source) before every side effect, enforces input/output budgets,
 * journals each successful mutation as a versioned event, applies it to the
 * rebuildable projection, and returns a sanitized reply (no host path, no
 * credential, no authority token). Cancellation via `AbortSignal` returns
 * `interrupted` only when the host can safely retry. Unsupported formats
 * and unsupported transform/export targets fail closed as `unsupported`.
 */
export class WorkMutationService {
  readonly #filesystem: WorkFilesystemPort;
  readonly #resolution: WorkResolutionService;
  readonly #officeWrites = new Map<string, Promise<void>>();
  readonly #projection: WorkArtifactProjection;
  readonly #eventStore: WorkMutationEventStorePort;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #hostId: typeof PreviewHostId.Type;

  constructor(options: WorkMutationServiceOptions) {
    this.#filesystem = options.filesystem;
    this.#resolution = options.resolution;
    this.#projection = options.projection;
    this.#eventStore = options.eventStore;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    try {
      this.#actor = decodeActor(options.actor);
      decodeActorId(this.#actor.actorId);
      this.#hostId = decodeHostId(options.hostId);
    } catch {
      throw new Error("WorkMutationService: actor or host id is invalid.");
    }
  }

  async mutate(
    request: WorkMutationRequest,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const existing =
      request.kind === "create-artifact" ? undefined : this.#projection.lookup(request.artifactId);
    if (
      existing !== undefined &&
      (existing.projectId !== request.projectId ||
        existing.workingFolderId !== context.workingFolderId)
    )
      return unauthorizedReply(request, "revoked-root", existing.artifactId);
    const format = request.kind === "create-artifact" ? request.format : existing?.format;
    if (!isOffice(format) && !namesOfficeDestination(request))
      return this.#dispatch(request, context);
    if (existing && existing.hostId !== this.#hostId)
      return unauthorizedReply(request, "unknown-artifact", existing.artifactId);

    const root = context.binding.canonicalRoot;
    const physicalRootCurrent = officeRootCurrent(this.#filesystem, root);
    const guarded = {
      ...context,
      isCurrent: () => context.isCurrent?.() !== false && physicalRootCurrent(),
    };
    if (!guarded.isCurrent()) return unauthorizedReply(request, "revoked-root");
    if (!existing) return this.#dispatch(request, guarded);

    // Include version and transform operations in the same queue. Even an
    // identity transform consumes the expected journal sequence.
    const key = joinWorkPath(root, existing.relativePath);
    const previous = this.#officeWrites.get(key);
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#officeWrites.set(key, promise);
    try {
      if (previous) await previous;
      const latest = this.#projection.lookup(existing.artifactId);
      if (!latest || latest.deleted)
        return unauthorizedReply(request, "unknown-artifact", existing.artifactId);
      if (latest !== existing)
        return staleReply(request, latest.currentSourceVersion, existing.artifactId);
      return await this.#dispatch(request, guarded);
    } finally {
      resolve();
      if (this.#officeWrites.get(key) === promise) this.#officeWrites.delete(key);
    }
  }

  async #dispatch(
    request: WorkMutationRequest,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    switch (request.kind) {
      case "create-artifact":
        return this.#createArtifact(request, context);
      case "revise-artifact":
        return this.#reviseArtifact(request, context);
      case "transform-artifact":
        return this.#transformArtifact(request, context);
      case "rename-artifact":
        return this.#renameArtifact(request, context);
      case "delete-artifact":
        return this.#deleteArtifact(request, context);
      case "version-artifact":
        return this.#versionArtifact(request, context);
      case "export-artifact":
        return this.#exportArtifact(request, context);
    }
  }

  async #createArtifact(
    request: Extract<WorkMutationRequest, { kind: "create-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const adapter = getWorkFormatAdapter(request.format);
    if (adapter === undefined) {
      return unsupportedReply(request, request.format);
    }
    const capability = baseWorkCapabilityReport(request.format);
    const budgetRejection =
      validateWorkInputBudget(request.content) ??
      validateWorkDisplayNameBudget(request.displayName);
    if (budgetRejection !== undefined) {
      return failedReply(request, "oversize");
    }
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const directory =
      context.directory === undefined || context.directory === "." ? undefined : context.directory;
    let relativePath: string;
    try {
      relativePath = canonicalizeWorkRelativePath(withDirectory(directory, request.displayName));
    } catch {
      return unauthorizedReply(request, "escapes-root");
    }

    const resolution = await this.#resolution.resolveForCreate({
      binding: context.binding,
      relativePath,
    });
    if (resolution.status !== "resolved-for-create") {
      return unauthorizedReply(request, resolution.status);
    }
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "create",
      capability,
      change: classifyDestructiveChange({ kind: "create" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
    });
    if (authority === "deny") return unauthorizedReply(request, "authority-denied");
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required");
    }

    const artifactId = decodeWorkArtifactId(this.#uuid());
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const artifactRef = decodeWorkArtifactRef(this.#uuid());
    const occurredAt = decodeTimestamp(this.#clock());
    let bytes: Uint8Array;
    try {
      bytes = adapter.encode(request.content);
    } catch (error) {
      if (error instanceof WorkAdapterBudgetError) return failedReply(request, "oversize");
      if (error instanceof WorkAdapterUnsupportedInputError) {
        return unsupportedReply(request, request.format);
      }
      return failedReply(request, "parse-failed");
    }
    const outputRejection = validateWorkOutputBudget(bytes.byteLength);
    if (outputRejection !== undefined) return failedReply(request, "oversize");
    if (
      isOffice(request.format) &&
      (!isOfficeXmlText(request.content) || !reproducesOfficePackage(adapter, bytes))
    ) {
      return unsupportedReply(request, request.format);
    }
    const sourceVersion = computeSourceVersion(bytes, occurredAt);

    const artifact: WorkArtifactIdentity = {
      artifactId,
      projectId: request.projectId,
      format: request.format,
      artifactRef,
      displayName: decodeDisplayName(request.displayName),
      ...placement(directory),
      ...(context.workingFolderId === undefined
        ? {}
        : { workingFolderId: context.workingFolderId }),

      createdAt: occurredAt,
    };
    const version: WorkArtifactVersion = {
      versionId,
      artifactId,
      projectId: request.projectId,
      format: request.format,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence: 1,
    };
    const previewTarget = this.#previewTarget(artifact, occurredAt);
    const outcome: WorkMutationSuccessOutcome = {
      kind: "created",
      artifact,
      version,
      previewTarget,
    };
    const parent = {
      absolutePath: resolution.parentAbsolute,
      identity: resolution.parentIdentity,
      remaining: resolution.remaining,
    };
    if (
      isOffice(request.format) &&
      resolution.absolutePath !== joinWorkPath(context.binding.canonicalRoot, relativePath)
    ) {
      return unauthorizedReply(request, "symlink-escape");
    }
    return this.#commitSuccess(
      request,
      artifactId,
      0,
      1,
      occurredAt,
      outcome,
      capability,
      isOffice(request.format)
        ? officeSave({
            filesystem: this.#filesystem,
            path: resolution.absolutePath,
            change: { kind: "create", parent, bytes },
            saved: (file) => this.#resolution.rememberInstalledFile(sourceVersion, file),
            signal: context.signal,
            isCurrent: context.isCurrent,
          })
        : {
            persist: () =>
              writeConfinedWorkFile({
                filesystem: this.#filesystem,
                canonicalPath: resolution.absolutePath,
                allowCreate: true,
                parent,
                bytes,
              }),
            compensate: () => this.#filesystem.unlink(resolution.absolutePath),
            signal: context.signal,
            isCurrent: context.isCurrent,
          },
    );
  }

  async #reviseArtifact(
    request: Extract<WorkMutationRequest, { kind: "revise-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const adapter = getWorkFormatAdapter(entry.format);
    if (adapter === undefined) {
      return unsupportedReply(request, entry.format, request.artifactId);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    const budgetRejection = validateWorkInputBudget(request.content);
    if (budgetRejection !== undefined) return failedReply(request, "oversize");
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "revise",
      capability,
      change: classifyDestructiveChange({ kind: "revise" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
    });
    if (authority === "deny") return unauthorizedReply(request, "authority-denied");
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required");
    }

    const previousBytes = await this.#readResolved(resolved.absolutePath, resolved.sourceIdentity);
    if (previousBytes === undefined) {
      return failedReply(request, "read-failed", request.artifactId);
    }
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const office = isOffice(entry.format);
    if (
      office &&
      (resolved.absolutePath !== joinWorkPath(context.binding.canonicalRoot, entry.relativePath) ||
        !matchesVersion(previousBytes, entry.currentSourceVersion))
    ) {
      return staleReply(request, entry.currentSourceVersion);
    }
    if (office && !isOfficeXmlText(request.content))
      return unsupportedReply(request, entry.format, request.artifactId);

    let bytes: Uint8Array;
    const patch = office && !reproducesOfficePackage(adapter, previousBytes);
    try {
      bytes = patch
        ? reviseOfficeStructure(adapter, previousBytes, request.content)
        : adapter.encode(request.content);
    } catch (error) {
      if (error instanceof WorkAdapterBudgetError)
        return failedReply(request, "oversize", request.artifactId);
      if (error instanceof WorkAdapterUnsupportedInputError) {
        return unsupportedReply(request, entry.format, request.artifactId);
      }
      return failedReply(request, "parse-failed", request.artifactId);
    }
    const outputRejection = validateWorkOutputBudget(bytes.byteLength);
    if (outputRejection !== undefined) return failedReply(request, "oversize");
    if (office && !patch && !reproducesOfficePackage(adapter, bytes)) {
      return unsupportedReply(request, entry.format, request.artifactId);
    }

    const sequence = entry.sequence + 1;
    const occurredAt = decodeTimestamp(this.#clock());
    const sourceVersion = computeSourceVersion(bytes, occurredAt);
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const artifact: WorkArtifactIdentity = {
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      artifactRef: decodeWorkArtifactRef(entry.artifactRef),
      displayName: decodeDisplayName(entry.displayName),
      ...placement(directoryOf(entry.relativePath)),
      ...(entry.workingFolderId === undefined ? {} : { workingFolderId: entry.workingFolderId }),
      createdAt: decodeTimestamp(entry.currentSourceVersion.observedAt),
    };
    const version: WorkArtifactVersion = {
      versionId,
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const previewTarget = this.#previewTarget(artifact, occurredAt);
    const outcome: WorkMutationSuccessOutcome = {
      kind: "revised",
      artifact,
      version,
      previewTarget,
    };
    return this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      capability,
      office
        ? officeSave({
            filesystem: this.#filesystem,
            path: resolved.absolutePath,
            saved: (file) => this.#resolution.rememberInstalledFile(sourceVersion, file),
            restored: (file) =>
              this.#resolution.rememberInstalledFile(entry.currentSourceVersion, file),
            change: {
              kind: "replace",
              source: {
                path: resolved.absolutePath,
                identity: resolved.sourceIdentity,
                bytes: previousBytes,
              },
              bytes,
            },
            signal: context.signal,
            isCurrent: () =>
              context.isCurrent?.() !== false &&
              this.#projection.lookup(entry.artifactId) === entry,
          })
        : {
            persist: () =>
              writeConfinedWorkFile({
                filesystem: this.#filesystem,
                canonicalPath: resolved.absolutePath,
                expected: resolved.sourceIdentity,
                allowCreate: false,
                bytes,
              }),
            compensate: async () => {
              await writeConfinedWorkFile({
                filesystem: this.#filesystem,
                canonicalPath: resolved.absolutePath,
                expected: resolved.sourceIdentity,
                allowCreate: false,
                bytes: previousBytes,
              });
            },
            signal: context.signal,
            isCurrent: context.isCurrent,
          },
    );
  }

  /**
   * Bytes of the object a resolution approved, proved to be that object.
   *
   * A mutation resolves, then evaluates authority, then reads — and the whole
   * evaluation sits between the containment proof and the read. Handing the
   * name back to the filesystem there would read whatever it means by the time
   * the mutation is allowed to proceed, so the read carries the identity the
   * resolution saw and refuses anything else. `undefined` is a refusal; there is
   * no second attempt and no partial result to trust.
   */
  async #readResolved(
    canonicalPath: string,
    expected: WorkFileIdentity,
  ): Promise<Uint8Array | undefined> {
    return await readConfinedWorkFile({
      filesystem: this.#filesystem,
      canonicalPath,
      expected,
      maximumBytes: MAX_WORK_INPUT_BYTES,
    });
  }

  /**
   * Bytes of whatever already answers to a path this mutation is about to
   * write, for the retry check that decides whether the write already happened.
   *
   * There is no earlier resolution to carry an identity from, so the object is
   * measured and read back to back. A path that is not a regular file — a
   * directory, or a link that would otherwise both answer the check and receive
   * the write — yields `undefined`, and every caller turns that into a refusal
   * rather than a write.
   */
  async #readExistingTarget(canonicalPath: string): Promise<Uint8Array | undefined> {
    let existing: WorkFileStat;
    try {
      existing = await this.#filesystem.stat(canonicalPath);
    } catch {
      return undefined;
    }
    if (!existing.isFile) return undefined;
    return await this.#readResolved(canonicalPath, existing);
  }

  async #transformArtifact(
    request: Extract<WorkMutationRequest, { kind: "transform-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const sourceAdapter = getWorkFormatAdapter(entry.format);
    if (sourceAdapter === undefined) {
      return unsupportedReply(request, entry.format, request.artifactId);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "transform",
      capability,
      change: classifyDestructiveChange({
        kind: "transform",
        format: entry.format,
        targetFormat: request.targetFormat,
      }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
      transformTarget: request.targetFormat,
    });
    if (authority === "deny")
      return unsupportedReply(request, request.targetFormat, request.artifactId);
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required");
    }

    const sourceBytes = await this.#readResolved(resolved.absolutePath, resolved.sourceIdentity);
    if (sourceBytes === undefined) return failedReply(request, "read-failed", request.artifactId);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    if (
      isOffice(entry.format) &&
      (resolved.absolutePath !== joinWorkPath(context.binding.canonicalRoot, entry.relativePath) ||
        !matchesVersion(sourceBytes, entry.currentSourceVersion))
    )
      return staleReply(request, entry.currentSourceVersion);
    let targetBytes: Uint8Array | undefined;
    try {
      targetBytes = sourceAdapter.convertTo(request.targetFormat, sourceBytes);
    } catch (error) {
      if (error instanceof WorkAdapterBudgetError)
        return failedReply(request, "oversize", request.artifactId);
      return failedReply(request, "parse-failed", request.artifactId);
    }
    if (targetBytes === undefined) {
      return unsupportedReply(request, request.targetFormat, request.artifactId);
    }
    const outputRejection = validateWorkOutputBudget(targetBytes.byteLength);
    if (outputRejection !== undefined) return failedReply(request, "oversize", request.artifactId);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const targetFormat = request.targetFormat;
    const isCrossFormat = targetFormat !== entry.format;
    if (isOffice(entry.format) && !isCrossFormat && !bytesEqual(sourceBytes, targetBytes))
      return unsupportedReply(request, entry.format, entry.artifactId);
    const newDisplayName = isCrossFormat
      ? displayNameForTargetFormat(decodeDisplayName(entry.displayName), targetFormat)
      : decodeDisplayName(entry.displayName);

    // For a cross-format transform, resolve a new path under the target-format
    // display name. Check that the target path does not already exist so the
    // transform does not silently overwrite an unrelated file.
    // An identity transform advances the journal without truncating the file.
    let targetBytesAlreadyWritten = !isCrossFormat && bytesEqual(sourceBytes, targetBytes);
    let newResolutionForTransform:
      | Extract<
          Awaited<ReturnType<WorkResolutionService["resolveForCreate"]>>,
          { status: "resolved-for-create" }
        >
      | undefined;
    if (isCrossFormat) {
      const newRelativePath = canonicalizeWorkRelativePath(
        withDirectory(directoryOf(entry.relativePath), newDisplayName),
      );
      const transformResolution = await this.#resolution.resolveForCreate({
        binding: context.binding,
        relativePath: newRelativePath,
      });
      if (transformResolution.status !== "resolved-for-create") {
        return unauthorizedReply(request, transformResolution.status, request.artifactId);
      }
      newResolutionForTransform = transformResolution;
      const targetAbsolutePath = transformResolution.absolutePath;
      // If the target path is the same as the source path (e.g., markdown →
      // markdown-deck both use .md), treat it as an in-place update: skip the
      // existing-path guard and the old-file deletion.
      const samePath = targetAbsolutePath === resolved.absolutePath;
      if (samePath && isOffice(entry.format))
        return unsupportedReply(request, targetFormat, entry.artifactId);
      if (!samePath && !isOffice(entry.format)) {
        // Reject if the target path already exists with DIFFERENT content.
        // If it exists with the SAME content, the write already happened in a
        // previous attempt that failed during journaling — proceed to journal
        // so the retry can complete (orphan cleanup).
        let targetPresent = true;
        try {
          await this.#filesystem.lstat(targetAbsolutePath);
        } catch {
          // Target path does not exist — proceed with write.
          targetPresent = false;
        }
        if (targetPresent) {
          // Something already answers to the target name, so it has to be read
          // as a contained regular file or refused. A file this mutation cannot
          // read is not one it may overwrite either.
          const existingBytes = await this.#readExistingTarget(targetAbsolutePath);
          if (existingBytes === undefined || !bytesEqual(existingBytes, targetBytes)) {
            // Genuinely conflicting or unreadable file — do not overwrite.
            return failedReply(request, "write-failed", request.artifactId);
          }
          // Content matches — this is a retry after a journal failure. Skip
          // the write and proceed to journal.
          targetBytesAlreadyWritten = true;
        }
      } else if (samePath) {
        // Same path: this is effectively an in-place format change (e.g.,
        // markdown → markdown-deck). Don't delete the old file afterward.
        newResolutionForTransform = undefined;
      }
    }
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const sequence = entry.sequence + 1;
    const occurredAt = decodeTimestamp(this.#clock());
    const sourceVersion = computeSourceVersion(targetBytes, occurredAt);
    if (isOffice(entry.format) && !isCrossFormat)
      this.#resolution.rememberInstalledFile(sourceVersion, resolved.sourceIdentity);
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const artifact: WorkArtifactIdentity = {
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: targetFormat,
      artifactRef: decodeWorkArtifactRef(entry.artifactRef),
      displayName: newDisplayName,
      ...placement(directoryOf(entry.relativePath)),
      ...(entry.workingFolderId === undefined ? {} : { workingFolderId: entry.workingFolderId }),
      createdAt: decodeTimestamp(entry.currentSourceVersion.observedAt),
    };
    const version: WorkArtifactVersion = {
      versionId,
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: targetFormat,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const previewTarget = this.#previewTarget(artifact, occurredAt);
    const outcome: WorkMutationSuccessOutcome = {
      kind: "revised",
      artifact,
      version,
      previewTarget,
    };
    const reply = await this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      baseWorkCapabilityReport(targetFormat),
      this.#derivedFile({
        context,
        entry,
        resolved,
        sourceBytes,
        target: newResolutionForTransform,
        bytes: targetBytes,
        alreadyWritten: targetBytesAlreadyWritten,
      }),
    );
    if (reply.outcome.kind !== "revised" || context.isCurrent?.() === false) return reply;

    // For a cross-format transform, remove the old source file now that the
    // new file and journal entry are committed. This is best-effort cleanup;
    // if the delete fails, the projection still points at the new path and
    // the orphaned old file is harmless.
    if (isCrossFormat && newResolutionForTransform !== undefined) {
      await this.#removeCommittedSource(entry.format, resolved, context);
    }
    return reply;
  }

  async #renameArtifact(
    request: Extract<WorkMutationRequest, { kind: "rename-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    const budgetRejection = validateWorkDisplayNameBudget(request.displayName);
    if (budgetRejection !== undefined) return failedReply(request, "oversize");
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    let newRelativePath: string;
    try {
      newRelativePath = canonicalizeWorkRelativePath(
        withDirectory(directoryOf(entry.relativePath), request.displayName),
      );
    } catch {
      return unauthorizedReply(request, "escapes-root", request.artifactId);
    }
    const newResolution = await this.#resolution.resolveForCreate({
      binding: context.binding,
      relativePath: newRelativePath,
    });
    if (newResolution.status !== "resolved-for-create") {
      return unauthorizedReply(request, newResolution.status, request.artifactId);
    }

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "rename",
      capability,
      change: classifyDestructiveChange({ kind: "rename" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
    });
    if (authority === "deny")
      return unauthorizedReply(request, "authority-denied", request.artifactId);
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required", request.artifactId);
    }

    const sequence = entry.sequence + 1;
    const occurredAt = decodeTimestamp(this.#clock());
    const office = isOffice(entry.format) || namesOfficeDestination(request);
    if (
      office &&
      (resolved.absolutePath !== joinWorkPath(context.binding.canonicalRoot, entry.relativePath) ||
        newResolution.absolutePath !== joinWorkPath(context.binding.canonicalRoot, newRelativePath))
    )
      return staleReply(request, entry.currentSourceVersion);

    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false)
      return unauthorizedReply(request, "revoked-root", request.artifactId);
    // Office names are installed exclusively at commit. Other formats keep
    // the existing rename and verify the original identity under its new name.
    if (!office) {
      try {
        await this.#filesystem.rename(resolved.absolutePath, newResolution.absolutePath);
      } catch {
        return failedReply(request, "write-failed", request.artifactId);
      }
    }
    const bytes = await this.#readResolved(
      office ? resolved.absolutePath : newResolution.absolutePath,
      resolved.sourceIdentity,
    );
    if (bytes === undefined) {
      if (!office)
        await this.#filesystem
          .rename(newResolution.absolutePath, resolved.absolutePath)
          .catch(() => undefined);
      return failedReply(request, "read-failed", request.artifactId);
    }
    if (office && !matchesVersion(bytes, entry.currentSourceVersion))
      return staleReply(request, entry.currentSourceVersion);
    const sourceVersion = computeSourceVersion(bytes, occurredAt);
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const artifact: WorkArtifactIdentity = {
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      artifactRef: decodeWorkArtifactRef(entry.artifactRef),
      displayName: decodeDisplayName(request.displayName),
      ...placement(directoryOf(entry.relativePath)),
      ...(entry.workingFolderId === undefined ? {} : { workingFolderId: entry.workingFolderId }),
      createdAt: decodeTimestamp(entry.currentSourceVersion.observedAt),
    };
    const version: WorkArtifactVersion = {
      versionId,
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const previewTarget = this.#previewTarget(artifact, occurredAt);
    const outcome: WorkMutationSuccessOutcome = {
      kind: "revised",
      artifact,
      version,
      previewTarget,
    };
    return this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      capability,
      office
        ? officeSave({
            filesystem: this.#filesystem,
            path: newResolution.absolutePath,
            saved: (file) => this.#resolution.rememberInstalledFile(sourceVersion, file),
            restored: (file) =>
              this.#resolution.rememberInstalledFile(entry.currentSourceVersion, file),
            change: {
              kind: "rename",
              parent: {
                absolutePath: newResolution.parentAbsolute,
                identity: newResolution.parentIdentity,
                remaining: newResolution.remaining,
              },
              source: { path: resolved.absolutePath, identity: resolved.sourceIdentity, bytes },
            },
            signal: context.signal,
            isCurrent: () =>
              context.isCurrent?.() !== false &&
              this.#projection.lookup(entry.artifactId) === entry,
          })
        : {
            persist: async () => true,
            compensate: () =>
              this.#filesystem.rename(newResolution.absolutePath, resolved.absolutePath),
            signal: context.signal,
            isCurrent: context.isCurrent,
          },
    );
  }

  async #deleteArtifact(
    request: Extract<WorkMutationRequest, { kind: "delete-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "delete",
      capability,
      change: classifyDestructiveChange({ kind: "delete" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
    });
    if (authority === "deny")
      return unauthorizedReply(request, "authority-denied", request.artifactId);
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required", request.artifactId);
    }

    const sequence = entry.sequence + 1;
    const occurredAt = decodeTimestamp(this.#clock());
    const lastVersion: WorkArtifactVersion = {
      versionId: decodeWorkArtifactVersionId(this.#uuid()),
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      sourceVersion: entry.currentSourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const outcome: WorkMutationSuccessOutcome = {
      kind: "deleted",
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      lastVersion,
    };
    const reply = await this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      capability,
      this.#unchangedOfficeSource(context, entry, resolved),
    );
    if (reply.outcome.kind !== "deleted" || context.isCurrent?.() === false) return reply;
    await this.#removeCommittedSource(entry.format, resolved, context);
    return reply;
  }

  // Conversion and deletion commit the journal first. Leave any new or
  // changed Office file in place if removal cannot still be proved safe.
  async #removeCommittedSource(
    format: WorkArtifactFormat,
    resolved: Extract<WorkResolutionOutcome, { status: "resolved" }>,
    context: WorkMutationContext,
  ): Promise<void> {
    try {
      if (!isOffice(format)) return await this.#filesystem.unlink(resolved.absolutePath);
      const { absolutePath, sourceIdentity, relativePath } = resolved;
      if (
        absolutePath !== joinWorkPath(context.binding.canonicalRoot, relativePath) ||
        sourceIdentity.changedAt === undefined
      )
        return;
      const directory = dirname(absolutePath);
      const root = this.#filesystem.currentDirectoryIdentity?.(directory);
      if (root?.canonicalPath !== directory) return;
      await this.#filesystem.removeRevision?.({
        directory,
        root,
        name: basename(absolutePath),
        expected: { ...sourceIdentity, changedAt: sourceIdentity.changedAt },
        links: 1,
        current: () => !context.signal?.aborted && context.isCurrent?.() !== false,
      });
    } catch {
      // Cleanup is best effort after a successful append.
    }
  }

  async #versionArtifact(
    request: Extract<WorkMutationRequest, { kind: "version-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "version",
      capability,
      change: classifyDestructiveChange({ kind: "version" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
    });
    if (authority === "deny")
      return unauthorizedReply(request, "authority-denied", request.artifactId);
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required", request.artifactId);
    }

    const bytes = await this.#readResolved(resolved.absolutePath, resolved.sourceIdentity);
    if (bytes === undefined) return failedReply(request, "read-failed", request.artifactId);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const sequence = entry.sequence + 1;
    const occurredAt = decodeTimestamp(this.#clock());
    if (isOffice(entry.format) && !matchesVersion(bytes, entry.currentSourceVersion))
      return staleReply(request, entry.currentSourceVersion);
    const sourceVersion = computeSourceVersion(bytes, occurredAt);
    if (isOffice(entry.format))
      this.#resolution.rememberInstalledFile(sourceVersion, resolved.sourceIdentity);
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const artifact: WorkArtifactIdentity = {
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      artifactRef: decodeWorkArtifactRef(entry.artifactRef),
      displayName: decodeDisplayName(entry.displayName),
      ...placement(directoryOf(entry.relativePath)),
      ...(entry.workingFolderId === undefined ? {} : { workingFolderId: entry.workingFolderId }),
      createdAt: decodeTimestamp(entry.currentSourceVersion.observedAt),
    };
    const version: WorkArtifactVersion = {
      versionId,
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: entry.format,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const previewTarget = this.#previewTarget(artifact, occurredAt);
    const outcome: WorkMutationSuccessOutcome = {
      kind: "revised",
      artifact,
      version,
      previewTarget,
    };
    return this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      capability,
      this.#unchangedOfficeSource(context, entry, resolved),
    );
  }

  async #exportArtifact(
    request: Extract<WorkMutationRequest, { kind: "export-artifact" }>,
    context: WorkMutationContext,
  ): Promise<WorkMutationReply> {
    const entry = this.#projection.lookup(request.artifactId);
    if (entry === undefined || entry.deleted) {
      return unauthorizedReply(request, "unknown-artifact");
    }
    if (entry.sequence !== request.expectedArtifactVersion) {
      return staleReply(request, entry.currentSourceVersion);
    }
    const sourceAdapter = getWorkFormatAdapter(entry.format);
    if (sourceAdapter === undefined) {
      return unsupportedReply(request, entry.format, request.artifactId);
    }
    const capability = baseWorkCapabilityReport(entry.format);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const resolution = await this.#resolution.resolve({
      binding: context.binding,
      relativePath: entry.relativePath,
      knownVersion: entry.currentSourceVersion,
    });
    const resolutionFailure = mapResolutionFailure(request, resolution);
    if (resolutionFailure !== undefined) return resolutionFailure;
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");
    const resolved = resolution as Extract<typeof resolution, { status: "resolved" }>;

    const authority = classifyMutationAuthority({
      posture: context.posture,
      mutationKind: "export",
      capability,
      change: classifyDestructiveChange({ kind: "export" }),
      rootRevocation: detectRevokedRoot({
        availability: context.binding.availability,
        bindingSuperseded: context.binding.bindingSuperseded,
      }),
      pathContainment: "contained",
      rootMoved: detectMovedRoot(
        { canonicalRoot: context.binding.canonicalRoot },
        { canonicalRoot: context.binding.knownCanonicalRoot },
      ),
      sourceAvailability: "available",
      exportFormat: request.exportFormat,
    });
    if (authority === "deny")
      return unsupportedReply(request, request.exportFormat, request.artifactId);
    if (authority === "needs-approval" && !context.approved) {
      return unauthorizedReply(request, "approval-required", request.artifactId);
    }

    const sourceBytes = await this.#readResolved(resolved.absolutePath, resolved.sourceIdentity);
    if (sourceBytes === undefined) return failedReply(request, "read-failed", request.artifactId);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    if (
      isOffice(entry.format) &&
      (resolved.absolutePath !== joinWorkPath(context.binding.canonicalRoot, entry.relativePath) ||
        !matchesVersion(sourceBytes, entry.currentSourceVersion))
    )
      return staleReply(request, entry.currentSourceVersion);
    let exportBytes: Uint8Array | undefined;
    try {
      exportBytes = sourceAdapter.convertTo(request.exportFormat, sourceBytes);
    } catch (error) {
      if (error instanceof WorkAdapterBudgetError)
        return failedReply(request, "oversize", request.artifactId);
      return failedReply(request, "parse-failed", request.artifactId);
    }
    if (exportBytes === undefined) {
      return unsupportedReply(request, request.exportFormat, request.artifactId);
    }
    const outputRejection = validateWorkOutputBudget(exportBytes.byteLength);
    if (outputRejection !== undefined) return failedReply(request, "oversize", request.artifactId);
    if (context.signal?.aborted) return interruptedReply(request);
    if (context.isCurrent?.() === false) return unauthorizedReply(request, "revoked-root");

    const occurredAt = decodeTimestamp(this.#clock());
    const exportFormat = request.exportFormat;

    const exportDisplayName = displayNameForTargetFormat(
      decodeDisplayName(entry.displayName),
      exportFormat,
    );
    const exportRelativePath = canonicalizeWorkRelativePath(
      withDirectory(directoryOf(entry.relativePath), exportDisplayName),
    );
    const exportResolution = await this.#resolution.resolveForCreate({
      binding: context.binding,
      relativePath: exportRelativePath,
    });
    if (exportResolution.status !== "resolved-for-create") {
      return unauthorizedReply(request, exportResolution.status, request.artifactId);
    }

    const samePath = exportResolution.absolutePath === resolved.absolutePath;
    let exportBytesAlreadyWritten = samePath && bytesEqual(sourceBytes, exportBytes);
    if (samePath && !exportBytesAlreadyWritten)
      return failedReply(request, "write-failed", request.artifactId);
    if (!samePath && !isOffice(entry.format)) {
      let targetPresent = true;
      try {
        await this.#filesystem.lstat(exportResolution.absolutePath);
      } catch {
        targetPresent = false;
      }
      if (targetPresent) {
        // Something already answers to the export name, so it has to be read as
        // a contained regular file or refused. A file this export cannot read is
        // not one it may overwrite either.
        const existingBytes = await this.#readExistingTarget(exportResolution.absolutePath);
        if (existingBytes === undefined || !bytesEqual(existingBytes, exportBytes)) {
          return failedReply(request, "write-failed", request.artifactId);
        }
        exportBytesAlreadyWritten = true;
      }
    }
    const sequence = entry.sequence + 1;
    const sourceVersion = computeSourceVersion(exportBytes, occurredAt);
    const versionId = decodeWorkArtifactVersionId(this.#uuid());
    const producedVersion: WorkArtifactVersion = {
      versionId,
      artifactId: entry.artifactId,
      projectId: entry.projectId,
      format: exportFormat,
      sourceVersion,
      createdBy: this.#actor,
      createdAt: occurredAt,
      sequence,
    };
    const previewTarget = this.#previewTarget(
      {
        artifactId: entry.artifactId,
        projectId: entry.projectId,
        format: exportFormat,
        artifactRef: decodeWorkArtifactRef(entry.artifactRef),
        displayName: exportDisplayName,
        createdAt: decodeTimestamp(entry.currentSourceVersion.observedAt),
      },
      occurredAt,
    );
    // Formats whose adapters declare external-application handoff (docx,
    // pdf, image) hand the exported file to the native host instead of
    // producing an in-app preview version: the export carries an opaque ref
    // the authenticated desktop bridge resolves to the confined export path
    // for Finder reveal / Quick Look / open-external. A byte-identical export
    // keeps the same confined path without rewriting the source, so the
    // artifact ref still resolves to the exported bytes and the projection
    // keeps the source artifact authoritative (no parallel path is minted).
    const handoff: WorkExportHandoff = EXTERNAL_HANDOFF_EXPORT_FORMATS.has(exportFormat)
      ? {
          requestId: request.requestId,
          artifactId: entry.artifactId,
          exportFormat,
          handoffKind: "external-handoff",
          exportRef: entry.artifactRef,
          producedAt: occurredAt,
        }
      : {
          requestId: request.requestId,
          artifactId: entry.artifactId,
          exportFormat,
          handoffKind: "in-app-version",
          producedVersion,
          previewTarget,
          producedAt: occurredAt,
        };
    const outcome: WorkMutationSuccessOutcome = { kind: "exported", handoff };
    const reply = await this.#commitSuccess(
      request,
      entry.artifactId,
      entry.sequence,
      sequence,
      occurredAt,
      outcome,
      baseWorkCapabilityReport(exportFormat),
      this.#derivedFile({
        context,
        entry,
        resolved,
        sourceBytes,
        target: samePath ? undefined : exportResolution,
        bytes: exportBytes,
        alreadyWritten: exportBytesAlreadyWritten,
      }),
    );
    if (samePath && isOffice(entry.format) && reply.outcome.kind === "exported") {
      // External handoff advances only the sequence. After replay this can be
      // the first time the host has seen the retained version's physical file.
      this.#resolution.rememberInstalledFile(
        handoff.handoffKind === "external-handoff" ? entry.currentSourceVersion : sourceVersion,
        resolved.sourceIdentity,
      );
    }
    return reply;
  }

  // A version, identity transform, same-file export or delete can append without
  // publishing bytes. The descriptor we read may no longer answer to that name.
  #unchangedOfficeSource(
    context: WorkMutationContext,
    entry: WorkArtifactEntry,
    resolved: Extract<WorkResolutionOutcome, { status: "resolved" }>,
  ) {
    if (!isOffice(entry.format)) return undefined;
    const { absolutePath, sourceIdentity } = resolved;
    return {
      signal: context.signal,
      isCurrent: () =>
        context.isCurrent?.() !== false && this.#projection.lookup(entry.artifactId) === entry,
      persist: async (): Promise<true | "stale"> => {
        if (
          absolutePath !== joinWorkPath(context.binding.canonicalRoot, entry.relativePath) ||
          sourceIdentity.changedAt === undefined
        )
          return "stale";
        const named = await this.#filesystem.stat(absolutePath).catch(() => undefined);
        return named?.isFile &&
          named.links === 1 &&
          named.device === sourceIdentity.device &&
          named.inode === sourceIdentity.inode &&
          named.changedAt === sourceIdentity.changedAt
          ? true
          : "stale";
      },
      compensate: async () => {},
    };
  }

  /** Office conversions and exports retain the source guard even for a text destination. */
  #derivedFile(input: {
    readonly context: WorkMutationContext;
    readonly entry: WorkArtifactEntry;
    readonly resolved: Extract<WorkResolutionOutcome, { status: "resolved" }>;
    readonly sourceBytes: Uint8Array;
    readonly target: Extract<WorkResolutionOutcome, { status: "resolved-for-create" }> | undefined;
    readonly bytes: Uint8Array;
    readonly alreadyWritten: boolean;
  }) {
    const { context, entry, resolved, sourceBytes, target, bytes, alreadyWritten } = input;
    const { signal, isCurrent } = context;
    const filesystem = this.#filesystem;
    if (alreadyWritten)
      return (
        this.#unchangedOfficeSource(context, entry, resolved) ?? {
          signal,
          isCurrent,
          persist: async () => true,
          compensate: async () => {},
        }
      );
    if (target === undefined) {
      // Only a non-Office transformation can rewrite a file in place.
      const rewrite = (content: Uint8Array) =>
        writeConfinedWorkFile({
          filesystem,
          canonicalPath: resolved.absolutePath,
          expected: resolved.sourceIdentity,
          allowCreate: false,
          bytes: content,
        });
      return {
        signal,
        isCurrent,
        persist: () => rewrite(bytes),
        compensate: () => rewrite(sourceBytes),
      };
    }
    const path = target.absolutePath;
    const parent = {
      absolutePath: target.parentAbsolute,
      identity: target.parentIdentity,
      remaining: target.remaining,
    };
    if (isOffice(entry.format)) {
      return officeSave({
        filesystem,
        path,
        change: {
          kind: "create",
          parent,
          bytes,
          source: {
            path: resolved.absolutePath,
            identity: resolved.sourceIdentity,
            bytes: sourceBytes,
          },
        },
        signal,
        isCurrent: () =>
          isCurrent?.() !== false &&
          path === joinWorkPath(context.binding.canonicalRoot, target.relativePath) &&
          this.#projection.lookup(entry.artifactId) === entry,
      });
    }
    return {
      signal,
      isCurrent,
      persist: () =>
        writeConfinedWorkFile({
          filesystem,
          canonicalPath: path,
          allowCreate: true,
          parent,
          bytes,
        }),
      compensate: () => filesystem.unlink(path),
    };
  }

  /**
   * Persist confined bytes (if any), then append the journal frame. A failed
   * append attempts compensation. A changed Office file or revoked authority
   * prevents rollback. Only successful appends advance the projection.
   */
  async #commitSuccess(
    request: WorkMutationRequest,
    artifactId: WorkArtifactId,
    expectedSequence: number,
    sequence: number,
    occurredAt: typeof UtcTimestamp.Type,
    outcome: WorkMutationSuccessOutcome,
    capability: WorkCapabilityReport,
    disk?: {
      readonly persist: () => Promise<boolean | "stale" | "uncertain">;
      readonly compensate: () => Promise<void | boolean>;
      readonly signal: AbortSignal | undefined;
      readonly isCurrent: (() => boolean) | undefined;
    },
  ): Promise<WorkMutationReply> {
    if (disk !== undefined) {
      if (disk.isCurrent?.() === false)
        return unauthorizedReply(request, "revoked-root", artifactId);
      const persisted = await disk.persist();
      if (persisted === "uncertain") return uncertainReply(request, artifactId);
      if (persisted !== true) {
        if (disk.isCurrent?.() === false)
          return unauthorizedReply(request, "revoked-root", artifactId);
        if (disk.signal?.aborted) return interruptedReply(request);
        const entry = this.#projection.lookup(artifactId);
        if (persisted === "stale" && entry)
          return staleReply(request, entry.currentSourceVersion, artifactId);
        return failedReply(request, "write-failed", artifactId);
      }
      if (disk.isCurrent?.() === false) {
        if (!(await this.#compensateDisk(disk.compensate)))
          return uncertainReply(request, artifactId);
        return unauthorizedReply(request, "revoked-root", artifactId);
      }
      if (disk.signal?.aborted) {
        if (!(await this.#compensateDisk(disk.compensate)))
          return uncertainReply(request, artifactId);
        return interruptedReply(request);
      }
    }
    const frame = this.#buildFrame(request, request.projectId, sequence, occurredAt, outcome);
    try {
      this.#eventStore.append({ artifactId, expectedSequence, frame });
    } catch (error) {
      // The journal has already committed when its returned envelope fails validation.
      if (error instanceof WorkMutationEventStoreError && error.category === "journal-mismatch")
        return uncertainReply(request, artifactId);
      if (disk !== undefined && !(await this.#compensateDisk(disk.compensate)))
        return uncertainReply(request, artifactId);
      return failedReply(request, "write-failed", artifactId);
    }
    this.#projection.apply(frame);
    return successReply(request, outcome, capability);
  }

  async #compensateDisk(compensate: () => Promise<void | boolean>): Promise<boolean> {
    try {
      return (await compensate()) !== false;
    } catch {
      return false;
    }
  }

  #buildFrame(
    request: WorkMutationRequest,
    projectId: ProjectId,
    sequence: number,
    occurredAt: typeof UtcTimestamp.Type,
    outcome: WorkMutationSuccessOutcome,
  ): WorkArtifactMutationFrame {
    return {
      requestId: request.requestId,
      projectId,
      sequence,
      occurredAt,
      outcome,
    };
  }

  #previewTarget(
    artifact: WorkArtifactIdentity,
    _occurredAt: typeof UtcTimestamp.Type,
  ): typeof PreviewTarget.Type {
    return decodePreviewTarget({
      targetId: this.#uuid(),
      projectId: artifact.projectId,
      hostId: this.#hostId,
      kind: "artifact-version",
      opaqueRef: artifact.artifactRef,
      displayName: artifact.displayName,
    });
  }
}

/** The folder an artifact's file sits in, relative to the Project root; none at the root. */
function directoryOf(relativePath: string): string | undefined {
  const slash = relativePath.lastIndexOf("/");
  return slash === -1 ? undefined : relativePath.slice(0, slash);
}

function withDirectory(directory: string | undefined, name: string): string {
  return directory === undefined ? name : `${directory}/${name}`;
}

/** The identity field that records a placement, absent at the root. */
function placement(directory: string | undefined): { readonly directory?: ThreadWorkingDirectory } {
  return directory === undefined ? {} : { directory: decodeThreadWorkingDirectory(directory) };
}

function computeSourceVersion(
  bytes: Uint8Array,
  observedAt: typeof UtcTimestamp.Type,
): PreviewSourceVersion {
  return {
    contentSha256: decodeSha256(createHash("sha256").update(bytes).digest("hex")),
    byteSize: bytes.byteLength,
    observedAt,
  };
}

function mapResolutionFailure(
  request: WorkMutationRequest,
  resolution: Awaited<ReturnType<WorkResolutionService["resolve"]>>,
): WorkMutationReply | undefined {
  const artifactId = (request as { artifactId?: WorkArtifactId }).artifactId;
  switch (resolution.status) {
    case "revoked-root":
    case "moved-root":
    case "escapes-root":
    case "symlink-escape":
      return unauthorizedReply(request, resolution.status, artifactId);
    case "unavailable":
      return failedReply(request, "read-failed", artifactId);
    case "stale":
      return staleReply(request, resolution.knownVersion, artifactId);
    default:
      return undefined;
  }
}

function successReply(
  request: WorkMutationRequest,
  outcome: WorkMutationSuccessOutcome,
  capability: WorkCapabilityReport,
): WorkMutationReply {
  return decodeReply({
    requestId: request.requestId,
    outcome,
    capability,
  });
}

function unsupportedReply(
  request: WorkMutationRequest,
  format: WorkArtifactFormat,
  artifactId?: WorkArtifactId,
): WorkMutationReply {
  const outcome: WorkMutationOutcome = {
    kind: "unsupported",
    format,
    canOpenExternally: true,
  };
  if (artifactId !== undefined)
    (outcome as { artifactId?: WorkArtifactId }).artifactId = artifactId;
  return decodeReply({ requestId: request.requestId, outcome });
}

function unauthorizedReply(
  request: WorkMutationRequest,
  _reason: UnauthorizedReason | string,
  artifactId?: WorkArtifactId,
): WorkMutationReply {
  const outcome: WorkMutationOutcome = { kind: "unauthorized" };
  if (artifactId !== undefined)
    (outcome as { artifactId?: WorkArtifactId }).artifactId = artifactId;
  return decodeReply({ requestId: request.requestId, outcome });
}

function staleReply(
  request: WorkMutationRequest,
  knownVersion: PreviewSourceVersion,
  artifactId?: WorkArtifactId,
): WorkMutationReply {
  const outcome: WorkMutationOutcome = {
    kind: "stale",
    artifactId:
      artifactId ??
      (request as { artifactId?: WorkArtifactId }).artifactId ??
      decodeWorkArtifactId("00000000-0000-4000-8000-000000000000"),
    knownVersion,
  };
  return decodeReply({ requestId: request.requestId, outcome });
}

function failedReply(
  request: WorkMutationRequest,
  reason:
    | "decode-failed"
    | "read-failed"
    | "write-failed"
    | "parse-failed"
    | "oversize"
    | "cancelled"
    | "unknown",
  artifactId?: WorkArtifactId,
): WorkMutationReply {
  const outcome: WorkMutationOutcome = { kind: "failed", reason };
  if (artifactId !== undefined)
    (outcome as { artifactId?: WorkArtifactId }).artifactId = artifactId;
  return decodeReply({ requestId: request.requestId, outcome });
}

function uncertainReply(
  request: WorkMutationRequest,
  artifactId: WorkArtifactId,
): WorkMutationReply {
  return decodeReply({
    requestId: request.requestId,
    outcome: {
      kind: "failed",
      reason: "write-failed",
      artifactId,
      message: "The file may have changed. Check it on disk before trying again.",
    },
  });
}

function interruptedReply(request: WorkMutationRequest): WorkMutationReply {
  const artifactId = (request as { artifactId?: WorkArtifactId }).artifactId;
  const outcome: WorkMutationOutcome = { kind: "interrupted", canRetry: true };
  if (artifactId !== undefined)
    (outcome as { artifactId?: WorkArtifactId }).artifactId = artifactId;
  return decodeReply({ requestId: request.requestId, outcome });
}

/**
 * File extension for a Work artifact format. Used by the transform path to
 * compute a target-format display name so a cross-format transform (e.g.
 * DOCX→markdown) materializes under a target-format filename instead of
 * leaving markdown bytes under a `.docx` name.
 */
function extensionForFormat(format: WorkArtifactFormat): string {
  switch (format) {
    case "markdown":
      return ".md";
    case "csv":
      return ".csv";
    case "markdown-deck":
      return ".md";
    case "docx":
      return ".docx";
    case "xlsx":
      return ".xlsx";
    case "pptx":
      return ".pptx";
    case "pdf":
      return ".pdf";
    case "image":
      return ".png";
  }
}

/**
 * Replace the file extension of a display name with the extension for the
 * target format. If the current display name has no recognizable extension,
 * append the target extension. This keeps the base name stable while ensuring
 * the extension matches the target format.
 */
function displayNameForTargetFormat(
  currentDisplayName: string,
  targetFormat: WorkArtifactFormat,
): string {
  const targetExt = extensionForFormat(targetFormat);
  const lastDot = currentDisplayName.lastIndexOf(".");
  if (lastDot > 0) {
    return `${currentDisplayName.slice(0, lastDot)}${targetExt}`;
  }
  return `${currentDisplayName}${targetExt}`;
}

function isOffice(format: WorkArtifactFormat | undefined): boolean {
  return format === "docx" || format === "xlsx" || format === "pptx";
}

function namesOfficeDestination(request: WorkMutationRequest): boolean {
  return request.kind === "rename-artifact" && /\.(docx|xlsx|pptx)$/i.test(request.displayName);
}

function matchesVersion(bytes: Uint8Array, version: PreviewSourceVersion): boolean {
  return (
    classifyWorkSourceAvailability(computeSourceVersion(bytes, version.observedAt), version) ===
    "available"
  );
}

/** Only whole-file replacements require exact reconstruction by a deterministic writer. */
function reproducesOfficePackage(adapter: WorkFormatAdapter, bytes: Uint8Array): boolean {
  try {
    const text = adapter.decode(bytes);
    return (
      text !== undefined &&
      isOfficeXmlText(text) &&
      validateWorkInputBudget(text) === undefined &&
      bytesEqual(bytes, adapter.encode(text))
    );
  } catch {
    return false;
  }
}

/** A rich file can only be patched in place in memory. Never fall back to rebuilding it. */
function reviseOfficeStructure(
  adapter: WorkFormatAdapter,
  source: Uint8Array,
  content: string,
): Uint8Array {
  try {
    const file = new OfficePackage(source);
    let expected = content;
    switch (adapter.format) {
      case "docx":
        reviseWord(file, content);
        break;
      case "pptx":
        reviseSlides(file, content);
        break;
      case "xlsx": {
        const previous = adapter.decode(source);
        requireOffice(previous !== undefined && !validateWorkInputBudget(previous));
        expected = reviseWorkbook(file, previous, content);
        break;
      }
      default:
        throw new WorkAdapterUnsupportedInputError("Unknown Office format");
    }
    const bytes = file.save();
    requireOffice(adapter.decode(bytes) === expected);
    return bytes;
  } catch {
    throw new WorkAdapterUnsupportedInputError("Cannot preserve Office structure");
  }
}

/** Compare the complete file, including its container metadata. */
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}
