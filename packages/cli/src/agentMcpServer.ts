import { createHash, randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { THREAD_ROUTE, THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { isAbsolute, resolve } from "node:path";
import {
  AGENT_IDEMPOTENCY_KEY_MAX_LENGTH,
  AGENT_IDEMPOTENCY_KEY_MIN_LENGTH,
  AGENT_IDEMPOTENCY_KEY_PATTERN,
  AGENT_LOCAL_MUTATION_RECEIPTS_ROUTE,
  AGENT_THREAD_SUMMARY_STATUSES,
  MAX_AGENT_THREAD_LIST_CURSOR_LENGTH,
  decodeAgentLocalMutationReceiptResult,
  type AgentMcpErrorCategory,
  type AgentMutationOutcome,
  type AgentMutationReceipt,
  type AgentMutationRefusalCode,
  type AgentMutationTool,
  type PermissionMode,
  type ProjectSummary,
} from "@octant/contracts";
import {
  canonicalMutationJson,
  classifyAgentMutationRefusal,
  renderAgentMutationRefusal,
} from "@octant/domain";
import {
  listAgentModels,
  refusalMessage,
  type AgentModelChoice,
  type HostRefusal,
} from "./agentHost";
import {
  readHostCheckoutSettings,
  readHostFolderSettings,
  readHostFolderlessSettings,
} from "./hostSettings";
import {
  answerAgentQuestion,
  archiveAgentThread,
  comesAfterAgentThreadCursor,
  decodeAgentThreadListCursor,
  encodeAgentThreadListCursor,
  listRecentAgentThreads,
  listWaitingRequests,
  octantThreadDeepLink,
  openAndReadAgentThread,
  projectRow,
  readActiveProjects,
  readAgentThreadState,
  restoreAgentThread,
  setAgentThreadModel,
  startAgentTurn,
  stopAgentTurn,
  titleFromPrompt,
  waitForAgentTurn,
  type AgentThreadState,
} from "./agentStart";
import {
  agentThreadPort,
  createAgentThread,
  openAgentThreadById,
  pickAgentModel,
  projectHolding,
} from "./agentThread";
import type { LocalControlSession, OpenedLocalControlSession } from "./localControl";
import {
  asObject,
  failure,
  messagesFrom,
  result,
  type JsonObject,
  type JsonRpcId,
} from "./mcpCommand";
import { addProject } from "./projectCommand";

export { stopAgentTurn } from "./agentStart";
export { agentThreadPort, isAgentSnapshotRunning } from "./agentThread";
export type {
  LocalControlRequest,
  LocalControlResponse,
  LocalControlSession,
  OpenedLocalControlSession,
} from "./localControl";

/**
 * `octant agent mcp`: `octant agent` spoken as a stdio MCP server, so another
 * agent (a coding CLI, a bot) can start work in Octant and follow it.
 *
 * It is an ordinary local client, exactly as `octant agent` is: each tool call
 * opens its own short-lived window authority with the host's local secret,
 * goes through the same thread routes as the app, and revokes it when the call
 * (and any send it started) has finished. The host keeps every authority
 * decision. Two rules are this server's own, because its caller is another
 * agent rather than the person: it never answers an approval, and it starts a
 * thread at Full access only for a caller whose grant the person gave Full
 * access (maintainer decision, 2026-11-13). The stdio server holds no grant,
 * so there both stay with the person, in Octant.
 */

export const AGENT_MCP_HELP = [
  "octant agent mcp",
  "",
  "A stdio MCP server that lets another agent start and follow work in Octant on",
  "this computer. Start a thread, send a message, read its progress, answer",
  "questions or stop it. Pass a folder to use its Project. Approvals and Full",
  "access stay with you in Octant.",
  "",
  "Add it to an MCP client as the command `octant agent mcp`.",
  "",
].join("\n");

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const DEFAULT_WAIT_SECONDS = 600;
const MAX_WAIT_SECONDS = 3_600;
/** A reply longer than this is cut, so one answer cannot flood the caller's context. */
const MAX_REPLY_CHARACTERS = 20_000;

const INSTRUCTIONS =
  "Octant is the person's agent workspace on this computer. start_work opens an agent " +
  "in Octant with a task: pass `folder` (an absolute path) to work in a repository or " +
  "folder, which opens a thread in the Octant Project that holds it. The " +
  "thread runs in Octant, where the person sees it and answers its approvals; follow " +
  "it with read_thread, continue it with send_message. Approvals are never answered " +
  "here, and Full access is only turned on by the person in Octant.";

const INCOMPLETE_WAITING =
  "Octant could not list everything waiting on the person, so more may be waiting; the person can see it all in Octant.";

const ACCESS_LEVELS = ["ask-first", "accept-edits", "auto", "plan"] as const;
/** What a caller may name when the person chose Full access for its grant. */
const ACCESS_LEVELS_WITH_FULL_ACCESS = [...ACCESS_LEVELS, "full-access"] as const;

/**
 * Whether a call may name Full access: its grant has it, its grant lacks it,
 * or it has no grant and Full access is the person's alone.
 */
type FullAccessStanding = "in-grant" | "not-in-grant" | "person-only";

const FULL_ACCESS_REFUSALS: Readonly<Record<Exclude<FullAccessStanding, "in-grant">, string>> = {
  "person-only":
    "Full access is only turned on by the person in Octant; start at another level, or ask them to give the Project Full access.",
  "not-in-grant":
    "This agent's grant does not include Full access; start at another level, or ask the person to choose Full access for the grant in Octant.",
};

const WAIT_PROPERTIES = {
  wait: {
    type: "boolean",
    description:
      "Wait for the turn to end, or to need an answer, before replying. Default false: reply as soon as the turn has started.",
  },
  timeoutSeconds: {
    type: "integer",
    minimum: 1,
    maximum: MAX_WAIT_SECONDS,
    description: `How long \`wait\` waits, in seconds (default ${DEFAULT_WAIT_SECONDS}). The turn keeps running after that.`,
  },
} as const;

const IDEMPOTENCY_KEY_PROPERTY = {
  idempotencyKey: {
    type: "string",
    minLength: AGENT_IDEMPOTENCY_KEY_MIN_LENGTH,
    maxLength: AGENT_IDEMPOTENCY_KEY_MAX_LENGTH,
    pattern: "^[!-~]{8,128}$",
    description:
      "Optional caller-generated retry key (8-128 printable ASCII characters, no whitespace) so retrying after a lost reply, timeout, or host restart never creates a duplicate thread or starts a second turn.",
  },
} as const;

const THREAD_ROUTE_SCHEMA = { type: "string", enum: [...THREAD_ROUTES] } as const;

const OPEN_IN_OCTANT_SCHEMA = {
  type: "string",
  description:
    "Safe local deep link (`octant://<mode>/thread/<uuid>`) to open this thread in Octant when running locally.",
} as const;

const THREAD_STATE_OUTPUT_PROPERTIES: JsonObject = {
  threadId: { type: "string" },
  mode: THREAD_ROUTE_SCHEMA,
  title: { type: "string" },
  project: { type: "string" },
  status: {
    type: "string",
    enum: ["running", "waiting-for-answer", "waiting-for-person", "idle"],
  },
  turns: {
    type: "array",
    items: {
      type: "object",
      properties: {
        turnId: { type: "string" },
        prompt: { type: "string" },
        reply: { type: "string" },
        outcome: { type: "string" },
      },
      required: ["turnId", "prompt", "reply", "outcome"],
      additionalProperties: false,
    },
  },
  questions: {
    type: "array",
    items: {
      type: "object",
      properties: {
        questionId: { type: "string" },
        prompt: { type: "string" },
        options: { type: "array", items: { type: "string" } },
        questionnaire: { type: "object" },
      },
      required: ["questionId", "prompt", "options"],
      additionalProperties: false,
    },
  },
  waitingInOctant: {
    type: "array",
    items: {
      type: "object",
      properties: {
        kind: { type: "string" },
        text: { type: "string" },
      },
      required: ["kind"],
      additionalProperties: false,
    },
  },
  waitingIncomplete: { type: "string" },
  waitEnded: { type: "string" },
  openInOctant: OPEN_IN_OCTANT_SCHEMA,
  next: { type: "string" },
};

const THREAD_STATE_OUTPUT_SCHEMA: JsonObject = {
  type: "object",
  properties: THREAD_STATE_OUTPUT_PROPERTIES,
  required: ["threadId", "mode", "title", "status", "turns", "next"],
  additionalProperties: false,
};

const START_WORK_OUTPUT_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    ...THREAD_STATE_OUTPUT_PROPERTIES,
    addedProject: { type: "string" },
  },
  required: ["threadId", "mode", "title", "status", "turns", "next"],
  additionalProperties: false,
};

export const AGENT_MCP_TOOLS: ReadonlyArray<JsonObject> = [
  {
    name: "start_work",
    title: "Start work in Octant",
    description:
      "Open an agent in Octant and give it a task. To work in a repository or folder, pass `folder` " +
      "(absolute path). The thread opens in the Octant Project holding it. Without a folder or Project, the thread has no file access. " +
      "Replies with the thread id as soon as the turn starts unless `wait` is true.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "The task, as the person would type it in Octant." },
        folder: {
          type: "string",
          description: "Absolute path of the repository or folder to work in.",
        },
        project: { type: "string", description: "An Octant Project's name, instead of a folder." },
        mode: {
          type: "string",
          enum: ["auto", THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
          description:
            "Use auto (default) to follow the Project. Without a Project the thread has no folder. Keep an explicit choice compatible with the Project.",
        },
        addProject: {
          type: "boolean",
          description:
            "When no Octant Project holds `folder`, add it as a Project first. The default is a checkout unless a folder is requested. Set only when the person asked to work in that folder.",
        },
        title: {
          type: "string",
          description: "The thread's title; the prompt's first line when absent.",
        },
        model: {
          type: "string",
          description:
            "A model id or `endpoint/model`. Omit to use a usable configured default; if none is available, choose an explicit unique model.",
        },
        access: {
          type: "string",
          enum: [...ACCESS_LEVELS],
          description:
            "The initial access level for a thread with a folder. Omit to use Octant’s default. Full access is only turned on by the person in Octant.",
        },
        ...IDEMPOTENCY_KEY_PROPERTY,
        ...WAIT_PROPERTIES,
      },
      required: ["prompt"],
      additionalProperties: false,
    },
    outputSchema: START_WORK_OUTPUT_SCHEMA,
  },
  {
    name: "send_message",
    title: "Send to an Octant thread",
    description: "Send the next prompt to an existing Octant thread, continuing its work.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        prompt: { type: "string" },
        ...IDEMPOTENCY_KEY_PROPERTY,
        ...WAIT_PROPERTIES,
      },
      required: ["threadId", "prompt"],
      additionalProperties: false,
    },
    outputSchema: THREAD_STATE_OUTPUT_SCHEMA,
  },
  {
    name: "read_thread",
    title: "Read an Octant thread",
    description:
      "Where an Octant thread got to: running, waiting for an answer, waiting on the person in Octant, or idle; its newest turns; the questions you may answer with answer_question; and what only the person answers in Octant. Set wait to follow a running turn until it ends or needs attention.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        wait: {
          type: "boolean",
          description: "Wait for the current running turn to end or need attention.",
        },
        timeoutSeconds: {
          type: "integer",
          minimum: 1,
          maximum: 120,
          description: "Maximum wait (default 25 seconds).",
        },
        turns: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "How many of the newest turns to include (default 1).",
        },
      },
      required: ["threadId"],
      additionalProperties: false,
    },
    outputSchema: THREAD_STATE_OUTPUT_SCHEMA,
  },
  {
    name: "answer_question",
    title: "Answer an Octant thread's question",
    description:
      "Answer a question an Octant thread's agent asked, by the questionId read_thread lists. Approvals are not questions: the person answers them in Octant.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        questionId: { type: "string" },
        answer: {
          type: "string",
          description:
            'One of the listed options, or free text. A question listed with a questionnaire of several questions takes one JSON response: {"version":1,"answers":[{"questionId","selectedOptionIds":[…]} or {"questionId","selectedOptionIds":[],"customAnswer"}]}.',
        },
      },
      required: ["threadId", "questionId", "answer"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        answered: { type: "boolean" },
        next: { type: "string" },
      },
      required: ["answered", "next"],
      additionalProperties: false,
    },
  },
  {
    name: "stop_turn",
    title: "Stop an Octant thread's turn",
    description:
      "Stop the turn an Octant thread is running. The thread stays and can be continued.",
    inputSchema: {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        result: { type: "string", enum: ["interrupted", "nothing-running"] },
      },
      required: ["result"],
      additionalProperties: false,
    },
  },
  {
    name: "archive_thread",
    title: "Archive an Octant thread",
    description:
      "Put an Octant thread away by archiving it. Nothing is deleted: restore_thread or the person in Octant puts it back. Only for a thread this agent may manage.",
    inputSchema: {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        archived: { type: "boolean" },
        next: { type: "string" },
      },
      required: ["threadId", "archived", "next"],
      additionalProperties: false,
    },
  },
  {
    name: "restore_thread",
    title: "Restore an archived Octant thread",
    description:
      "Put an archived Octant thread back in its list, pinned if it was. Only for a thread this agent may manage.",
    inputSchema: {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        restored: { type: "boolean" },
        next: { type: "string" },
      },
      required: ["threadId", "restored", "next"],
      additionalProperties: false,
    },
  },
  {
    name: "set_thread_model",
    title: "Set an Octant thread's model",
    description:
      "Set the model the thread's next turn runs on, by model id or `endpoint/model`. A turn already running keeps its model. Only a model this agent's grant includes, on a thread it may manage.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        model: { type: "string", description: "A model id or `endpoint/model`." },
      },
      required: ["threadId", "model"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        model: { type: "string" },
        next: { type: "string" },
      },
      required: ["threadId", "model", "next"],
      additionalProperties: false,
    },
  },
  {
    name: "list_projects",
    title: "List Octant Projects",
    description: "The person's active Octant Projects, with each one's type and folder.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        projects: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: THREAD_ROUTE_SCHEMA,
              folder: { type: "string" },
            },
            required: ["name", "type"],
            additionalProperties: false,
          },
        },
      },
      required: ["projects"],
      additionalProperties: false,
    },
  },
  {
    name: "add_project",
    title: "Add an Octant Project",
    description:
      "Add a folder as a Project only when the person asked to work there. Use type `code` for a repository or `work` for a folder. A folder that already is a Project of that type is answered with that Project.",
    inputSchema: {
      type: "object",
      properties: {
        folder: { type: "string", description: "Absolute path of the folder." },
        type: {
          type: "string",
          enum: [THREAD_ROUTE.checkout, THREAD_ROUTE.folder],
          description: "Default code.",
        },
        name: { type: "string", description: "The Project's name; the folder's name when absent." },
      },
      required: ["folder"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        project: {
          type: "object",
          properties: {
            name: { type: "string" },
            type: { type: "string", enum: [THREAD_ROUTE.checkout, THREAD_ROUTE.folder] },
            folder: { type: "string" },
          },
          required: ["name", "type", "folder"],
          additionalProperties: false,
        },
      },
      required: ["project"],
      additionalProperties: false,
    },
  },
  {
    name: "list_waiting",
    title: "List what waits on the person in Octant",
    description:
      "Everything waiting on the person across Octant, oldest first: approvals, questions and decisions, each with its thread. Rows marked answerableHere are questions answer_question can answer once read_thread gives their questionId; the rest only the person answers, in Octant.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        waiting: {
          type: "array",
          items: {
            type: "object",
            properties: {
              threadId: { type: "string" },
              threadTitle: { type: "string" },
              mode: THREAD_ROUTE_SCHEMA,
              kind: { type: "string" },
              text: { type: "string" },
              waitingSince: { type: "string" },
              answerableHere: { type: "boolean" },
              openInOctant: OPEN_IN_OCTANT_SCHEMA,
            },
            required: ["threadId", "threadTitle", "mode", "kind", "waitingSince", "answerableHere"],
            additionalProperties: false,
          },
        },
        incomplete: { type: "string" },
      },
      required: ["waiting"],
      additionalProperties: false,
    },
  },
  {
    name: "list_threads",
    title: "List Octant threads",
    description:
      "List active threads, newest first with deterministic ordering for ties, current status, and bounded continuation via `cursor` / `nextCursor`. Pass `folder` or `project` to limit the list to one Project.",
    inputSchema: {
      type: "object",
      properties: {
        folder: { type: "string", description: "Absolute path inside a Project's folder." },
        project: { type: "string", description: "An Octant Project's name." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20." },
        cursor: {
          type: "string",
          minLength: 1,
          maxLength: MAX_AGENT_THREAD_LIST_CURSOR_LENGTH,
          description: "Opaque continuation cursor returned as `nextCursor` by the previous page.",
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        threads: {
          type: "array",
          items: {
            type: "object",
            properties: {
              threadId: { type: "string" },
              mode: THREAD_ROUTE_SCHEMA,
              title: { type: "string" },
              projectName: { type: "string" },
              updatedAt: { type: "string" },
              status: { type: "string", enum: [...AGENT_THREAD_SUMMARY_STATUSES] },
              openInOctant: OPEN_IN_OCTANT_SCHEMA,
            },
            required: ["threadId", "mode", "title", "updatedAt", "status"],
            additionalProperties: false,
          },
        },
        nextCursor: { type: "string" },
      },
      required: ["threads"],
      additionalProperties: false,
    },
  },
];

export interface AgentMcpPorts {
  /** Opens one local window authority on the running host, starting it where allowed. */
  readonly openSession: () => Promise<LocalControlSession>;
  /** The caller's messages, one JSON message per line. */
  readonly input: AsyncIterable<string | Uint8Array>;
  /** Protocol frames only. */
  readonly stdout: { readonly write: (chunk: string) => unknown };
  /** Everything a person should read. */
  readonly stderr: { readonly write: (chunk: string) => unknown };
  readonly version: string;
  readonly pollIntervalMs?: number;
}

export interface ToolAnswer {
  readonly value: JsonObject | string;
  readonly isError: boolean;
  /** Stable error category when `isError` is true. */
  readonly errorCategory?: AgentMcpErrorCategory;
  /** Related thread id when a failure leaves an operation unconfirmed or scoped to a thread. */
  readonly errorThreadId?: string;
  /** True when the caller's grant was revoked during replay/recovery (HTTP 401). */
  readonly unauthorized?: true;
  /** A send still running under this call's session; the session closes after it. */
  readonly keepOpenUntil?: Promise<void>;
}

export interface AgentMutationReceiptClaimRequest {
  readonly toolName: AgentMutationTool;
  readonly keyDigest: string;
  readonly payloadDigest: string;
  readonly threadId: string;
  readonly plannedTurnId: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string;
  readonly canonicalFolderRootDigest?: string;
  readonly plannedProjectId?: string;
  readonly liveRunningThreadIds?: ReadonlyArray<string>;
}

export type AgentMutationReceiptClaimResult =
  | { readonly kind: "claimed"; readonly receipt: AgentMutationReceipt }
  | { readonly kind: "existing"; readonly receipt: AgentMutationReceipt }
  | {
      readonly kind: "refused";
      readonly category: AgentMcpErrorCategory;
      readonly refusalCode: AgentMutationRefusalCode;
      readonly message: string;
    };

export interface AgentMutationReceiptSettleRequest {
  readonly toolName: AgentMutationTool;
  readonly keyDigest: string;
  readonly outcome: AgentMutationOutcome;
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly turnId?: string;
  readonly createdProjectId?: string;
  readonly errorCategory?: AgentMcpErrorCategory;
  readonly refusalCode?: AgentMutationRefusalCode;
  readonly budgetRefunded?: true;
}

/**
 * Host-backed durable retry-key ledger for `start_work` and `send_message`.
 * Granted HTTP/bridge callers use the in-process `AgentMutationReceiptService`;
 * local `octant agent mcp` callers use the loopback desktop-secret route bound
 * strictly to `local-cli`.
 */
export interface AgentMutationReceiptPort {
  readonly peek?: (
    toolName: AgentMutationTool,
    keyDigest: string,
  ) => Promise<AgentMutationReceipt | undefined>;
  readonly claim: (
    input: AgentMutationReceiptClaimRequest,
  ) => Promise<AgentMutationReceiptClaimResult>;
  readonly settle: (
    input: AgentMutationReceiptSettleRequest,
  ) => Promise<AgentMutationReceipt | undefined>;
  readonly resolvePending: (input: {
    readonly toolName: AgentMutationTool;
    readonly keyDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<AgentMutationReceipt | undefined>;
  readonly trackInFlight?: <T>(
    toolName: AgentMutationTool,
    keyDigest: string,
    work: () => Promise<T>,
  ) => Promise<T>;
}

/**
 * How a host narrows the tools for a caller that is not the person at this
 * host (an outside agent under an agent grant). Every rule here is also
 * enforced where the host dispatches each request; the policy gives the caller
 * a plain refusal before a request is even made.
 */
export interface AgentToolPolicy {
  readonly tools: ReadonlySet<string>;
  readonly projectAllowed: (projectId: string) => boolean;
  readonly threadAllowed: (threadId: string) => boolean;
  /** Whether a model id is allowed by this grant. */
  readonly modelAllowed?: (modelId: string) => boolean;
  /** Provider-level outside-agent refusal for a resolved provider instance, if any. */
  readonly outsideAgentProviderRefusal?: (providerInstanceId: string) => string | undefined;
  /** Pre-flight standing check on an existing thread before claiming or spending budget. */
  readonly checkThreadForSend?: (threadId: string) =>
    | { readonly allowed: true }
    | {
        readonly allowed: false;
        readonly category: AgentMcpErrorCategory;
        readonly message: string;
      };
  /** Recheck current grant standing before returning ANY stored or recovered receipt. */
  readonly recheckReceiptAccess?: (
    receipt: Pick<AgentMutationReceipt, "toolName" | "mode" | "projectId" | "threadId" | "outcome">,
  ) => "allowed" | "forbidden" | "revoked";
  /** Reads live running thread IDs for atomic grant runningTurns checks. */
  readonly liveRunningThreadIds?: (
    session: OpenedLocalControlSession,
  ) => Promise<
    | { readonly kind: "ok"; readonly threadIds: ReadonlyArray<string> }
    | { readonly kind: "unavailable"; readonly message: string }
  >;
  /**
   * Serializes live running-thread scanning and durable claim admission under
   * the same per-grant admission lock as `beforeTurn`.
   */
  readonly admitMutationClaim?: (
    session: OpenedLocalControlSession,
    claim: (
      liveRunningThreadIds: ReadonlyArray<string>,
    ) => Promise<AgentMutationReceiptClaimResult>,
  ) => Promise<AgentMutationReceiptClaimResult>;
  /** Stable caller identity for binding continuation cursors to this grant. */
  readonly callerId?: string;
  /** Modes this grant permits; narrows advertised schemas and summary reads. */
  readonly modes?: ReadonlySet<ThreadRoute>;
  /** Access levels this grant permits; narrows advertised `start_work.access`. */
  readonly allowedAccessLevels?: ReadonlyArray<PermissionMode>;
  /** The level a new folder or checkout thread starts at when the call names none. */
  readonly defaultAccess: PermissionMode;
  /** Whether the person chose Full access for this caller's grant, so a call may name it. */
  readonly allowsFullAccess: boolean;
  /**
   * Whether the caller's limits allow another turn now. An admitted turn holds
   * its place against the limits until `release`, which the caller calls once
   * the turn has started or failed to, so turns started at the same moment
   * count each other.
   */
  readonly beforeTurn: (session: OpenedLocalControlSession) => Promise<TurnAdmission>;
}

export type TurnAdmission =
  | { readonly kind: "admitted"; readonly release: () => void }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly category?: AgentMcpErrorCategory;
    };

export interface AgentToolCallOptions {
  readonly openSession: () => Promise<LocalControlSession>;
  readonly signal: AbortSignal;
  readonly pollIntervalMs?: number;
  readonly policy?: AgentToolPolicy;
  /** Host durable mutation receipt port for `idempotencyKey` retries. */
  readonly mutationReceipts?: AgentMutationReceiptPort;
  /** Signaled once authorization and coalescing pass and a `wait: true` call may stream SSE keepalives. */
  readonly onReadyToStream?: () => void;
  /** Shared in-process coalescing map for local stdio `octant agent mcp` concurrent retries. */
  readonly localInFlight?: Map<string, Promise<AgentMutationReceipt | undefined>>;
  /** Secret key for authenticating continuation cursors; defaults to a per-process key. */
  readonly cursorKey?: Uint8Array;
  /**
   * Whether to attach safe local `octant://<mode>/thread/<uuid>` deep links.
   * Defaults to true for local stdio and false for remote callers.
   */
  readonly includeLocalDeepLinks?: boolean;
}

const DEFAULT_CURSOR_KEY: Uint8Array = randomBytes(32);

function grantedStartWorkTool(tool: JsonObject, policy: AgentToolPolicy): JsonObject {
  const inputSchema = asJsonObject(tool["inputSchema"]);
  const rawInputProps = asJsonObject(inputSchema["properties"]);
  const inputProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawInputProps)) {
    // Binding folders is local-only and refused for every agent grant.
    if (key === "addProject") continue;
    inputProps[key] = value;
  }
  const accessEnum =
    policy.allowedAccessLevels !== undefined && policy.allowedAccessLevels.length > 0
      ? [...policy.allowedAccessLevels]
      : policy.allowsFullAccess
        ? [...ACCESS_LEVELS_WITH_FULL_ACCESS]
        : [...ACCESS_LEVELS];
  inputProps["access"] = {
    ...asJsonObject(rawInputProps["access"]),
    enum: accessEnum,
    description: policy.allowsFullAccess
      ? "The initial access level for a thread with a folder. Omit to use this grant’s highest level. The person chose Full access for this grant."
      : "The initial access level for a thread with a folder. Omit to use this grant’s highest level.",
  };
  if (policy.modes !== undefined && policy.modes.size > 0) {
    inputProps["mode"] = {
      ...asJsonObject(rawInputProps["mode"]),
      enum: ["auto", ...THREAD_ROUTES.filter((mode) => policy.modes?.has(mode))],
    };
  }
  const outputSchema = asJsonObject(tool["outputSchema"]);
  const rawOutputProps = asJsonObject(outputSchema["properties"]);
  const outputProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawOutputProps)) {
    if (key === "addedProject") continue;
    outputProps[key] = value;
  }
  return {
    ...tool,
    inputSchema: {
      ...inputSchema,
      properties: inputProps,
    },
    outputSchema: {
      ...outputSchema,
      properties: outputProps,
    },
  };
}

function asJsonObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

/**
 * The grant tool that admits a tool. Restore is Archive's own command taken
 * back, so the tick that lets an agent archive also lets it restore.
 */
function grantToolFor(tool: string): string {
  return tool === "restore_thread" ? "archive_thread" : tool;
}

/** The tools a caller may see: all of them, or those its policy lists with unsupported options omitted. */
export function agentToolList(policy?: AgentToolPolicy): ReadonlyArray<JsonObject> {
  if (policy === undefined) return AGENT_MCP_TOOLS;
  return AGENT_MCP_TOOLS.filter((tool) => policy.tools.has(grantToolFor(String(tool["name"])))).map(
    (tool) => (tool["name"] === "start_work" ? grantedStartWorkTool(tool, policy) : tool),
  );
}

/**
 * Formats one tool answer for MCP `tools/call` across both local stdio and
 * private HTTP: preserves readable text in `content` while providing
 * schema-conforming `structuredContent` (and stable error categories on
 * failure) so text-only and structured clients agree.
 */
export function formatAgentToolResponse(answer: ToolAnswer): JsonObject {
  if (!answer.isError) {
    const structured: JsonObject =
      typeof answer.value === "string" ? { text: answer.value } : answer.value;
    return {
      content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
      structuredContent: structured,
    };
  }
  const message =
    typeof answer.value === "string" ? answer.value : JSON.stringify(answer.value, null, 2);
  const category: AgentMcpErrorCategory = answer.errorCategory ?? "failed";
  const error: JsonObject = {
    category,
    message,
    ...(answer.errorThreadId === undefined ? {} : { threadId: answer.errorThreadId }),
  };
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { error },
    isError: true,
  };
}

/** Runs until the caller closes its input. */
export async function runAgentMcpServer(ports: AgentMcpPorts): Promise<number> {
  // Sessions open one at a time, so calls that arrive together while the host
  // is stopped start it once rather than racing to start it twice.
  let opening: Promise<unknown> = Promise.resolve();
  const openSession = (): Promise<LocalControlSession> => {
    const next = opening.then(() => ports.openSession());
    opening = next.catch(() => undefined);
    return next;
  };
  const serving = { ...ports, openSession };
  const running = new Map<string, AbortController>();
  const localInFlight = new Map<string, Promise<AgentMutationReceipt | undefined>>();
  const inFlight = new Set<Promise<void>>();
  const write = (message: JsonObject) => ports.stdout.write(`${JSON.stringify(message)}\n`);
  for await (const message of messagesFrom(ports.input)) {
    if (message.kind === "malformed") {
      write(message.answer);
      continue;
    }
    const { id, method, params } = message;
    if (id === undefined) {
      if (method === "notifications/cancelled") {
        const requestId = params?.["requestId"];
        if (typeof requestId === "string" || typeof requestId === "number") {
          running.get(idKey(requestId))?.abort();
        }
      }
      continue;
    }
    if (method === "initialize") {
      write(result(id, initializeResult(params, ports.version)));
    } else if (method === "ping") {
      write(result(id, {}));
    } else if (method === "tools/list") {
      write(result(id, { tools: AGENT_MCP_TOOLS }));
    } else if (method === "tools/call") {
      const controller = new AbortController();
      running.set(idKey(id), controller);
      const call = answerToolCall(id, params, serving, controller.signal, localInFlight)
        .then((answer) => {
          write(answer);
        })
        .finally(() => running.delete(idKey(id)));
      inFlight.add(call);
      void call.finally(() => inFlight.delete(call));
    } else {
      write(failure(id, -32601, "Method not found"));
    }
  }
  // The caller left: nobody is waiting on a `wait` any more, so end those and
  // let every call close its window before returning.
  for (const controller of running.values()) controller.abort();
  await Promise.all(inFlight);
  return 0;
}

export function initializeResult(params: JsonObject | undefined, version: string): JsonObject {
  const asked = params?.["protocolVersion"];
  return {
    protocolVersion:
      typeof asked === "string" &&
      (SUPPORTED_PROTOCOL_VERSIONS as ReadonlyArray<string>).includes(asked)
        ? asked
        : SUPPORTED_PROTOCOL_VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: "octant", title: "Octant", version },
    instructions: INSTRUCTIONS,
  };
}

async function answerToolCall(
  id: JsonRpcId,
  params: JsonObject | undefined,
  ports: AgentMcpPorts,
  signal: AbortSignal,
  localInFlight: Map<string, Promise<AgentMutationReceipt | undefined>>,
): Promise<JsonObject> {
  const name = params?.["name"];
  const args = asObject(params?.["arguments"]) ?? {};
  if (typeof name !== "string" || !AGENT_MCP_TOOLS.some((tool) => tool["name"] === name)) {
    return failure(id, -32602, `Unknown tool: ${String(name)}`);
  }
  const answer = await callAgentTool(name, args, {
    openSession: ports.openSession,
    signal,
    localInFlight,
    includeLocalDeepLinks: true,
    ...(ports.pollIntervalMs === undefined ? {} : { pollIntervalMs: ports.pollIntervalMs }),
  }).catch((error: unknown): ToolAnswer => ({
    value: `Octant could not finish this call: ${error instanceof Error ? error.message : String(error)}`,
    isError: true,
    errorCategory: "failed",
  }));
  return result(id, formatAgentToolResponse(answer));
}

/**
 * One tool call: parse its arguments, open a session, run it, and close the
 * session once the call (and any send it started) has finished. Shared by the
 * stdio server and the host's agent-access endpoint.
 */
export async function callAgentTool(
  name: string,
  args: JsonObject,
  options: AgentToolCallOptions,
): Promise<ToolAnswer> {
  if (
    options.policy !== undefined &&
    AGENT_MCP_TOOLS.some((tool) => tool["name"] === name) &&
    !options.policy.tools.has(grantToolFor(name))
  ) {
    return errorAnswer(
      "forbidden",
      name === "add_project"
        ? "Adding a Project stays with the person, at the host."
        : `This agent's grant does not include ${grantToolFor(name)}.`,
    );
  }
  const parsed = parseToolArguments(
    name,
    args,
    options.policy === undefined
      ? "person-only"
      : options.policy.allowsFullAccess
        ? "in-grant"
        : "not-in-grant",
  );
  if (parsed.kind === "invalid") {
    return errorAnswer(parsed.category ?? "invalid-argument", parsed.message);
  }
  if (options.policy !== undefined && !options.policy.tools.has(grantToolFor(parsed.call.tool))) {
    return errorAnswer(
      "forbidden",
      `This agent's grant does not include ${grantToolFor(parsed.call.tool)}.`,
    );
  }
  const session = await options.openSession();
  if (session.kind === "refuses") return errorAnswer("unavailable", session.reason);
  let answer: ToolAnswer | undefined;
  try {
    answer = await runTool(parsed.call, session, options);
    return answer;
  } finally {
    if (answer?.keepOpenUntil === undefined) await session.close();
    else void answer.keepOpenUntil.finally(() => session.close());
  }
}

type ToolCall =
  | {
      readonly tool: "start_work";
      readonly prompt: string;
      readonly folder?: string;
      readonly project?: string;
      readonly mode: "auto" | ThreadRoute;
      readonly addProject: boolean;
      readonly title?: string;
      readonly model?: string;
      readonly access?: PermissionMode;
      readonly idempotencyKey?: string;
      readonly wait: boolean;
      readonly timeoutSeconds: number;
    }
  | {
      readonly tool: "send_message";
      readonly threadId: string;
      readonly prompt: string;
      readonly idempotencyKey?: string;
      readonly wait: boolean;
      readonly timeoutSeconds: number;
    }
  | {
      readonly tool: "read_thread";
      readonly threadId: string;
      readonly turns: number;
      readonly wait: boolean;
      readonly timeoutSeconds: number;
    }
  | {
      readonly tool: "answer_question";
      readonly threadId: string;
      readonly questionId: string;
      readonly answer: string;
    }
  | { readonly tool: "stop_turn"; readonly threadId: string }
  | { readonly tool: "archive_thread"; readonly threadId: string }
  | { readonly tool: "restore_thread"; readonly threadId: string }
  | { readonly tool: "set_thread_model"; readonly threadId: string; readonly model: string }
  | { readonly tool: "list_projects" }
  | { readonly tool: "list_waiting" }
  | {
      readonly tool: "add_project";
      readonly folder: string;
      readonly type: FolderBoundRoute;
      readonly name?: string;
    }
  | {
      readonly tool: "list_threads";
      readonly folder?: string;
      readonly project?: string;
      readonly limit: number;
      readonly cursor?: string;
    };

class InvalidArgument extends Error {
  readonly category: AgentMcpErrorCategory;
  constructor(message: string, category: AgentMcpErrorCategory = "invalid-argument") {
    super(message);
    this.category = category;
  }
}

/** Checks a call's arguments against its schema; the host checks everything else. */
export function parseToolArguments(
  name: string,
  args: JsonObject,
  fullAccess: FullAccessStanding = "person-only",
):
  | { readonly kind: "call"; readonly call: ToolCall }
  | {
      readonly kind: "invalid";
      readonly message: string;
      readonly category?: AgentMcpErrorCategory;
    } {
  const text = (key: string, required: boolean): string | undefined => {
    const value = args[key];
    if (value === undefined && !required) return undefined;
    if (typeof value !== "string" || value.trim() === "") {
      throw new InvalidArgument(`\`${key}\` must be a non-empty string.`);
    }
    return value;
  };
  const required = (key: string): string => text(key, true) ?? "";
  const choice = <T extends string>(key: string, options: ReadonlyArray<T>): T | undefined => {
    const value = args[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !(options as ReadonlyArray<string>).includes(value)) {
      // Full access is named on its own so the caller learns why, not just that.
      if (key === "access" && value === "full-access" && fullAccess !== "in-grant") {
        throw new InvalidArgument(FULL_ACCESS_REFUSALS[fullAccess], "forbidden");
      }
      throw new InvalidArgument(`\`${key}\` must be one of: ${options.join(", ")}.`);
    }
    return value as T;
  };
  const flag = (key: string): boolean => {
    const value = args[key];
    if (value === undefined) return false;
    if (typeof value !== "boolean") throw new InvalidArgument(`\`${key}\` must be true or false.`);
    return value;
  };
  const integer = (key: string, fallback: number, max: number): number => {
    const value = args[key];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
      throw new InvalidArgument(`\`${key}\` must be a whole number from 1 to ${max}.`);
    }
    return value;
  };
  const folder = (): string | undefined => {
    const value = text("folder", false);
    if (value !== undefined && !isAbsolute(value)) {
      throw new InvalidArgument("`folder` must be an absolute path.");
    }
    return value;
  };
  const idempotencyKey = (): string | undefined => {
    const value = args["idempotencyKey"];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !AGENT_IDEMPOTENCY_KEY_PATTERN.test(value)) {
      throw new InvalidArgument(
        `\`idempotencyKey\` must be ${AGENT_IDEMPOTENCY_KEY_MIN_LENGTH} to ${AGENT_IDEMPOTENCY_KEY_MAX_LENGTH} printable ASCII characters with no whitespace.`,
      );
    }
    return value;
  };
  const optional = <K extends string, V>(key: K, value: V | undefined) =>
    (value === undefined ? {} : { [key]: value }) as { readonly [P in K]?: V };
  try {
    switch (name) {
      case "start_work": {
        const at = folder();
        const project = text("project", false);
        if (at !== undefined && project !== undefined) {
          throw new InvalidArgument("Pass `folder` or `project`, not both.");
        }
        return {
          kind: "call",
          call: {
            tool: "start_work",
            prompt: required("prompt"),
            ...optional("folder", at),
            ...optional("project", project),
            mode:
              choice("mode", [
                "auto",
                THREAD_ROUTE.text,
                THREAD_ROUTE.folder,
                THREAD_ROUTE.checkout,
              ] as const) ?? "auto",
            addProject: flag("addProject"),
            ...optional("title", text("title", false)),
            ...optional("model", text("model", false)),
            ...optional(
              "access",
              choice(
                "access",
                fullAccess === "in-grant" ? ACCESS_LEVELS_WITH_FULL_ACCESS : ACCESS_LEVELS,
              ),
            ),
            ...optional("idempotencyKey", idempotencyKey()),
            wait: flag("wait"),
            timeoutSeconds: integer("timeoutSeconds", DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS),
          },
        };
      }
      case "send_message":
        return {
          kind: "call",
          call: {
            tool: "send_message",
            threadId: required("threadId"),
            prompt: required("prompt"),
            ...optional("idempotencyKey", idempotencyKey()),
            wait: flag("wait"),
            timeoutSeconds: integer("timeoutSeconds", DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS),
          },
        };
      case "read_thread":
        return {
          kind: "call",
          call: {
            tool: "read_thread",
            threadId: required("threadId"),
            turns: integer("turns", 1, 20),
            wait: flag("wait"),
            timeoutSeconds: integer("timeoutSeconds", 25, 120),
          },
        };
      case "answer_question":
        return {
          kind: "call",
          call: {
            tool: "answer_question",
            threadId: required("threadId"),
            questionId: required("questionId"),
            answer: required("answer"),
          },
        };
      case "stop_turn":
        return { kind: "call", call: { tool: "stop_turn", threadId: required("threadId") } };
      case "archive_thread":
        return { kind: "call", call: { tool: "archive_thread", threadId: required("threadId") } };
      case "restore_thread":
        return { kind: "call", call: { tool: "restore_thread", threadId: required("threadId") } };
      case "set_thread_model":
        return {
          kind: "call",
          call: {
            tool: "set_thread_model",
            threadId: required("threadId"),
            model: required("model"),
          },
        };
      case "list_projects":
        return { kind: "call", call: { tool: "list_projects" } };
      case "list_waiting":
        return { kind: "call", call: { tool: "list_waiting" } };
      case "add_project": {
        const at = folder();
        if (at === undefined) throw new InvalidArgument("`folder` must be a non-empty string.");
        return {
          kind: "call",
          call: {
            tool: "add_project",
            folder: at,
            type:
              choice("type", [THREAD_ROUTE.checkout, THREAD_ROUTE.folder] as const) ??
              THREAD_ROUTE.checkout,
            ...optional("name", text("name", false)),
          },
        };
      }
      default: {
        const at = folder();
        const project = text("project", false);
        if (at !== undefined && project !== undefined) {
          throw new InvalidArgument("Pass `folder` or `project`, not both.");
        }
        const cursor = text("cursor", false);
        if (cursor !== undefined && cursor.length > MAX_AGENT_THREAD_LIST_CURSOR_LENGTH) {
          throw new InvalidArgument("`cursor` is invalid or too long.");
        }
        return {
          kind: "call",
          call: {
            tool: "list_threads",
            ...optional("folder", at),
            ...optional("project", project),
            limit: integer("limit", 20, 100),
            ...optional("cursor", cursor),
          },
        };
      }
    }
  } catch (error) {
    if (error instanceof InvalidArgument) {
      return { kind: "invalid", message: error.message, category: error.category };
    }
    throw error;
  }
}

async function runTool(
  call: ToolCall,
  session: OpenedLocalControlSession,
  options: AgentToolCallOptions,
): Promise<ToolAnswer> {
  const { signal, policy } = options;
  const includeLocalDeepLinks = options.includeLocalDeepLinks ?? policy === undefined;
  const cursorKey = options.cursorKey ?? DEFAULT_CURSOR_KEY;
  const poll =
    options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs };
  if (policy !== undefined && "threadId" in call && !policy.threadAllowed(call.threadId)) {
    return errorAnswer("forbidden", "That thread is not in this agent's grant.");
  }
  switch (call.tool) {
    case "start_work":
      if (call.idempotencyKey !== undefined) {
        return await startWorkIdempotent(
          call,
          session,
          poll,
          signal,
          policy,
          resolveMutationReceiptPort(session, options),
          includeLocalDeepLinks,
          options.onReadyToStream,
        );
      }
      return await startWork(call, session, poll, signal, policy, includeLocalDeepLinks);
    case "send_message": {
      if (call.idempotencyKey !== undefined) {
        return await sendMessageIdempotent(
          call,
          session,
          poll,
          signal,
          policy,
          resolveMutationReceiptPort(session, options),
          includeLocalDeepLinks,
          options.onReadyToStream,
        );
      }
      const opened = await openAgentThreadById(session, call.threadId);
      if (opened.kind === "refused") return refused(opened);
      const thread = {
        threadId: call.threadId,
        mode: opened.mode,
        ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
      };
      return await sendAndFollow(
        session,
        thread,
        call.prompt,
        call,
        poll,
        signal,
        policy,
        includeLocalDeepLinks,
      );
    }
    case "read_thread": {
      if (!call.wait) {
        const read = await openAndReadAgentThread(session, call.threadId, { turns: call.turns });
        return read.kind === "refused"
          ? refused(read)
          : answered(stateAnswer(read.state, includeLocalDeepLinks));
      }
      const opened = await openAgentThreadById(session, call.threadId);
      if (opened.kind === "refused") return refused(opened);
      const followed = await waitForAgentTurn(
        session,
        {
          threadId: call.threadId,
          mode: opened.mode,
          ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
        },
        {
          timeoutMs: call.timeoutSeconds * 1_000,
          signal,
          turns: call.turns,
          ...poll,
        },
      );
      return followed.kind === "refused"
        ? refused(followed)
        : answered({
            ...stateAnswer(followed.state, includeLocalDeepLinks),
            ...(followed.timedOut
              ? { waitEnded: "The wait ended; the turn is still running." }
              : {}),
          });
    }
    case "answer_question": {
      const done = await answerAgentQuestion(session, call);
      return done.kind === "refused"
        ? refused(done)
        : answered({ answered: true, next: "Use read_thread to follow the thread." });
    }
    case "stop_turn": {
      const stopped = await stopAgentTurn(session, call.threadId);
      return stopped.kind === "refused" ? refused(stopped) : answered({ result: stopped.kind });
    }
    case "archive_thread": {
      const archived = await archiveAgentThread(session, call.threadId);
      return archived.kind === "refused"
        ? refused(archived)
        : answered({
            threadId: call.threadId,
            archived: true,
            next: "restore_thread puts it back; the person can also restore it in Octant.",
          });
    }
    case "restore_thread": {
      const restored = await restoreAgentThread(session, call.threadId);
      return restored.kind === "refused"
        ? refused(restored)
        : answered({
            threadId: call.threadId,
            restored: true,
            next: "The thread is back in its list; use read_thread or send_message to continue it.",
          });
    }
    case "set_thread_model": {
      const changed = await setAgentThreadModel(session, call.threadId, call.model);
      return changed.kind === "refused"
        ? refused(changed)
        : answered({
            threadId: call.threadId,
            model: changed.model,
            next: "The thread's next turn runs on this model; a turn already running is unchanged.",
          });
    }
    case "list_projects": {
      const projects = await readActiveProjects(session);
      return projects.kind === "refused"
        ? refused(projects)
        : answered({
            projects: projects.active
              .filter((project) => policy?.projectAllowed(String(project.id)) ?? true)
              .map(projectRow),
          });
    }
    case "list_waiting": {
      const listed = await listWaitingRequests(session);
      return listed.kind === "refused"
        ? refused(listed)
        : answered({
            waiting: listed.requests
              .filter((request) => policy?.threadAllowed(request.threadId) ?? true)
              .map((request) => {
                const openInOctant = includeLocalDeepLinks
                  ? octantThreadDeepLink(request.mode, request.threadId)
                  : undefined;
                return {
                  ...request,
                  ...(openInOctant === undefined ? {} : { openInOctant }),
                };
              }),
            ...(listed.complete ? {} : { incomplete: INCOMPLETE_WAITING }),
          });
    }
    case "add_project": {
      if (policy !== undefined) {
        return errorAnswer("forbidden", "Adding a Project stays with the person, at the host.");
      }
      const added = await addProject(session, {
        path: call.folder,
        projectType: call.type,
        ...(call.name === undefined ? {} : { name: call.name }),
      });
      return added.kind === "refused"
        ? refused(added)
        : answered({ project: { name: added.name, type: call.type, folder: added.path } });
    }
    case "list_threads": {
      const read = await readActiveProjects(session);
      if (read.kind === "refused") return refused(read);
      const projects = {
        active: read.active.filter((project) => policy?.projectAllowed(String(project.id)) ?? true),
      };
      const project =
        call.folder !== undefined
          ? projectHolding(projects.active, call.folder)
          : call.project === undefined
            ? undefined
            : projects.active.find(
                (entry) => entry.name.trim().toLowerCase() === call.project?.trim().toLowerCase(),
              );
      if ((call.folder !== undefined || call.project !== undefined) && project === undefined) {
        return errorAnswer(
          "not-found",
          call.folder !== undefined
            ? `No Octant Project holds ${call.folder}.`
            : `No Octant Project is named "${call.project}".`,
        );
      }
      const caller = policy === undefined ? "local" : (policy.callerId ?? "grant");
      const query = JSON.stringify({
        folder: call.folder ?? null,
        project: call.project?.trim().toLowerCase() ?? null,
        projectId: project === undefined ? null : String(project.id),
      });
      const after =
        call.cursor === undefined
          ? undefined
          : decodeAgentThreadListCursor({
              cursor: call.cursor,
              key: cursorKey,
              caller,
              query,
            });
      if (call.cursor !== undefined && after === undefined) {
        return errorAnswer(
          "invalid-argument",
          "That `cursor` is invalid, expired, or does not match this caller and query. Call `list_threads` without `cursor` to start from the first page.",
        );
      }
      const listed = await listRecentAgentThreads(session, {
        projects: projects.active,
        ...(project === undefined ? {} : { project }),
        ...(policy?.modes === undefined ? {} : { modes: policy.modes }),
        includeLocalDeepLinks,
      });
      if (listed.kind === "refused") return refused(listed);
      // Filter against the caller's current grant before applying cursor and page limit.
      const eligible = listed.threads.filter(
        (thread) => policy?.threadAllowed(thread.threadId) ?? true,
      );
      const remaining =
        after === undefined
          ? eligible
          : eligible.filter((thread) => comesAfterAgentThreadCursor(thread, after));
      const page = remaining.slice(0, call.limit);
      const last = page.at(-1);
      const nextCursor =
        remaining.length > call.limit && last !== undefined
          ? encodeAgentThreadListCursor({
              key: cursorKey,
              caller,
              query,
              after: {
                updatedAt: last.updatedAt,
                mode: last.mode,
                threadId: last.threadId,
              },
            })
          : undefined;
      return answered({
        threads: page,
        ...(nextCursor === undefined ? {} : { nextCursor }),
      });
    }
  }
}

async function startWork(
  call: Extract<ToolCall, { readonly tool: "start_work" }>,
  session: OpenedLocalControlSession,
  poll: { readonly pollIntervalMs?: number },
  signal: AbortSignal,
  policy: AgentToolPolicy | undefined,
  includeLocalDeepLinks: boolean,
): Promise<ToolAnswer> {
  let mode = call.mode;
  let addedProject: string | undefined;
  let resolvedProjectId: string | undefined;
  if (policy !== undefined) {
    if (call.addProject) {
      return errorAnswer("forbidden", "Adding a Project stays with the person, at the host.");
    }
    if (call.folder !== undefined || call.project !== undefined) {
      const projects = await readActiveProjects(session);
      if (projects.kind === "refused") return refused(projects);
      const named =
        call.folder !== undefined
          ? projectHolding(projects.active, call.folder)
          : projects.active.find(
              (entry) => entry.name.trim().toLowerCase() === call.project?.trim().toLowerCase(),
            );
      if (named === undefined || !policy.projectAllowed(String(named.id))) {
        return errorAnswer(
          "forbidden",
          "That Project is not in this agent's grant. list_projects shows the ones it may use.",
        );
      }
      resolvedProjectId = String(named.id);
    }
  }
  if (mode !== THREAD_ROUTE.text && call.folder !== undefined) {
    const projects = await readActiveProjects(session);
    if (projects.kind === "refused") return refused(projects);
    const holding = projectHolding(projects.active, call.folder);
    const wantedType = mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
    if (holding === undefined) {
      if (!call.addProject) {
        return errorAnswer(
          "not-found",
          `No Octant Project holds ${call.folder}. If the person asked to work there, call start_work again with addProject: true to add it as a Project (type "${wantedType}"), or omit the folder and Project for a thread without folder access.`,
        );
      }
      const added = await addProject(session, { path: call.folder, projectType: wantedType });
      if (added.kind === "refused") return refused(added);
      addedProject = added.name;
      resolvedProjectId = added.projectId;
    } else if (mode !== "auto" && holding.type !== mode) {
      return errorAnswer(
        "invalid-argument",
        `"${holding.name}" does not support mode "${mode}". Use "auto" to follow the Project.`,
      );
    } else {
      resolvedProjectId = String(holding.id);
    }
  }
  if (mode !== THREAD_ROUTE.text && call.folder === undefined && call.project === undefined) {
    // Nothing names a Project, and the server's own working directory is not
    // the caller's, so it is never guessed from.
    if (mode !== "auto") {
      return errorAnswer("invalid-argument", "Choose a Project by passing `folder` or `project`.");
    }
    mode = THREAD_ROUTE.text;
  }
  // Limits are checked before anything is created, so a refused turn leaves
  // no empty thread behind.
  const admission = await policy?.beforeTurn(session);
  if (admission?.kind === "refused") {
    return errorAnswer(admission.category ?? "rate-limited", admission.message);
  }
  let handedOff = false;
  try {
    const created = await createAgentThread(session, {
      mode,
      title: call.title ?? titleFromPrompt(call.prompt),
      ...(resolvedProjectId === undefined ? {} : { projectId: resolvedProjectId }),
      projectName: call.project,
      cwd: call.folder,
      model: call.model,
      access: call.access ?? (mode === THREAD_ROUTE.text ? undefined : policy?.defaultAccess),
      // A grant cannot remember a level on a Project; its Full access is the thread's.
      ...(policy === undefined ? {} : { fullAccessScope: "thread" as const }),
    });
    if (created.kind === "refused") {
      return refused(created);
    }
    const thread = {
      threadId: created.threadId,
      mode: created.mode,
      ...(created.projectName === undefined ? {} : { projectName: created.projectName }),
    };
    handedOff = true;
    const answer = await sendAndFollow(
      session,
      thread,
      call.prompt,
      call,
      poll,
      signal,
      admission,
      includeLocalDeepLinks,
    );
    if (addedProject === undefined || typeof answer.value === "string") return answer;
    return { ...answer, value: { ...answer.value, addedProject } };
  } finally {
    if (!handedOff) admission?.release();
  }
}

async function sendAndFollow(
  session: OpenedLocalControlSession,
  thread: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectName?: string;
  },
  prompt: string,
  options: { readonly wait: boolean; readonly timeoutSeconds: number },
  poll: { readonly pollIntervalMs?: number },
  signal: AbortSignal,
  /** The policy to admit this turn, or the admission the caller already holds for it. */
  limits: AgentToolPolicy | TurnAdmission | undefined,
  includeLocalDeepLinks: boolean,
): Promise<ToolAnswer> {
  const admission =
    limits === undefined || "kind" in limits ? limits : await limits.beforeTurn(session);
  if (admission?.kind === "refused") {
    return errorAnswer(admission.category ?? "rate-limited", admission.message);
  }
  let started: Awaited<ReturnType<typeof startAgentTurn>>;
  try {
    started = await startAgentTurn(
      agentThreadPort(session, thread.mode, thread.threadId),
      prompt,
      poll,
    );
  } finally {
    admission?.release();
  }
  if (started.kind === "refused") {
    return {
      value: `${started.message} (thread ${thread.threadId})`,
      isError: true,
      errorCategory: started.category ?? classifyRefusalMessage(started.message),
      errorThreadId: thread.threadId,
    };
  }
  const keepOpenUntil = started.settled.then(() => undefined);
  const unreadable = (message: string): ToolAnswer => ({
    value: `${message} Use read_thread for ${thread.threadId} before resending.`,
    isError: true,
    errorCategory: "unconfirmed",
    errorThreadId: thread.threadId,
    keepOpenUntil,
  });
  if (started.kind === "unconfirmed") return unreadable(started.message);
  try {
    if (!options.wait) {
      const read = await readAgentThreadState(session, thread);
      const openInOctant = includeLocalDeepLinks
        ? octantThreadDeepLink(thread.mode, thread.threadId)
        : undefined;
      return {
        ...answered(
          read.kind === "read"
            ? stateAnswer(read.state, includeLocalDeepLinks)
            : {
                threadId: thread.threadId,
                mode: thread.mode,
                title: "",
                ...(thread.projectName === undefined ? {} : { project: thread.projectName }),
                status: "running",
                turns: [],
                ...(openInOctant === undefined ? {} : { openInOctant }),
                next: "The thread is working in Octant; use read_thread to follow it.",
              },
        ),
        keepOpenUntil,
      };
    }
    const followed = await waitForAgentTurn(session, thread, {
      timeoutMs: options.timeoutSeconds * 1_000,
      signal,
      ...poll,
    });
    if (followed.kind === "refused") return { ...refused(followed), keepOpenUntil };
    return {
      ...answered({
        ...stateAnswer(followed.state, includeLocalDeepLinks),
        ...(followed.timedOut ? { waitEnded: "The wait ended; the turn is still running." } : {}),
      }),
      keepOpenUntil,
    };
  } catch {
    return unreadable("The thread could not be read after sending.");
  }
}

/** The thread's state with a plain next step, so the calling agent knows what to do. */
function stateAnswer(state: AgentThreadState, includeLocalDeepLinks: boolean): JsonObject {
  const next =
    state.status === "waiting-for-answer"
      ? "Answer with answer_question, or ask the person."
      : state.status === "waiting-for-person"
        ? "The person answers these in Octant; read_thread again later."
        : state.status === "running"
          ? "The thread is working in Octant; use read_thread to follow it."
          : "The turn has ended; send_message continues the thread.";
  const openInOctant = includeLocalDeepLinks
    ? octantThreadDeepLink(state.mode, state.threadId)
    : undefined;
  return {
    threadId: state.threadId,
    mode: state.mode,
    title: state.title,
    ...(state.projectName === undefined ? {} : { project: state.projectName }),
    status: state.status,
    turns: state.turns.map((turn) => ({
      ...turn,
      reply:
        turn.reply.length <= MAX_REPLY_CHARACTERS
          ? turn.reply
          : `${turn.reply.slice(0, MAX_REPLY_CHARACTERS)}\n… (cut here; the full reply is in Octant)`,
    })),
    ...(state.questions.length === 0 ? {} : { questions: state.questions }),
    ...(state.waitingInOctant.length === 0 ? {} : { waitingInOctant: state.waitingInOctant }),
    ...(state.waitingIncomplete === true ? { waitingIncomplete: INCOMPLETE_WAITING } : {}),
    ...(openInOctant === undefined ? {} : { openInOctant }),
    next,
  };
}

function answered(value: JsonObject): ToolAnswer {
  return { value, isError: false };
}

function errorAnswer(
  errorCategory: AgentMcpErrorCategory,
  message: string,
  errorThreadId?: string,
): ToolAnswer {
  return {
    value: message,
    isError: true,
    errorCategory,
    ...(errorThreadId === undefined ? {} : { errorThreadId }),
  };
}

/**
 * Legacy compatibility fallback used only when a refusal did not carry a typed
 * `AgentMcpErrorCategory` from its underlying operation.
 */
function classifyRefusalMessage(message: string): AgentMcpErrorCategory {
  const lower = message.toLowerCase();
  if (lower.includes("may have started") || lower.includes("did not confirm")) return "unconfirmed";
  if (
    lower.includes("not in this agent's grant") ||
    lower.includes("grant does not include") ||
    lower.includes("grant allows at most") ||
    lower.includes("stays with the person") ||
    lower.includes("may not") ||
    lower.includes("revoked")
  ) {
    return "forbidden";
  }
  if (
    lower.includes("no thread ") ||
    lower.includes("no project ") ||
    lower.includes("no octant project ") ||
    lower.includes("not open on this thread") ||
    lower.includes("no longer open") ||
    lower.includes("no unique provider/model")
  ) {
    return "not-found";
  }
  if (lower.includes("limit") || lower.includes("turns for today")) return "rate-limited";
  if (lower.includes("unavailable") || lower.includes("could not be read")) return "unavailable";
  return "failed";
}

function refused(refusal: HostRefusal): ToolAnswer {
  return errorAnswer(refusal.category ?? classifyRefusalMessage(refusal.message), refusal.message);
}

function idKey(id: JsonRpcId): string {
  return `${typeof id}:${String(id)}`;
}

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function resolveMutationReceiptPort(
  session: OpenedLocalControlSession,
  options: AgentToolCallOptions,
): AgentMutationReceiptPort | undefined {
  if (options.mutationReceipts !== undefined) return options.mutationReceipts;
  if (options.policy !== undefined) return undefined;
  return createLocalControlMutationReceiptPort(session, options.localInFlight);
}

function createLocalControlMutationReceiptPort(
  session: OpenedLocalControlSession,
  inFlight: Map<string, Promise<AgentMutationReceipt | undefined>> | undefined,
): AgentMutationReceiptPort {
  const sendCommand = async (body: unknown) => {
    const response = await session.send({
      path: AGENT_LOCAL_MUTATION_RECEIPTS_ROUTE,
      method: "POST",
      body,
    });
    if (response.status !== 200) {
      return {
        kind: "unavailable" as const,
        message: refusalMessage(
          response,
          "Octant could not reach durable idempotency storage on this host.",
        ),
      };
    }
    try {
      return {
        kind: "ok" as const,
        result: decodeAgentLocalMutationReceiptResult(response.body),
      };
    } catch {
      return {
        kind: "unavailable" as const,
        message: "Octant returned an unreadable mutation receipt response.",
      };
    }
  };
  const keyOf = (toolName: AgentMutationTool, keyDigest: string) => `${toolName}:${keyDigest}`;
  return {
    claim: async (input) => {
      const response = await sendCommand({
        kind: "claim",
        toolName: input.toolName,
        keyDigest: input.keyDigest,
        payloadDigest: input.payloadDigest,
        threadId: input.threadId,
        plannedTurnId: input.plannedTurnId,
        mode: input.mode,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.canonicalFolderRootDigest === undefined
          ? {}
          : { canonicalFolderRootDigest: input.canonicalFolderRootDigest }),
        ...(input.plannedProjectId === undefined
          ? {}
          : { plannedProjectId: input.plannedProjectId }),
      });
      if (response.kind === "unavailable") {
        return {
          kind: "refused",
          category: "unavailable",
          refusalCode: "thread-unavailable",
          message: response.message,
        };
      }
      const result = response.result;
      if (result.kind === "claimed" || result.kind === "existing") return result;
      if (result.kind === "refused") {
        return {
          kind: "refused",
          category: result.category,
          refusalCode: result.refusalCode,
          message: renderAgentMutationRefusal(result.category, result.refusalCode),
        };
      }
      return {
        kind: "refused",
        category: "unavailable",
        refusalCode: "thread-unavailable",
        message: "Octant returned an unexpected mutation claim result.",
      };
    },
    settle: async (input) => {
      const response = await sendCommand({
        kind: "settle",
        toolName: input.toolName,
        keyDigest: input.keyDigest,
        outcome: input.outcome,
        threadId: input.threadId,
        mode: input.mode,
        ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
        ...(input.createdProjectId === undefined
          ? {}
          : { createdProjectId: input.createdProjectId }),
        ...(input.errorCategory === undefined ? {} : { errorCategory: input.errorCategory }),
        ...(input.refusalCode === undefined ? {} : { refusalCode: input.refusalCode }),
        ...(input.budgetRefunded === true ? { budgetRefunded: true } : {}),
      });
      return response.kind === "ok" && response.result.kind === "settled"
        ? response.result.receipt
        : undefined;
    },
    resolvePending: async (input) => {
      const local = inFlight?.get(keyOf(input.toolName, input.keyDigest));
      if (local !== undefined) {
        const settled = await awaitWithAbort(local, input.signal);
        if (settled !== undefined) return settled;
      }
      const response = await sendCommand({
        kind: "resolve-pending",
        toolName: input.toolName,
        keyDigest: input.keyDigest,
      });
      return response.kind === "ok" && response.result.kind === "resolved"
        ? response.result.receipt
        : undefined;
    },
    ...(inFlight === undefined
      ? {}
      : {
          trackInFlight: async <T>(
            toolName: AgentMutationTool,
            keyDigest: string,
            work: () => Promise<T>,
          ): Promise<T> => {
            const key = keyOf(toolName, keyDigest);
            const deferred = Promise.withResolvers<AgentMutationReceipt | undefined>();
            inFlight.set(key, deferred.promise);
            try {
              return await work();
            } finally {
              inFlight.delete(key);
              deferred.resolve(undefined);
            }
          },
        }),
  };
}

async function resolveCanonicalModelForStartWork(
  session: OpenedLocalControlSession,
  mode: ThreadRoute,
  wantedModel: string | undefined,
): Promise<
  | HostRefusal
  | {
      readonly kind: "resolved";
      readonly model: Pick<AgentModelChoice, "instanceId" | "modelId" | "driverKind">;
    }
> {
  if (mode === THREAD_ROUTE.text) {
    if (wantedModel !== undefined) {
      const models = await listAgentModels(session, THREAD_ROUTE.text);
      const picked = pickAgentModel(models, wantedModel);
      if (picked === undefined) {
        return {
          kind: "refused",
          category: "not-found",
          message: `No unique provider/model matches "${wantedModel}". Models here: ${models.map((entry) => `${entry.endpoint}/${entry.modelId}`).join(", ") || "none"}.`,
        };
      }
      return { kind: "resolved", model: picked };
    }
    const { settings } = await readHostFolderlessSettings(session);
    if (settings === undefined) {
      return {
        kind: "refused",
        category: "unavailable",
        message: "Chat default model settings are unavailable on this host.",
      };
    }
    return {
      kind: "resolved",
      model: {
        instanceId: String(settings.defaultProviderInstanceId),
        modelId: String(settings.defaultModelId),
      },
    };
  }
  const models = await listAgentModels(
    session,
    mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : "coding",
  );
  let picked = wantedModel === undefined ? undefined : pickAgentModel(models, wantedModel);
  if (wantedModel === undefined && mode === THREAD_ROUTE.checkout) {
    const selected = (await readHostCheckoutSettings(session)).settings?.defaultModel;
    if (selected !== undefined) {
      picked = models.find(
        (entry) =>
          entry.instanceId === String(selected.providerInstanceId) &&
          entry.modelId === String(selected.modelId),
      );
    }
  }
  if (wantedModel === undefined && mode === THREAD_ROUTE.folder) {
    const settings = (await readHostFolderSettings(session)).settings;
    if (settings?.defaultProviderInstanceId !== undefined) {
      picked = models.find(
        (entry) =>
          entry.instanceId === String(settings.defaultProviderInstanceId) &&
          entry.modelId === String(settings.defaultModelId),
      );
    }
  }
  if (picked === undefined) {
    return {
      kind: "refused",
      category: wantedModel === undefined ? "unavailable" : "not-found",
      message:
        wantedModel === undefined
          ? "Choose a provider/model with `model`, or configure a default enabled provider in Settings › Providers & Models."
          : `No unique provider/model matches "${wantedModel}". Models here: ${models.map((entry) => `${entry.endpoint}/${entry.modelId}`).join(", ") || "none"}.`,
    };
  }
  return { kind: "resolved", model: picked };
}

function projectDigestMatches(project: ProjectSummary, canonicalFolderRootDigest: string): boolean {
  if (project.type === THREAD_ROUTE.text) return false;
  let root = project.binding.canonicalRoot;
  try {
    root = realpathSync(root);
  } catch {
    // Keep stored canonical root if folder is temporarily unavailable.
  }
  return sha256Hex(root) === canonicalFolderRootDigest;
}

function receiptCannotBecomeFreshClaim(
  receipt: AgentMutationReceipt | undefined,
  nowMs: number,
): boolean {
  if (receipt === undefined) return false;
  if (receipt.outcome === "pending" || receipt.outcome === "unconfirmed") return true;
  const tombstoneMs = Date.parse(receipt.tombstoneExpiresAt);
  return Number.isFinite(tombstoneMs) && nowMs < tombstoneMs;
}

async function claimMutationReceipt(input: {
  readonly session: OpenedLocalControlSession;
  readonly policy: AgentToolPolicy | undefined;
  readonly receipts: AgentMutationReceiptPort;
  readonly request: Omit<AgentMutationReceiptClaimRequest, "liveRunningThreadIds">;
}): Promise<AgentMutationReceiptClaimResult> {
  const peeked = await input.receipts.peek?.(input.request.toolName, input.request.keyDigest);
  const skipLiveScan = receiptCannotBecomeFreshClaim(peeked, Date.now());
  if (!skipLiveScan && input.policy?.admitMutationClaim !== undefined) {
    return await input.policy.admitMutationClaim(input.session, (liveRunningThreadIds) =>
      input.receipts.claim({ ...input.request, liveRunningThreadIds }),
    );
  }
  let liveRunningThreadIds: ReadonlyArray<string> | undefined;
  if (!skipLiveScan && input.policy?.liveRunningThreadIds !== undefined) {
    const scanned = await input.policy.liveRunningThreadIds(input.session);
    if (scanned.kind === "unavailable") {
      return {
        kind: "refused",
        category: "unavailable",
        refusalCode: "thread-unavailable",
        message: scanned.message,
      };
    }
    liveRunningThreadIds = scanned.threadIds;
  }
  return await input.receipts.claim({
    ...input.request,
    ...(liveRunningThreadIds === undefined ? {} : { liveRunningThreadIds }),
  });
}

async function startWorkIdempotent(
  call: Extract<ToolCall, { readonly tool: "start_work" }>,
  session: OpenedLocalControlSession,
  poll: { readonly pollIntervalMs?: number },
  signal: AbortSignal,
  policy: AgentToolPolicy | undefined,
  receipts: AgentMutationReceiptPort | undefined,
  includeLocalDeepLinks: boolean,
  onReadyToStream?: () => void,
): Promise<ToolAnswer> {
  if (receipts === undefined) {
    return errorAnswer(
      "unavailable",
      "Durable idempotency storage is unavailable for this caller.",
    );
  }
  if (policy !== undefined && call.addProject) {
    return errorAnswer("forbidden", "Adding a Project stays with the person, at the host.");
  }

  // 1. Pre-flight authority & canonical target resolution (non-mutating: zero receipts/budget on failure).
  let resolvedProject: ProjectSummary | undefined;
  let resolvedMode: ThreadRoute;
  let canonicalFolder: string | undefined;
  let canonicalFolderRootDigest: string | undefined;
  let plannedProjectId: string | undefined;
  let activeProjects: ReadonlyArray<ProjectSummary> = [];

  if (call.folder === undefined && call.project === undefined) {
    if (call.mode !== "auto" && call.mode !== THREAD_ROUTE.text) {
      return errorAnswer("invalid-argument", "Choose a Project by passing `folder` or `project`.");
    }
    resolvedMode = THREAD_ROUTE.text;
  } else {
    const read = await readActiveProjects(session);
    if (read.kind === "refused") return refused(read);
    activeProjects = read.active;
    if (policy !== undefined) {
      const named =
        call.folder !== undefined
          ? projectHolding(activeProjects, call.folder)
          : activeProjects.find(
              (entry) => entry.name.trim().toLowerCase() === call.project?.trim().toLowerCase(),
            );
      if (named === undefined || !policy.projectAllowed(String(named.id))) {
        return errorAnswer(
          "forbidden",
          "That Project is not in this agent's grant. list_projects shows the ones it may use.",
        );
      }
      if (call.mode !== "auto" && named.type !== call.mode) {
        return errorAnswer(
          "invalid-argument",
          `"${named.name}" does not support mode "${call.mode}". Use "auto" to follow the Project.`,
        );
      }
      resolvedProject = named;
      resolvedMode = call.mode === "auto" ? named.type : call.mode;
    } else if (call.project !== undefined) {
      const named = activeProjects.find(
        (entry) => entry.name.trim().toLowerCase() === call.project?.trim().toLowerCase(),
      );
      if (named === undefined) {
        return errorAnswer("not-found", `No Project named "${call.project}" on this host.`);
      }
      if (call.mode !== "auto" && named.type !== call.mode) {
        return errorAnswer(
          "invalid-argument",
          `"${named.name}" does not support mode "${call.mode}". Use "auto" to follow the Project.`,
        );
      }
      resolvedProject = named;
      resolvedMode = call.mode === "auto" ? named.type : call.mode;
    } else {
      const folderArg = call.folder ?? "";
      try {
        canonicalFolder = realpathSync(resolve(folderArg));
      } catch {
        return errorAnswer("not-found", `Folder ${folderArg} does not exist on this host.`);
      }
      if (call.mode === THREAD_ROUTE.text) {
        resolvedMode = THREAD_ROUTE.text;
      } else {
        const holding = projectHolding(activeProjects, canonicalFolder);
        const wantedType: FolderBoundRoute =
          call.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
        if (holding === undefined) {
          if (!call.addProject) {
            return errorAnswer(
              "not-found",
              `No Octant Project holds ${folderArg}. If the person asked to work there, call start_work again with addProject: true to add it as a Project (type "${wantedType}"), or omit the folder and Project for a thread without folder access.`,
            );
          }
          resolvedMode = wantedType;
          canonicalFolderRootDigest = sha256Hex(canonicalFolder);
          plannedProjectId = randomUUID();
        } else {
          if (call.mode !== "auto" && holding.type !== call.mode) {
            return errorAnswer(
              "invalid-argument",
              `"${holding.name}" does not support mode "${call.mode}". Use "auto" to follow the Project.`,
            );
          }
          resolvedProject = holding;
          resolvedMode = holding.type;
          if (call.addProject) {
            canonicalFolderRootDigest = sha256Hex(canonicalFolder);
            plannedProjectId = String(holding.id);
          }
        }
      }
    }
  }

  if (policy?.modes !== undefined && !policy.modes.has(resolvedMode)) {
    return errorAnswer("forbidden", `This agent's grant does not include ${resolvedMode} mode.`);
  }
  if (resolvedMode === THREAD_ROUTE.text && call.access !== undefined) {
    return errorAnswer(
      "invalid-argument",
      "`access` requires a thread with folder access. Omit it for a text conversation.",
    );
  }
  const effectiveAccess: PermissionMode | undefined =
    resolvedMode === THREAD_ROUTE.text ? undefined : (call.access ?? policy?.defaultAccess);
  if (
    policy !== undefined &&
    effectiveAccess !== undefined &&
    policy.allowedAccessLevels !== undefined &&
    !policy.allowedAccessLevels.includes(effectiveAccess)
  ) {
    return errorAnswer("forbidden", `This agent's grant allows at most ${policy.defaultAccess}.`);
  }

  // Resolve model canonically to `(resolvedProviderInstanceId, resolvedModelId)` BEFORE hashing.
  const modelResult = await resolveCanonicalModelForStartWork(session, resolvedMode, call.model);
  if (modelResult.kind === "refused") return refused(modelResult);
  const resolvedModel = modelResult.model;

  if (policy?.modelAllowed !== undefined && !policy.modelAllowed(resolvedModel.modelId)) {
    return errorAnswer("forbidden", "That model is not in this agent's grant.");
  }
  const providerRefusal = policy?.outsideAgentProviderRefusal?.(resolvedModel.instanceId);
  if (providerRefusal !== undefined) {
    return errorAnswer("forbidden", providerRefusal);
  }

  const effectiveTitle = call.title ?? titleFromPrompt(call.prompt);
  const addProjectTarget =
    call.addProject &&
    canonicalFolderRootDigest !== undefined &&
    resolvedMode !== THREAD_ROUTE.text;
  const canonicalPayload = addProjectTarget
    ? {
        tool: "start_work",
        prompt: call.prompt,
        target: {
          kind: "add-project-folder",
          canonicalFolderRootDigest,
          resolvedMode,
        },
        addProject: true,
        title: effectiveTitle,
        resolvedProviderInstanceId: resolvedModel.instanceId,
        resolvedModelId: resolvedModel.modelId,
        resolvedAccess: effectiveAccess ?? null,
      }
    : {
        tool: "start_work",
        prompt: call.prompt,
        target: {
          kind: "project",
          resolvedProjectId: resolvedProject === undefined ? null : String(resolvedProject.id),
          resolvedMode,
        },
        title: effectiveTitle,
        resolvedProviderInstanceId: resolvedModel.instanceId,
        resolvedModelId: resolvedModel.modelId,
        resolvedAccess: effectiveAccess ?? null,
      };
  const keyDigest = sha256Hex(call.idempotencyKey ?? "");
  const payloadDigest = sha256Hex(canonicalMutationJson(canonicalPayload));

  // 2. Atomic claim + turn-budget reservation (only skip live thread scan when
  //    the existing receipt cannot be pruned into a fresh claim).
  const plannedThreadId = randomUUID();
  const plannedTurnId = randomUUID();
  const claimResult = await claimMutationReceipt({
    session,
    policy,
    receipts,
    request: {
      toolName: "start_work",
      keyDigest,
      payloadDigest,
      threadId: plannedThreadId,
      plannedTurnId,
      mode: resolvedMode,
      ...(resolvedProject === undefined ? {} : { projectId: String(resolvedProject.id) }),
      ...(canonicalFolderRootDigest === undefined ? {} : { canonicalFolderRootDigest }),
      ...(plannedProjectId === undefined ? {} : { plannedProjectId }),
    },
  });

  if (claimResult.kind === "refused") {
    return errorAnswer(claimResult.category, claimResult.message);
  }
  if (claimResult.kind === "existing") {
    return await replayMutationReceipt({
      receipt: claimResult.receipt,
      receipts,
      session,
      options: call,
      poll,
      signal,
      policy,
      includeLocalDeepLinks,
      ...(onReadyToStream === undefined ? {} : { onReadyToStream }),
    });
  }

  // 3. We hold the exclusive durable `pending` claim. Execute creation + dispatch and settle.
  const receipt = claimResult.receipt;
  const execute = async (): Promise<ToolAnswer> => {
    let createdProjectId: string | undefined;
    let addedProjectName: string | undefined;
    let projectName = resolvedProject?.name;

    if (
      addProjectTarget &&
      canonicalFolder !== undefined &&
      resolvedProject === undefined &&
      resolvedMode !== THREAD_ROUTE.text
    ) {
      // Reuse already-registered Project if one matches plannedProjectId or canonicalFolderRootDigest.
      const refreshed = await readActiveProjects(session);
      const existingByIdOrDigest =
        refreshed.kind === "read"
          ? refreshed.active.find(
              (entry) =>
                (receipt.plannedProjectId !== undefined &&
                  String(entry.id) === String(receipt.plannedProjectId)) ||
                (receipt.canonicalFolderRootDigest !== undefined &&
                  projectDigestMatches(entry, receipt.canonicalFolderRootDigest)),
            )
          : undefined;
      if (existingByIdOrDigest !== undefined) {
        createdProjectId = String(existingByIdOrDigest.id);
        projectName = existingByIdOrDigest.name;
      } else {
        const added = await addProject(session, {
          path: canonicalFolder,
          projectType: resolvedMode,
          ...(receipt.plannedProjectId === undefined
            ? {}
            : { projectId: String(receipt.plannedProjectId) }),
        });
        if (added.kind === "refused") {
          const classified = classifyAgentMutationRefusal({
            ...(added.category === undefined ? {} : { category: added.category }),
            message: added.message,
            stage: "add-project",
          });
          await receipts.settle({
            toolName: "start_work",
            keyDigest,
            outcome: "rejected",
            threadId: receipt.threadId,
            mode: resolvedMode,
            errorCategory: classified.category,
            refusalCode: classified.refusalCode,
            budgetRefunded: true,
          });
          return errorAnswer(
            classified.category,
            renderAgentMutationRefusal(classified.category, classified.refusalCode),
          );
        }
        createdProjectId = added.projectId;
        addedProjectName = added.name;
        projectName = added.name;
      }
    }

    const targetProjectId =
      createdProjectId ??
      (resolvedProject === undefined
        ? receipt.plannedProjectId === undefined
          ? undefined
          : String(receipt.plannedProjectId)
        : String(resolvedProject.id));

    const created = await createAgentThread(session, {
      mode: resolvedMode,
      title: effectiveTitle,
      ...(targetProjectId === undefined ? { projectName } : { projectId: targetProjectId }),
      cwd: call.folder,
      model: call.model,
      resolvedModel,
      access: effectiveAccess,
      plannedThreadId: receipt.threadId,
      ...(policy === undefined ? {} : { fullAccessScope: "thread" as const }),
    });
    if (created.kind === "refused") {
      const classified = classifyAgentMutationRefusal({
        ...(created.category === undefined ? {} : { category: created.category }),
        message: created.message,
        stage: "create-thread",
      });
      if (classified.unconfirmed) {
        await receipts.settle({
          toolName: "start_work",
          keyDigest,
          outcome: "unconfirmed",
          threadId: receipt.threadId,
          mode: resolvedMode,
          ...(createdProjectId === undefined ? {} : { createdProjectId }),
          errorCategory: "unconfirmed",
          refusalCode: "dispatch-unconfirmed",
        });
        return errorAnswer(
          "unconfirmed",
          renderAgentMutationRefusal("unconfirmed", "dispatch-unconfirmed", receipt.threadId),
          receipt.threadId,
        );
      }
      await receipts.settle({
        toolName: "start_work",
        keyDigest,
        outcome: "rejected",
        threadId: receipt.threadId,
        mode: resolvedMode,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
        errorCategory: classified.category,
        refusalCode: classified.refusalCode,
        budgetRefunded: true,
      });
      return errorAnswer(
        classified.category,
        renderAgentMutationRefusal(classified.category, classified.refusalCode),
      );
    }

    if (
      targetProjectId !== undefined &&
      created.projectId !== undefined &&
      created.projectId !== targetProjectId
    ) {
      await receipts.settle({
        toolName: "start_work",
        keyDigest,
        outcome: "rejected",
        threadId: receipt.threadId,
        mode: resolvedMode,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
        errorCategory: "unavailable",
        refusalCode: "project-unavailable",
        budgetRefunded: true,
      });
      return errorAnswer(
        "unavailable",
        renderAgentMutationRefusal("unavailable", "project-unavailable"),
      );
    }

    const answer = await dispatchAndSettleTurn({
      toolName: "start_work",
      keyDigest,
      receipt,
      receipts,
      session,
      thread: {
        threadId: receipt.threadId,
        mode: created.mode,
        ...(created.projectName === undefined ? {} : { projectName: created.projectName }),
      },
      prompt: call.prompt,
      options: call,
      poll,
      signal,
      includeLocalDeepLinks,
      ...(onReadyToStream === undefined ? {} : { onReadyToStream }),
      ...(createdProjectId === undefined ? {} : { createdProjectId }),
    });
    if (addedProjectName === undefined || answer.isError || typeof answer.value === "string") {
      return answer;
    }
    return { ...answer, value: { ...answer.value, addedProject: addedProjectName } };
  };

  return receipts.trackInFlight !== undefined
    ? await receipts.trackInFlight("start_work", keyDigest, execute)
    : await execute();
}

async function sendMessageIdempotent(
  call: Extract<ToolCall, { readonly tool: "send_message" }>,
  session: OpenedLocalControlSession,
  poll: { readonly pollIntervalMs?: number },
  signal: AbortSignal,
  policy: AgentToolPolicy | undefined,
  receipts: AgentMutationReceiptPort | undefined,
  includeLocalDeepLinks: boolean,
  onReadyToStream?: () => void,
): Promise<ToolAnswer> {
  if (receipts === undefined) {
    return errorAnswer(
      "unavailable",
      "Durable idempotency storage is unavailable for this caller.",
    );
  }
  if (!CANONICAL_UUID.test(call.threadId)) {
    return errorAnswer("invalid-argument", "`threadId` must be a valid thread UUID.");
  }
  const canonicalThreadId = call.threadId.toLowerCase();

  // 1. Pre-flight authority & thread standing checks BEFORE claiming or charging budget.
  if (policy !== undefined) {
    if (!policy.threadAllowed(canonicalThreadId)) {
      return errorAnswer("forbidden", "That thread is not in this agent's grant.");
    }
    const checked = policy.checkThreadForSend?.(canonicalThreadId);
    if (checked !== undefined && !checked.allowed) {
      return errorAnswer(checked.category, checked.message);
    }
  }
  const opened = await openAgentThreadById(session, canonicalThreadId);
  if (opened.kind === "refused") return refused(opened);
  const snapshot = await agentThreadPort(session, opened.mode, canonicalThreadId).read();
  if (snapshot === undefined) {
    return errorAnswer("unavailable", "The thread could not be read before sending.");
  }

  const keyDigest = sha256Hex(call.idempotencyKey ?? "");
  const payloadDigest = sha256Hex(
    canonicalMutationJson({
      tool: "send_message",
      threadId: canonicalThreadId,
      prompt: call.prompt,
    }),
  );

  // 2. Atomic claim + turn-budget reservation.
  const plannedTurnId = randomUUID();
  const claimResult = await claimMutationReceipt({
    session,
    policy,
    receipts,
    request: {
      toolName: "send_message",
      keyDigest,
      payloadDigest,
      threadId: canonicalThreadId,
      plannedTurnId,
      mode: opened.mode,
      ...(snapshot.projectId === undefined ? {} : { projectId: snapshot.projectId }),
    },
  });

  if (claimResult.kind === "refused") {
    return errorAnswer(claimResult.category, claimResult.message);
  }
  if (claimResult.kind === "existing") {
    return await replayMutationReceipt({
      receipt: claimResult.receipt,
      receipts,
      session,
      options: call,
      poll,
      signal,
      policy,
      includeLocalDeepLinks,
      ...(onReadyToStream === undefined ? {} : { onReadyToStream }),
    });
  }

  // 3. We hold the exclusive durable `pending` claim. Dispatch and settle.
  const receipt = claimResult.receipt;
  const execute = async (): Promise<ToolAnswer> =>
    await dispatchAndSettleTurn({
      toolName: "send_message",
      keyDigest,
      receipt,
      receipts,
      session,
      thread: {
        threadId: canonicalThreadId,
        mode: opened.mode,
        ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
      },
      prompt: call.prompt,
      options: call,
      poll,
      signal,
      includeLocalDeepLinks,
      ...(onReadyToStream === undefined ? {} : { onReadyToStream }),
    });

  return receipts.trackInFlight !== undefined
    ? await receipts.trackInFlight("send_message", keyDigest, execute)
    : await execute();
}

async function dispatchAndSettleTurn(input: {
  readonly toolName: AgentMutationTool;
  readonly keyDigest: string;
  readonly receipt: AgentMutationReceipt;
  readonly receipts: AgentMutationReceiptPort;
  readonly session: OpenedLocalControlSession;
  readonly thread: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectName?: string;
  };
  readonly prompt: string;
  readonly options: { readonly wait: boolean; readonly timeoutSeconds: number };
  readonly poll: { readonly pollIntervalMs?: number };
  readonly signal: AbortSignal;
  readonly includeLocalDeepLinks: boolean;
  readonly onReadyToStream?: () => void;
  readonly createdProjectId?: string;
}): Promise<ToolAnswer> {
  const { toolName, keyDigest, receipt, receipts, session, thread, createdProjectId } = input;
  const started = await startAgentTurn(
    agentThreadPort(session, thread.mode, thread.threadId),
    input.prompt,
    { ...input.poll, plannedTurnId: receipt.plannedTurnId },
  );

  const followAccepted = async (keepOpenUntil?: Promise<void>): Promise<ToolAnswer> => {
    try {
      if (!input.options.wait) {
        const read = await readAgentThreadState(session, thread);
        const openInOctant = input.includeLocalDeepLinks
          ? octantThreadDeepLink(thread.mode, thread.threadId)
          : undefined;
        return {
          ...answered(
            read.kind === "read"
              ? stateAnswer(read.state, input.includeLocalDeepLinks)
              : {
                  threadId: thread.threadId,
                  mode: thread.mode,
                  title: "",
                  ...(thread.projectName === undefined ? {} : { project: thread.projectName }),
                  status: "running",
                  turns: [],
                  ...(openInOctant === undefined ? {} : { openInOctant }),
                  next: "The thread is working in Octant; use read_thread to follow it.",
                },
          ),
          ...(keepOpenUntil === undefined ? {} : { keepOpenUntil }),
        };
      }
      input.onReadyToStream?.();
      const followed = await waitForAgentTurn(session, thread, {
        timeoutMs: input.options.timeoutSeconds * 1_000,
        signal: input.signal,
        ...input.poll,
      });
      if (followed.kind === "refused") {
        return { ...refused(followed), ...(keepOpenUntil === undefined ? {} : { keepOpenUntil }) };
      }
      return {
        ...answered({
          ...stateAnswer(followed.state, input.includeLocalDeepLinks),
          ...(followed.timedOut ? { waitEnded: "The wait ended; the turn is still running." } : {}),
        }),
        ...(keepOpenUntil === undefined ? {} : { keepOpenUntil }),
      };
    } catch {
      return {
        value: renderAgentMutationRefusal("unconfirmed", "dispatch-unconfirmed", thread.threadId),
        isError: true,
        errorCategory: "unconfirmed",
        errorThreadId: thread.threadId,
        ...(keepOpenUntil === undefined ? {} : { keepOpenUntil }),
      };
    }
  };

  if (started.kind === "refused") {
    const classified = classifyAgentMutationRefusal({
      ...(started.category === undefined ? {} : { category: started.category }),
      message: started.message,
      stage: "dispatch-turn",
    });
    if (classified.unconfirmed) {
      const settled = await receipts.settle({
        toolName,
        keyDigest,
        outcome: "unconfirmed",
        threadId: thread.threadId,
        mode: thread.mode,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
      });
      if (settled?.outcome === "accepted") {
        return await followAccepted();
      }
      return errorAnswer(
        "unconfirmed",
        renderAgentMutationRefusal("unconfirmed", "dispatch-unconfirmed", thread.threadId),
        thread.threadId,
      );
    }
    const settled = await receipts.settle({
      toolName,
      keyDigest,
      outcome: "rejected",
      threadId: thread.threadId,
      mode: thread.mode,
      ...(createdProjectId === undefined ? {} : { createdProjectId }),
      errorCategory: classified.category,
      refusalCode: classified.refusalCode,
      budgetRefunded: true,
    });
    if (settled?.outcome === "accepted") {
      return await followAccepted();
    }
    return errorAnswer(
      classified.category,
      renderAgentMutationRefusal(classified.category, classified.refusalCode),
    );
  }

  const keepOpenUntil = started.settled.then(() => undefined);
  if (started.kind === "unconfirmed") {
    const settled = await receipts.settle({
      toolName,
      keyDigest,
      outcome: "unconfirmed",
      threadId: thread.threadId,
      mode: thread.mode,
      ...(createdProjectId === undefined ? {} : { createdProjectId }),
      errorCategory: "unconfirmed",
      refusalCode: "dispatch-unconfirmed",
    });
    if (settled?.outcome === "accepted") {
      return await followAccepted(keepOpenUntil);
    }
    return {
      value: renderAgentMutationRefusal("unconfirmed", "dispatch-unconfirmed", thread.threadId),
      isError: true,
      errorCategory: "unconfirmed",
      errorThreadId: thread.threadId,
      keepOpenUntil,
    };
  }

  // Turn was durably accepted with `plannedTurnId` -> settle as `accepted`!
  await receipts.settle({
    toolName,
    keyDigest,
    outcome: "accepted",
    threadId: thread.threadId,
    mode: thread.mode,
    turnId: receipt.plannedTurnId,
    ...(createdProjectId === undefined ? {} : { createdProjectId }),
  });

  return await followAccepted(keepOpenUntil);
}

async function replayMutationReceipt(input: {
  readonly receipt: AgentMutationReceipt;
  readonly receipts: AgentMutationReceiptPort;
  readonly session: OpenedLocalControlSession;
  readonly options: { readonly wait: boolean; readonly timeoutSeconds: number };
  readonly poll: { readonly pollIntervalMs?: number };
  readonly signal: AbortSignal;
  readonly policy: AgentToolPolicy | undefined;
  readonly includeLocalDeepLinks: boolean;
  readonly onReadyToStream?: () => void;
}): Promise<ToolAnswer> {
  let receipt = input.receipt;
  if (receipt.outcome === "pending") {
    const resolved = await input.receipts.resolvePending({
      toolName: receipt.toolName,
      keyDigest: receipt.keyDigest,
      signal: input.signal,
    });
    if (resolved !== undefined) receipt = resolved;
  }

  // Recheck current caller authority on EVERY replay/recovery before returning
  // any stored receipt or revealing `threadId`.
  if (input.policy?.recheckReceiptAccess !== undefined) {
    const access = input.policy.recheckReceiptAccess(receipt);
    if (access === "revoked") {
      return {
        value: "This agent's grant was revoked.",
        isError: true,
        errorCategory: "forbidden",
        unauthorized: true,
      };
    }
    if (access === "forbidden") {
      return errorAnswer(
        "forbidden",
        "This agent's grant no longer permits access to that request.",
      );
    }
  }

  if (receipt.outcome === "rejected") {
    const category = receipt.errorCategory ?? "failed";
    const code = receipt.refusalCode ?? "dispatch-refused";
    return errorAnswer(category, renderAgentMutationRefusal(category, code));
  }

  if (receipt.outcome === "unconfirmed" || receipt.outcome === "pending") {
    const code = receipt.refusalCode ?? "dispatch-unconfirmed";
    return errorAnswer(
      "unconfirmed",
      renderAgentMutationRefusal("unconfirmed", code, receipt.threadId),
      receipt.threadId,
    );
  }

  // Outcome === "accepted": return live `read_thread` state without re-sending or charging budget.
  let addedProjectName: string | undefined;
  if (receipt.createdProjectId !== undefined) {
    const projects = await readActiveProjects(input.session);
    if (projects.kind === "read") {
      addedProjectName = projects.active.find(
        (entry) => String(entry.id) === String(receipt.createdProjectId),
      )?.name;
    }
  }
  const withAddedProject = (answer: ToolAnswer): ToolAnswer =>
    addedProjectName === undefined || answer.isError || typeof answer.value === "string"
      ? answer
      : { ...answer, value: { ...answer.value, addedProject: addedProjectName } };

  if (input.options.wait) {
    const opened = await openAgentThreadById(input.session, receipt.threadId);
    if (opened.kind === "refused") return refused(opened);
    input.onReadyToStream?.();
    const followed = await waitForAgentTurn(
      input.session,
      {
        threadId: receipt.threadId,
        mode: opened.mode,
        ...(opened.projectName === undefined ? {} : { projectName: opened.projectName }),
      },
      {
        timeoutMs: input.options.timeoutSeconds * 1_000,
        signal: input.signal,
        ...input.poll,
      },
    );
    if (followed.kind === "refused") return refused(followed);
    return withAddedProject(
      answered({
        ...stateAnswer(followed.state, input.includeLocalDeepLinks),
        ...(followed.timedOut ? { waitEnded: "The wait ended; the turn is still running." } : {}),
      }),
    );
  }

  const read = await openAndReadAgentThread(input.session, receipt.threadId);
  if (read.kind === "refused") return refused(read);
  return withAddedProject(answered(stateAnswer(read.state, input.includeLocalDeepLinks)));
}

async function awaitWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (signal === undefined) return await promise;
  if (signal.aborted) return undefined;
  return await new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
