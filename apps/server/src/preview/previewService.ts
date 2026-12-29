import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CodeCheckoutIdentity, WindowId } from "@octant/contracts";
import type { CodeOfficeEdit } from "./codeFilePreviews";
import { extname } from "node:path";
import { editPreviewOffice } from "./previewOfficeEditor";
import { editPreviewText } from "./previewTextEditor";
import type { PreviewTextRequest, PreviewTextReply } from "@octant/contracts/previews";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { Schema } from "effect";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ProjectId, ProjectType } from "@octant/contracts/projects";
import {
  PreviewChunkSequence,
  decodePreviewCancelReply,
  decodePreviewChunksReply,
  decodePreviewChunkId,
  decodePreviewManifest,
  decodePreviewOutcome,
  type PreviewChunk,
  type PreviewChunkId,
  type PreviewFailureCode,
  type PreviewHandoffKind,
  type PreviewHostId,
  type PreviewKind,
  type PreviewManifest,
  type PreviewOutcome,
  type PreviewCancelReply,
  type PreviewChunksReply,
  type PreviewSourceVersion,
  type PreviewTarget,
  type PreviewTargetId,
} from "@octant/contracts/previews";
import {
  authorizePreviewHandoff,
  authorizePreviewTarget,
  resolvePreviewCapabilities,
  type PreviewPosture,
} from "@octant/domain";
import { producePreviewManifest, type PreviewBudget } from "./previewManifest";
import { sniffPreviewKind } from "./previewSniffer";
import { resolveConfinedPath } from "./previewTargetRegistry";
import { produceTextChunksFromBytes } from "./previewTextChunker";
import { produceImageChunkFromBytes } from "./previewImageChunker";
import {
  DEFAULT_PDF_BUDGET,
  parsePdf,
  producePdfChunks,
  type ParsedPdf,
} from "./previewPdfChunker";
import {
  DEFAULT_TABLE_BUDGET,
  inferTableDelimiter,
  parseTable,
  produceTableChunks,
  type ParsedTable,
} from "./previewTableChunker";
import {
  DEFAULT_WORKBOOK_BUDGET,
  parseWorkbook,
  produceWorkbookChunks,
  type ParsedWorkbook,
} from "./previewWorkbookChunker";
import {
  DEFAULT_DOCUMENT_BUDGET,
  parseDocument,
  produceDocumentChunks,
  type ParsedDocument,
} from "./previewDocumentChunker";
import {
  DEFAULT_SLIDES_BUDGET,
  parseSlides,
  produceSlidesChunks,
  type ParsedSlides,
} from "./previewSlidesChunker";
import {
  computePreviewSourceVersionFromBytes,
  samePreviewSourceVersion,
} from "./previewSourceVersion";

const decodeSequence = Schema.decodeUnknownSync(PreviewChunkSequence);
type PreviewChunkGenerator = Generator<PreviewChunk> | "parse-failed" | undefined;

function safeParse<T>(parse: () => T | undefined): T | "parse-failed" {
  try {
    return parse() ?? "parse-failed";
  } catch {
    return "parse-failed";
  }
}

/**
 * Authority posture of the active thread, resolved by the route from the
 * authenticated window and the target's Project. Plan mode is always
 * read-only, including when Full access is remembered for a checkout Project.
 */
export interface PreviewAuthorityContext {
  readonly mode: ThreadRoute;
  readonly projectType: ProjectType;
  readonly activeProjectId: ProjectId;
  readonly activeHostId: PreviewHostId;
  readonly activeThreadId?: ThreadId;
  readonly localWindowId?: WindowId;
  readonly posture: PreviewPosture;
}

/**
 * Server-side resolution of an authenticated external-application preview
 * handoff. `resolved` carries the confined absolute path for the native
 * desktop executor only; the renderer-facing route maps it to a path-free
 * `done` reply so no host path crosses the renderer boundary. Failure kinds
 * mirror the contract reply and never carry a path.
 */
export type PreviewHandoffResolution =
  | {
      readonly kind: "resolved";
      readonly absolutePath: string;
      readonly handoffKind: PreviewHandoffKind;
      readonly displayName: string;
    }
  | { readonly kind: "unauthorized"; readonly targetId: PreviewTargetId }
  | { readonly kind: "unavailable"; readonly target: PreviewTarget }
  | {
      readonly kind: "failed";
      readonly reason: PreviewFailureCode;
      readonly message?: string;
    };

/**
 * Principal kind of the authenticated transport. Remote least-authority
 * principals can never command host-native handoff side effects.
 */
export type PreviewHandoffPrincipalKind = "local-window" | "remote-device";

/**
 * Server-side resolution of an opaque preview target to a confined relative
 * path and display name inside the Project root. The renderer never sees the
 * relative path; the resolver is the authoritative mapping from the
 * path-free `opaqueRef` to a host filesystem location. A `not-found` result
 * is indistinguishable from an authority denial at the outcome layer so a
 * revoked window cannot probe target existence.
 */
export interface PreviewTargetResolver {
  resolve(
    input: PreviewTarget,
    localWindowId: WindowId | undefined,
    maximumBytes: number,
  ): Promise<
    | {
        readonly ok: true;
        readonly relativePath: string;
        readonly displayName: string;
        /**
         * The host-authorized folder or checkout for this relative path.
         * Absent means the Project's main folder.
         */
        readonly folder?: string;
        /** Code bytes come from the checked checkout handle, never a second path open. */
        readonly confinedRead?: Buffer | { readonly oversized: number };
        readonly codeEdit?: CodeOfficeEdit;
        readonly current?: () => boolean;
      }
    | { readonly ok: false; readonly code: "not-found" }
  >;
}

/**
 * Server-side resolution of a Project id to its canonical confined root. A
 * folder or checkout Project's root is the binding's canonical absolute path; the
 * preview service re-resolves it on every request so a moved or revoked root
 * surfaces as `unavailable` rather than reading from a stale location.
 */
export interface PreviewProjectRootResolver {
  resolve(
    projectId: ProjectId,
  ): Promise<
    | { readonly ok: true; readonly canonicalRoot: string }
    | { readonly ok: false; readonly code: "unavailable" }
  >;
}

export interface PreviewServiceOptions {
  readonly officeScope?: (
    window: WindowId,
    target: PreviewTarget,
    path: string,
    checkout?: CodeCheckoutIdentity,
  ) => string | undefined;
  readonly targetResolver: PreviewTargetResolver;
  readonly projectRootResolver: PreviewProjectRootResolver;
  readonly hostId: PreviewHostId;
  readonly budget: PreviewBudget;
  readonly textBudget: {
    readonly maxLinesPerChunk: number;
    readonly maxBytesPerChunk: number;
    readonly maxRenderBytes?: number;
  };
  readonly uuid?: () => string;
}

/**
 * Server-authoritative preview service. Re-authorizes every open/chunk/
 * refresh/cancel request against the active host, mode, Project, source
 * version, and current credential authority before any host read; resolves
 * opaque refs to confined paths through the registry; and surfaces every
 * failure as a distinct typed outcome. Unauthorized outcomes disclose only
 * the opaque target id — never content-derived metadata, display name, media
 * type, or raw path. Cancellation aborts in-flight stream state and surfaces
 * `interrupted` for the aborted read.
 */
const MAX_CACHED_PARSED_PREVIEWS = 8;

type CachedParsedPreview =
  | { readonly kind: "pdf"; readonly parsed: ParsedPdf }
  | {
      readonly kind: "table";
      readonly parsed: ParsedTable;
      readonly delimiter: "," | "\t" | ";" | "|";
    }
  | { readonly kind: "workbook"; readonly parsed: ParsedWorkbook }
  | { readonly kind: "document"; readonly parsed: ParsedDocument }
  | { readonly kind: "slides"; readonly parsed: ParsedSlides };

export class PreviewService {
  readonly #officeScope: PreviewServiceOptions["officeScope"];
  readonly #targetResolver: PreviewTargetResolver;
  readonly #projectRootResolver: PreviewProjectRootResolver;
  readonly #hostId: PreviewHostId;
  readonly #budget: PreviewBudget;
  readonly #textBudget: PreviewServiceOptions["textBudget"];
  readonly #uuid: () => string;
  readonly #inFlight = new Map<PreviewTargetId, AbortController>();
  readonly #parsedCache = new Map<string, CachedParsedPreview>();

  constructor(options: PreviewServiceOptions) {
    this.#officeScope = options.officeScope;
    this.#targetResolver = options.targetResolver;
    this.#projectRootResolver = options.projectRootResolver;
    this.#hostId = options.hostId;
    this.#budget = options.budget;
    this.#textBudget = options.textBudget;
    this.#uuid = options.uuid ?? randomUUID;
  }

  async text(input: {
    readonly authority: PreviewAuthorityContext;
    readonly request: PreviewTextRequest;
    readonly currentWindow?: () => boolean;
    readonly current: () => Promise<boolean>;
  }): Promise<PreviewTextReply> {
    const { authority, request } = input;
    const code = authority.mode === THREAD_ROUTE.checkout;
    if (
      (!code && authority.mode !== THREAD_ROUTE.folder) ||
      code !== (request.target.checkoutThreadId !== undefined) ||
      (code && !authority.localWindowId) ||
      authority.posture === "plan" ||
      request.target.kind !== "file" ||
      authorizePreviewTarget(this.#authorityInput(authority, request.target)) === "deny"
    )
      return { kind: "unauthorized" };
    const resolution = await this.#resolveTarget(request.target, authority);
    const root = await this.#projectRootResolver.resolve(request.target.projectId);
    if (!resolution.ok || !root.ok) return { kind: "unavailable" };
    const sourceRoot = resolution.folder ?? root.canonicalRoot;
    const path = resolveConfinedPath(sourceRoot, resolution.relativePath);
    if (!path.ok) return { kind: "unavailable" };
    const format = extname(resolution.relativePath).slice(1).toLowerCase();
    if (request.workbookCell && format !== "xlsx") return { kind: "unsupported" };
    if (format === "docx" || format === "xlsx" || format === "pptx") {
      const window = authority.localWindowId;
      if (!window) return { kind: "unauthorized" };
      const { confinedRead, codeEdit } = resolution;
      if (code && confinedRead && !Buffer.isBuffer(confinedRead)) return { kind: "too-large" };
      const edit =
        code && codeEdit && resolution.folder && Buffer.isBuffer(confinedRead)
          ? { ...codeEdit, bytes: confinedRead }
          : undefined;
      if (code && !edit) return { kind: "unavailable" };
      return editPreviewOffice({
        format,
        maxRenderBytes: this.#budget.maxRenderBytes,
        path: path.absolutePath,
        relativePath: resolution.relativePath,
        root: sourceRoot,
        request,
        ...(edit && { code: edit }),
        current: input.current,
        scope: () =>
          input.currentWindow?.() && resolution.current?.() && (!edit || edit.current())
            ? this.#officeScope?.(window, request.target, path.absolutePath, edit?.checkout)
            : undefined,
      });
    }
    if (code) return { kind: "unauthorized" };
    return editPreviewText({
      path: path.absolutePath,
      root: sourceRoot,
      request,
      current: async () => {
        if (!(await input.current())) return false;
        const latest = await this.#resolveTarget(request.target, authority);
        const latestRoot = await this.#projectRootResolver.resolve(request.target.projectId);
        if (
          !latest.ok ||
          !latestRoot.ok ||
          latestRoot.canonicalRoot !== root.canonicalRoot ||
          latest.folder !== resolution.folder ||
          latest.relativePath !== resolution.relativePath
        )
          return false;
        const currentPath = resolveConfinedPath(
          latest.folder ?? latestRoot.canonicalRoot,
          latest.relativePath,
        );
        return currentPath.ok && currentPath.absolutePath === path.absolutePath;
      },
    });
  }

  async open(input: {
    readonly authority: PreviewAuthorityContext;
    readonly target: PreviewTarget;
    readonly knownVersion?: PreviewSourceVersion;
  }): Promise<PreviewOutcome> {
    if (authorizePreviewTarget(this.#authorityInput(input.authority, input.target)) === "deny") {
      return this.#unauthorized(input.target.targetId);
    }
    const resolution = await this.#resolveTarget(input.target, input.authority);
    if (!resolution.ok) return this.#unauthorized(input.target.targetId);

    const root = await this.#projectRootResolver.resolve(input.target.projectId);
    if (!root.ok) return this.#unavailable(input.target);

    if (resolution.current?.() === false) return this.#unauthorized(input.target.targetId);
    const manifest = producePreviewManifest({
      projectRoot: resolution.folder ?? root.canonicalRoot,
      hostId: this.#hostId,
      projectId: input.target.projectId,
      record: {
        targetId: input.target.targetId,
        kind: input.target.kind,
        opaqueRef: input.target.opaqueRef,
        relativePath: resolution.relativePath,
      },
      ...(resolution.confinedRead === undefined ? {} : { confinedRead: resolution.confinedRead }),
      ...(input.target.checkoutThreadId === undefined
        ? {}
        : { checkoutThreadId: input.target.checkoutThreadId }),
      budget: this.#budget,
    });
    if (!manifest.ok) {
      if (manifest.code === "containment-violation") {
        return this.#unauthorized(input.target.targetId);
      }
      if (manifest.code === "too-large") {
        return decodePreviewOutcome({
          kind: "too-large",
          target: input.target,
          byteSize: manifest.byteSize,
          limit: manifest.limit,
          canOpenExternally: input.authority.posture !== "plan",
        });
      }
      return this.#unavailable(input.target);
    }

    const current = this.#withEffectiveCapabilities(manifest.manifest, input.authority);
    if (input.knownVersion !== undefined) {
      if (!samePreviewSourceVersion(current.sourceVersion, input.knownVersion)) {
        return decodePreviewOutcome({
          kind: "stale",
          target: input.target,
          knownVersion: input.knownVersion,
        });
      }
    }

    if (
      current.kind === "unsupported" ||
      !(STREAMABLE_PREVIEW_KINDS as ReadonlyArray<string>).includes(current.kind)
    ) {
      return decodePreviewOutcome({
        kind: "unsupported",
        target: input.target,
        mediaType: current.sniffedMediaType,
        canOpenExternally: current.capabilities.canOpenExternally,
      });
    }
    if (current.fidelity.level === "limited") {
      return decodePreviewOutcome({ kind: "limited-fidelity", manifest: current });
    }
    return decodePreviewOutcome({ kind: "ready", manifest: current });
  }

  async refresh(input: {
    readonly authority: PreviewAuthorityContext;
    readonly target: PreviewTarget;
    readonly knownVersion: PreviewSourceVersion;
  }): Promise<PreviewOutcome> {
    return this.open(input);
  }

  async readChunks(input: {
    readonly authority: PreviewAuthorityContext;
    readonly target: PreviewTarget;
    readonly sourceVersion: PreviewSourceVersion;
    readonly afterSequence: number;
    readonly maxChunks?: number;
    /** Only an opted-in local window can reconfirm access for PDF drawing. */
    readonly confirmPdfRead?: () => Promise<boolean>;
    readonly signal?: AbortSignal;
  }): Promise<PreviewChunksReply> {
    if (authorizePreviewTarget(this.#authorityInput(input.authority, input.target)) === "deny") {
      return this.#unauthorizedChunks(input.target.targetId);
    }
    const resolution = await this.#resolveTarget(input.target, input.authority);
    if (!resolution.ok) return this.#unauthorizedChunks(input.target.targetId);

    const root = await this.#projectRootResolver.resolve(input.target.projectId);
    if (!root.ok) return this.#unavailableChunks(input.target);

    const confined = resolveConfinedPath(
      resolution.folder ?? root.canonicalRoot,
      resolution.relativePath,
    );
    if (!confined.ok) {
      if (confined.code === "containment-violation") {
        return this.#unauthorizedChunks(input.target.targetId);
      }
      return this.#unavailableChunks(input.target);
    }

    const controller = this.#registerInFlight(input.target.targetId, input.signal);
    try {
      const localDocument =
        input.authority.localWindowId !== undefined && input.target.kind === "file";
      const includePdfSource =
        localDocument &&
        input.afterSequence === 0 &&
        input.confirmPdfRead !== undefined &&
        resolution.current !== undefined &&
        ((input.authority.mode === THREAD_ROUTE.folder &&
          input.target.checkoutThreadId === undefined) ||
          (input.authority.mode === THREAD_ROUTE.checkout &&
            input.target.checkoutThreadId !== undefined &&
            Buffer.isBuffer(resolution.confinedRead)));
      const reply = await this.#produceChunks({
        localDocument,
        includePdfSource,
        target: input.target,
        sourceVersion: input.sourceVersion,
        afterSequence: input.afterSequence,
        ...(input.maxChunks === undefined ? {} : { maxChunks: input.maxChunks }),
        absolutePath: confined.absolutePath,
        ...(resolution.confinedRead === undefined ? {} : { confinedRead: resolution.confinedRead }),
        displayName: resolution.displayName,
        controller,
      });
      const first = reply.kind === "chunks" ? reply.chunks[0]?.payload : undefined;
      if (
        first?.kind === "pdf" &&
        first.sourceBase64 !== undefined &&
        (!(await input.confirmPdfRead?.()) || controller.signal.aborted)
      ) {
        return this.#unauthorizedChunks(input.target.targetId);
      }
      return resolution.current?.() === false
        ? this.#unauthorizedChunks(input.target.targetId)
        : reply;
    } finally {
      this.#unregisterInFlight(input.target.targetId, controller);
    }
  }

  async cancel(input: {
    readonly authority: PreviewAuthorityContext;
    readonly target: PreviewTarget;
  }): Promise<PreviewCancelReply> {
    if (authorizePreviewTarget(this.#authorityInput(input.authority, input.target)) === "deny") {
      return decodePreviewCancelReply({ kind: "unauthorized", targetId: input.target.targetId });
    }
    const controller = this.#inFlight.get(input.target.targetId);
    if (controller === undefined) {
      return decodePreviewCancelReply({ kind: "not-found" });
    }
    controller.abort();
    this.#inFlight.delete(input.target.targetId);
    return decodePreviewCancelReply({ kind: "cancelled" });
  }

  /**
   * Resolve an authenticated external-application preview handoff to the
   * confined absolute export path. Re-runs the preview target authority plus
   * the handoff-specific fail-closed policy (plan mode and remote
   * least-authority principals always deny) before any host resolution, then
   * re-checks the effective visible capability for the requested kind so a
   * capability hidden by the active posture can never be commanded. The
   * returned resolution never embeds a path in a failure branch; only
   * `resolved` carries the absolute path, and only the desktop bridge route
   * forwards it to the trusted native executor.
   */
  async handoff(input: {
    readonly authority: PreviewAuthorityContext;
    readonly principalKind: PreviewHandoffPrincipalKind;
    readonly target: PreviewTarget;
    readonly kind: PreviewHandoffKind;
    readonly signal?: AbortSignal;
  }): Promise<PreviewHandoffResolution> {
    if (
      authorizePreviewHandoff({
        ...this.#authorityInput(input.authority, input.target),
        posture: input.authority.posture,
        principalKind: input.principalKind,
      }) === "deny"
    ) {
      return this.#handoffUnauthorized(input.target.targetId);
    }
    const resolution = await this.#resolveTarget(input.target, input.authority);
    if (!resolution.ok) return this.#handoffUnauthorized(input.target.targetId);

    const root = await this.#projectRootResolver.resolve(input.target.projectId);
    if (!root.ok) return this.#handoffUnavailable(input.target);

    const confined = resolveConfinedPath(
      resolution.folder ?? root.canonicalRoot,
      resolution.relativePath,
    );
    if (!confined.ok) {
      if (confined.code === "containment-violation") {
        return this.#handoffUnauthorized(input.target.targetId);
      }
      return this.#handoffUnavailable(input.target);
    }
    if (resolution.current?.() === false) return this.#handoffUnauthorized(input.target.targetId);
    if (input.signal?.aborted) return this.#handoffFailed("cancelled");

    // Re-check the effective visible capability for the requested kind before
    // returning the path: a capability the active posture hides (for example
    // every handoff flag in plan mode) must fail closed even if a manifest
    // slipped through, and a format that never advertised the affordance can
    // not be commanded into it.
    const manifest = producePreviewManifest({
      projectRoot: resolution.folder ?? root.canonicalRoot,
      hostId: this.#hostId,
      projectId: input.target.projectId,
      record: {
        targetId: input.target.targetId,
        kind: input.target.kind,
        opaqueRef: input.target.opaqueRef,
        relativePath: resolution.relativePath,
      },
      ...(resolution.confinedRead === undefined ? {} : { confinedRead: resolution.confinedRead }),
      ...(input.target.checkoutThreadId === undefined
        ? {}
        : { checkoutThreadId: input.target.checkoutThreadId }),
      budget: this.#budget,
    });
    if (!manifest.ok) {
      if (manifest.code === "containment-violation") {
        return this.#handoffUnauthorized(input.target.targetId);
      }
      // A source that exceeds the preview budget is still a real confined
      // file and remains eligible for native handoff.
      if (manifest.code === "too-large") {
        return this.#handoffResolved(input, confined.absolutePath, resolution.displayName);
      }
      return this.#handoffUnavailable(input.target);
    }
    const effective = this.#withEffectiveCapabilities(manifest.manifest, input.authority);
    const capabilityForKind =
      input.kind === "reveal-in-finder"
        ? effective.capabilities.canRevealInFinder
        : input.kind === "quick-look"
          ? effective.capabilities.canQuickLook
          : effective.capabilities.canOpenExternally;
    if (!capabilityForKind) return this.#handoffUnauthorized(input.target.targetId);
    if (input.signal?.aborted) return this.#handoffFailed("cancelled");
    return this.#handoffResolved(input, confined.absolutePath, resolution.displayName);
  }

  #handoffResolved(
    input: { readonly kind: PreviewHandoffKind },
    absolutePath: string,
    displayName: string,
  ): PreviewHandoffResolution {
    return { kind: "resolved", absolutePath, handoffKind: input.kind, displayName };
  }

  #handoffUnauthorized(targetId: PreviewTargetId): PreviewHandoffResolution {
    return { kind: "unauthorized", targetId };
  }

  #handoffUnavailable(target: PreviewTarget): PreviewHandoffResolution {
    return { kind: "unavailable", target };
  }

  #handoffFailed(reason: PreviewFailureCode): PreviewHandoffResolution {
    return { kind: "failed", reason };
  }

  #authorityInput(authority: PreviewAuthorityContext, target: PreviewTarget) {
    return {
      mode: authority.mode,
      projectType: authority.projectType,
      activeProjectId: authority.activeProjectId,
      activeHostId: authority.activeHostId,
      ...(authority.activeThreadId === undefined
        ? {}
        : { activeThreadId: authority.activeThreadId }),
      target,
    };
  }

  async #resolveTarget(target: PreviewTarget, authority: PreviewAuthorityContext) {
    return this.#targetResolver.resolve(target, authority.localWindowId, this.#budget.maxByteSize);
  }

  #registerInFlight(targetId: PreviewTargetId, signal: AbortSignal | undefined): AbortController {
    const existing = this.#inFlight.get(targetId);
    if (existing !== undefined) existing.abort();
    const controller = new AbortController();
    this.#inFlight.set(targetId, controller);
    if (signal !== undefined) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
    return controller;
  }

  #unregisterInFlight(targetId: PreviewTargetId, controller: AbortController): void {
    if (this.#inFlight.get(targetId) === controller) {
      this.#inFlight.delete(targetId);
    }
  }

  async #produceChunks(input: {
    readonly localDocument: boolean;
    readonly includePdfSource: boolean;
    readonly target: PreviewTarget;
    readonly sourceVersion: PreviewSourceVersion;
    readonly afterSequence: number;
    readonly maxChunks?: number;
    readonly absolutePath: string;
    readonly displayName: string;
    readonly controller: AbortController;
    readonly confinedRead?: Buffer | { readonly oversized: number };
  }): Promise<PreviewChunksReply> {
    let bytes = input.confinedRead;
    if (!Buffer.isBuffer(bytes)) {
      let size: number;
      try {
        size = bytes?.oversized ?? (await stat(input.absolutePath)).size;
      } catch {
        return this.#unavailableChunks(input.target);
      }
      if (bytes !== undefined || size > this.#budget.maxByteSize) {
        return decodePreviewChunksReply({
          kind: "failed",
          target: input.target,
          reason: "read-failed",
          message: "Preview source exceeds the read budget.",
        });
      }
      try {
        bytes = await readFile(input.absolutePath);
      } catch {
        return this.#unavailableChunks(input.target);
      }
    }
    const sniffed = sniffPreviewKind(bytes, input.displayName, "application/octet-stream", {
      maxSniffBytes: this.#budget.maxSniffBytes,
      maxByteSize: this.#budget.maxByteSize,
    });
    if (!sniffed.ok) {
      return decodePreviewChunksReply({
        kind: "failed",
        target: input.target,
        reason: "read-failed",
      });
    }
    const kind = sniffed.kind;
    // Unsupported kinds have no chunks to stream, so the stale guard does not
    // apply: surface `unsupported` before the version check so a caller never
    // receives a stale outcome for a format it cannot stream in the first place.
    if (!(STREAMABLE_PREVIEW_KINDS as ReadonlyArray<string>).includes(kind)) {
      return decodePreviewChunksReply({
        kind: "unsupported",
        target: input.target,
        mediaType: sniffed.mediaType,
        canOpenExternally: true,
      });
    }

    const currentVersion = computePreviewSourceVersionFromBytes(bytes);
    if (!samePreviewSourceVersion(currentVersion, input.sourceVersion)) {
      return decodePreviewChunksReply({
        kind: "stale",
        target: input.target,
        knownVersion: input.sourceVersion,
      });
    }

    if (input.controller.signal.aborted) {
      return decodePreviewChunksReply({
        kind: "interrupted",
        target: input.target,
        canRetry: true,
      });
    }

    const chunkId = decodePreviewChunkId(this.#uuid());
    const maxChunks = input.maxChunks;

    if (kind === "image") {
      if (input.afterSequence > 0) {
        return decodePreviewChunksReply({ kind: "chunks", chunks: [] });
      }
      const result = produceImageChunkFromBytes({
        bytes,
        targetId: input.target.targetId,
        chunkId,
        sourceVersion: input.sourceVersion,
        mediaType: sniffed.mediaType,
      });
      if (!result.ok) {
        if (result.code === "stale") {
          return decodePreviewChunksReply({
            kind: "stale",
            target: input.target,
            knownVersion: input.sourceVersion,
          });
        }
        return this.#unavailableChunks(input.target);
      }
      return decodePreviewChunksReply({ kind: "chunks", chunks: [result.chunk] });
    }

    const generator = this.#chunkGenerator({
      localDocument: input.localDocument,
      includePdfSource: input.includePdfSource,
      kind,
      bytes,
      absolutePath: input.absolutePath,
      targetId: input.target.targetId,
      chunkId,
      sourceVersion: input.sourceVersion,
      mediaType: sniffed.mediaType,
    });
    if (generator === "parse-failed") {
      return decodePreviewChunksReply({
        kind: "failed",
        target: input.target,
        reason: "parse-failed",
        message: "Preview source could not be decoded safely.",
      });
    }
    if (generator === undefined) {
      return decodePreviewChunksReply({
        kind: "unsupported",
        target: input.target,
        mediaType: sniffed.mediaType,
        canOpenExternally: true,
      });
    }

    const collected: PreviewChunk[] = [];
    for (const chunk of generator) {
      if (input.controller.signal.aborted) {
        return decodePreviewChunksReply({
          kind: "interrupted",
          target: input.target,
          canRetry: true,
        });
      }
      if (chunk.sequence < decodeSequence(input.afterSequence)) continue;
      collected.push(chunk);
      if (maxChunks !== undefined && collected.length >= maxChunks) break;
    }
    return decodePreviewChunksReply({ kind: "chunks", chunks: collected });
  }

  #readCachedParse<K extends CachedParsedPreview["kind"]>(
    key: string,
    kind: K,
  ): Extract<CachedParsedPreview, { readonly kind: K }> | undefined {
    const entry = this.#parsedCache.get(key);
    if (entry === undefined || entry.kind !== kind) return undefined;
    // Refresh insertion order for LRU eviction.
    this.#parsedCache.delete(key);
    this.#parsedCache.set(key, entry);
    return entry as Extract<CachedParsedPreview, { readonly kind: K }>;
  }

  #storeCachedParse(key: string, entry: CachedParsedPreview): void {
    this.#parsedCache.delete(key);
    this.#parsedCache.set(key, entry);
    while (this.#parsedCache.size > MAX_CACHED_PARSED_PREVIEWS) {
      const oldest = this.#parsedCache.keys().next().value;
      if (oldest === undefined) break;
      this.#parsedCache.delete(oldest);
    }
  }

  #chunkGenerator(input: {
    readonly localDocument: boolean;
    readonly includePdfSource: boolean;
    readonly kind: PreviewKind;
    readonly bytes: Buffer;
    readonly absolutePath: string;
    readonly targetId: PreviewTargetId;
    readonly chunkId: PreviewChunkId;
    readonly sourceVersion: PreviewSourceVersion;
    readonly mediaType: string;
  }): PreviewChunkGenerator {
    if (input.kind === "text" || input.kind === "markdown") {
      return produceTextChunksFromBytes({
        bytes: input.bytes,
        content: input.bytes.toString("utf-8"),
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        kind: input.kind,
        budget: this.#textBudget,
      });
    }
    const cacheKey = `${input.kind}:${input.sourceVersion.contentSha256}:${input.sourceVersion.byteSize}:${input.mediaType}`;
    if (input.kind === "pdf") {
      const cached = this.#readCachedParse(cacheKey, "pdf");
      let parsed: ParsedPdf | "parse-failed";
      if (cached !== undefined) {
        parsed = cached.parsed;
      } else {
        parsed = safeParse(() =>
          parsePdf(input.bytes, {
            maxPages: DEFAULT_PDF_BUDGET.maxPages,
            maxPageTextBytes: DEFAULT_PDF_BUDGET.maxPageTextBytes,
          }),
        );
        if (parsed === "parse-failed") return parsed;
        this.#storeCachedParse(cacheKey, { kind: "pdf", parsed });
      }
      return producePdfChunks({
        ...(input.includePdfSource ? { verifiedSource: input.bytes } : {}),
        filePath: input.absolutePath,
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        parsed,
        budget: {
          ...DEFAULT_PDF_BUDGET,
          ...(this.#budget.maxRenderBytes === undefined
            ? {}
            : { maxRenderBytes: this.#budget.maxRenderBytes }),
        },
      });
    }
    if (input.kind === "table") {
      const cached = this.#readCachedParse(cacheKey, "table");
      const delimiter =
        cached?.delimiter ??
        (input.mediaType === "text/tab-separated-values"
          ? "\t"
          : input.mediaType === "text/csv"
            ? ","
            : (inferTableDelimiter(input.bytes.toString("utf-8")) ?? ","));
      const parsed =
        cached?.parsed ??
        parseTable(input.bytes.toString("utf-8"), delimiter, {
          maxRows: DEFAULT_TABLE_BUDGET.maxRows,
          maxColumns: DEFAULT_TABLE_BUDGET.maxColumns,
        });
      if (cached === undefined) {
        this.#storeCachedParse(cacheKey, { kind: "table", parsed, delimiter });
      }
      return produceTableChunks({
        filePath: input.absolutePath,
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        delimiter,
        parsed,
        budget: {
          ...DEFAULT_TABLE_BUDGET,
          ...(this.#budget.maxRenderBytes === undefined
            ? {}
            : { maxRenderBytes: this.#budget.maxRenderBytes }),
        },
      });
    }
    if (input.kind === "workbook") {
      // Local Document applies cell formats. Other readers keep the
      // original numeric values, even after a local read of the same bytes.
      const view = input.localDocument ? "document" : "stored";
      const workbookKey = cacheKey + ":" + view;
      const cached = this.#readCachedParse(workbookKey, "workbook");
      let parsed: ParsedWorkbook | "parse-failed";
      if (cached !== undefined) {
        parsed = cached.parsed;
      } else {
        parsed = safeParse(() => parseWorkbook(input.bytes, DEFAULT_WORKBOOK_BUDGET, view));
        if (parsed === "parse-failed") return parsed;
        this.#storeCachedParse(workbookKey, { kind: "workbook", parsed });
      }
      return produceWorkbookChunks({
        includeCellDetails: input.localDocument,
        filePath: input.absolutePath,
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        parsed,
        budget: {
          ...DEFAULT_WORKBOOK_BUDGET,
          ...(this.#budget.maxRenderBytes === undefined
            ? {}
            : { maxRenderBytes: this.#budget.maxRenderBytes }),
        },
      });
    }
    if (input.kind === "document") {
      const cached = this.#readCachedParse(cacheKey, "document");
      let parsed: ParsedDocument | "parse-failed";
      if (cached !== undefined) {
        parsed = cached.parsed;
      } else {
        parsed = safeParse(() =>
          parseDocument(input.bytes, {
            maxBlocks: DEFAULT_DOCUMENT_BUDGET.maxBlocks,
            maxBlockTextBytes: DEFAULT_DOCUMENT_BUDGET.maxBlockTextBytes,
          }),
        );
        if (parsed === "parse-failed") return parsed;
        this.#storeCachedParse(cacheKey, { kind: "document", parsed });
      }
      return produceDocumentChunks({
        includeStructure: input.localDocument,
        filePath: input.absolutePath,
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        parsed,
        budget: {
          ...DEFAULT_DOCUMENT_BUDGET,
          ...(this.#budget.maxRenderBytes === undefined
            ? {}
            : { maxRenderBytes: this.#budget.maxRenderBytes }),
        },
      });
    }
    if (input.kind === "slides") {
      const cached = this.#readCachedParse(cacheKey, "slides");
      const budget = { ...DEFAULT_SLIDES_BUDGET, maxRenderBytes: this.#budget.maxRenderBytes };
      let parsed: ParsedSlides | "parse-failed";
      if (cached !== undefined) {
        parsed = cached.parsed;
      } else {
        parsed = safeParse(() => parseSlides(input.bytes, budget));
        if (parsed === "parse-failed") return parsed;
        this.#storeCachedParse(cacheKey, { kind: "slides", parsed });
      }
      return produceSlidesChunks({
        includeSpeakerNotes: input.localDocument,
        includeTables: input.localDocument,
        filePath: input.absolutePath,
        targetId: input.targetId,
        chunkId: input.chunkId,
        sourceVersion: input.sourceVersion,
        parsed,
        budget,
      });
    }
    return undefined;
  }

  #unauthorized(targetId: PreviewTargetId): PreviewOutcome {
    return decodePreviewOutcome({ kind: "unauthorized", targetId });
  }

  #unavailable(target: PreviewTarget): PreviewOutcome {
    return decodePreviewOutcome({ kind: "unavailable", target });
  }

  #withEffectiveCapabilities(
    manifest: PreviewManifest,
    authority: PreviewAuthorityContext,
  ): PreviewManifest {
    const capabilities = resolvePreviewCapabilities({
      mode: authority.mode,
      posture: authority.posture,
      kind: manifest.kind,
      baseCapabilities: manifest.capabilities,
    });
    return decodePreviewManifest({
      ...manifest,
      capabilities: {
        ...capabilities,
        canEditInMonaco:
          capabilities.canEditInMonaco &&
          authority.mode === THREAD_ROUTE.folder &&
          manifest.target.kind === "file",
      },
    });
  }

  #unauthorizedChunks(targetId: PreviewTargetId): PreviewChunksReply {
    return decodePreviewChunksReply({ kind: "unauthorized", targetId });
  }

  #unavailableChunks(target: PreviewTarget): PreviewChunksReply {
    return decodePreviewChunksReply({ kind: "unavailable", target });
  }
}

/**
 * The set of preview kinds this slice can stream chunks for. Used by the
 * closed viewer registry on the renderer side. Formats outside this set
 * surface as `unsupported` through the typed outcome rather than streaming.
 */
export const STREAMABLE_PREVIEW_KINDS: ReadonlyArray<PreviewKind> = [
  "text",
  "markdown",
  "image",
  "pdf",
  "table",
  "workbook",
  "document",
  "slides",
];
