import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { validatePreviewSelection } from "@octant/domain/preview-policy";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { PreviewClientFailure } from "@octant/client-runtime/preview-client";
import { useFileDisplay } from "../privacy/displayMask";
import type {
  PreviewChunk,
  PreviewHandoffKind,
  PreviewKind,
  PreviewManifest,
  PreviewOutcome,
  PreviewSelection,
  PreviewSourceVersion,
  PreviewTarget,
} from "@octant/contracts/previews";

export type PreviewTransportStatus =
  | "idle"
  | "opening"
  | "refreshing"
  | "streaming"
  | "ready"
  | "reconnecting"
  | "unauthorized"
  | "unavailable"
  | "unsupported"
  | "stale"
  | "too-large"
  | "limited-fidelity"
  | "interrupted"
  | "failure";

export interface PreviewControllerModel {
  readonly status: PreviewTransportStatus;
  readonly message?: string;
  readonly target?: PreviewTarget;
  readonly manifest?: PreviewManifest;
  readonly manifestKind?: PreviewKind;
  readonly sourceVersion?: PreviewSourceVersion;
  readonly chunks: ReadonlyArray<PreviewChunk>;
  readonly canRetry: boolean;
  readonly canRevealInFinder: boolean;
  readonly canQuickLook: boolean;
  readonly canOpenExternally: boolean;
}

export interface UsePreviewControllerOptions {
  readonly client: PreviewClient | undefined;
  readonly target: PreviewTarget | undefined;
  readonly enabled: boolean;
  readonly scope?: string;
}

export interface PreviewController {
  readonly model: PreviewControllerModel;
  readonly retry: () => void;
  readonly checkSelection: (selection: PreviewSelection) => Promise<boolean>;
  readonly cancel: () => void;
  readonly handoff: (kind: PreviewHandoffKind) => Promise<void>;
  readonly cancelHandoff: () => void;
  readonly handoffPending: boolean;
  readonly handoffMessage?: string;
}

const INITIAL_MODEL: PreviewControllerModel = {
  status: "idle",
  chunks: [],
  canRetry: false,
  canRevealInFinder: false,
  canQuickLook: false,
  canOpenExternally: false,
};

const HANDOFF_FAILURE_MESSAGE = "Octant could not complete the preview handoff.";

export function usePreviewController(options: UsePreviewControllerOptions): PreviewController {
  // The host identifies PDFs from the file bytes, including files without a .pdf suffix.
  const allowPdf = !useFileDisplay().enabled && options.target?.kind === "file";
  const [view, setView] = useState<{
    readonly client: PreviewClient;
    readonly allowPdf: boolean;
    readonly scope: string | undefined;
    readonly model: PreviewControllerModel;
  }>();
  // Effects run after render. Never pair a new tab, client or target with the
  // previous view (including its source editor), even for the first frame.
  const bound =
    options.enabled &&
    view !== undefined &&
    options.client === view.client &&
    options.scope === view.scope &&
    options.target !== undefined &&
    view.model.target !== undefined &&
    sameSource(options.target, view.model.target) &&
    options.target.boundCodeThreadId === view.model.target.boundCodeThreadId;
  const reloadPdf = bound && view.model.manifestKind === "pdf" && allowPdf !== view.allowPdf;
  const inScope = bound && !reloadPdf;
  const model = inScope ? view.model : INITIAL_MODEL;
  const [retryToken, setRetryToken] = useState(0);
  // Only a PDF changes the requested bytes. Keep other readers mounted,
  // including their selection or an access refusal, through display changes.
  const canReadPdf = useEffectEvent(() => allowPdf);
  useLayoutEffect(() => {
    if (reloadPdf) setRetryToken((token) => token + 1);
  }, [reloadPdf]);
  const [handoffPending, setHandoffPending] = useState(false);
  const [handoffMessage, setHandoffMessage] = useState<string | undefined>();
  const cancelRef = useRef<AbortController | undefined>(undefined);
  const handoffGeneration = useRef(0);
  const handoffAbortRef = useRef<AbortController | undefined>(undefined);
  const modelRef = useRef(model);
  useLayoutEffect(() => {
    modelRef.current = model;
    return () => {
      modelRef.current = INITIAL_MODEL;
    };
  }, [model]);

  // The visible chunks belong to one complete, authorized read. Recheck its
  // exact source on use without replacing the view or resetting its position.
  async function checkSelection(selection: PreviewSelection): Promise<boolean> {
    const { client, target, scope } = options;
    if (
      !client ||
      target?.kind !== "file" ||
      modelRef.current !== model ||
      (model.status !== "ready" && model.status !== "limited-fidelity") ||
      !model.manifest?.capabilities.canSelect ||
      !validatePreviewSelection(selection, model.manifest).ok
    )
      return false;
    let next: PreviewControllerModel;
    try {
      const reply = await client.refresh(target, model.manifest.sourceVersion);
      if (modelRef.current !== model) return false;
      if (reply.kind === "ready" || reply.kind === "limited-fidelity") {
        const { manifest } = reply;
        if (
          matchesManifest(target, manifest) &&
          manifest.capabilities.canSelect &&
          manifest.sourceVersion.byteSize === model.manifest.sourceVersion.byteSize &&
          validatePreviewSelection(selection, manifest).ok
        )
          return true;
        next = { ...INITIAL_MODEL, target, status: "stale", canRetry: true };
      } else {
        next = modelFromOutcome(reply, target);
      }
    } catch (error) {
      if (modelRef.current !== model) return false;
      next = failureModel(error, target);
    }
    setView({ client, scope, allowPdf, model: next });
    return false;
  }

  const retry = useCallback(() => setRetryToken((v) => v + 1), []);

  const cancel = useCallback(() => {
    const controller = cancelRef.current;
    if (controller === undefined) return;
    cancelRef.current = undefined;
    controller.abort();
    if (options.client !== undefined && options.target !== undefined) {
      setView({
        client: options.client,
        allowPdf,
        scope: options.scope,
        model: { ...INITIAL_MODEL, target: options.target, status: "interrupted", canRetry: true },
      });
      void options.client.cancel(options.target).catch(() => {
        /* cancellation is best-effort; surface interrupted state regardless */
      });
    }
  }, [options.client, options.scope, options.target, allowPdf]);

  const cancelHandoff = useCallback(() => {
    handoffGeneration.current += 1;
    const controller = handoffAbortRef.current;
    handoffAbortRef.current = undefined;
    controller?.abort();
    setHandoffPending(false);
    setHandoffMessage("Handoff cancelled.");
  }, []);

  const handoff = useCallback(
    async (kind: PreviewHandoffKind) => {
      if (options.client === undefined || options.target === undefined) return;
      if (
        modelRef.current.status === "stale" ||
        modelRef.current.status === "refreshing" ||
        modelRef.current.status === "unauthorized" ||
        modelRef.current.status === "idle"
      ) {
        return;
      }

      const { client, target, scope } = options;
      const clearSource = (status: "unauthorized" | "unavailable") => {
        cancelRef.current?.abort();
        setView({
          client,
          scope,
          allowPdf,
          model: { ...INITIAL_MODEL, target, status, canRetry: true },
        });
        setHandoffMessage(HANDOFF_FAILURE_MESSAGE);
      };
      const previous = handoffAbortRef.current;
      if (previous !== undefined) previous.abort();
      const controller = new AbortController();
      handoffAbortRef.current = controller;
      const operation = ++handoffGeneration.current;
      setHandoffPending(true);
      setHandoffMessage(undefined);

      try {
        const reply = await options.client.handoff(options.target, kind, controller.signal);
        if (handoffGeneration.current !== operation) return;
        switch (reply.kind) {
          case "done":
            setHandoffMessage(handoffDoneMessage(kind));
            break;
          case "unauthorized":
          case "unavailable":
            clearSource(reply.kind);
            break;
          case "failed":
            setHandoffMessage(
              reply.reason === "cancelled"
                ? "Handoff cancelled."
                : (reply.message ?? HANDOFF_FAILURE_MESSAGE),
            );
            break;
        }
      } catch (error) {
        if (handoffGeneration.current !== operation) return;
        if (controller.signal.aborted) {
          setHandoffMessage("Handoff cancelled.");
          return;
        }
        if (
          error instanceof PreviewClientFailure &&
          (error.status === 401 || error.status === 403)
        ) {
          clearSource("unauthorized");
          return;
        }
        setHandoffMessage(HANDOFF_FAILURE_MESSAGE);
      } finally {
        if (handoffAbortRef.current === controller) handoffAbortRef.current = undefined;
        if (handoffGeneration.current === operation) setHandoffPending(false);
      }
    },
    [options.client, options.scope, options.target, allowPdf],
  );

  useEffect(() => {
    // A target or enablement change supersedes any in-flight handoff.
    handoffGeneration.current += 1;
    handoffAbortRef.current?.abort();
    handoffAbortRef.current = undefined;
    setHandoffPending(false);
    setHandoffMessage(undefined);

    if (!options.enabled || options.client === undefined || options.target === undefined) {
      cancelRef.current = undefined;
      setView(undefined);
      return;
    }

    const client = options.client;
    const target = options.target;
    const controller = new AbortController();
    cancelRef.current = controller;
    const previous = modelRef.current;
    const refreshing =
      target.kind === "file" &&
      (previous.status === "ready" ||
        previous.status === "limited-fidelity" ||
        previous.status === "refreshing");
    const publish = (next: PreviewControllerModel, pdfAllowed = canReadPdf()) => {
      if (!controller.signal.aborted)
        setView({ client, scope: options.scope, allowPdf: pdfAllowed, model: next });
    };
    publish(
      refreshing
        ? {
            ...previous,
            target,
            status: "refreshing",
            canRevealInFinder: false,
            canQuickLook: false,
            canOpenExternally: false,
          }
        : { ...INITIAL_MODEL, status: "opening", target },
    );

    void runPreview(client, target, controller.signal, refreshing, canReadPdf, publish).finally(
      () => {
        if (cancelRef.current === controller) cancelRef.current = undefined;
      },
    );

    return () => {
      handoffGeneration.current += 1;
      handoffAbortRef.current?.abort();
      handoffAbortRef.current = undefined;
      if (cancelRef.current !== controller) return;
      cancelRef.current = undefined;
      controller.abort();
      void client.cancel(target).catch(() => {
        /* cancellation is best-effort; the next target owns the active state */
      });
    };
  }, [options.client, options.enabled, options.scope, options.target, retryToken]);

  return {
    model,
    checkSelection,
    retry,
    cancel,
    handoff,
    cancelHandoff,
    handoffPending: inScope && handoffPending,
    ...(!inScope || handoffMessage === undefined ? {} : { handoffMessage }),
  };
}

function handoffDoneMessage(kind: PreviewHandoffKind): string {
  switch (kind) {
    case "reveal-in-finder":
      return "Revealed in Finder.";
    case "quick-look":
      return "Opened Quick Look.";
    case "open-external":
      return "Opened in the native application.";
  }
}

function sameSource(a: PreviewTarget, b: PreviewTarget): boolean {
  return (
    a.targetId === b.targetId &&
    a.hostId === b.hostId &&
    a.projectId === b.projectId &&
    a.kind === b.kind &&
    a.opaqueRef === b.opaqueRef
  );
}

function matchesManifest(target: PreviewTarget, manifest: PreviewManifest): boolean {
  return (
    sameSource(target, manifest.target) &&
    (manifest.target.boundCodeThreadId === undefined ||
      manifest.target.boundCodeThreadId === target.boundCodeThreadId)
  );
}

async function runPreview(
  client: PreviewClient,
  target: PreviewTarget,
  signal: AbortSignal,
  refreshing: boolean,
  canReadPdf: () => boolean,
  publish: (model: PreviewControllerModel, pdfAllowed?: boolean) => void,
): Promise<void> {
  const stale = () => publish({ ...INITIAL_MODEL, target, status: "stale", canRetry: true });
  try {
    // A version-checked refresh only detects a change. Reopen the same
    // authorized target to request the latest version and pin all reads to it.
    const outcome = await client.open(target);
    if (signal.aborted) return;
    if (outcome.kind !== "ready" && outcome.kind !== "limited-fidelity") {
      publish(modelFromOutcome(outcome, target));
      return;
    }
    const { manifest } = outcome;
    const { sourceVersion } = manifest;
    // The host builds the manifest from its file record, which can omit the
    // Code thread. Check any returned binding and keep the original on every read.
    if (!matchesManifest(target, manifest)) {
      return stale();
    }

    const opened = modelFromOutcome(outcome, target);
    // Masking can change while the host identifies the file. Pin permission
    // at the first chunk request and keep it with that read's later batches.
    const allowPdf = canReadPdf();
    // First opens stream progressively. On refresh a partial grid, page list
    // or slide deck would clamp the reader's position before it exists again.
    const chunks: PreviewChunk[] = [];
    for (;;) {
      if (!refreshing)
        publish({ ...opened, status: "streaming", chunks: chunks.slice() }, allowPdf);
      const requestSource =
        allowPdf &&
        manifest.kind === "pdf" &&
        manifest.capabilities.canSelect &&
        manifest.capabilities.canZoom &&
        chunks.length === 0;
      const reply = requestSource
        ? await client.readChunks(target, sourceVersion, 0, signal, true)
        : await client.readChunks(target, sourceVersion, chunks.length, signal);
      if (signal.aborted) return;
      if (reply.kind !== "chunks") {
        publish(modelFromOutcome(reply, target));
        return;
      }
      for (const chunk of reply.chunks) {
        if (
          chunk.targetId !== target.targetId ||
          chunk.kind !== manifest.kind ||
          (manifest.kind === "pdf" &&
            (chunk.descriptor.kind !== "pdf" ||
              chunk.payload.kind !== "pdf" ||
              chunk.descriptor.page !== chunks.length + 1 ||
              chunk.descriptor.page > 10_000)) ||
          chunk.sourceVersion.contentSha256 !== sourceVersion.contentSha256 ||
          chunk.sourceVersion.byteSize !== sourceVersion.byteSize ||
          chunk.sequence !== chunks.length ||
          chunks.at(-1)?.isFinal
        ) {
          return stale();
        }
        chunks.push(chunk);
      }
      if (reply.chunks.length === 0 || chunks.at(-1)?.isFinal) {
        publish({ ...opened, chunks }, allowPdf);
        return;
      }
    }
  } catch (error) {
    publish(failureModel(error, target));
  }
}

function modelFromOutcome(outcome: PreviewOutcome, target: PreviewTarget): PreviewControllerModel {
  const base = { target, chunks: [] as ReadonlyArray<PreviewChunk> };
  switch (outcome.kind) {
    case "ready":
      return {
        ...base,
        status: "ready",
        manifest: outcome.manifest,
        manifestKind: outcome.manifest.kind,
        sourceVersion: outcome.manifest.sourceVersion,
        canRetry: false,
        canRevealInFinder: outcome.manifest.capabilities.canRevealInFinder,
        canQuickLook: outcome.manifest.capabilities.canQuickLook,
        canOpenExternally: outcome.manifest.capabilities.canOpenExternally,
      };
    case "limited-fidelity":
      return {
        ...base,
        status: "limited-fidelity",
        manifest: outcome.manifest,
        manifestKind: outcome.manifest.kind,
        sourceVersion: outcome.manifest.sourceVersion,
        canRetry: false,
        canRevealInFinder: outcome.manifest.capabilities.canRevealInFinder,
        canQuickLook: outcome.manifest.capabilities.canQuickLook,
        canOpenExternally: outcome.manifest.capabilities.canOpenExternally,
        message: outcome.manifest.fidelity.notice ?? "Preview is truncated.",
      };
    case "unauthorized":
      return {
        ...base,
        status: "unauthorized",
        canRetry: false,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
      };
    case "unavailable":
      return {
        ...base,
        status: "unavailable",
        canRetry: true,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
      };
    case "unsupported":
      return {
        ...base,
        status: "unsupported",
        canRetry: false,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: outcome.canOpenExternally,
        message: `Unsupported format${outcome.mediaType === undefined ? "" : ` (${outcome.mediaType})`}.`,
      };
    case "stale":
      return {
        ...base,
        status: "stale",
        canRetry: true,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
      };
    case "too-large":
      return {
        ...base,
        status: "too-large",
        canRetry: false,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: outcome.canOpenExternally,
        message: `File is ${outcome.byteSize} bytes; preview limit is ${outcome.limit} bytes.`,
      };
    case "locked":
      return {
        ...base,
        status: "unauthorized",
        canRetry: false,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: outcome.canOpenExternally,
        message: "Preview is locked until access is approved.",
      };
    case "interrupted":
      return {
        ...base,
        status: "interrupted",
        canRetry: outcome.canRetry,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
      };
    case "failed":
      return {
        ...base,
        status: "failure",
        canRetry: true,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
        message: outcome.message ?? "Preview could not be read.",
      };
  }
}

function failureModel(error: unknown, target: PreviewTarget): PreviewControllerModel {
  if (error instanceof PreviewClientFailure) {
    if (error.status === 401 || error.status === 403) {
      return {
        status: "unauthorized",
        target,
        chunks: [],
        canRetry: false,
        canRevealInFinder: false,
        canQuickLook: false,
        canOpenExternally: false,
      };
    }
    return {
      status: "failure",
      target,
      chunks: [],
      canRetry: true,
      canRevealInFinder: false,
      canQuickLook: false,
      canOpenExternally: false,
      message: error.message,
    };
  }
  return {
    status: "failure",
    target,
    chunks: [],
    canRetry: true,
    canRevealInFinder: false,
    canQuickLook: false,
    canOpenExternally: false,
    message: "Preview is unavailable.",
  };
}
