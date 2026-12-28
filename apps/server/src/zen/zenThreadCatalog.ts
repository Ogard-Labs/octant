import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { hasThreadCheckout, hasThreadFolder, threadRoute } from "@octant/domain/thread-policy";
import type {
  Thread,
  ThreadRoute,
  CodeCheckoutIdentity,
  HostId,
  ProductSurfaceSettings,
  ProjectBootstrap,
  ProjectSummary,
  ZenThreadCatalogEntry,
  ZenThreadCatalogRef,
  WindowId,
} from "@octant/contracts";
import { decodeZenThreadCatalogEntry, decodeZenThreadCatalogRef } from "@octant/contracts";

export interface ZenThreadCatalogDependencies {
  readonly localHostId: HostId;
  readonly localHostDisplayName: string;
  readonly readSettings: () => ProductSurfaceSettings;
  readonly readProjects: (windowId: WindowId) => Promise<ProjectBootstrap>;
  readonly readThreads: (routes: ReadonlyArray<ThreadRoute>) => ReadonlyArray<Thread>;
  readonly readCodeCheckout: (
    checkoutId: CodeCheckoutIdentity["id"],
  ) => CodeCheckoutIdentity | undefined;
}

export class ZenThreadCatalog {
  constructor(readonly dependencies: ZenThreadCatalogDependencies) {}

  async search(windowId: WindowId, query = ""): Promise<ReadonlyArray<ZenThreadCatalogEntry>> {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const settings = this.dependencies.readSettings();
    const projects = await this.dependencies.readProjects(windowId);
    const activeProjects = new Map(projects.active.map((project) => [String(project.id), project]));
    const availableBoundProjects = new Set(
      projects.availability.flatMap((availability) =>
        availability.status === "available" ? [String(availability.projectId)] : [],
      ),
    );

    const entries: ZenThreadCatalogEntry[] = [];
    const routes: ThreadRoute[] = [THREAD_ROUTE.checkout];
    if (settings.textThreadsEnabled) routes.push(THREAD_ROUTE.text);
    if (settings.folderThreadsEnabled) routes.push(THREAD_ROUTE.folder);
    for (const thread of this.dependencies.readThreads(routes)) {
      if (thread.toolsOff || thread.lifecycle === "deleting" || thread.lifecycle === "deleted")
        continue;
      const mode = threadRoute(thread);
      if (!routes.includes(mode)) continue;
      const project =
        thread.projectId === undefined ? undefined : activeProjects.get(thread.projectId);
      if (thread.projectId !== undefined && project?.type !== mode) continue;
      if (hasThreadFolder(thread) && (!project || !availableBoundProjects.has(project.id)))
        continue;
      const entry = { mode, project, thread, projectLabel: project?.name ?? "No Project" };
      if (hasThreadCheckout(thread)) {
        const checkout = this.dependencies.readCodeCheckout(thread.checkoutId);
        // Opening is what checks a folder the host hasn't seen since startup.
        if (
          !checkout ||
          checkout.availability === "unavailable" ||
          checkout.repositoryId !== thread.repositoryId
        )
          continue;
        entries.push(this.entry({ ...entry, worktreeId: checkout.id }));
      } else {
        entries.push(this.entry(entry));
      }
    }

    return entries
      .filter((entry) => matchesQuery(entry, normalizedQuery))
      .sort(
        (left, right) =>
          right.recentActivityAt.localeCompare(left.recentActivityAt) ||
          String(left.catalogRef).localeCompare(String(right.catalogRef)),
      );
  }

  async resolve(
    windowId: WindowId,
    catalogRef: ZenThreadCatalogRef,
  ): Promise<ZenThreadCatalogEntry | undefined> {
    const exact = decodeZenThreadCatalogRef(catalogRef);
    return (await this.search(windowId)).find((entry) => entry.catalogRef === exact);
  }

  private entry(input: {
    readonly mode: ThreadRoute;
    readonly project: ProjectSummary | undefined;
    readonly projectLabel: string;
    readonly thread: Thread;
    readonly worktreeId?: string;
  }): ZenThreadCatalogEntry {
    const sourceContext = {
      hostId: this.dependencies.localHostId,
      mode: input.mode,
      projectId: input.project?.id ?? null,
      threadKind: input.mode,
      threadId: input.thread.id,
      ...(input.worktreeId === undefined ? {} : { worktreeId: input.worktreeId }),
    } as const;
    return decodeZenThreadCatalogEntry({
      catalogRef: `${input.mode}:${input.thread.id}`,
      hostId: this.dependencies.localHostId,
      hostLabel: this.dependencies.localHostDisplayName,
      mode: input.mode,
      projectId: input.project?.id ?? null,
      projectLabel: input.projectLabel,
      threadId: input.thread.id,
      title: input.thread.title,
      status: input.thread.lifecycle,
      recentActivityAt: input.thread.updatedAt,
      providerInstanceId: input.thread.providerInstanceId,
      modelId: input.thread.modelId,
      sourceContext,
    });
  }
}

function matchesQuery(entry: ZenThreadCatalogEntry, query: string): boolean {
  if (query.length === 0) return true;
  return [entry.title, entry.mode, entry.projectLabel, entry.status, entry.recentActivityAt].some(
    (value) => value.toLocaleLowerCase().includes(query),
  );
}
