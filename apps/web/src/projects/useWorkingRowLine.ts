import { createContext, useContext } from "react";
import type { CoordinatorProgressLine, ThreadLiveStep } from "@octant/contracts";
import { resolveCoordinatorProgressText } from "@octant/domain/coordinator-progress-policy";
import { useHostNetworkName } from "../platform";
import { useSettingsDisplay } from "../privacy/displayMask";
import { useTranscriptDisplayMask } from "../transcript/displayMask";
import type { SidebarThreadRowEnvironment } from "./SidebarThreadRowContent";
import { liveStepWords } from "./liveStepWords";
import { serverCodeProjectFor, useServerCodeProjects } from "./serverProjectEntries";
import { threadRowShortAge } from "./threadRowShortAge";

/**
 * Controls whether coordinator progress lines in a surface may display worker
 * titles and live tool arguments. Defaults to fail-closed (`false`); hidden-worker
 * views, per-Project sidebar overrides, and display/broadcast masking always
 * fall back to `genericText`.
 */
export const CoordinatorProgressPrivacyContext = createContext<{
  readonly allowWorkerTitles: boolean;
  readonly allowWorkerTitlesForProject?: ((projectId: string | undefined) => boolean) | undefined;
}>({ allowWorkerTitles: false });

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
    serverCodeProjectFor(server.folderProjects, id)?.serverName;
  if (remoteHost !== undefined) return { label: remoteHost, kind: "remote" };
  return { label: localName ?? "This computer", kind: "local" };
}

/**
 * Formats a host-derived coordinator progress line with its short relative
 * timestamp and applies worker-title visibility and active display/broadcast
 * masking before rendering.
 */
export function useMaskedProgressLine(
  progress: CoordinatorProgressLine | undefined,
  now: number,
  options?: {
    readonly allowWorkerTitles?: boolean | undefined;
    readonly projectId?: string | undefined;
  },
): string | undefined {
  const settingsDisplay = useSettingsDisplay();
  const transcriptMask = useTranscriptDisplayMask();
  const privacy = useContext(CoordinatorProgressPrivacyContext);
  if (progress === undefined) return undefined;
  const maskActive = settingsDisplay.enabled || transcriptMask !== undefined;
  const contextAllowed =
    privacy.allowWorkerTitlesForProject !== undefined
      ? privacy.allowWorkerTitlesForProject(options?.projectId)
      : privacy.allowWorkerTitles;
  const allowWorkerTitles = !maskActive && (options?.allowWorkerTitles ?? contextAllowed);
  let text = resolveCoordinatorProgressText(progress, { allowWorkerTitles });
  if (text === undefined) return undefined;
  if (settingsDisplay.enabled) text = settingsDisplay.label(text);
  if (transcriptMask !== undefined) text = transcriptMask(text);
  const age = threadRowShortAge(progress.updatedAt, now);
  return age === "" ? text : `${text} · ${age}`;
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
    serverCodeProjectFor(server.folderProjects, projectId)?.serverName;
  return {
    activity: thread.liveStep === undefined ? "Thinking" : liveStepWords(thread.liveStep),
    ...(host === undefined ? {} : { host }),
  };
}
