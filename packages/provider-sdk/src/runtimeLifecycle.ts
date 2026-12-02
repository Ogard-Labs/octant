import type { ProviderInstanceId } from "@octant/contracts";

/**
 * Lifecycle handle for one active provider session backed by a runtime process
 * or session transport. Both operations are idempotent so a driver can report
 * an unexpected mid-session stop and still close or park the session once.
 */
export interface ProviderActiveSessionHandle {
  /**
   * Reports that this session's underlying runtime process stopped unexpectedly
   * while the session was still active.
   */
  readonly markProcessStopped: () => void;
  /**
   * Reports that this session is no longer active (closed, released, or parked
   * idle).
   */
  readonly end: () => void;
}

/**
 * Provider-neutral lifecycle port through which provider drivers report active
 * session start, unexpected mid-session stops, and session end without holding
 * direct access to host runtime-registry accounting.
 */
export interface ProviderRuntimeLifecyclePort {
  readonly beginActiveSession: (instanceId: ProviderInstanceId) => ProviderActiveSessionHandle;
}
