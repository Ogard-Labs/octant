import {
  decideConnectorAppToolCall,
  decideExtensionToolGrant,
  type ExtensionToolGrantDecision,
} from "@octant/domain/extension-tool-grant-policy";
import type { ApprovalOutsideContent, EventActor, WindowId } from "@octant/contracts";
import type { ConnectorAccessMode } from "@octant/contracts/extension-events";
import type { GoogleToolApproval, GoogleToolApprovalChoice } from "@octant/contracts/extension-rpc";
import type { ExtensionToolGrantSubject } from "../persistence/extensionToolGrantProjection";
import type { ExtensionToolCall } from "./agentPluginMcpSessionManager";
import type { ExtensionToolApprovalService } from "./extensionToolApprovalService";
import type { ExtensionToolGrantStore } from "./extensionToolGrantStore";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";

/**
 * Decides whether an MCP tool call may run: a thread at Full access runs it
 * unasked, a remembered approval for its whole server or for exactly this
 * tool covers it, and otherwise a person is asked in the turn's window. Below
 * Full access a server asks once: the approval of its first prompt is
 * recorded for every tool of the server. A thread in a Project reads and
 * records that Project's grants; a thread outside one reads and records the
 * account's. A grant is recorded only from a person's approval of that
 * prompt, so nothing a model, a tool, or a route sends can create one.
 *
 * Under Strict, on a thread that has taken in outside content a network
 * server asks once more, and that approval holds for the server on that
 * thread alone. It is
 * journaled beside the grants, so a restarted host does not ask that thread
 * again, and it ends when the package's grants end.
 */
export function createExtensionToolCallAuthorizer(options: {
  readonly grants: Pick<ExtensionToolGrantStore, "read" | "record">;
  readonly approvals: Pick<ExtensionToolApprovalService, "request">;
  readonly connectorAccess?: (call: ExtensionToolCall) => Promise<ConnectorAccessMode | undefined>;
  readonly threadStrict?: (threadId: string) => boolean;
  /**
   * Whether the scope a turn runs under is the host acting on its own (a
   * routine, a goal loop, a usage-limit resume, a child-run delivery, a Chat
   * turn sent with no window). Such a turn's prompt is approved once and
   * never remembered.
   */
  readonly isHostScope: (windowId: WindowId) => boolean;
  /**
   * Whether the scope a turn runs under is a paired device held to less than the
   * host's person: one below Full access, or one whose approval is not proved.
   * Such a turn's prompt is approved once and never remembered, whoever answers
   * it, and a connector set to Allow still asks.
   */
  readonly isRestrictedDeviceScope: (windowId: WindowId) => boolean;
  /**
   * Whether the thread has taken in outside content, from the journal's
   * taint, under Strict: outside Strict the mark adds no ask.
   */
  readonly threadTainted: (threadId: string) => boolean;
  /** The sources that marked the thread, which its prompt names. */
  readonly outsideContent?: (threadId: string) => ApprovalOutsideContent | undefined;
  /**
   * The publisher key whose signature of one retained package version the
   * host verified, or `undefined` for an unsigned one. An update signed by
   * the key that signed the approved version keeps the approval.
   */
  readonly verifiedPublisherKey?: (version: {
    readonly extensionId: string;
    readonly version: string;
    readonly digest: string;
  }) => string | undefined;
  /**
   * The run of same-source updates one retained, unsigned package version
   * belongs to, or `undefined` outside any. An approval given to one version
   * of a run holds for the later ones.
   */
  readonly updateLine?: (version: {
    readonly extensionId: string;
    readonly version: string;
    readonly digest: string;
  }) => string | undefined;
}): (call: ExtensionToolCall) => Promise<boolean> {
  const judge = (
    call: ExtensionToolCall,
    connectorAccess?: Exclude<ConnectorAccessMode, "off">,
  ): {
    readonly server: ExtensionToolGrantSubject;
    readonly decision: ExtensionToolGrantDecision;
  } => {
    const server = {
      projectId: call.thread.projectId,
      extensionId: call.extensionId,
      packageId: call.packageId,
      componentId: call.componentId,
    };
    const stored = options.grants.read({ ...server, mcpToolName: call.mcpToolName });
    const storedForServer = options.grants.read(server);
    const storedForThread = options.grants.read({ ...server, threadId: call.thread.id });
    const signedBy = (version: { readonly version: string; readonly digest: string }) => {
      const retained = {
        extensionId: call.extensionId,
        version: version.version,
        digest: version.digest,
      };
      const publisherKey = options.verifiedPublisherKey?.(retained);
      const updateLine = options.updateLine?.(retained);
      return {
        ...(publisherKey === undefined ? {} : { publisherKey }),
        ...(updateLine === undefined ? {} : { updateLine }),
      };
    };
    return {
      server,
      decision: decideExtensionToolGrant({
        inProject: call.thread.projectId !== undefined,
        hostOwnedTurn: options.isHostScope(call.windowId),
        restrictedDeviceTurn: options.isRestrictedDeviceScope(call.windowId),
        planTurn: call.thread.planTurn === true,
        fullAccessTurn: call.thread.fullAccessTurn === true,
        strictTurn: options.threadStrict?.(call.thread.id) === true,
        ...(connectorAccess === undefined ? {} : { connectorAccess }),
        threadTainted: options.threadTainted(call.thread.id),
        reach: call.reach,
        ...(call.askEveryCall === true ? { askEveryCall: true } : {}),
        offered: { ...offeredBinding(call), ...signedBy(call) },
        // A tool's row always carries its listing digest; the payload schema
        // refuses a tool name without one.
        grant:
          stored?.definitionDigest === undefined
            ? undefined
            : {
                version: stored.version,
                digest: stored.digest,
                definitionDigest: stored.definitionDigest,
                ...signedBy(stored),
                revoked: stored.revocationReason !== undefined,
              },
        serverGrant:
          storedForServer === undefined
            ? undefined
            : {
                version: storedForServer.version,
                digest: storedForServer.digest,
                ...signedBy(storedForServer),
                revoked: storedForServer.revocationReason !== undefined,
              },
        markedThreadAnswer:
          storedForThread === undefined
            ? undefined
            : {
                version: storedForThread.version,
                digest: storedForThread.digest,
                ...signedBy(storedForThread),
                revoked: storedForThread.revocationReason !== undefined,
              },
      }),
    };
  };

  // Judged again when the person answers: the prompt may have been open while
  // another call brought outside content onto the thread, and what would have
  // been kept for the Project when it was raised is then kept for the thread.
  const remember = (
    call: ExtensionToolCall,
    scope: "tool" | "server",
    actor: EventActor | undefined,
    connectorAccess: Exclude<ConnectorAccessMode, "off"> | undefined,
  ): boolean => {
    const { server, decision } = judge(call, connectorAccess);
    if (decision.kind === "covered") return true;
    if (decision.answerCovers !== "server") return false;
    const recorded =
      scope === "server"
        ? options.grants.record({ ...server, version: call.version, digest: call.digest }, actor)
        : options.grants.record(
            {
              ...server,
              mcpToolName: call.mcpToolName,
              ...offeredBinding(call),
            },
            actor,
          );
    return recorded === "recorded";
  };

  // Only the host's own person, at the local window or the device they paired
  // whose own turn raised a prompt, can answer one whose approval is kept, and
  // it is journaled as that window or device: a host-owned or an unproved
  // device's turn is judged to cover its call alone. An answer that already narrowed itself to this tool
  // is judged covered here and records nothing wider.
  const keepApproval = (
    call: ExtensionToolCall,
    actor: EventActor | undefined,
    connectorAccess: Exclude<ConnectorAccessMode, "off"> | undefined,
  ): void => {
    const { server, decision } = judge(call, connectorAccess);
    if (decision.kind === "covered") return;
    if (decision.answerCovers === "server") {
      // A grant the journal refuses leaves this call approved and the next asked.
      options.grants.record({ ...server, version: call.version, digest: call.digest }, actor);
    } else if (decision.answerCovers === "server-on-thread") {
      options.grants.record(
        {
          ...server,
          threadId: call.thread.id,
          version: call.version,
          digest: call.digest,
        },
        actor,
      );
    }
  };

  return async (call) => {
    const connectorAccess = await options.connectorAccess?.(call);
    if (connectorAccess === "off" || call.signal?.aborted) return false;
    const { decision } = judge(call, connectorAccess);
    if (decision.kind === "covered") return true;
    // Reading a listing never asks to run its tool or records a wider grant.
    if (call.referenceOnly) return false;
    const outsideContent = options.outsideContent?.(call.thread.id);
    const { windowId } = call;
    // Asked before the server is called: while it waits, the call's record
    // says nothing ran, so a restart continues the turn and asks again.
    let approvedBy: EventActor | undefined;
    const approved = await whileAwaitingToolApproval(() =>
      options.approvals.request({
        windowId,
        threadId: call.thread.id,
        ...(call.thread.projectId === undefined ? {} : { projectId: call.thread.projectId }),
        extensionId: call.extensionId,
        packageId: call.packageId,
        componentId: call.componentId,
        serverName: call.serverName,
        providerToolName: call.providerToolName,
        mcpToolName: call.mcpToolName,
        inputJson: call.inputJson,
        ...(outsideContent === undefined ? {} : { outsideContent }),
        answerCovers: decision.answerCovers,
        approvedBy: (actor: EventActor | undefined) => {
          approvedBy = actor;
        },
        ...(decision.answerCovers === "server"
          ? {
              remember: (scope: "tool" | "server", actor?: EventActor) =>
                remember(call, scope, actor, connectorAccess),
            }
          : {}),
        ...(call.signal === undefined ? {} : { signal: call.signal }),
      }),
    );
    if (!approved || call.signal?.aborted) return false;
    if (connectorAccess !== (await options.connectorAccess?.(call)) || call.signal?.aborted)
      return false;
    keepApproval(call, approvedBy, connectorAccess);
    return true;
  };
}

/**
 * Decides whether a call a connector app's page asked for may run, from the
 * thread as it stands: no turn is running and no remembered grant is read or
 * recorded, because the host cannot tell a person's click in the page from the
 * page's own script. A prompt says the app asked and approves this call alone.
 * On a thread in Plan every call asks, whatever the tool says of itself.
 */
export function createConnectorAppToolCallAuthorizer(options: {
  readonly approvals: Pick<ExtensionToolApprovalService, "request">;
  readonly connectorAccess?: (call: ExtensionToolCall) => Promise<ConnectorAccessMode | undefined>;
}): (call: ExtensionToolCall) => Promise<boolean> {
  return async (call) => {
    const connectorAccess = await options.connectorAccess?.(call);
    if (connectorAccess === "off" || call.signal?.aborted) return false;
    const decision = decideConnectorAppToolCall({
      readOnly: call.readOnly === true,
      planTurn: call.thread.planTurn === true,
    });
    if (decision.kind === "covered") return true;
    const approved = await whileAwaitingToolApproval(() =>
      options.approvals.request({
        windowId: call.windowId,
        threadId: call.thread.id,
        ...(call.thread.projectId === undefined ? {} : { projectId: call.thread.projectId }),
        extensionId: call.extensionId,
        packageId: call.packageId,
        componentId: call.componentId,
        serverName: call.serverName,
        providerToolName: call.providerToolName,
        mcpToolName: call.mcpToolName,
        inputJson: call.inputJson,
        answerCovers: decision.answerCovers,
        askedByApp: true,
        ...(call.signal === undefined ? {} : { signal: call.signal }),
      }),
    );
    if (!approved || call.signal?.aborted) return false;
    // A connection switched to Off or Ask while the prompt waited refuses it.
    return connectorAccess === (await options.connectorAccess?.(call)) && !call.signal?.aborted;
  };
}

function offeredBinding(call: ExtensionToolCall) {
  return {
    version: call.version,
    digest: call.digest,
    definitionDigest: call.definitionDigest,
  };
}

/** A Google answer is submitted to that service for this call, outside Octant's remembered grants. */
export async function askForGoogleToolApproval(
  approvals: Pick<ExtensionToolApprovalService, "request">,
  call: ExtensionToolCall,
  approval: GoogleToolApproval,
): Promise<GoogleToolApprovalChoice | undefined> {
  let choice: GoogleToolApprovalChoice | undefined;
  await whileAwaitingToolApproval(() =>
    approvals.request({
      ...call,
      threadId: call.thread.id,
      ...(call.thread.projectId === undefined ? {} : { projectId: call.thread.projectId }),
      answerCovers: "call",
      google: {
        approval,
        decide: (answer) => {
          choice = answer;
        },
      },
    }),
  );
  return choice;
}
