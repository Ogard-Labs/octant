import type { AgentMentionCatalog, AgentMentionRequest } from "@octant/contracts/agent-mentions";
import type { ReadAgentMentions } from "@octant/client-runtime/agent-mentions";
import { subagentReasoningValues, type PickerGroup } from "@octant/domain";
import {
  overflowAgentQuery,
  withAgentMatches,
  type AgentMention,
  type AgentMentionChoice,
} from "@octant/domain/agent-mentions";
import { useEffect, useMemo, useState } from "react";
import { useThreadNativeSetupServices } from "../providers/ThreadNativeSetupContext";

export interface ComposerAgentScope {
  readonly mode: AgentMentionRequest["mode"];
  readonly threadId?: string | undefined;
  readonly projectId?: string | undefined;
}

export type AgentComputer = AgentMentionCatalog["computers"][number];
export type AgentProject = AgentMentionCatalog["projects"][number];
export type ModelChoice = Extract<AgentMentionChoice, { kind: "model" }>;
export type ScopedAgentReader = (
  destination: Pick<AgentMentionRequest, "member" | "destinationProjectId" | "search">,
  signal: AbortSignal,
) => ReturnType<ReadAgentMentions>;

export interface AgentPickerState {
  readonly start: number;
  readonly end: number;
  readonly caret?: number;
  readonly initial?: AgentMention;
  readonly computer?: AgentComputer;
  readonly model?: ModelChoice;
}

/** A display hint for the current host session. Names are never used as addresses. */
export interface ChosenDestination {
  readonly computer: AgentComputer;
  readonly project: AgentProject;
  readonly account?: Exclude<AgentMentionChoice, { kind: "computer" }>;
}

export function useAgentReader(
  scope: ComposerAgentScope | undefined,
): ScopedAgentReader | undefined {
  const read = useThreadNativeSetupServices()?.readAgentMentions;
  const mode = scope?.mode;
  const threadId = scope?.threadId;
  const projectId = scope?.projectId;
  return useMemo(() => {
    if (read === undefined || mode === undefined) return undefined;
    const source =
      threadId !== undefined ? { threadId } : projectId !== undefined ? { projectId } : {};
    return (destination, signal) => read({ mode, ...source, ...destination }, signal);
  }, [mode, threadId, projectId, read]);
}

/**
 * Read once when a menu opens, never for each key. A late answer from
 * another window, Project or computer cannot supply choices for this one.
 */
export function useAgentCatalog(
  read: ScopedAgentReader | undefined,
  {
    member,
    destinationProjectId,
    enabled = true,
    search,
  }: {
    readonly member?: string | undefined;
    readonly destinationProjectId?: string | undefined;
    readonly enabled?: boolean;
    readonly search?: string | undefined;
  },
) {
  const request = useMemo(() => {
    if (!enabled || read === undefined) return undefined;
    return {
      read,
      where: {
        ...(member === undefined ? {} : { member }),
        ...(search === undefined ? {} : { search }),
        ...(destinationProjectId === undefined ? {} : { destinationProjectId }),
      },
    };
  }, [read, member, destinationProjectId, enabled, search]);
  const [answer, setAnswer] = useState<{
    readonly request: NonNullable<typeof request>;
    readonly catalog: AgentMentionCatalog | undefined;
  }>();
  useEffect(() => {
    if (request === undefined) return;
    const controller = new AbortController();
    const finish = (catalog: AgentMentionCatalog | undefined) => {
      if (!controller.signal.aborted) setAnswer({ request, catalog });
    };
    const load = () => {
      void request.read(request.where, controller.signal).then(finish, () => finish(undefined));
    };
    if (request.where.search === undefined) load();
    const timer = request.where.search === undefined ? undefined : setTimeout(load, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);
  return {
    pending: request !== undefined && answer?.request !== request,
    catalog: answer?.request === request ? answer?.catalog : undefined,
    // A chosen chip still needs the last host verdict after the menu closes.
    // This value never supplies new choices.
    lastCatalog:
      answer?.request.read === read &&
      answer?.request.where.member === member &&
      answer?.request.where.destinationProjectId === destinationProjectId
        ? answer?.catalog
        : undefined,
  };
}

export function useHostAgentSearch(
  read: ScopedAgentReader | undefined,
  base: AgentMentionCatalog | undefined,
  word: string,
) {
  const search = overflowAgentQuery(base, word);
  const extra = useAgentCatalog(read, { enabled: search !== undefined, search });
  const catalog = useMemo(
    () => (base && extra.catalog ? withAgentMatches(base, extra.catalog) : base),
    [base, extra.catalog],
  );
  return { catalog, pending: extra.pending, lastCatalog: extra.lastCatalog };
}

/**
 * Keep the window's model ordering and hidden models. Folder credentials and
 * paths stay out of the menu. A target must carry Octant tools on that route.
 */
export function localAgentCatalog(
  groups: ReadonlyArray<PickerGroup>,
  approved?: AgentMentionCatalog,
): AgentMentionCatalog {
  const targets: Array<AgentMentionCatalog["targets"][number]> = [];
  for (const group of groups) {
    if (group.readiness !== "ready" && group.readiness !== "degraded") continue;
    const providerInstanceId = String(group.instance.id);
    const eligible = approved?.targets.find(
      (target) => target.providerInstanceId === providerInstanceId,
    );
    if (approved !== undefined && eligible === undefined) continue;
    const allowed = eligible === undefined ? undefined : new Set(eligible.modelIds);
    const models = new Map<string, { id: string; label: string }>();
    const reasoning = new Map<string, ReadonlyArray<string>>();
    for (const section of group.sections) {
      for (const picker of section.models) {
        const id = String(picker.model.id);
        if (picker.unavailableReason !== undefined || models.has(id)) continue;
        if (allowed !== undefined) {
          if (!allowed.has(id)) continue;
        } else if (
          !picker.toolCapable ||
          (group.appManagedTools !== "supported" &&
            !group.verifiedToolModelIds?.some((verified) => String(verified) === id))
        )
          continue;
        models.set(id, { id, label: picker.model.displayName });
        reasoning.set(
          id,
          eligible?.reasoningByModel?.[id] ?? subagentReasoningValues(picker.model),
        );
      }
    }
    // The provider's default is one of its models under a second name. Where that
    // model is listed too, one row is enough.
    const names = new Set([...models.values()].map(({ label }) => label));
    for (const [id, { label }] of models) {
      const named = /^Default \((.+)\)$/.exec(label)?.[1];
      if (named !== undefined && names.has(named)) models.delete(id);
    }
    if (models.size > 0) {
      targets.push({
        providerInstanceId,
        displayName: group.instance.displayName,
        driverKind: group.instance.driverKind,
        modelIds: [...models.keys()],
        ...(eligible?.omittedModels ? { omittedModels: eligible.omittedModels } : {}),
        models: [...models.values()],
        reasoningByModel: Object.fromEntries(reasoning),
      });
    }
  }
  return { targets, computers: approved?.computers ?? [], projects: [] };
}
