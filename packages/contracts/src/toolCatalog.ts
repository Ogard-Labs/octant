import { THREAD_ROUTE } from "./threadProtocol";
import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { BrowserContextPolicy } from "./browserAutomation";
import {
  decodeCodeDebugEvaluateToolArguments,
  decodeCodeDebugSessionToolArguments,
} from "./codeDebug";
import { decodeCodeLanguageToolArguments } from "./codeLanguage";
import { ComputerUsePolicy } from "./computerUse";
import { ExtensionCapability } from "./extensions";
import {
  decodeNativeHarnessToolArguments,
  NATIVE_HARNESS_TOOL_NAMES,
  nativeHarnessToolCapabilityId,
  type NativeHarnessToolName,
} from "./nativeHarness";
import {
  ToolActionCapability,
  ToolCapabilityId,
  type ToolActionCapability as ToolActionCapabilityType,
} from "./toolActions";

/**
 * Approval categories from rewrite design §8.4 — independent axes enforced at
 * policy step 7 (thread elevation / approval / taint).
 */
export const ToolApprovalClass = Schema.Literals([
  "project-file-writes",
  "shell-commands",
  "network-access",
  "external-application",
  "destructive-irreversible",
  "credential-secret-access",
  "access-outside-project",
  "privilege-expansion",
  "publish-to-target",
  "project-file-reads",
  "thread-local",
  "child-agent-creation",
]);
export type ToolApprovalClass = typeof ToolApprovalClass.Type;

/**
 * Per-thread network egress levels resolved by the tool-call policy engine.
 * Code approval-gated defaults to `provider-endpoints-only` (approved 2026-08-12).
 */
export const ToolNetworkEgressPolicy = Schema.Literals([
  "none",
  "provider-endpoints-only",
  "unrestricted",
]);
export type ToolNetworkEgressPolicy = typeof ToolNetworkEgressPolicy.Type;

export const ToolCatalogOwner = Schema.Literals(["core", "extension-namespaced"]);
export type ToolCatalogOwner = typeof ToolCatalogOwner.Type;

export const ToolCatalogCapabilityClass = Schema.Union([
  ExtensionCapability,
  Schema.Literal("validation"),
]);
export type ToolCatalogCapabilityClass = typeof ToolCatalogCapabilityClass.Type;

const McpToolArguments = Schema.Struct({
  mcpToolName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  providerToolName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  inputJson: Schema.String.check(Schema.isMaxLength(64 * 1024)),
  requiredCapabilityClass: ExtensionCapability,
});
export type McpToolArguments = typeof McpToolArguments.Type;

const ValidationToolArguments = Schema.Struct({
  intent: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4 * 1024))),
});

export type ClosedToolCatalogEntry = {
  readonly capabilityId: ToolCapabilityId;
  readonly version: number;
  readonly name: string;
  readonly owner: ToolCatalogOwner;
  readonly modes: ReadonlyArray<ThreadRoute>;
  readonly requiredCapabilityClass: ToolCatalogCapabilityClass;
  readonly approvalClass: ToolApprovalClass;
  /**
   * On a thread that has taken in outside content, every call needs a fresh
   * confirmation from a person: no posture or remembered approval covers it.
   */
  readonly irreversibleUnderTaint: boolean;
  /**
   * Whether a successful result brings content from outside the machine into
   * the thread, and so taints it. Local reads, searches, edits, and commands
   * do not; network fetches, external applications, and MCP tools do.
   */
  readonly resultTaintsThread: boolean;
  readonly requiresAppManagedTools: boolean;
  readonly decodeArguments: (value: unknown) => unknown;
};

function entry(input: {
  readonly capabilityId: string;
  readonly version: number;
  readonly owner: ToolCatalogOwner;
  readonly modes: ReadonlyArray<ThreadRoute>;
  readonly requiredCapabilityClass: ToolCatalogCapabilityClass;
  readonly approvalClass: ToolApprovalClass;
  readonly irreversibleUnderTaint: boolean;
  readonly resultTaintsThread: boolean;
  readonly requiresAppManagedTools: boolean;
  readonly decodeArguments: (value: unknown) => unknown;
}): ClosedToolCatalogEntry {
  const capabilityId = Schema.decodeUnknownSync(
    ToolCapabilityId,
    STRICT_DECODE_OPTIONS,
  )(input.capabilityId);
  return {
    capabilityId,
    version: input.version,
    name: input.capabilityId,
    owner: input.owner,
    modes: input.modes,
    requiredCapabilityClass: input.requiredCapabilityClass,
    approvalClass: input.approvalClass,
    irreversibleUnderTaint: input.irreversibleUnderTaint,
    resultTaintsThread: input.resultTaintsThread,
    requiresAppManagedTools: input.requiresAppManagedTools,
    decodeArguments: input.decodeArguments,
  };
}

const decodeBrowserContextPolicy = Schema.decodeUnknownSync(
  BrowserContextPolicy,
  STRICT_DECODE_OPTIONS,
);
const decodeComputerUsePolicy = Schema.decodeUnknownSync(ComputerUsePolicy, STRICT_DECODE_OPTIONS);
const decodeMcpToolArguments = Schema.decodeUnknownSync(McpToolArguments, STRICT_DECODE_OPTIONS);
const decodeValidationToolArguments = Schema.decodeUnknownSync(
  ValidationToolArguments,
  STRICT_DECODE_OPTIONS,
);

/**
 * Closed Octant-owned tool catalog. Capability ids and argument schemas are
 * grounded in existing `@octant/contracts` tool surfaces so callers cannot
 * invent a parallel drifting catalogue. Providers/extensions/prompts cannot add
 * entries; MCP tools resolve only as `extension-namespaced`.
 */
/**
 * How each native harness tool is policed. Reads and thread-local writes never
 * need an approval; edits, writes, and the shell are the ordinary side-effect
 * classes and stay irreversible under taint, so hostile content a tool pulled
 * in cannot quietly turn into a file write or a command.
 *
 * Only a tool that brings in outside content taints the thread: the web tools.
 * A child's reply, which may relay what the child fetched, reaches a harness
 * lead through `octant_agents`, which marks the thread itself.
 * Tainting every result made the first local `read` turn every later write
 * and command into a fresh prompt. `web-fetch` asks every time on a tainted
 * thread because a GET can carry data out in its URL. `web-search` does not
 * ask: it reaches only the person's configured endpoint, and the tool-call
 * policy refuses a query that looks like it carries data instead.
 */
const NATIVE_HARNESS_TOOL_POLICY: Readonly<
  Record<
    NativeHarnessToolName,
    {
      readonly modes: ReadonlyArray<ThreadRoute>;
      readonly requiredCapabilityClass: ToolCatalogCapabilityClass;
      readonly approvalClass: ToolApprovalClass;
      readonly irreversibleUnderTaint: boolean;
      readonly resultTaintsThread: boolean;
    }
  >
> = {
  read: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-reads",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  grep: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-reads",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  glob: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-reads",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  // Work and Code share the shell at the thread's level.
  bash: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "shell",
    approvalClass: "shell-commands",
    irreversibleUnderTaint: true,
    resultTaintsThread: false,
  },
  edit: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-writes",
    irreversibleUnderTaint: true,
    resultTaintsThread: false,
  },
  write: {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-writes",
    irreversibleUnderTaint: true,
    resultTaintsThread: false,
  },
  "web-fetch": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "network",
    approvalClass: "network-access",
    irreversibleUnderTaint: true,
    resultTaintsThread: true,
  },
  "web-search": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "network",
    approvalClass: "network-access",
    irreversibleUnderTaint: false,
    resultTaintsThread: true,
  },
  "todo-write": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  "context-remaining": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  // Every mode keeps one harness conversation across turns, and a lookup reads
  // only the thread's own, so it reaches no file, shell, or network a Chat
  // thread lacks. A re-read brings in nothing the thread had not already
  // taken in.
  "journal-lookup": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  "second-opinion": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  "ask-user": {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  goal: {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  // A check runs a command, so it is policed exactly as the shell is.
  "goal-check": {
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "shell",
    approvalClass: "shell-commands",
    irreversibleUnderTaint: true,
    resultTaintsThread: false,
  },
  // Reads only skills the activation ladder already made effective for this
  // thread, the same text a person's selection would add to the turn, so it
  // reaches nothing a text thread or a Plan turn lacks.
  skill: {
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "instructions",
    approvalClass: "thread-local",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
  },
  // Each command it runs is also authorized as a `bash` call, so this entry
  // only decides where it is offered and can never be looser than the shell.
  diagnostics: {
    modes: [THREAD_ROUTE.checkout],
    requiredCapabilityClass: "shell",
    approvalClass: "shell-commands",
    irreversibleUnderTaint: true,
    resultTaintsThread: false,
  },
};

const nativeHarnessCatalogEntries: ReadonlyArray<ClosedToolCatalogEntry> =
  NATIVE_HARNESS_TOOL_NAMES.map((name) =>
    entry({
      capabilityId: nativeHarnessToolCapabilityId(name),
      version: 1,
      owner: "core",
      ...NATIVE_HARNESS_TOOL_POLICY[name],
      requiresAppManagedTools: true,
      decodeArguments: (value) => decodeNativeHarnessToolArguments(name, value),
    }),
  );

export const CLOSED_TOOL_CATALOG: ReadonlyArray<ClosedToolCatalogEntry> = [
  ...nativeHarnessCatalogEntries,
  entry({
    capabilityId: "browser-automation",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "browser",
    approvalClass: "network-access",
    irreversibleUnderTaint: false,
    resultTaintsThread: true,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeBrowserContextPolicy(value),
  }),
  entry({
    capabilityId: "computer-use",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "computer-use",
    approvalClass: "external-application",
    irreversibleUnderTaint: true,
    resultTaintsThread: true,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeComputerUsePolicy(value),
  }),
  entry({
    capabilityId: "repository-validation",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "validation",
    approvalClass: "project-file-writes",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeValidationToolArguments(value ?? {}),
  }),
  // The language server's reads of the checkout (docs/design/language-services.md,
  // decision D5), one tool with an operation. They read what the thread can
  // already read, through a server that cannot write, run other programs, or
  // reach the network, so they ask nothing and Plan keeps them. What they
  // return is derived from the checkout, as a file read is, so it marks nothing.
  entry({
    capabilityId: "code-language",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.checkout],
    requiredCapabilityClass: "filesystem",
    approvalClass: "project-file-reads",
    irreversibleUnderTaint: false,
    resultTaintsThread: false,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeCodeLanguageToolArguments(value),
  }),
  // The agent's debug tool. Starting a session runs the configuration's
  // program in the thread's capsule, so it is policed as a shell command is:
  // refused in Plan, asked below Full access, unasked at it. An approved
  // session is then controlled and read without asking, on a marked thread
  // too: stepping runs only the program the approval named. What a session
  // shows is the program's own data, so every read marks the thread.
  entry({
    capabilityId: "code-debug",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.checkout],
    requiredCapabilityClass: "shell",
    approvalClass: "shell-commands",
    irreversibleUnderTaint: false,
    resultTaintsThread: true,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeCodeDebugSessionToolArguments(value),
  }),
  // An expression is code the agent wrote, run inside the program, so it
  // has its own entry and its own argument schema. The person's one answer
  // for the session covers it, on a marked thread too (maintainer decision,
  // 2026-11-13): every read of a session marks the thread, so asking afresh
  // after a mark asked at nearly every expression, and the program the
  // expression runs in is the one the answer named, in the same capsule.
  entry({
    capabilityId: "code-debug-evaluate",
    version: 1,
    owner: "core",
    modes: [THREAD_ROUTE.checkout],
    requiredCapabilityClass: "shell",
    approvalClass: "shell-commands",
    irreversibleUnderTaint: false,
    resultTaintsThread: true,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeCodeDebugEvaluateToolArguments(value),
  }),
  entry({
    capabilityId: "mcp-tool",
    version: 1,
    owner: "extension-namespaced",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    requiredCapabilityClass: "mcp",
    approvalClass: "privilege-expansion",
    irreversibleUnderTaint: true,
    resultTaintsThread: true,
    requiresAppManagedTools: true,
    decodeArguments: (value) => decodeMcpToolArguments(value),
  }),
];

const catalogByKey = new Map(
  CLOSED_TOOL_CATALOG.map((tool) => [`${tool.capabilityId}@${tool.version}`, tool] as const),
);

export function lookupClosedToolCatalogEntry(
  capability: Pick<ToolActionCapabilityType, "id" | "version">,
): ClosedToolCatalogEntry | undefined {
  return catalogByKey.get(`${capability.id}@${capability.version}`);
}

export function listClosedToolCatalog(): ReadonlyArray<ClosedToolCatalogEntry> {
  return CLOSED_TOOL_CATALOG;
}

export const decodeToolApprovalClass = Schema.decodeUnknownSync(
  ToolApprovalClass,
  STRICT_DECODE_OPTIONS,
);
export const decodeToolNetworkEgressPolicy = Schema.decodeUnknownSync(
  ToolNetworkEgressPolicy,
  STRICT_DECODE_OPTIONS,
);
export const decodeToolActionCapabilityForCatalog = Schema.decodeUnknownSync(
  ToolActionCapability,
  STRICT_DECODE_OPTIONS,
);
