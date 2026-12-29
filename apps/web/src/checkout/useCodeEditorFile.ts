import type {
  CheckoutThreadClient,
  CodeFileOpenResult,
} from "@octant/client-runtime/checkout-thread-client";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import type { CodeRelativePath, ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkoutUnreadableReason } from "./checkoutUnreadableReason";
import type { CodeEditorFileProjection } from "./MonacoEditorPane";
import type { CheckoutThreadController } from "./useCheckoutThreadController";

/**
 * Open the tab's file through the host and project the strict open envelope
 * for the editor pane.
 *
 * The answer is authoritative and the renderer never invents content: until
 * the host has answered — or when it refuses — there is no projection and the
 * workspace says the file is unavailable rather than showing an empty editor
 * that looks like an empty file. Loading is scoped to code-file tabs because
 * opening reads the checkout, and no other surface needs it.
 *
 * `refresh` re-runs that same authorized open, which is the only way to reach
 * fresh bytes and fresh metadata: the host releases a file's previous staging
 * when it re-opens it, so re-reading the old reference would serve exactly the
 * revision the editor is trying to leave behind. A refresh keeps the projection
 * it is replacing, because blanking it would unmount the editor pane and take
 * the user's unsaved draft and the revision that draft is based on with it —
 * the reopened file would then look like the draft's own origin and Save would
 * overwrite the external change. Only a change of file or checkout blanks the
 * projection, so the pane can never show one file's content under another's
 * name. Every run still cancels the answer of the run it replaced.
 *
 * A run that fails is reported on `openError` instead of vanishing into a
 * loading state that never ends: a refusal or a typed host failure gives its
 * own safe sentence, anything else a plain one. A refresh that fails while a
 * projection is mounted keeps that projection — the mounted editor's unsaved
 * draft outlives a transient re-open failure — so `openError` and `file` can
 * both be set; only a scope change clears both.
 */
export function useCodeEditorFile(options: {
  readonly client: CheckoutThreadClient;
  readonly enabled: boolean;
  /**
   * Defers opening an unopened file while its cloud machine is still waking,
   * without clearing a file that is already mounted (and may hold a draft).
   */
  readonly waitUntilReady?: boolean;
  readonly relativePath?: CodeRelativePath;
  readonly threadId?: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
  readonly checkoutId?: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
  readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
}): {
  readonly file: CodeEditorFileProjection | undefined;
  /** Why the open or last refresh was refused or failed; unset while opening. */
  readonly openError: string | undefined;
  readonly refresh: () => void;
} {
  const [file, setFile] = useState<CodeEditorFileProjection>();
  const [openError, setOpenError] = useState<string>();
  const [refreshGeneration, setRefreshGeneration] = useState(0);
  const openedScope = useRef<string | undefined>(undefined);
  const { client, enabled, waitUntilReady, relativePath, threadId, checkoutId, executionPolicy } =
    options;
  const opened = file !== undefined;
  const refresh = useCallback(() => {
    // With no file on screen the error is all there is, so trying again shows
    // the opening line rather than the same words until the answer comes.
    if (!opened) setOpenError(undefined);
    setRefreshGeneration((generation) => generation + 1);
  }, [opened]);

  useEffect(() => {
    if (
      !enabled ||
      relativePath === undefined ||
      threadId === undefined ||
      checkoutId === undefined ||
      executionPolicy === undefined
    ) {
      openedScope.current = undefined;
      setFile(undefined);
      setOpenError(undefined);
      return;
    }
    // A policy change re-reads the file but does not clear it. The open pane
    // holds the unsaved draft together with the revision that draft was based
    // on, and that pairing is what makes a change underneath it a conflict
    // rather than a silent overwrite; dropping the projection here would throw
    // the anchor away and let Save carry the new revision's digest.
    const scope = `${threadId}/${checkoutId}/${relativePath}`;
    const scopeChanged = openedScope.current !== scope;
    if (waitUntilReady) {
      if (scopeChanged) {
        setFile(undefined);
        setOpenError(undefined);
      }
      return;
    }
    let active = true;
    if (scopeChanged) {
      openedScope.current = scope;
      setFile(undefined);
      setOpenError(undefined);
    }
    void client
      .openFile(threadId, checkoutId, relativePath)
      .then((result) => {
        if (!active) return;
        // A refused open answers inside the envelope: it is a reason for the
        // reader, and a refresh that draws one keeps the mounted file so the
        // pane's unsaved draft is not taken with it.
        if (result.status === "failed" || result.status === "interrupted") {
          setOpenError(
            result.status === "failed"
              ? editorFileFailureText(result.failure.code)
              : "Opening the file was interrupted. Try again.",
          );
          if (scopeChanged) setFile(undefined);
          return;
        }
        setOpenError(undefined);
        setFile(
          editorFileProjection(
            { checkoutId, executionPolicy, path: relativePath, threadId },
            result,
          ),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        setOpenError(editorFileOpenError(error));
        if (scopeChanged) setFile(undefined);
      });
    return () => void (active = false);
  }, [
    checkoutId,
    client,
    enabled,
    executionPolicy,
    refreshGeneration,
    relativePath,
    threadId,
    waitUntilReady,
  ]);

  // The posture is re-applied to whatever is already open, so a thread that
  // drops to Plan mode stops offering Save now rather than when the reopen
  // settles, while the pane it belongs to stays mounted.
  const posture = useMemo(
    () =>
      file === undefined || executionPolicy === undefined ? file : { ...file, executionPolicy },
    [executionPolicy, file],
  );

  return { file: posture, openError, refresh };
}

/**
 * The one sentence a refused or failed open is allowed to show. A typed host
 * failure keeps its own bounded message; anything else — a dropped connection,
 * a malformed answer — gets a plain one rather than the transport's wording.
 */
function editorFileOpenError(error: unknown): string {
  if (error instanceof CheckoutThreadClientFailure) return checkoutUnreadableReason(error.message);
  return "The file is unavailable.";
}

/**
 * The bounded failure code an open result carries, in words for the person.
 * The codes are the file port's vocabulary (`FILE_OPERATION_FAILURE_CODES`),
 * not the reader's, so each distinct cause gets a sentence and anything
 * unlisted gets a plain one rather than the raw code.
 */
function editorFileFailureText(code: string): string {
  switch (code) {
    case "not-found":
    case "missing":
      return "The file is no longer there. It may have been moved, renamed or deleted.";
    case "not-regular":
      return "That is not a regular file, so it cannot be opened.";
    case "symlink":
    case "hardlink":
      return "The file is a link. Only real files inside the checkout can be opened.";
    case "escaped":
      return "That path leaves the checkout.";
    case "interrupted":
      return "Opening the file was interrupted. Try again.";
    case "raced":
    case "device-mismatch":
    case "identity-mismatch":
    case "digest-mismatch":
    case "stale":
    case "eof":
      return "The file changed while it was being opened. Try again.";
    case "malformed":
      return "This computer's answer could not be read.";
    case "oversized":
      return "This computer's answer was too large to read.";
    default:
      return code.startsWith("content-")
        ? "The file's content is unavailable."
        : "The file could not be opened.";
  }
}

export function editorFileProjection(
  scope: {
    readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly path: CodeRelativePath;
    readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
  },
  result: CodeFileOpenResult,
): CodeEditorFileProjection {
  const fields = { ...scope, fileId: result.fileId, language: editorLanguageFor(scope.path) };
  switch (result.status) {
    case "editable":
      return { ...fields, state: "available", content: result.content, metadata: result.metadata };
    case "image":
      return {
        ...fields,
        state: "image",
        content: result.content,
        mediaType: result.mediaType,
        metadata: result.metadata,
      };
    case "read-only":
      return { ...fields, state: "read-only", metadata: result.metadata, reason: result.reason };
    case "interrupted":
      return { ...fields, state: "unavailable", reason: "interrupted" };
    case "failed":
      return { ...fields, state: "unavailable", reason: result.failure.code };
  }
}

const EDITOR_LANGUAGES: Readonly<Record<string, string>> = {
  c: "c",
  cpp: "cpp",
  css: "css",
  go: "go",
  h: "c",
  html: "html",
  htm: "html",
  java: "java",
  js: "javascript",
  json: "json",
  jsx: "javascript",
  kt: "kotlin",
  markdown: "markdown",
  md: "markdown",
  mjs: "javascript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "shell",
  sql: "sql",
  svg: "xml",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "typescript",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
};

export function editorLanguageFor(path: string): string {
  const separator = path.lastIndexOf(".");
  if (separator <= 0 || separator === path.length - 1) return "plaintext";
  return EDITOR_LANGUAGES[path.slice(separator + 1).toLowerCase()] ?? "plaintext";
}
