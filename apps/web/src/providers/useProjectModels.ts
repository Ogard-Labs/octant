import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { useEffect, useMemo, useState } from "react";
import {
  decodeProviderInstanceId,
  type ProviderModel,
  type ProjectId,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { type PickerGroup, type PickerModel } from "@octant/domain";
import { useThreadNativeSetupServices } from "./ThreadNativeSetupContext";

export interface ProjectPickerScope {
  readonly mode: FolderBoundRoute;
  readonly threadId?: string | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly executionPolicy?: ProviderExecutionPolicy | undefined;
}

export function withProjectModels(
  groups: ReadonlyArray<PickerGroup>,
  projectId: ProjectId | undefined,
  models: ReadonlyMap<string, ReadonlyArray<ProviderModel>>,
) {
  if (projectId === undefined || models.size === 0) return groups;
  return groups.map((group) => {
    const additions = models.get(String(projectId) + ":" + String(group.instance.id));
    if (!additions?.length) return group;
    const existing = new Set(
      group.sections.flatMap((section) => section.models.map((entry) => entry.model.id)),
    );
    const rows: PickerModel[] = additions
      .filter((model) => !existing.has(model.id))
      .map((model) => ({
        model,
        badges: [],
        toolCapable: false,
        catalog: "Project",
      }));
    if (rows.length === 0) return group;
    const first = group.sections[0];
    if (first === undefined || first.id === "chat-and-analysis-only") return group;
    return {
      ...group,
      sections: [{ ...first, models: [...rows, ...first.models] }, ...group.sections.slice(1)],
    };
  });
}

/** The picker reads authenticated, folder-scoped data. Discard late responses when the pane changes. */
export function useProjectModels(
  groups: ReadonlyArray<PickerGroup>,
  open: boolean,
  scope: ProjectPickerScope | undefined,
) {
  const services = useThreadNativeSetupServices();
  const read = services?.readModels;
  const { mode, projectId, threadId, executionPolicy } = scope ?? {};
  const project = services?.projects?.find((candidate) => candidate.id === projectId);
  const accounts = groups
    .filter(
      ({ instance }) =>
        instance.driverKind === "opencode" &&
        instance.configuration !== undefined &&
        instance.configuration.serverUrl === undefined,
    )
    .map(({ instance }) => String(instance.id))
    .join(",");
  const key = JSON.stringify([
    accounts,
    mode,
    projectId,
    threadId,
    executionPolicy,
    services?.revision,
    project,
  ]);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    models: ReadonlyMap<string, ReadonlyArray<ProviderModel>>;
  }>();
  useEffect(() => {
    if (!open || read === undefined || !accounts || projectId === undefined || mode === undefined)
      return;
    let current = true;
    void Promise.all(
      accounts.split(",").map(async (id) => {
        const instanceId = decodeProviderInstanceId(id);
        const models = await read(
          threadId !== undefined
            ? { kind: "mentions", mode, threadId, modelsFor: instanceId }
            : {
                kind: "draft-mentions",
                mode,
                projectId,
                providerInstanceId: instanceId,
                modelsFor: instanceId,
                ...(executionPolicy === undefined ? {} : { executionPolicy }),
              },
        ).catch(() => []);
        return [String(projectId) + ":" + id, models] as const;
      }),
    ).then((entries) => {
      if (current) setSnapshot({ key, models: new Map(entries) });
    });
    return () => {
      current = false;
    };
  }, [accounts, open, key, read, projectId, mode, threadId, executionPolicy]);
  return useMemo(
    () => (snapshot?.key === key ? withProjectModels(groups, projectId, snapshot.models) : groups),
    [groups, projectId, snapshot, key],
  );
}
