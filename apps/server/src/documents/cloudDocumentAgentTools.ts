import { createHash, randomUUID } from "node:crypto";
import { ProviderToolAnswer, type WindowId } from "@octant/contracts";
import type { CloudDocumentContext } from "@octant/contracts/cloud-documents";
import { isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformSelectedDocumentHostPort,
  PlatformSelectedDocumentReplaceInput,
  PlatformSelectedDocumentReplaceOutcome,
  PlatformToolTurnContext,
} from "@octant/plugin-api/platform-tools";
import {
  builtinSelectedDocumentToolPlugin,
  composeBuiltinPlatformToolSet,
  SELECTED_DOCUMENT_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import { Schema } from "effect";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import type {
  ConnectorAccessStore,
  ConnectorAccessTarget,
} from "../extensions/connectorAccessStore";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import {
  taintAppManagedToolResults,
  type TaintAppManagedToolResultsInput,
} from "../providers/appManagedToolTaint";
import {
  bindingKey,
  scopeKey,
  sourceKey,
  supportedDocumentSource,
  validAnchor,
} from "./cloudDocumentAuthority";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentAdapter,
  CloudDocumentJournal,
  CloudDocumentScope,
  CloudDocumentSource,
} from "./cloudDocumentTypes";

interface Selection {
  /** A new selection, including reselecting the same item, gets a fresh id. */
  readonly id: string;
  readonly source: CloudDocumentSource;
  readonly anchor: string;
  readonly connectionId: string;
  readonly clientId: string;
}

/** Only a provider-verified account and item under the agent's own registration qualify.
 * Neither a person's open handle nor an authenticated MCP session proves this binding. */
interface VerifiedAgentGrant {
  readonly scope: CloudDocumentScope;
  readonly selectionId: string;
  readonly anchor: string;
  readonly clientId: string;
  readonly access: CloudDocumentAccess;
  readonly target: ConnectorAccessTarget;
  readonly connectorSource: string;
  readonly adapter: Pick<CloudDocumentAdapter, "read" | "write">;
}

export interface DocumentAgentTurn {
  readonly scope: CloudDocumentScope;
  readonly turn: PlatformToolTurnContext;
  /** Work assembles tools before the admitted turn starts running. */
  readonly running: () => boolean;
  readonly providerInstanceId: string;
  readonly providerRevision: () => string | undefined;
  readonly toolConstraints?: readonly string[];
  /** Re-resolve the local window, live Work/Code turn, checkout and selection on every check. */
  readonly current: () =>
    | { readonly selected: Selection; readonly grant?: VerifiedAgentGrant }
    | undefined;
  readonly connector: Pick<
    ConnectorAccessStore,
    "modeFor" | "turnedOff" | "providerModeForHistory" | "historyPolicyRevision"
  >;
  /** A person-only, single-use approval for this operation and transfer to this turn's model. */
  readonly confirm: (
    request: {
      readonly operation: "read" | "replace";
      readonly digest: string;
      readonly providerInstanceId: string;
      readonly region: "Google Docs paragraph" | "Google Sheets formula" | "Google Slides shape";
      readonly characters?: number;
    },
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly record: TaintAppManagedToolResultsInput["recordExternalContentIngestion"];
  readonly journal: CloudDocumentJournal;
}

interface DocumentTurnOwner {
  readonly windowId: WindowId;
  readonly context: CloudDocumentContext;
  readonly turnId: string;
  readonly providerInstanceId: string;
}

/** Private host service. A selection must still be physically bound to this pane and checkout. */
export type ResolveDocumentAgentBinding = (
  owner: DocumentTurnOwner,
) => Pick<DocumentAgentTurn, "scope" | "current" | "connector"> | undefined;

// Closing a window or retiring an account can invalidate a host lookup mid-call.
function checked<T>(lookup: () => T): T | undefined {
  try {
    return lookup();
  } catch {
    return undefined;
  }
}

export function documentToolsForTurn(
  resolve: ResolveDocumentAgentBinding | undefined,
  input: DocumentTurnOwner &
    Pick<
      DocumentAgentTurn,
      "turn" | "running" | "journal" | "record" | "toolConstraints" | "providerRevision"
    > & {
      readonly confirm: (
        summary: string,
        signal: AbortSignal,
        operation: "read" | "replace",
      ) => Promise<boolean>;
    },
) {
  if (!resolve || !checked(input.turn.allowed)) return;
  const {
    windowId,
    context,
    turnId,
    providerInstanceId,
    turn,
    running,
    record,
    journal,
    toolConstraints,
  } = input;
  const binding = checked(() => resolve({ windowId, context, turnId, providerInstanceId }));
  if (
    !binding ||
    binding.scope.mode !== context.mode ||
    binding.scope.threadId !== context.threadId ||
    binding.scope.projectId !== context.projectId ||
    binding.scope.turnId !== turnId
  )
    return;
  return createCloudDocumentAgentTools({
    scope: binding.scope,
    current: binding.current,
    connector: binding.connector,
    turn,
    running,
    providerRevision: input.providerRevision,
    providerInstanceId,
    record,
    journal,
    ...(toolConstraints && { toolConstraints }),
    confirm: ({ operation, region, characters, digest }, signal) =>
      input.confirm(
        operation === "replace"
          ? `Replace the selected ${region} once (${characters} characters) and verify the saved revision? Request ${digest}`
          : `Read the selected ${region} and send its content to this turn's model? Request ${digest}`,
        signal,
        operation,
      ),
  });
}

function admitted(input: DocumentAgentTurn) {
  const { turn, scope, connector } = input;
  if (
    (turn.mode !== "work" && turn.mode !== "code") ||
    turn.mode !== scope.mode ||
    scope.actor !== "agent" ||
    !scope.turnId ||
    !input.providerInstanceId ||
    !turn.allowed() ||
    !isToolAllowedByAllowlist(input.toolConstraints ?? [], SELECTED_DOCUMENT_TOOL_NAME)
  )
    return;
  const live = input.current();
  if (!live?.grant) return;
  const { grant, selected } = live;
  const { access, target, connectorSource } = grant;
  const { source } = access;
  const destination = input.providerRevision();
  const transfer = connector.providerModeForHistory(connectorSource, input.providerInstanceId);
  if (
    !destination ||
    !selected.id ||
    grant.selectionId !== selected.id ||
    !validAnchor(selected.anchor) ||
    grant.anchor !== selected.anchor ||
    scopeKey(grant.scope) !== scopeKey(scope) ||
    !selected.clientId ||
    !grant.clientId ||
    grant.clientId === selected.clientId ||
    !selected.connectionId ||
    !access.connectionId ||
    access.connectionId === selected.connectionId ||
    !supportedDocumentSource(source) ||
    source.route !== "personal" ||
    source.kind !== "document" ||
    sourceKey(source) !== sourceKey(selected.source) ||
    !Number.isSafeInteger(access.generation) ||
    access.generation < 1 ||
    access.plan !== turn.inPlan() ||
    (access.permission !== "read-only" && (access.plan || access.permission !== "read-write")) ||
    !/^sha256:[a-f0-9]{64}$/.test(connectorSource) ||
    connector.turnedOff(target) ||
    (transfer !== "ask" && transfer !== "allow")
  )
    return;
  const key = JSON.stringify([
    scopeKey(scope),
    selected.id,
    selected.anchor,
    selected.connectionId,
    selected.clientId,
    bindingKey(access),
    grant.clientId,
    target.extensionId,
    target.componentId,
    connectorSource,
    transfer,
    input.providerInstanceId,
    destination,
    connector.historyPolicyRevision(),
  ]);
  return { key, grant };
}

const refused = { status: "refused" } as const;
const fitsProviderAnswer = Schema.is(ProviderToolAnswer.fields.resultJson);

/** Private Work and Code turn adapter. No binding means no definition and no provider traffic. */
export function createCloudDocumentAgentTools(
  input: DocumentAgentTurn,
): AppManagedToolSet | undefined {
  const initial = checked(() => admitted(input));
  if (!initial) return;
  const { key, grant } = initial;
  const { access, anchor, adapter, connectorSource, target } = grant;
  const { turn, scope, connector } = input;
  const lifetime = new AbortController();
  const live = () =>
    !lifetime.signal.aborted &&
    checked(() => input.running() && admitted(input)?.key === key) === true;
  const opaqueRef = randomUUID();
  const writable =
    !access.plan &&
    access.permission === "read-write" &&
    access.condition === "required-revision" &&
    (access.source.service === "docs" || access.source.service === "slides");
  let observed:
    | { readonly revision: string; readonly kind: "paragraph" | "formula" | "shape" }
    | undefined;
  let pending = false;
  let active:
    | { readonly signal: AbortSignal; readonly operationId?: string; readOnly?: boolean }
    | undefined;
  const operations = createCloudDocumentOperations({
    journal: input.journal,
    authorize: (caller, ref, action) =>
      active &&
      !active.signal.aborted &&
      live() &&
      scopeKey(caller) === scopeKey(scope) &&
      ref === opaqueRef &&
      (action === "read" || (action === "replace" && active.operationId && writable))
        ? access
        : undefined,
    adapter: {
      read: async (item, position, signal) => {
        const call = active;
        if (!call || !live() || position !== anchor) return;
        const snapshot = await adapter.read(item, position, AbortSignal.any([signal, call.signal]));
        if (snapshot?.canSave === false) call.readOnly = true;
        return snapshot;
      },
      write: (request, signal) =>
        active && live() && request.kind === "replace" && request.operationId === active.operationId
          ? adapter.write(request, AbortSignal.any([signal, active.signal]))
          : Promise.resolve({ outcome: "refused" }),
    },
  });

  async function approved<T>(
    change: PlatformSelectedDocumentReplaceInput | undefined,
    signal: AbortSignal | undefined,
    run: (operationId: string) => Promise<T>,
  ): Promise<T | typeof refused> {
    if (pending || !live() || signal?.aborted) return refused;
    pending = true;
    const call = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    const operationId = randomUUID();
    const current = () => !call.aborted && live();
    try {
      const mode = await connector.modeFor(target);
      if ((mode !== "ask" && mode !== "allow") || !current()) return refused;
      const operation = change ? "replace" : "read";
      const digest = createHash("sha256")
        .update(JSON.stringify([key, operationId, operation, change]))
        .digest("hex");
      const consent = await input.confirm(
        {
          operation,
          digest,
          providerInstanceId: input.providerInstanceId,
          region:
            access.source.service === "docs"
              ? "Google Docs paragraph"
              : access.source.service === "sheets"
                ? "Google Sheets formula"
                : "Google Slides shape",
          ...(change && { characters: change.text.length }),
        },
        call,
      );
      if (!consent || !current() || (await connector.modeFor(target)) !== mode || !current())
        return refused;
      active = { signal: call, ...(change && { operationId }) };
      const result = await run(operationId);
      if (!current() || (await connector.modeFor(target)) !== mode || !current()) return refused;
      return result;
    } catch {
      return refused;
    } finally {
      active = undefined;
      pending = false;
    }
  }

  async function replace(
    change: PlatformSelectedDocumentReplaceInput,
    signal?: AbortSignal,
  ): Promise<PlatformSelectedDocumentReplaceOutcome> {
    if (
      !writable ||
      pending ||
      !observed ||
      change.opaqueRef !== opaqueRef ||
      change.revision !== observed.revision
    )
      return refused;
    const { kind, revision } = observed;
    observed = undefined;
    const proposal = Object.freeze({ ...change });
    return approved<PlatformSelectedDocumentReplaceOutcome>(
      proposal,
      signal,
      async (operationId) => {
        const result = await operations.save(scope, {
          operationId,
          opaqueRef,
          revision,
          edit: { kind, anchor, text: proposal.text },
        });
        if (result.outcome === "saved") return { status: "replaced", revision: result.revision };
        if (result.outcome === "conflict" || result.outcome === "unconfirmed")
          return { status: result.outcome };
        return refused;
      },
    );
  }

  const selectedDocument: PlatformSelectedDocumentHostPort = {
    read: (signal) =>
      approved(undefined, signal, async () => {
        observed = undefined;
        const result = await operations.open(scope, { opaqueRef, anchor });
        if (
          result.outcome !== "opened" ||
          result.content.kind === "bytes" ||
          result.content.kind === "message" ||
          result.content.text.length > 65_536
        )
          return refused;
        const { kind, text } = result.content;
        const { revision } = result;
        if (
          writable &&
          active &&
          !active.readOnly &&
          !input.journal.pending(sourceKey(access.source))
        )
          observed = { kind, revision };
        return { status: "read", opaqueRef, revision, kind, text } as const;
      }),
    ...(writable && { replace }),
  };
  // Never pass this port to a general composer or contributed tools.
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinSelectedDocumentToolPlugin],
    port: { turn: { ...turn, allowed: live }, selectedDocument },
  });
  const marked = taintAppManagedToolResults({
    tools: { definitions: set.definitions, execute: (call) => set.execute(call) },
    threadId: scope.threadId,
    recordExternalContentIngestion: (entry) =>
      input.record(
        typeof entry.provenance === "object" &&
          entry.provenance !== null &&
          "sourceLabel" in entry.provenance &&
          entry.provenance.sourceLabel === SELECTED_DOCUMENT_TOOL_NAME
          ? {
              ...entry,
              provenance: { origin: "tool-result", sourceLabel: "mcp-tool", connectorSource },
            }
          : entry,
      ),
    resultTaintsThread: (_, result) =>
      typeof result === "object" &&
      result !== null &&
      "status" in result &&
      result.status === "read",
    uuid: randomUUID,
  });
  return {
    definitions: set.definitions,
    close: async () => {
      lifetime.abort();
      observed = undefined;
      await set.close();
    },
    execute: async (call) => {
      const result = await marked.execute(call);
      if (!live() || call.signal?.aborted) return { result: refused, isError: true };
      if (result.isError || !result.outsideContent) return result;
      const framed = frameExternalContentForModel({
        origin: "tool-result",
        sourceLabel: "mcp-tool",
        section: "tool-results",
        body: JSON.stringify(result.result).replaceAll("<<<", "\\u003c\\u003c\\u003c"),
      });
      if (!fitsProviderAnswer(JSON.stringify(framed.text))) {
        observed = undefined;
        return { result: refused, isError: true };
      }
      return { ...result, result: framed.text };
    },
  };
}
