import { AsyncLocalStorage } from "node:async_hooks";
import type { ProjectId, WindowId } from "@octant/contracts";
import type { WindowReach } from "@octant/domain/shell-policy";
import type { PrincipalRouteContext } from "./principalRouteContext";
import { isRoutineHostScope } from "./routineHostScope";
import { windowCanAccessCheckoutProject } from "./windowCodeProjectAccess";

export interface CodeProjectAccessOptions {
  readonly readWorkspace: (scopeId: WindowId) => WindowReach | undefined;
  readonly hasActiveCheckoutProject: (projectId: ProjectId) => boolean;
  /**
   * Whether a local window still holds its authority. A closed window is
   * revoked, but its persisted workspace stays behind.
   */
  readonly isWindowLive: (scopeId: WindowId) => boolean;
  /** Whether a scope is a device still paired with this host; absent means none is. */
  readonly isPairedDevice?: (scopeId: WindowId) => boolean;
}

type Admission =
  | { readonly kind: "request"; readonly context: PrincipalRouteContext; active: boolean }
  | { readonly kind: "queued-device"; readonly scopeId: WindowId; active: boolean }
  | {
      readonly kind: "held-answer";
      readonly scopeId: WindowId;
      readonly canAccess: (projectId: ProjectId) => boolean;
      active: boolean;
    };

/** Bridges authenticated requests to Code services that still accept an opaque scope ID.
 * No device workspace or persistent permission is created by a remote read or command.
 */
export class CodeProjectAccess {
  readonly #requests = new AsyncLocalStorage<Admission>();
  readonly #standing = new AsyncLocalStorage<{ readonly turnProjectId: ProjectId }>();
  readonly #options: CodeProjectAccessOptions;

  constructor(options: CodeProjectAccessOptions) {
    this.#options = options;
  }

  async run<T>(context: PrincipalRouteContext, dispatch: () => Promise<T>): Promise<T> {
    const request: Admission = { kind: "request", context, active: true };
    return this.#requests.run(request, async () => {
      try {
        return await dispatch();
      } finally {
        // Async descendants can outlive dispatch; they must not retain admission.
        request.active = false;
      }
    });
  }

  /**
   * Runs the dispatch of a message a paired device queued. The device sent no
   * request now, so nothing here is a request's admission: each check inside
   * asks again whether the device is still paired and the Project still
   * active, which is what its own request would have been judged by. The
   * admission ends when the dispatch returns, as a request's does, so the
   * turn it starts holds what a turn the device sent itself holds and no more.
   */
  async runQueuedDeviceDispatch<T>(scopeId: WindowId, dispatch: () => Promise<T>): Promise<T> {
    const admission: Admission = { kind: "queued-device", scopeId, active: true };
    return this.#requests.run(admission, async () => {
      try {
        return await dispatch();
      } finally {
        admission.active = false;
      }
    });
  }

  /**
   * Runs `read` on the window's standing authority: what the window shows,
   * judged when each check runs, with no request's admission. A checkout turn's
   * tool call is an async descendant of the request that started the turn
   * and runs after that request ended, so inside it every check refuses as
   * deferred work. The Code runtime runs each of a turn's tool calls here:
   * the call gets what the window holds now, never what a request held.
   * A window that has closed holds nothing: its persisted workspace outlives
   * it, and closing it does not stop its turns.
   *
   * The call reaches only the turn's own Project. A window reaching one
   * Project made that the same thing as the window's reach, but a window that
   * shows threads of several Projects side by side must not let one pane's
   * turn read or drive another pane's Project.
   */
  standingAuthority<T>(turnProjectId: ProjectId, read: () => T): T {
    return this.#requests.exit(() => this.#standing.run({ turnProjectId }, read));
  }

  /**
   * Keeps the admission of the request that is running now, for a stream that
   * outlives it. The stream has no request of its own to judge each recheck
   * by, and judged outside the request it would read as deferred work and be
   * refused. What is kept is the principal and its lifetime, never a verdict:
   * the returned check is asked again each time and re-reads whether the
   * Project is still active (for a device) or the window's binding (for a
   * local window), and it refuses once the request's own signal has aborted.
   * Absent when no request admitted this scope.
   */
  retain(scopeId: WindowId): ((projectId: ProjectId) => boolean) | undefined {
    const request = this.#requests.getStore();
    if (
      request === undefined ||
      request.kind !== "request" ||
      !request.active ||
      String(request.context.scopeId) !== String(scopeId)
    ) {
      return undefined;
    }
    const { context } = request;
    return (projectId) => {
      if (context.abortSignal?.aborted === true) return false;
      if (context.principal.kind === "remote-device") {
        return this.#options.hasActiveCheckoutProject(projectId);
      }
      return (
        this.#options.isWindowLive(scopeId) &&
        windowCanAccessCheckoutProject({
          workspace: this.#options.readWorkspace(scopeId),
          projectId,
          hasActiveCheckoutProject: this.#options.hasActiveCheckoutProject,
        })
      );
    };
  }

  /**
   * Keeps the admission of the request that is running now for the reads of an
   * answer that stays open after it, as the live frames of a checkout turn do. Each
   * read runs inside the function returned here, where every check asks again
   * what `retain` asks, and what a read leaves running after it is refused as a
   * request's own deferred work is. Absent when no request admitted this scope.
   */
  retainReads(scopeId: WindowId): (<T>(read: () => Promise<T>) => Promise<T>) | undefined {
    const canAccess = this.retain(scopeId);
    if (canAccess === undefined) return undefined;
    return async (read) => {
      const admission: Admission = { kind: "held-answer", scopeId, canAccess, active: true };
      return this.#requests.run(admission, async () => {
        try {
          return await read();
        } finally {
          admission.active = false;
        }
      });
    };
  }

  /** Whether the Project is an active checkout Project, as every device check here reads it. */
  hasActiveCheckoutProject(projectId: ProjectId): boolean {
    return this.#options.hasActiveCheckoutProject(projectId);
  }

  canAccessProject(scopeId: WindowId, projectId: ProjectId): boolean {
    // A routine runs as the host, which owns every Project; a window's binding
    // narrows what that window drives, not what the host may. The dispatcher
    // has already matched the routine's captured Project before using this
    // scope, and dispatch started from a request must not inherit its scope.
    if (isRoutineHostScope(scopeId)) return this.#options.hasActiveCheckoutProject(projectId);
    const request = this.#requests.getStore();
    if (request?.kind === "queued-device") {
      return (
        request.active &&
        String(request.scopeId) === String(scopeId) &&
        this.#options.isPairedDevice?.(scopeId) === true &&
        this.#options.hasActiveCheckoutProject(projectId)
      );
    }
    if (request?.kind === "held-answer") {
      return (
        request.active &&
        String(request.scopeId) === String(scopeId) &&
        request.canAccess(projectId)
      );
    }
    if (request !== undefined) {
      if (!request.active || request.context.abortSignal?.aborted === true) return false;
      if (String(request.context.scopeId) !== String(scopeId)) return false;
      if (request.context.principal.kind === "remote-device") {
        return this.#options.hasActiveCheckoutProject(projectId);
      }
    } else {
      const standing = this.#standing.getStore();
      if (standing !== undefined) {
        if (!this.#options.isWindowLive(scopeId)) return false;
        if (String(standing.turnProjectId) !== String(projectId)) return false;
      }
    }
    return windowCanAccessCheckoutProject({
      workspace: this.#options.readWorkspace(scopeId),
      projectId,
      hasActiveCheckoutProject: this.#options.hasActiveCheckoutProject,
    });
  }
}
