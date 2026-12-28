import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProviderInstanceId, ProviderResumeCursor } from "@octant/contracts";
import type { ProviderSessionForkRequest } from "@octant/provider-sdk/driver";
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { MAX_ACP_REPLAYED_UPDATES, readAcpSessionPages } from "./acpNativeSessions";
import { acpReleaseClaim, type AcpProviderProfile } from "./acpProfiles";
import type { AcpClient, AcpInitializeResult } from "./acpProtocol";
import { providerResumeBinding } from "./resumeBinding";

type ForkClient = Pick<AcpClient, "loadSession" | "onNotification" | "call" | "closeSession">;

export function acpForkAvailable(
  profile: AcpProviderProfile,
  version: string | undefined,
  initialized: AcpInitializeResult,
): boolean {
  const { loadSession, sessionCapabilities } = initialized.agentCapabilities;
  return (
    (profile.kind === "mistral-vibe" || profile.kind === "antigravity") &&
    acpReleaseClaim(profile.forkVersions, version) !== "absent" &&
    loadSession === true &&
    sessionCapabilities?.fork !== undefined &&
    sessionCapabilities.close !== undefined
  );
}

export function acpMessageId(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,255}$/.test(value)
    ? value
    : undefined;
}

export function canForkAcpSource(
  profile: AcpProviderProfile,
  instanceId: ProviderInstanceId,
  input: ProviderSessionForkRequest,
): boolean {
  const { source, projectRoot } = input;
  return (
    input.instanceId === instanceId &&
    source.driverKind === profile.kind &&
    source.binding?.instanceId === instanceId &&
    (input.worktree === undefined
      ? source.binding.projectRoot === projectRoot
      : profile.kind === "mistral-vibe" &&
        input.mode === THREAD_ROUTE.checkout &&
        input.worktree?.sourceRoot === source.binding.projectRoot &&
        isAbsolute(input.worktree.sourceRoot) &&
        resolve(input.worktree.sourceRoot) === input.worktree.sourceRoot &&
        input.worktree.current()) &&
    source.binding.mode === input.mode &&
    source.binding.modelId === input.modelId &&
    isAbsolute(projectRoot) &&
    resolve(projectRoot) === projectRoot &&
    acpMessageId(source.value) !== undefined &&
    acpMessageId(input.anchor) !== undefined
  );
}

/**
 * Antigravity uses the answer's id and can omit user message ids.
 * Vibe emits the answer's id live but takes the preceding user id for a fork.
 * Its copies assign fresh imported-* ids, so compare the visible messages as
 * they replay, keeping only a digest of their contents. A cut must end at the
 * last answer before the next user message.
 */
async function replay(
  client: ForkClient,
  cwd: string,
  sessionId: string,
  agentAnchor: boolean,
  anchor?: string,
) {
  const digest = createHash("sha256");
  const seen = new Set<string>();
  let count = 0;
  let lastId: string | undefined;
  let lastRole: string | undefined;
  let user: string | undefined;
  let found = false;
  let pastCut = false;
  let invalid = false;
  const stop = client.onNotification(({ params }) => {
    if (params.sessionId !== sessionId || invalid) return;
    const { sessionUpdate: role, messageId, content } = params.update;
    if (role !== "user_message_chunk" && role !== "agent_message_chunk") return;
    count++;
    const id =
      agentAnchor && role === "user_message_chunk" && messageId === undefined
        ? "#user-" + count
        : acpMessageId(messageId);
    if (
      count > MAX_ACP_REPLAYED_UPDATES ||
      id === undefined ||
      typeof content !== "object" ||
      content === null ||
      (id === lastId && role !== lastRole) ||
      (id !== lastId && seen.has(id))
    ) {
      invalid = true;
      return;
    }
    seen.add(id);
    lastId = id;
    lastRole = role;
    if (found && role === "user_message_chunk") pastCut = true;
    if (pastCut) return;
    if (found && id !== anchor) {
      invalid = true;
      return;
    }
    if (role === "user_message_chunk") user = id;
    if (id === anchor) {
      if (role !== "agent_message_chunk" || user === undefined) invalid = true;
      found = true;
    }
    digest.update(JSON.stringify([role, content]));
  });
  try {
    const loaded = await client.loadSession(sessionId, cwd);
    if (loaded.sessionId !== sessionId || invalid || (anchor !== undefined && !found))
      return undefined;
    return { user, digest: digest.digest("hex") };
  } finally {
    stop();
  }
}

interface AcpCopy {
  readonly child: string;
  readonly digest: string;
}

export async function forkAcpSession(
  client: ForkClient,
  input: ProviderSessionForkRequest,
): Promise<AcpCopy | undefined> {
  const sessionId = input.source.value;
  const cwd = input.source.binding?.projectRoot;
  if (cwd === undefined || input.worktree?.current() === false) return undefined;
  const agentAnchor = input.source.driverKind === "antigravity";
  const source = await replay(client, cwd, sessionId, agentAnchor, input.anchor);
  if (source?.user === undefined || input.worktree?.current() === false) return undefined;
  // Both agents silently copy later turns for an unrecognised extension.
  // Use the exact fork-point dialect, then verify the copy by replaying it.
  const reply = await client.call("session/fork", {
    sessionId,
    cwd,
    mcpServers: [],
    _meta: agentAnchor
      ? { jetbrains: { air: { fork: { version: 1, messageId: input.anchor } } } }
      : { messageId: source.user },
  });
  if (typeof reply !== "object" || reply === null || !("sessionId" in reply)) return undefined;
  const child = acpMessageId(reply.sessionId);
  if (child === undefined || child === sessionId) return undefined;
  await client.closeSession(child);
  const copy = await replay(client, cwd, child, agentAnchor);
  if (copy?.digest !== source.digest || input.worktree?.current() === false) return undefined;
  if (input.worktree) await client.closeSession(child);
  return { child, digest: source.digest };
}

/** Loading a session at a requested cwd doesn't prove where Vibe saved it. */
export async function verifyVibeWorktree(
  client: ForkClient,
  input: ProviderSessionForkRequest,
  copy: AcpCopy,
): Promise<boolean> {
  if (!input.worktree?.current()) return false;
  const cwd = input.projectRoot;
  const listed = await readAcpSessionPages((cursor) =>
    client.call("session/list", cursor === undefined ? { cwd } : { cwd, cursor }),
  );
  const children = listed?.sessions.filter((entry) => entry.sessionId === copy.child);
  if (children?.length !== 1 || children[0]?.cwd !== cwd || !input.worktree.current()) return false;
  const loaded = await replay(client, cwd, copy.child, false);
  return loaded?.digest === copy.digest && input.worktree.current();
}

export function acpCopyCursor(
  input: ProviderSessionForkRequest,
  copy: AcpCopy,
): ProviderResumeCursor {
  return {
    driverKind: input.source.driverKind,
    value: copy.child,
    binding: providerResumeBinding(input),
  };
}
