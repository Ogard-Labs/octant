import { OctantMode, type ProviderToolDefinition, type WindowId } from "@octant/contracts";
import {
  decodeThreadFolderColour,
  decodeThreadFolderIcon,
  decodeThreadFolderId,
  MAX_THREAD_FOLDER_PROPOSAL_GROUPS,
  MAX_THREAD_FOLDER_PROPOSAL_THREADS,
  THREAD_FOLDER_COLOURS,
  THREAD_FOLDER_ICON_NAMES,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderId,
} from "@octant/contracts/thread-folders";
import { Schema } from "effect";
import type { AppManagedToolSet } from "../chat/chatTurnRunner";
import { ThreadFolderServiceError, type ThreadFolderServiceApi } from "./threadFolderService";

export const ORGANIZE_THREADS_TOOL_NAME = "organize_threads";
export const FILE_THREADS_TOOL_NAME = "file_threads";

const isMode = Schema.is(OctantMode);

export const ORGANIZE_THREADS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ORGANIZE_THREADS_TOOL_NAME,
  description:
    "Read open sidebar threads (titles, branches, Projects, modes, and current folders) so you can propose how to organize them into folders.",
  inputSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: ["chat", "work", "code"],
        description: "Sidebar mode to inspect. Defaults to the current sidebar mode.",
      },
    },
    additionalProperties: false,
  },
};

export const FILE_THREADS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: FILE_THREADS_TOOL_NAME,
  description:
    "Propose organizing open threads into sidebar folders. Shows an Organize into folders approval card so the person can edit, approve, or dismiss it. Never moves threads before approval.",
  inputSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: ["chat", "work", "code"],
        description: "Sidebar mode to organize. Defaults to the current sidebar mode.",
      },
      summary: {
        type: "string",
        maxLength: 320,
        description: "Short plain-language summary of the proposed folder grouping.",
      },
      groups: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_FOLDER_PROPOSAL_GROUPS,
        description:
          "Proposed folders and the open thread ids to file into each (at most one folder per thread).",
        items: {
          type: "object",
          properties: {
            folderId: {
              type: "string",
              description: "Existing folder id when filing into an existing folder.",
            },
            folderName: {
              type: "string",
              maxLength: 80,
              description: "Folder name.",
            },
            colour: {
              type: "string",
              enum: [...THREAD_FOLDER_COLOURS],
              description: "Semantic palette colour token for the folder.",
            },
            icon: {
              type: "object",
              description: "Optional icon, emoji, or monogram mark.",
              properties: {
                kind: { type: "string", enum: ["icon", "emoji", "monogram"] },
                name: { type: "string", enum: [...THREAD_FOLDER_ICON_NAMES] },
                emoji: { type: "string", maxLength: 16 },
                text: { type: "string", maxLength: 3 },
              },
              required: ["kind"],
              additionalProperties: false,
            },
            rationale: {
              type: "string",
              maxLength: 240,
              description: "Short note explaining why these threads belong together.",
            },
            threadIds: {
              type: "array",
              minItems: 1,
              maxItems: MAX_THREAD_FOLDER_PROPOSAL_THREADS,
              items: { type: "string" },
            },
          },
          required: ["folderName", "threadIds"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "groups"],
    additionalProperties: false,
  },
};

export interface ThreadFolderToolsInput {
  readonly windowId: WindowId;
  readonly defaultMode: OctantMode;
  readonly sourceThreadId?: string;
  readonly service: Pick<
    ThreadFolderServiceApi,
    "isAgentProposalsEnabled" | "readState" | "listOpenThreads" | "createProposal"
  >;
}

/**
 * Registers `organize_threads` and `file_threads` ONLY when both
 * `threadFoldersEnabled` and `threadFoldersAgentProposalsEnabled` are on.
 * Returns `undefined` when off so default turns incur zero prompt or tool overhead.
 */
export function createThreadFolderTools(
  input: ThreadFolderToolsInput,
): AppManagedToolSet | undefined {
  if (!input.service.isAgentProposalsEnabled()) {
    return undefined;
  }

  return {
    definitions: [ORGANIZE_THREADS_TOOL_DEFINITION, FILE_THREADS_TOOL_DEFINITION],
    execute: async ({ name, inputJson }) => {
      if (!input.service.isAgentProposalsEnabled()) {
        return {
          result: {
            status: "refused",
            message: "Agent folder proposals are turned off in Settings › Sidebar.",
          },
          isError: true,
        };
      }

      let parsed: unknown;
      try {
        parsed = inputJson.trim() === "" ? {} : JSON.parse(inputJson);
      } catch {
        return {
          result: { status: "invalid", message: "Tool arguments must be valid JSON." },
          isError: true,
        };
      }

      const record = isPlainObject(parsed) ? parsed : {};
      const requestedMode = record.mode;
      const mode: OctantMode =
        requestedMode === undefined
          ? input.defaultMode
          : isMode(requestedMode)
            ? requestedMode
            : input.defaultMode;
      if (requestedMode !== undefined && !isMode(requestedMode)) {
        return {
          result: { status: "invalid", message: "mode must be chat, work, or code." },
          isError: true,
        };
      }

      try {
        if (name === ORGANIZE_THREADS_TOOL_NAME) {
          const state = input.service.readState(mode);
          const threads = input.service.listOpenThreads(mode);
          const counts = new Map<string, number>();
          for (const membership of state.memberships) {
            const key = String(membership.folderId);
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return {
            result: {
              status: "ok",
              mode,
              folders: state.folders.map((folder) => ({
                id: folder.id,
                name: folder.name,
                colour: folder.colour,
                icon: folder.icon,
                pinned: folder.pinned,
                threadCount: counts.get(String(folder.id)) ?? 0,
              })),
              threads,
            },
          };
        }

        if (name === FILE_THREADS_TOOL_NAME) {
          const summary = typeof record.summary === "string" ? record.summary.trim() : "";
          if (summary.length === 0) {
            return {
              result: { status: "invalid", message: "summary must be a non-empty string." },
              isError: true,
            };
          }
          if (!Array.isArray(record.groups) || record.groups.length === 0) {
            return {
              result: { status: "invalid", message: "groups must be a non-empty array." },
              isError: true,
            };
          }

          const groups: Array<{
            readonly folderId?: ThreadFolderId;
            readonly folderName: string;
            readonly icon?: ThreadFolderIcon;
            readonly colour?: ThreadFolderColour;
            readonly rationale?: string;
            readonly threadIds: ReadonlyArray<string>;
          }> = [];

          for (const rawGroup of record.groups) {
            if (!isPlainObject(rawGroup)) continue;
            const folderName =
              typeof rawGroup.folderName === "string" ? rawGroup.folderName.trim() : "";
            if (folderName.length === 0) continue;
            const threadIds = Array.isArray(rawGroup.threadIds)
              ? rawGroup.threadIds.filter(
                  (candidate): candidate is string =>
                    typeof candidate === "string" && candidate.trim().length > 0,
                )
              : [];
            if (threadIds.length === 0) continue;

            let folderId: ThreadFolderId | undefined;
            if (typeof rawGroup.folderId === "string" && rawGroup.folderId.trim().length > 0) {
              try {
                folderId = decodeThreadFolderId(rawGroup.folderId);
              } catch {
                return {
                  result: { status: "invalid", message: "folderId must be a valid folder id." },
                  isError: true,
                };
              }
            }

            let colour: ThreadFolderColour | undefined;
            if (rawGroup.colour !== undefined) {
              try {
                colour = decodeThreadFolderColour(rawGroup.colour);
              } catch {
                return {
                  result: {
                    status: "invalid",
                    message: "colour must be a valid folder palette key.",
                  },
                  isError: true,
                };
              }
            }

            let icon: ThreadFolderIcon | undefined;
            if (rawGroup.icon !== undefined) {
              try {
                icon = decodeThreadFolderIcon(rawGroup.icon);
              } catch {
                return {
                  result: {
                    status: "invalid",
                    message: "icon must be a valid icon, emoji, or monogram.",
                  },
                  isError: true,
                };
              }
            }

            const rationale =
              typeof rawGroup.rationale === "string" && rawGroup.rationale.trim().length > 0
                ? rawGroup.rationale.trim()
                : undefined;

            groups.push({
              ...(folderId === undefined ? {} : { folderId }),
              folderName,
              ...(icon === undefined ? {} : { icon }),
              ...(colour === undefined ? {} : { colour }),
              ...(rationale === undefined ? {} : { rationale }),
              threadIds,
            });
          }

          if (groups.length === 0) {
            return {
              result: {
                status: "invalid",
                message: "Each proposed group must include a folderName and at least one threadId.",
              },
              isError: true,
            };
          }

          const proposal = input.service.createProposal(input.windowId, {
            mode,
            ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
            summary,
            groups,
          });
          const threadCount = proposal.groups.reduce(
            (total, group) => total + group.threadIds.length,
            0,
          );
          return {
            result: {
              status: "proposed",
              proposalId: proposal.proposalId,
              mode: proposal.mode,
              summary: proposal.summary,
              groupCount: proposal.groups.length,
              threadCount,
              groups: proposal.groups,
              message:
                "Organize into folders proposal shown to the user. Nothing moves until they approve.",
            },
          };
        }

        return {
          result: { status: "unsupported", message: `Unknown thread folder tool: ${name}` },
          isError: true,
        };
      } catch (error) {
        if (error instanceof ThreadFolderServiceError) {
          return {
            result: { status: error.category, message: error.message },
            isError: true,
          };
        }
        return {
          result: { status: "failed", message: "Could not complete thread folder request." },
          isError: true,
        };
      }
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
