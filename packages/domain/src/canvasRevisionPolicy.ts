import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasActor,
  type CanvasBlock,
  type CanvasBlockId,
  type CanvasDefinition,
  type CanvasDesignFrameId,
  type CanvasDesignSystem,
  type CanvasDocumentSetup,
  type CanvasId,
  type CanvasPresentation,
  type CanvasVersion,
  type CanvasVersionCheckpoint,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import {
  CANVAS_MAX_VERSION_HISTORY,
  decodeCanvasReviseDenialCode,
  decodeCanvasReviseReceiptId,
  decodeCanvasReviseRequest,
  decodeCanvasVersionHistory,
  decodeCanvasVersionHistoryEntry,
  decodeCanvasVersionRestoreCommand,
  type CanvasRestoreConflict,
  type CanvasRestoreScope,
  type CanvasReviseDenialCode,
  type CanvasReviseRequest,
  type CanvasVersionHistoryEntry,
  type CanvasVersionRestoreCommand,
  type CanvasVersionRestoreDenialCode,
} from "@octant/contracts/canvas-revision";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { canvasBlockName } from "./canvasBlockName";
import { CanvasCardsPolicyRejected, clampCanvasAuthority } from "./canvasCardsPolicy";
import { assertCanvasVersionAppend } from "./canvasLifecyclePolicy";
import { CanvasPolicyRejected, validateCanvasDefinition } from "./canvasPolicy";
import { applyCanvasDesignSystem } from "./canvasDesignSystemPolicy";

export class CanvasRevisionPolicyRejected extends Error {
  override readonly name = "CanvasRevisionPolicyRejected";

  constructor(
    readonly denialCode: CanvasReviseDenialCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(denialCode: CanvasReviseDenialCode, message: string): never {
  throw new CanvasRevisionPolicyRejected(denialCode, message);
}

function decodeOrReject<T>(
  decode: (input: unknown) => T,
  input: unknown,
  denialCode: CanvasReviseDenialCode,
  message: string,
): T {
  try {
    return decode(input);
  } catch {
    return reject(denialCode, message);
  }
}

function mapCardsDenial(error: CanvasCardsPolicyRejected): CanvasReviseDenialCode {
  const code = error.denialCode;
  if (code === "malformed-request" || code === "invalid-prompt" || code === "invalid-template") {
    return "malformed-request";
  }
  return decodeCanvasReviseDenialCode(code);
}

export interface ClampRevisionProvenanceInput {
  readonly current: CanvasDefinition;
  readonly actor: CanvasActor;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly createdAt: UtcTimestamp;
}

/**
 * Preserve host, mode, Project, and thread provenance while recording the
 * revision actor, provider, model, and timestamp on the new immutable version.
 */
export function clampRevisionProvenance(input: ClampRevisionProvenanceInput): CanvasDefinition {
  const provenance = input.current.provenance;
  return decodeCanvasDefinition({
    ...input.current,
    provenance: {
      ...provenance,
      actor: input.actor,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      createdAt: input.createdAt,
    },
  });
}

/**
 * The document with the header and page setup an author gave it. An empty
 * setup takes the setup away, so a document can be returned to plain.
 */
export function applyCanvasDocumentSetup(
  definition: CanvasDefinition,
  setup: CanvasDocumentSetup,
): CanvasDefinition {
  const { document: _previous, ...rest } = definition;
  if (Object.keys(setup).length === 0) return rest;
  return { ...rest, schemaVersion: CANVAS_SCHEMA_VERSION, document: setup };
}

/**
 * Replace a canvas's blocks with the ones an author wrote.
 *
 * The author hands over the whole document rather than a patch, because a
 * revision is a new immutable version either way and a whole document is the
 * thing the closed catalog can check. Every block goes through the same
 * validation the shell's own blocks do, so authorship reaches no further into
 * the page than a first-party block already does.
 */
export function applyAuthoredRevision(
  definition: CanvasDefinition,
  blocks: ReadonlyArray<CanvasDefinition["blocks"][number]>,
): CanvasDefinition {
  // The author wrote these blocks against this runtime's catalogue, so the
  // new version declares it; an older document can then gain a newer block.
  return validateCanvasDefinition({
    ...definition,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blocks: [...blocks],
  });
}

/**
 * Deterministic prompt refinement for tests and bounded local revision. Appends
 * a first-party callout carrying the bounded prompt without granting new
 * authority or persisting secrets.
 */
export function applyPromptRefinement(
  definition: CanvasDefinition,
  prompt: string,
): CanvasDefinition {
  const blockId = `revision-${definition.blocks.length + 1}`;
  const callout = {
    blockId,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "callout",
    tone: "info",
    title: "Revision",
    text: prompt,
  } as const;
  return validateCanvasDefinition({
    ...definition,
    blocks: [...definition.blocks, callout],
  });
}

export interface BuildRevisionVersionInput {
  readonly canvasId: CanvasId;
  readonly current: CanvasVersion;
  readonly nextVersionId: CanvasVersionId;
  readonly prompt: string;
  /**
   * The document an author wrote for this revision, when one did. Without it
   * the prompt is recorded as a note rather than answered.
   */
  readonly blocks?: ReadonlyArray<CanvasDefinition["blocks"][number]>;
  /**
   * A new thread presentation, when the author chose one. Without it the
   * revision keeps whatever the current version asked for.
   */
  readonly presentation?: CanvasPresentation;
  /**
   * A look the author dressed the Canvas in with this revision, already
   * checked by the host. Its brand-themed designs take the look's brand.
   */
  readonly designSystem?: CanvasDesignSystem;
  /**
   * The header and page setup the author gave the document with this
   * revision. An empty one takes the setup away.
   */
  readonly document?: CanvasDocumentSetup;
  readonly actor: CanvasActor;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly createdAt: UtcTimestamp;
  readonly checkpoint?: CanvasVersionCheckpoint;
}

/**
 * Compute which block ids and design frame ids changed between two Canvas
 * definitions, for tagging journal checkpoints and restore conflict detection.
 */
export function computeCanvasCheckpointDiff(
  previous: Pick<CanvasDefinition, "blocks">,
  next: Pick<CanvasDefinition, "blocks">,
): {
  readonly touchedBlockIds: ReadonlyArray<CanvasBlockId>;
  readonly touchedFrameIds: ReadonlyArray<{
    readonly blockId: CanvasBlockId;
    readonly frameId: CanvasDesignFrameId;
  }>;
} {
  const prevById = new Map<string, CanvasBlock>(
    previous.blocks.map((block) => [String(block.blockId), block]),
  );
  const nextById = new Map<string, CanvasBlock>(
    next.blocks.map((block) => [String(block.blockId), block]),
  );
  const touchedBlockIds: CanvasBlockId[] = [];
  const touchedFrameIds: Array<{
    readonly blockId: CanvasBlockId;
    readonly frameId: CanvasDesignFrameId;
  }> = [];
  const seen = new Set<string>();
  const addBlock = (blockId: CanvasBlockId) => {
    const key = String(blockId);
    if (seen.has(key)) return;
    seen.add(key);
    touchedBlockIds.push(blockId);
  };

  for (const nextBlock of next.blocks) {
    const prevBlock = prevById.get(String(nextBlock.blockId));
    if (prevBlock === undefined || JSON.stringify(prevBlock) !== JSON.stringify(nextBlock)) {
      addBlock(nextBlock.blockId);
      if (nextBlock.kind === "design") {
        const prevFrames =
          prevBlock?.kind === "design"
            ? new Map(prevBlock.frames.map((frame) => [String(frame.frameId), frame]))
            : new Map();
        const nextFrameKeys = new Set<string>();
        for (const frame of nextBlock.frames) {
          const fk = String(frame.frameId);
          nextFrameKeys.add(fk);
          const prevFrame = prevFrames.get(fk);
          if (prevFrame === undefined || JSON.stringify(prevFrame) !== JSON.stringify(frame)) {
            touchedFrameIds.push({ blockId: nextBlock.blockId, frameId: frame.frameId });
          }
        }
        if (prevBlock?.kind === "design") {
          for (const frame of prevBlock.frames) {
            if (!nextFrameKeys.has(String(frame.frameId))) {
              touchedFrameIds.push({ blockId: nextBlock.blockId, frameId: frame.frameId });
            }
          }
        }
      }
    }
  }
  for (const prevBlock of previous.blocks) {
    if (!nextById.has(String(prevBlock.blockId))) {
      addBlock(prevBlock.blockId);
      if (prevBlock.kind === "design") {
        for (const frame of prevBlock.frames) {
          touchedFrameIds.push({ blockId: prevBlock.blockId, frameId: frame.frameId });
        }
      }
    }
  }
  return {
    touchedBlockIds: touchedBlockIds.slice(0, 128),
    touchedFrameIds: touchedFrameIds.slice(0, 128),
  };
}

/**
 * A revision whose blocks break a Canvas rule is the author's to fix, so the
 * refusal carries the rule's own reason rather than escaping as a fault.
 */
function revisionOrReject(input: BuildRevisionVersionInput): CanvasVersion {
  try {
    return buildRevisionVersion(input);
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return reject("malformed-request", error.message);
    throw error;
  }
}

export function buildRevisionVersion(input: BuildRevisionVersionInput): CanvasVersion {
  const reprovenanced = clampRevisionProvenance({
    current: input.current.definition,
    actor: input.actor,
    providerInstanceId: input.providerInstanceId,
    modelId: input.modelId,
    createdAt: input.createdAt,
  });
  const revisedDefinition =
    input.blocks === undefined
      ? applyPromptRefinement(reprovenanced, input.prompt)
      : applyAuthoredRevision(reprovenanced, input.blocks);
  // The hint is a version-4 field, so a document first written under an older
  // version is re-declared at the current one when it gains it.
  const refinedDefinition =
    input.presentation === undefined
      ? revisedDefinition
      : validateCanvasDefinition({
          ...revisedDefinition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          presentation: input.presentation,
        });
  const lookedDefinition =
    input.designSystem === undefined
      ? refinedDefinition
      : validateCanvasDefinition(applyCanvasDesignSystem(refinedDefinition, input.designSystem));
  const setDefinition =
    input.document === undefined
      ? lookedDefinition
      : validateCanvasDefinition(applyCanvasDocumentSetup(lookedDefinition, input.document));
  const nextEnvelope = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: input.canvasId,
    versionId: input.nextVersionId,
    sequence: input.current.sequence + 1,
    definition: setDefinition,
    createdBy: input.actor,
    createdAt: input.createdAt,
    ...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
  };
  return assertCanvasVersionAppend(input.canvasId, input.current, nextEnvelope);
}

export function projectVersionHistoryEntry(
  version: CanvasVersion,
  promptSummary?: string,
): CanvasVersionHistoryEntry {
  const provenance = version.definition.provenance;
  const entry = {
    versionId: version.versionId,
    sequence: version.sequence,
    schemaVersion: version.schemaVersion,
    title: version.definition.title,
    createdAt: version.createdAt,
    createdBy: version.createdBy,
    providerInstanceId: provenance.providerInstanceId,
    modelId: provenance.modelId,
    ...(promptSummary === undefined ? {} : { promptSummary }),
    ...(version.checkpoint === undefined ? {} : { checkpoint: version.checkpoint }),
  };
  return decodeCanvasVersionHistoryEntry(entry);
}

export function listCanvasVersionHistory(
  canvasId: CanvasId,
  versions: ReadonlyArray<CanvasVersion>,
  promptSummaries: ReadonlyMap<string, string> = new Map(),
): ReturnType<typeof decodeCanvasVersionHistory> {
  const sorted = [...versions].sort((left, right) => left.sequence - right.sequence);
  const current = sorted.at(-1);
  if (current === undefined) {
    reject("unavailable", "Artifact has no version history.");
  }
  const truncated = sorted.length > CANVAS_MAX_VERSION_HISTORY;
  const visible = truncated ? sorted.slice(sorted.length - CANVAS_MAX_VERSION_HISTORY) : sorted;
  const entries = visible.map((version) =>
    projectVersionHistoryEntry(
      version,
      promptSummaries.get(String(version.versionId)) ?? undefined,
    ),
  );
  return decodeCanvasVersionHistory({
    canvasId,
    currentVersionId: current.versionId,
    entries,
    ...(truncated ? { totalVersionCount: sorted.length, truncated: true } : {}),
  });
}

export interface AdmitCanvasReviseInput {
  readonly request: unknown;
  readonly current: CanvasVersion;
  readonly receiptId: unknown;
  readonly nextVersionId: unknown;
  readonly now: UtcTimestamp;
  /** The document an author wrote for this revision, when one did. */
  readonly blocks?: ReadonlyArray<CanvasDefinition["blocks"][number]>;
  /** A new thread presentation, when the author chose one. */
  readonly presentation?: CanvasPresentation;
  /** A look the author dressed the Canvas in, already checked by the host. */
  readonly designSystem?: CanvasDesignSystem;
  /** The header and page setup the author gave the document; empty takes it away. */
  readonly document?: CanvasDocumentSetup;
  /** Optional server-stamped checkpoint metadata for this revision. */
  readonly checkpoint?: CanvasVersionCheckpoint;
}

export function admitCanvasRevise(input: AdmitCanvasReviseInput): {
  readonly kind: "accepted";
  readonly next: CanvasVersion;
  readonly receipt: {
    readonly schemaVersion: 1;
    readonly kind: "canvas-revise-receipt";
    readonly receiptId: ReturnType<typeof decodeCanvasReviseReceiptId>;
    readonly requestId: CanvasReviseRequest["requestId"];
    readonly canvasId: CanvasId;
    readonly versionId: CanvasVersionId;
    readonly sequence: number;
    readonly outcome: "ready";
    readonly createdAt: UtcTimestamp;
  };
} {
  const request = decodeOrReject(
    decodeCanvasReviseRequest,
    input.request,
    "malformed-request",
    "Artifact revise request is malformed.",
  );
  try {
    clampCanvasAuthority({
      requestedAuthority: request.requestedAuthority,
      scope: request.workspace,
    });
  } catch (error) {
    if (error instanceof CanvasCardsPolicyRejected) {
      reject(mapCardsDenial(error), error.message);
    }
    reject("malformed-request", "Artifact revise authority is invalid.");
  }
  const provenance = input.current.definition.provenance;
  if (provenance.mode !== request.mode) {
    reject("mode-mismatch", "Artifact revise mode does not match the current artifact.");
  }
  if (String(provenance.threadId) !== String(request.originThreadId)) {
    reject("origin-thread-mismatch", "Artifact revise origin thread does not match the artifact.");
  }
  if (request.expectedSequence !== input.current.sequence) {
    reject("stale-version", "Artifact expected sequence does not match the current head version.");
  }
  const nextVersionId = decodeOrReject(
    decodeCanvasVersionId,
    input.nextVersionId,
    "malformed-request",
    "Artifact revision version identity is invalid.",
  );
  const receiptId = decodeOrReject(
    decodeCanvasReviseReceiptId,
    input.receiptId,
    "malformed-request",
    "Artifact revise receipt identity is invalid.",
  );
  const next = revisionOrReject({
    canvasId: decodeCanvasId(request.canvasId),
    current: input.current,
    nextVersionId,
    prompt: request.prompt,
    actor: request.actor,
    providerInstanceId: request.providerInstanceId,
    modelId: request.modelId,
    createdAt: input.now,
    ...(input.blocks === undefined ? {} : { blocks: input.blocks }),
    ...(input.presentation === undefined ? {} : { presentation: input.presentation }),
    ...(input.designSystem === undefined ? {} : { designSystem: input.designSystem }),
    ...(input.document === undefined ? {} : { document: input.document }),
    ...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
  });
  const receipt = {
    schemaVersion: 1 as const,
    kind: "canvas-revise-receipt" as const,
    receiptId,
    requestId: request.requestId,
    canvasId: request.canvasId,
    versionId: next.versionId,
    sequence: next.sequence,
    outcome: "ready" as const,
    createdAt: input.now,
  };
  return { kind: "accepted", next, receipt };
}

export type CanvasVersionRestoreAdmitResult =
  | {
      readonly kind: "accepted";
      readonly next: CanvasVersion;
      readonly restoredFromVersionId: CanvasVersionId;
      readonly restoredFromSequence: number;
    }
  | {
      readonly kind: "rejected";
      readonly code: CanvasVersionRestoreDenialCode;
      readonly message: string;
      readonly conflicts?: ReadonlyArray<CanvasRestoreConflict>;
    };

function resolveRestoreBaseline(
  sorted: ReadonlyArray<CanvasVersion>,
  targetVersionId: CanvasVersionId,
  scope: CanvasRestoreScope,
):
  | {
      readonly baseline: CanvasVersion;
      readonly scopeBlockIds: ReadonlySet<string> | "all";
      readonly scopeFramesByBlock: ReadonlyMap<string, ReadonlySet<string>>;
      readonly skipSequences: ReadonlySet<number>;
    }
  | undefined {
  const current = sorted.at(-1);
  if (current === undefined) return undefined;

  if (scope.kind === "agent-turn") {
    const turnVersions = sorted.filter(
      (version) =>
        version.checkpoint?.kind === "agent-turn" && version.checkpoint.turnId === scope.turnId,
    );
    const earliest = turnVersions[0];
    if (earliest === undefined) return undefined;
    const earliestIndex = sorted.findIndex((version) => version.sequence === earliest.sequence);
    const baseline = earliestIndex > 0 ? sorted[earliestIndex - 1] : undefined;
    if (baseline === undefined) return undefined;
    const blockIds = new Set<string>();
    const framesByBlock = new Map<string, Set<string>>();
    const skipSequences = new Set<number>();
    for (const version of turnVersions) {
      skipSequences.add(version.sequence);
      const prevIdx = sorted.findIndex((v) => v.sequence === version.sequence) - 1;
      const prev = prevIdx >= 0 ? sorted[prevIdx] : undefined;
      const diff =
        prev === undefined
          ? {
              touchedBlockIds: version.checkpoint?.touchedBlockIds ?? [],
              touchedFrameIds: version.checkpoint?.touchedFrameIds ?? [],
            }
          : computeCanvasCheckpointDiff(prev.definition, version.definition);
      for (const id of version.checkpoint?.touchedBlockIds ?? diff.touchedBlockIds) {
        blockIds.add(String(id));
      }
      for (const frame of version.checkpoint?.touchedFrameIds ?? diff.touchedFrameIds) {
        const set = framesByBlock.get(String(frame.blockId)) ?? new Set<string>();
        set.add(String(frame.frameId));
        framesByBlock.set(String(frame.blockId), set);
      }
    }
    return { baseline, scopeBlockIds: blockIds, scopeFramesByBlock: framesByBlock, skipSequences };
  }

  const baseline = sorted.find((version) => String(version.versionId) === String(targetVersionId));
  if (baseline === undefined) return undefined;

  if (scope.kind === "whole-version") {
    return {
      baseline,
      scopeBlockIds: "all",
      scopeFramesByBlock: new Map(),
      skipSequences: new Set(),
    };
  }

  const blockIds = new Set<string>(scope.blockIds.map(String));
  const framesByBlock = new Map<string, Set<string>>();
  for (const frame of scope.frameIds ?? []) {
    const key = String(frame.blockId);
    blockIds.add(key);
    const set = framesByBlock.get(key) ?? new Set<string>();
    set.add(String(frame.frameId));
    framesByBlock.set(key, set);
  }
  return {
    baseline,
    scopeBlockIds: blockIds,
    scopeFramesByBlock: framesByBlock,
    skipSequences: new Set(),
  };
}

/** What a later version changed, by the name a reader knows it by. */
function changedLine(name: string | undefined, sequence: number): string {
  const known = name?.trim() ?? "";
  const shown = known.length > 80 ? `${known.slice(0, 79).trimEnd()}…` : known;
  return `${shown === "" ? "A part" : shown}, changed in version ${String(sequence)}`;
}

/**
 * Inspect versions strictly after the restore target to report any blocks or
 * frames that were subsequently edited (by manual edits, agent turns, or prior
 * restores) and would be overwritten by this restore.
 */
export function previewCanvasRestoreConflicts(input: {
  readonly versions: ReadonlyArray<CanvasVersion>;
  readonly targetVersionId: CanvasVersionId;
  readonly scope: CanvasRestoreScope;
}): ReadonlyArray<CanvasRestoreConflict> {
  const sorted = [...input.versions].sort((left, right) => left.sequence - right.sequence);
  const resolved = resolveRestoreBaseline(sorted, input.targetVersionId, input.scope);
  if (resolved === undefined) return [];
  const { baseline, scopeBlockIds, scopeFramesByBlock, skipSequences } = resolved;

  const conflicts: CanvasRestoreConflict[] = [];
  const reported = new Set<string>();
  const laterThreshold = skipSequences.size > 0 ? Math.max(...skipSequences) : baseline.sequence;

  for (let index = 0; index < sorted.length; index += 1) {
    const version = sorted[index];
    const previous = index > 0 ? sorted[index - 1] : undefined;
    if (version === undefined || previous === undefined) continue;
    if (version.sequence <= laterThreshold || skipSequences.has(version.sequence)) continue;

    const diff = computeCanvasCheckpointDiff(previous.definition, version.definition);
    const modifiedBy =
      version.checkpoint?.kind ??
      (version.createdBy.kind === "agent"
        ? "agent-turn"
        : version.createdBy.kind === "local-user"
          ? "manual-edit"
          : "unknown");
    const blocksHere = [...version.definition.blocks, ...previous.definition.blocks];
    for (const blockId of diff.touchedBlockIds) {
      const key = String(blockId);
      const block = blocksHere.find((candidate) => String(candidate.blockId) === key);
      const blockName = block === undefined ? undefined : canvasBlockName(block);
      if (scopeBlockIds !== "all" && !scopeBlockIds.has(key)) continue;
      const scopedFrames = scopeFramesByBlock.get(key);
      if (scopedFrames !== undefined && scopedFrames.size > 0) {
        const matchingFrames = diff.touchedFrameIds.filter(
          (frame) => String(frame.blockId) === key && scopedFrames.has(String(frame.frameId)),
        );
        for (const frame of matchingFrames) {
          const conflictKey = `${key}:${String(frame.frameId)}`;
          if (reported.has(conflictKey)) continue;
          reported.add(conflictKey);
          conflicts.push({
            blockId: frame.blockId,
            frameId: frame.frameId,
            modifiedAtSequence: version.sequence,
            modifiedBy,
            reason: changedLine(
              (block?.kind === "design"
                ? block.frames.find(
                    (candidate) => String(candidate.frameId) === String(frame.frameId),
                  )?.title
                : undefined) ?? blockName,
              version.sequence,
            ),
          });
        }
        continue;
      }
      if (reported.has(key)) continue;
      reported.add(key);
      conflicts.push({
        blockId,
        modifiedAtSequence: version.sequence,
        modifiedBy,
        reason: changedLine(blockName, version.sequence),
      });
    }
  }
  return conflicts.slice(0, 128);
}

/**
 * Admit a version restore command as a new immutable version appended at head.
 * Never mutates historical versions; fails closed when unacknowledged conflicts
 * exist or when a partial restore would produce an invalid Canvas definition.
 */
export function admitCanvasVersionRestore(input: {
  readonly command: unknown;
  readonly versions: ReadonlyArray<CanvasVersion>;
  readonly now: UtcTimestamp;
}): CanvasVersionRestoreAdmitResult {
  let command: CanvasVersionRestoreCommand;
  try {
    command = decodeCanvasVersionRestoreCommand(input.command);
  } catch {
    return {
      kind: "rejected",
      code: "malformed-request",
      message: "Artifact version restore command is malformed.",
    };
  }
  const sorted = [...input.versions].sort((left, right) => left.sequence - right.sequence);
  const current = sorted.at(-1);
  if (current === undefined) {
    return {
      kind: "rejected",
      code: "unavailable",
      message: "Artifact has no version history.",
    };
  }
  if (command.expectedSequence !== current.sequence) {
    return {
      kind: "rejected",
      code: "stale-version",
      message: "Artifact version changed while restoring; reload and try again.",
    };
  }
  const resolved = resolveRestoreBaseline(sorted, command.targetVersionId, command.scope);
  if (resolved === undefined) {
    return {
      kind: "rejected",
      code: "unknown-version",
      message: "The version or agent turn to restore could not be found.",
    };
  }
  const { baseline, scopeBlockIds, scopeFramesByBlock } = resolved;
  const conflicts = previewCanvasRestoreConflicts({
    versions: sorted,
    targetVersionId: command.targetVersionId,
    scope: command.scope,
  });
  if (conflicts.length > 0 && !command.acknowledgeConflicts) {
    return {
      kind: "rejected",
      code: "restore-conflicts",
      message: `Going back to version ${String(baseline.sequence)} replaces ${conflicts.length === 1 ? "a later change" : `${String(conflicts.length)} later changes`}.`,
      conflicts,
    };
  }

  let nextBlocks: ReadonlyArray<CanvasBlock>;
  if (scopeBlockIds === "all") {
    nextBlocks = baseline.definition.blocks;
  } else {
    const baselineById = new Map<string, CanvasBlock>(
      baseline.definition.blocks.map((block) => [String(block.blockId), block]),
    );
    const currentById = new Map<string, CanvasBlock>(
      current.definition.blocks.map((block) => [String(block.blockId), block]),
    );
    const merged: CanvasBlock[] = [];
    const placed = new Set<string>();

    for (const currentBlock of current.definition.blocks) {
      const key = String(currentBlock.blockId);
      if (!scopeBlockIds.has(key)) {
        merged.push(currentBlock);
        placed.add(key);
        continue;
      }
      const baselineBlock = baselineById.get(key);
      if (baselineBlock === undefined) {
        // Block was added after baseline and is in restore scope: omit it.
        continue;
      }
      const scopedFrames = scopeFramesByBlock.get(key);
      if (
        scopedFrames !== undefined &&
        scopedFrames.size > 0 &&
        currentBlock.kind === "design" &&
        baselineBlock.kind === "design"
      ) {
        const baselineFramesById = new Map(
          baselineBlock.frames.map((frame) => [String(frame.frameId), frame]),
        );
        const restoredFrames = currentBlock.frames.flatMap((frame) => {
          const fk = String(frame.frameId);
          if (!scopedFrames.has(fk)) return [frame];
          const oldFrame = baselineFramesById.get(fk);
          return oldFrame === undefined ? [] : [oldFrame];
        });
        for (const oldFrame of baselineBlock.frames) {
          const fk = String(oldFrame.frameId);
          if (
            scopedFrames.has(fk) &&
            !restoredFrames.some((candidate) => String(candidate.frameId) === fk)
          ) {
            restoredFrames.push(oldFrame);
          }
        }
        if (restoredFrames.length > 0) {
          const [firstFrame, ...otherFrames] = restoredFrames;
          if (firstFrame !== undefined) {
            merged.push({ ...currentBlock, frames: [firstFrame, ...otherFrames] });
            placed.add(key);
          }
        }
        continue;
      }
      merged.push(baselineBlock);
      placed.add(key);
    }

    // Re-insert scoped blocks that existed in baseline but were deleted before head.
    for (const baselineBlock of baseline.definition.blocks) {
      const key = String(baselineBlock.blockId);
      if (scopeBlockIds.has(key) && !placed.has(key) && !currentById.has(key)) {
        merged.push(baselineBlock);
        placed.add(key);
      }
    }
    nextBlocks = merged;
  }

  let validatedDefinition: CanvasDefinition;
  try {
    const reprovenanced = clampRevisionProvenance({
      current: current.definition,
      actor: command.actor,
      providerInstanceId: current.definition.provenance.providerInstanceId,
      modelId: current.definition.provenance.modelId,
      createdAt: input.now,
    });
    const {
      designSystem: _currentDesignSystem,
      directions: _currentDirections,
      document: _currentDocument,
      ...reprovenancedWithoutOptionalMeta
    } = reprovenanced;
    validatedDefinition = validateCanvasDefinition({
      ...(scopeBlockIds === "all" ? reprovenancedWithoutOptionalMeta : reprovenanced),
      schemaVersion: CANVAS_SCHEMA_VERSION,
      ...(scopeBlockIds === "all"
        ? {
            title: baseline.definition.title,
            ...(baseline.definition.designSystem === undefined
              ? {}
              : { designSystem: baseline.definition.designSystem }),
            ...(baseline.definition.directions === undefined
              ? {}
              : { directions: baseline.definition.directions }),
            ...(baseline.definition.document === undefined
              ? {}
              : { document: baseline.definition.document }),
          }
        : {}),
      blocks: [...nextBlocks],
    });
  } catch (error) {
    return {
      kind: "rejected",
      code: "invalid-restore-result",
      message:
        error instanceof CanvasPolicyRejected
          ? `Cannot restore this selection cleanly: ${error.message}`
          : "Restoring this selection would leave the artifact in an invalid state.",
    };
  }

  const diff = computeCanvasCheckpointDiff(current.definition, validatedDefinition);
  const next = assertCanvasVersionAppend(command.canvasId, current, {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: command.canvasId,
    versionId: command.versionId,
    sequence: current.sequence + 1,
    definition: validatedDefinition,
    createdBy: command.actor,
    createdAt: input.now,
    checkpoint: {
      kind: "restore-point",
      restoredFromVersionId: baseline.versionId,
      restoredFromSequence: baseline.sequence,
      ...(diff.touchedBlockIds.length === 0 ? {} : { touchedBlockIds: diff.touchedBlockIds }),
      ...(diff.touchedFrameIds.length === 0 ? {} : { touchedFrameIds: diff.touchedFrameIds }),
    },
  });
  return {
    kind: "accepted",
    next,
    restoredFromVersionId: baseline.versionId,
    restoredFromSequence: baseline.sequence,
  };
}
