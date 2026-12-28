import { THREAD_ROUTE, PROJECT_CREATION } from "@octant/contracts/thread-protocol";
import {
  decodeProjectBootstrap,
  decodeProjectCommand,
  decodeProjectCommandResult,
  type ProjectBootstrap,
  type ProjectCommandResult,
} from "@octant/contracts";
import {
  decodeFolderBrowseRequest,
  decodeFolderBrowseResult,
  decodeFolderSelectionRequest,
  type FolderBrowseResult,
} from "@octant/contracts/folder-browse";

/** One sample folder: its name, whether it is a repository, and what is in it. */
interface SampleFolder {
  readonly name: string;
  readonly git?: true;
  /** The sample Project already on it. */
  readonly holds?: string;
  readonly inside?: ReadonlyArray<SampleFolder>;
}

interface PlacedFolder extends SampleFolder {
  readonly id: string;
  readonly parent: string | undefined;
}

const HOME: ReadonlyArray<SampleFolder> = [
  { name: "Documents", inside: [{ name: "Research" }, { name: "Travel plans" }] },
  { name: "Downloads" },
  {
    name: "Projects",
    inside: [
      { name: "field-notes", git: true, inside: [{ name: "drafts" }, { name: "photos" }] },
      { name: "octant", git: true, holds: "Octant" },
      { name: "octant-mobile", git: true },
      { name: "weather-station" },
    ],
  },
];

function place(): ReadonlyArray<PlacedFolder> {
  const placed: PlacedFolder[] = [];
  const add = (folders: ReadonlyArray<SampleFolder>, parent: string | undefined) => {
    for (const folder of folders) {
      const id = `86000000-0000-4000-8000-${String(placed.length + 1).padStart(12, "0")}`;
      placed.push({ ...folder, id, parent });
      add(folder.inside ?? [], id);
    }
  };
  add(HOME, undefined);
  return placed;
}

/**
 * The sample computer's folders and the Projects added from them, kept while
 * the demo is open: a folder is browsed, searched and chosen as on a paired
 * computer, and a Project added there joins the lists.
 */
export function createMockProjects(now: () => string) {
  const folders = place();
  const receipts = new Map<string, PlacedFolder>();
  /** As the lists name them. */
  const added: Array<{ readonly id: string; readonly type: string }> = [];
  let receipt = 0;

  const browse = (body: string): FolderBrowseResult => {
    const request = decodeFolderBrowseRequest(JSON.parse(body));
    const crumbs: Array<{ readonly label: string; readonly candidateId?: string }> = [];
    let at = folders.find((folder) => folder.id === request.parentCandidateId);
    while (at !== undefined) {
      crumbs.unshift({ label: at.name, candidateId: at.id });
      const { parent } = at;
      at = folders.find((folder) => folder.id === parent);
    }
    const last = crumbs.at(-1);
    const words = request.search?.toLowerCase();
    return decodeFolderBrowseResult({
      candidates: folders
        .filter(
          (folder) =>
            folder.parent === request.parentCandidateId &&
            (words === undefined || folder.name.toLowerCase().includes(words)),
        )
        .map((folder) => ({
          candidateId: folder.id,
          displayName: folder.name,
          isGitRepository: folder.git === true,
          isSelectable: true,
        })),
      breadcrumbs: [
        { label: "Home" },
        ...crumbs.slice(0, -1),
        ...(last === undefined ? [] : [{ label: last.label }]),
      ],
      hasMore: false,
      browsedAt: now(),
    });
  };

  const select = (body: string): Response => {
    const request = decodeFolderSelectionRequest(JSON.parse(body));
    const folder = folders.find((entry) => entry.id === request.candidateId);
    if (folder === undefined) {
      return answer({ category: "not-found", message: "That folder is no longer there." }, 404);
    }
    receipt += 1;
    const receiptId = `${String(receipt).padStart(42, "R")}A`;
    receipts.set(receiptId, folder);
    return answer({ receiptId, displayName: folder.name, selectedAt: now() });
  };

  const add = (body: string, existing: ProjectBootstrap): ProjectCommandResult | undefined => {
    const command = decodeProjectCommand(JSON.parse(body));
    const at = now();
    const common = {
      id: command.projectId,
      lifecycle: "active",
      pinned: false,
      rank: `${String(added.length + 2)}/1`,
      version: 1,
      createdAt: at,
      updatedAt: at,
    };
    if (command.kind === PROJECT_CREATION.createMemory) {
      const project = { ...common, type: THREAD_ROUTE.text, name: command.name };
      added.push(project);
      return decodeProjectCommandResult({ kind: PROJECT_CREATION.memoryCreated, project });
    }
    if (
      command.kind !== PROJECT_CREATION.createFolder &&
      command.kind !== PROJECT_CREATION.createCheckout
    ) {
      return undefined;
    }
    const folder = receipts.get(command.receiptId);
    receipts.delete(command.receiptId);
    if (folder === undefined) return undefined;
    const root = `/Users/alex/${folder.name}`;
    const listed = withAdded(existing).active;
    const held = listed.find(
      (project) =>
        project.type === THREAD_ROUTE.checkout &&
        (project.name === folder.holds || project.binding.canonicalRoot === root),
    );
    if (
      command.kind === PROJECT_CREATION.createCheckout &&
      held !== undefined &&
      held.type === THREAD_ROUTE.checkout
    ) {
      return decodeProjectCommandResult({
        kind: PROJECT_CREATION.checkoutAlreadyAdded,
        project: asAnswered(held),
      });
    }
    const type =
      command.kind === PROJECT_CREATION.createFolder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
    const project = {
      ...common,
      type,
      name: command.name,
      binding: { canonicalRoot: root },
      bindingRevisionId: command.projectId,
      ...(type === THREAD_ROUTE.checkout ? { codeAccessPersistence: "current-session" } : {}),
    };
    added.push(project);
    return decodeProjectCommandResult({
      kind:
        type === THREAD_ROUTE.folder
          ? PROJECT_CREATION.folderCreated
          : PROJECT_CREATION.checkoutCreated,
      project: asAnswered(project),
    });
  };

  /** The sample Projects with those added since. */
  const withAdded = (bootstrap: ProjectBootstrap): ProjectBootstrap =>
    decodeProjectBootstrap({
      ...bootstrap,
      active: [...bootstrap.active, ...added],
      availability: [
        ...bootstrap.availability,
        ...added
          .filter((project) => project.type !== THREAD_ROUTE.text)
          .map((project) => ({ projectId: project.id, status: "available", observedAt: now() })),
      ],
    });

  return {
    withAdded,
    /** The answer to a folder or Project request, or nothing for any other. */
    answer: (
      request: { readonly method: string; readonly path: string; readonly body?: unknown },
      existing: () => ProjectBootstrap,
    ): Response | undefined => {
      if (request.method !== "POST") return undefined;
      const body = String(request.body);
      if (request.path === "/api/folders/browse") return answer(browse(body));
      if (request.path === "/api/folders/select") return select(body);
      if (request.path !== "/api/projects/commands") return undefined;
      const result = add(body, existing());
      return result === undefined
        ? answer({ category: "invalid", message: "Choose the folder again." }, 400)
        : answer(result);
    },
  };
}

/** A folder's Project as a command answers it: with its binding's history, not only the last revision. */
function asAnswered(project: {
  readonly binding: { readonly canonicalRoot: string };
  readonly bindingRevisionId: string;
  readonly createdAt: string;
  readonly connectedRepository?: unknown;
}) {
  // The list adds its linked repository; the answer to a command has none.
  const { bindingRevisionId, connectedRepository: _repository, ...rest } = project;
  return {
    ...rest,
    bindingHistory: [
      {
        revisionId: bindingRevisionId,
        revision: 1,
        currentBinding: project.binding,
        actor: { kind: "system", actorId: bindingRevisionId },
        changedAt: project.createdAt,
      },
    ],
  };
}

function answer(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}
