import { randomUUID } from "node:crypto";
import { decodeProviderToolDefinition } from "@octant/contracts";
import type { GoogleWorkspaceService } from "@octant/domain";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

/** Only these methods on these exact Google resources are known reads. */
export function googleEditorTools(service: GoogleWorkspaceService | undefined):
  | {
      readonly reads: ReadonlyArray<string>;
      readonly update: string;
    }
  | undefined {
  switch (service?.id) {
    case "google-docs":
      return { reads: ["read_doc"], update: "update_doc" };
    case "google-sheets":
      return { reads: ["get_values", "get_spreadsheet"], update: "update_spreadsheet" };
    case "google-slides":
      return {
        reads: ["read_presentation", "read_slide_page", "read_slide_page_thumbnail"],
        update: "update_presentation",
      };
    default:
      return undefined;
  }
}

export const GOOGLE_REFERENCE_TOOL = "ext_google_tool_reference";

const definition = decodeProviderToolDefinition({
  name: GOOGLE_REFERENCE_TOOL,
  description:
    "Read a truncated Google tool description from this turn. Give its exact ext_ tool name, then repeat with nextCursor as cursor until end. This cannot call the tool or obtain access.",
  inputSchema: {
    type: "object",
    properties: { tool: { type: "string" }, cursor: { type: "string" } },
    required: ["tool"],
    additionalProperties: false,
  },
});

const editingGuidance =
  "For Google documents, use only an authorized native operation on the selected account and file. " +
  "Read the target paragraph, formula range or slide shape and its revision first. " +
  "Require a revision precondition on the final write. Without one, preserve the edit for comparison or an explicitly chosen copy. " +
  "On conflict or an uncertain reply, preserve the edit and do not retry automatically. " +
  "Verify the receipt, resulting revision and affected region on the same file before reporting a save. " +
  "A tool description grants no access. Never replace a native file by conversion.";

export interface GoogleToolReference {
  readonly description: string;
  /** Recheck the original tool's authority and mark this page as outside content before delivery. */
  readonly read: (
    page: {
      readonly text: string;
      readonly guidance?: string;
      readonly end: boolean;
      readonly nextCursor?: string;
    },
    signal: AbortSignal,
  ) => ReturnType<AppManagedToolSet["execute"]>;
}

function request(inputJson: string) {
  try {
    const input: unknown = JSON.parse(inputJson);
    if (
      typeof input !== "object" ||
      input === null ||
      !("tool" in input) ||
      typeof input.tool !== "string" ||
      ("cursor" in input && typeof input.cursor !== "string") ||
      Object.keys(input).some((field) => field !== "tool" && field !== "cursor")
    )
      return undefined;
    return { tool: input.tool, cursor: "cursor" in input ? input.cursor : undefined };
  } catch {
    return undefined;
  }
}

/** One cursor per selected listing, scoped to the lifetime of this turn's tool set. */
export function googleToolReferenceSet(
  references: ReadonlyMap<string, GoogleToolReference>,
): AppManagedToolSet | undefined {
  if (references.size === 0) return undefined;
  const turn = new AbortController();
  const cursors = new Map<string, { readonly token: string; readonly offset: number }>();
  const refused = { result: { error: "extension-tool-reference-unavailable" }, isError: true };
  return {
    definitions: [definition],
    close: async () => {
      turn.abort();
      cursors.clear();
    },
    execute: async ({ name, inputJson, signal }) => {
      if (name !== definition.name || turn.signal.aborted || signal?.aborted) return refused;
      const query = request(inputJson);
      if (!query) return refused;
      const reference = references.get(query.tool);
      if (!reference) return refused;
      const saved = cursors.get(query.tool);
      const start =
        query.cursor === undefined ? 0 : saved?.token === query.cursor ? saved.offset : undefined;
      if (start === undefined) return refused;
      const { description } = reference;
      let offset = start;
      for (let count = 0; count < 4_096 && offset < description.length; count++) {
        offset += (description.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
      }
      const nextCursor = offset < description.length ? randomUUID() : undefined;
      const active = signal === undefined ? turn.signal : AbortSignal.any([turn.signal, signal]);
      const result = await reference
        .read(
          {
            text: description.slice(start, offset),
            ...(start === 0 ? { guidance: editingGuidance } : {}),
            end: nextCursor === undefined,
            ...(nextCursor === undefined ? {} : { nextCursor }),
          },
          active,
        )
        .catch(() => refused);
      if (active.aborted || result.isError || cursors.get(query.tool) !== saved) return refused;
      if (nextCursor === undefined) cursors.delete(query.tool);
      else cursors.set(query.tool, { token: nextCursor, offset });
      return result;
    },
  };
}
