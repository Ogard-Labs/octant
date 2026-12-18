import type { ThreadLiveStep } from "@octant/contracts";
import { useHostNetworkName } from "../platform";
import type { SidebarThreadRowEnvironment } from "./SidebarThreadRowContent";
import { liveStepWords } from "./liveStepWords";
import { serverCodeProjectFor, useServerCodeProjects } from "./serverProjectEntries";

/** What a working row's last line says, and the server it names. */
export interface WorkingRowLine {
  readonly activity?: string;
  readonly host?: string;
}

const NOT_WORKING: WorkingRowLine = {};

/**
 * Resolves where a thread executes (remote server alias or local computer),
 * used when the Environment field is shown on sidebar thread rows.
 */
export function useThreadRowEnvironment(projectId: unknown): SidebarThreadRowEnvironment {
  const localName = useHostNetworkName();
  const server = useServerCodeProjects();
  const id = projectId === undefined ? undefined : String(projectId);
  const remoteHost =
    serverCodeProjectFor(server.projects, id)?.serverName ??
    serverCodeProjectFor(server.workProjects, id)?.serverName;
  if (remoteHost !== undefined) return { label: remoteHost, kind: "remote" };
  return { label: localName ?? "This computer", kind: "local" };
}

/**
 * Whether the list can hold threads from more than this computer: a server
 * Project runs elsewhere. Only then does naming the computer tell rows apart;
 * with one computer every row said "This computer".
 */
export function useOtherComputersListed(): boolean {
  const server = useServerCodeProjects();
  return server.projects.length > 0 || server.workProjects.length > 0;
}

/**
 * The plain-words line every Working row carries under its title: the live
 * step ("Running bun bench.ts"), or "Thinking" before the turn's first tool
 * and from a host that reports no step, and the server a server Project runs
 * on. A local Project names no host: the row is already on this computer.
 */
export function useWorkingRowLine(
  thread: { readonly liveStep?: ThreadLiveStep | undefined; readonly projectId?: unknown },
  working: boolean,
): WorkingRowLine {
  const server = useServerCodeProjects();
  if (!working) return NOT_WORKING;
  const projectId = thread.projectId === undefined ? undefined : String(thread.projectId);
  const host =
    serverCodeProjectFor(server.projects, projectId)?.serverName ??
    serverCodeProjectFor(server.workProjects, projectId)?.serverName;
  return {
    activity: thread.liveStep === undefined ? "Thinking" : liveStepWords(thread.liveStep),
    ...(host === undefined ? {} : { host }),
  };
}
