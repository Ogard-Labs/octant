import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProviderToolDefinition } from "@octant/contracts";
import {
  PLATFORM_TOOL_CONTRIBUTION_KIND,
  decodePlatformSelectedDocumentReadOutcome,
  decodePlatformSelectedDocumentReplaceInput,
  decodePlatformSelectedDocumentReplaceOutcome,
  type PlatformToolPluginDefinition,
} from "./ports/platformTools";

export const SELECTED_DOCUMENT_TOOL_NAME = "octant_document";

function definition(writable: boolean): ProviderToolDefinition {
  const handle = { type: "string", maxLength: 256, pattern: "^[a-zA-Z0-9_-]+$" };
  return {
    name: SELECTED_DOCUMENT_TOOL_NAME,
    description: writable
      ? "Read one selected native region. To replace it once, pass the returned opaqueRef and revision with the new text. Stop on conflict or an unconfirmed result."
      : "Read the native region selected by the person.",
    inputSchema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: writable ? ["read", "replace"] : ["read"] },
        ...(writable
          ? { opaqueRef: handle, revision: handle, text: { type: "string", maxLength: 65_536 } }
          : {}),
      },
      required: ["operation"],
      additionalProperties: false,
    },
  };
}

const refused = { result: { status: "refused" }, isError: true } as const;

/** Composed alone, so the selected region is never available to unrelated plugins. */
export const builtinSelectedDocumentToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "selected-document",
  modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  createTools({ selectedDocument, turn }) {
    if (
      !selectedDocument ||
      (turn.mode !== THREAD_ROUTE.folder && turn.mode !== THREAD_ROUTE.checkout)
    )
      return undefined;
    const writable = selectedDocument.replace !== undefined && !turn.inPlan();
    return {
      definitions: [definition(writable)],
      close: () => {},
      execute: async ({ name, inputJson, signal }) => {
        if (name !== SELECTED_DOCUMENT_TOOL_NAME || signal?.aborted || !turn.allowed())
          return refused;
        try {
          const input: unknown = JSON.parse(inputJson);
          if (!input || typeof input !== "object" || !("operation" in input)) return refused;
          const { operation, ...fields } = input;
          if (operation === "read" && Object.keys(fields).length === 0) {
            const outcome = decodePlatformSelectedDocumentReadOutcome(
              await selectedDocument.read(signal),
            );
            if (outcome._tag === "Failure" || outcome.success.status !== "read") return refused;
            return { result: outcome.success };
          }
          if (operation !== "replace" || !writable || turn.inPlan() || !selectedDocument.replace)
            return refused;
          const request = decodePlatformSelectedDocumentReplaceInput(fields);
          if (request._tag === "Failure") return refused;
          const outcome = decodePlatformSelectedDocumentReplaceOutcome(
            await selectedDocument.replace(request.success, signal),
          );
          if (outcome._tag === "Failure") return refused;
          return { result: outcome.success, isError: outcome.success.status !== "replaced" };
        } catch {
          return refused;
        }
      },
    };
  },
};
