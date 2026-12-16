import { randomUUID } from "node:crypto";
import type {
  DesktopContinuation,
  DesktopContinuationTarget,
  WorkspaceCommand,
  WorkspaceContinuity,
} from "@octant/contracts/continue-on-desktop";

interface Visit {
  readonly requestId: string;
  readonly target: DesktopContinuationTarget;
  readonly view: WorkspaceCommand["view"];
  readonly source: string;
}

/** One host person. A phone sees the desktop only, never another phone's history. */
export function createWorkspaceContinuity(
  leavesNoTrace: (target: DesktopContinuationTarget) => boolean,
) {
  const enabled = new Set<string>();
  // In insertion order, one position per device per thread. Titles and Project
  // membership are resolved again for the reader, never retained here.
  const visits = new Map<string, Visit>();
  function forget(source: string) {
    enabled.delete(source);
    for (const [key, visit] of visits) if (visit.source === source) visits.delete(key);
  }
  return async function workspace(
    command:
      | WorkspaceCommand
      | { readonly kind: "workspace-status" }
      | { readonly kind: "resume"; readonly requestId: string },
    source: string,
    devices: () => ReadonlyMap<string, string>,
    current: () => boolean,
    resolve: (
      target: DesktopContinuationTarget,
    ) => Promise<Pick<DesktopContinuation, "title" | "projectId"> | undefined>,
  ): Promise<WorkspaceContinuity | DesktopContinuation | undefined> {
    const names = devices();
    if (!names.has(source)) return;
    for (const id of enabled) if (!names.has(id)) forget(id);
    if (command.kind === "workspace-status") return { enabled: enabled.has(source) };
    if (command.kind === "workspace" && command.action === "disable") {
      forget(source);
      return { enabled: false };
    }
    const enabling = command.kind === "workspace" && command.action === "enable";
    if (!enabling && !enabled.has(source))
      return command.kind === "workspace" ? { enabled: false } : undefined;
    let previousSource: string | undefined;
    if (command.kind === "workspace") {
      const { mode, threadId, view, action } = command;
      const target = { mode, threadId };
      if (
        leavesNoTrace(target) ||
        !(await resolve(target)) ||
        leavesNoTrace(target) ||
        !current() ||
        !devices().has(source)
      )
        return;
      if (enabling) enabled.add(source);
      if (!enabled.has(source)) return;
      if (action !== "read") {
        const key = `${source}:${mode}:${threadId}`;
        visits.delete(key);
        visits.set(key, { requestId: randomUUID(), target, source, view });
      }
      if (action === "visit") return { enabled: true };
    }
    let latest: Visit | undefined;
    for (const [key, visit] of visits) {
      if (leavesNoTrace(visit.target)) {
        visits.delete(key);
        continue;
      }
      if ((source === "desktop") === (visit.source === "desktop")) continue;
      latest = visit;
      if (
        command.kind === "workspace" &&
        visit.target.mode === command.mode &&
        visit.target.threadId === command.threadId
      )
        previousSource = visit.source;
    }
    if (!latest) return command.kind === "workspace" ? { enabled: true } : undefined;
    const { requestId, target, view } = latest;
    if (command.kind === "resume" && requestId !== command.requestId) return;
    const thread = await resolve(target);
    const active = devices();
    if (!current() || !enabled.has(source) || !active.has(source)) return;
    const device = active.get(latest.source);
    if (
      !device ||
      !enabled.has(latest.source) ||
      leavesNoTrace(target) ||
      !thread ||
      visits.get(`${latest.source}:${target.mode}:${target.threadId}`) !== latest
    )
      return command.kind === "workspace" ? { enabled: true } : undefined;
    const lastDevice =
      previousSource && enabled.has(previousSource) ? active.get(previousSource) : undefined;
    if (command.kind === "resume") return { target, ...thread, view };
    return {
      enabled: true,
      ...(lastDevice === undefined ? {} : { lastDevice }),
      recent: { requestId, title: thread.title, device, view, mode: target.mode },
    };
  };
}
