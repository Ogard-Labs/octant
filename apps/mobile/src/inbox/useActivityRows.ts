import { useMemo } from "react";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreads } from "./MobileThreadsContext";
import {
  activityViews,
  collectionActivityId,
  collectionRows,
  memberView,
  projectActivityId,
  projectInCollection,
} from "./threadCollections";
import { useThreadViews } from "./useThreadViews";

export function useActivityRows(viewId: string | undefined) {
  const { transports, health, hosts } = useMobileSession();
  const { currentLists, projects } = useMobileThreads();
  const { byHost, collections, focus } = useThreadViews();
  const choices = useMemo(() => {
    const widget = activityViews(
      byHost,
      collections.filter((c) => c.id === viewId),
    );
    return [
      ...collections
        .filter((c) => !widget.includes(c))
        .map((c) => ({
          ...c,
          id: collectionActivityId(c.id),
        })),
      ...widget,
    ];
  }, [byHost, collections, viewId]);
  const collection = choices.find((c) => c.id === viewId);
  const offered = useMemo(() => {
    if (!focus.ready || (focus.collectionId && !focus.collection)) return [];
    if (!focus.restricted) return projects;
    const visible = new Set(
      focus.rows.map((r) => r.projectId && projectActivityId(r.hostId, r.projectId)),
    );
    return projects.filter(
      (p) =>
        visible.has(projectActivityId(p.hostId, p.projectId)) ||
        (focus.active !== "urgent" &&
          focus.collection &&
          projectInCollection(p, focus.collection, byHost)),
    );
  }, [
    focus.ready,
    focus.collection,
    focus.collectionId,
    focus.restricted,
    focus.rows,
    focus.active,
    projects,
    byHost,
  ]);
  const project =
    viewId === undefined
      ? undefined
      : offered.find((p) => projectActivityId(p.hostId, p.projectId) === viewId);
  const computers = useMemo(() => {
    const profile = focus.collection;
    return hosts.filter(
      (h) =>
        focus.ready &&
        (!focus.collectionId || profile?.members.some((m) => m.hostId === h.hostId)) &&
        (viewId === undefined ||
          project?.hostId === h.hostId ||
          collection?.members.some((m) => m.hostId === h.hostId)),
    );
  }, [hosts, focus.ready, focus.collectionId, focus.collection, viewId, project, collection]);
  const current = useMemo(
    () =>
      new Set(
        transports
          .filter(
            (t) =>
              currentLists.has(t) &&
              health.some((h) => h.hostId === t.hostId && h.kind === "ready") &&
              computers.some((h) => h.hostId === t.hostId) &&
              [collection, focus.collection].every(
                (scope) =>
                  !scope ||
                  scope.members.some((m) => m.hostId === t.hostId && memberView(m, byHost)),
              ),
          )
          .map((t) => t.hostId),
      ),
    [transports, currentLists, health, computers, collection, focus.collection, byHost],
  );
  const scoped = useMemo(() => {
    if (viewId === undefined) return focus.rows;
    if (project)
      return focus.rows.filter(
        (row) => row.hostId === project.hostId && row.projectId === project.projectId,
      );
    return collectionRows(focus.rows, collection, byHost);
  }, [viewId, focus.rows, project, collection, byHost]);
  const todoProjects = useMemo(
    () =>
      viewId === undefined
        ? []
        : offered.filter(
            (p) =>
              current.has(p.hostId) &&
              (project === p || (collection && projectInCollection(p, collection, byHost))) &&
              (!focus.collection || projectInCollection(p, focus.collection, byHost)),
          ),
    [viewId, offered, current, project, collection, byHost, focus.collection],
  );
  return { rows: scoped, current, collection, choices, computers, project, offered, todoProjects };
}
