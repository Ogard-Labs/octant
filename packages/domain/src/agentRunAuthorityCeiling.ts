import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AgentRunAuthority, ThreadRoute } from "@octant/contracts";

/**
 * Conservative, mode-derived AgentRun authority ceilings.
 *
 * Mode ceilings are an upper bound only. Child admission also intersects the
 * parent thread's live effective grant via `clampAgentRunAuthority` /
 * `clampAgentRunAuthorityAgainstLiveGrant` (and
 * `resolveAgentRunLiveParentGrant` when the unified tool-call policy engine is
 * not yet available). A mode ceiling can only narrow; it never substitutes for
 * a narrower live grant.
 *
 * - Chat is research-only: no implicit filesystem, shell, git, or network
 *   authority, and execution stays plan-only.
 * - Work and Code share one capability set, so both ceilings are the widest:
 *   shell, Git, network and Full access, each reached only when the parent
 *   thread's live grant holds it.
 *
 * None of these ceilings persist permission grants across sessions
 * (`permissionPersistence` is always `current-session`), so a child never
 * silently inherits a standing project-default grant it was not explicitly
 * given.
 */
export function defaultAgentRunAuthorityCeilingForMode(mode: ThreadRoute): AgentRunAuthority {
  switch (mode) {
    case THREAD_ROUTE.text:
      return {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: true,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      };
    case THREAD_ROUTE.folder:
    case THREAD_ROUTE.checkout:
      return {
        filesystem: true,
        shell: true,
        git: true,
        network: true,
        tools: true,
        subagents: true,
        // Absolute mode maximum: Full access is only reached when the parent
        // thread's live grant is itself full-access. Default live resolution
        // stays approval-gated via `resolveAgentRunLiveParentGrant`.
        executionPolicy: "full-access",
        permissionPersistence: "current-session",
      };
  }
}
