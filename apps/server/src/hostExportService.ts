import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE } from "./persistence/threadIdentity";
import {
  HOST_EXPORT_FORMAT,
  decodeHostExportUsageRow,
  type HostExportCanvas,
  type HostExportPage,
  type HostExportUsageRow,
} from "@octant/contracts/host-export";
import { decodeUtcTimestamp, type UtcTimestamp } from "@octant/contracts/events";
import type { HostId } from "@octant/contracts/host";
import {
  HARNESS_INSTRUCTIONS_MAX_CHARACTERS,
  ORCHESTRATION_INSTRUCTIONS_MAX_CHARACTERS,
  PERSON_INSTRUCTIONS_MAX_CHARACTERS,
  PROJECT_INSTRUCTIONS_MAX_CHARACTERS,
} from "@octant/contracts/octant-instructions";
import {
  PERSON_MEMORY_ENTRY_MAX_CHARACTERS,
  PERSON_MEMORY_TITLE_MAX_CHARACTERS,
  type PersonMemoryEntry,
  type PersonMemorySharedEntry,
  type PersonMemorySyncView,
} from "@octant/contracts/person-memory";
import type {
  HostExportInstructions,
  HostExportProjectInstructions,
} from "@octant/contracts/host-export";
import type { ProjectMemoryView } from "@octant/contracts/projects";
import {
  MAX_REVIEW_FLOW_NAME_LENGTH,
  MAX_REVIEW_FLOW_NOTE_LENGTH,
  MAX_REVIEW_FLOW_WHEN_LENGTH,
  type ReviewFlowsDocument,
} from "@octant/contracts/review-flows";
import type { ThreadExportBundle, ThreadExportOutcome } from "@octant/contracts/thread-export";
import type {
  ThreadPurgeTombstone,
  ThreadRetentionWindowEntry,
} from "@octant/contracts/thread-retention";
import type { WindowId } from "@octant/contracts";
import {
  authorizeHostExport,
  hostExportOmissions,
  hostExportPageLimit,
  HOST_EXPORT_PAGE_SIZE,
  pageHostExportSlice,
  projectHostExportCanvas,
  projectHostExportProject,
  projectHostExportSettings,
  threadExportContainsForbiddenKey,
  type HostExportPrincipal,
  type HostExportProjectSource,
  type HostExportSettingsSource,
} from "@octant/domain";
import type { UsageProjectScope } from "./usageProjectScope";
import { queryUsageRecords } from "./persistence/usageProjection";
import {
  readThreadPurgeTombstonePage,
  readThreadRetentionWindowPage,
} from "./persistence/threadRetentionProjection";
import { toSafeExportRow } from "./persistence/usageExport";
import type { SqliteConnection } from "./persistence/sqlitePort";
import { redactHostSecrets, redactHostSecretsInValue } from "./process/secretRedaction";
import type { ThreadExportService } from "./threadExportService";

const MODES = THREAD_ROUTES;

/**
 * The review flows with the person's own words (names, "when" lines and
 * notes) redacted as the instruction texts are, each kept to its field's size
 * so the page still reads as the record does.
 */
function redactReviewFlows(document: ReviewFlowsDocument): ReviewFlowsDocument {
  const name = (text: string) =>
    redactHostSecrets(text).slice(0, MAX_REVIEW_FLOW_NAME_LENGTH).trim();
  const when = (text: string) => redactHostSecrets(text).slice(0, MAX_REVIEW_FLOW_WHEN_LENGTH);
  const note = (text: string) => redactHostSecrets(text).slice(0, MAX_REVIEW_FLOW_NOTE_LENGTH);
  return {
    ...document,
    flows: document.flows.map((flow) => ({
      ...flow,
      name: name(flow.name),
      when: when(flow.when),
      steps: flow.steps.map((step) =>
        step.map((stage) =>
          stage.kind === "build"
            ? stage
            : {
                ...stage,
                name: name(stage.name),
                ...(stage.note === undefined ? {} : { note: note(stage.note) }),
              },
        ),
      ),
    })),
    otherChecks: document.otherChecks.map((check) => ({
      ...check,
      name: name(check.name),
      when: when(check.when),
    })),
  };
}
type HostExportMode = (typeof MODES)[number];

export interface HostExportCursorPage<T> {
  readonly items: ReadonlyArray<T>;
  readonly nextCursor: string | undefined;
}

export interface HostExportUsagePage {
  readonly rows: ReadonlyArray<HostExportUsageRow>;
  readonly nextAfterSequence: number | undefined;
}

export interface HostExportServiceOptions {
  readonly hostId: HostId;
  readonly clock: () => string;
  /** Test seam. Production uses the policy page size. */
  readonly pageSize?: number;
  readonly observeResident?: (section: string, count: number) => void;
  readonly threads: {
    readonly listIds: (input: {
      readonly mode: HostExportMode;
      readonly cursor: string | undefined;
      readonly limit: number;
    }) => HostExportCursorPage<string> | Promise<HostExportCursorPage<string>>;
    readonly exportThread: (
      windowId: WindowId,
      mode: HostExportMode,
      threadId: string,
    ) => Promise<ThreadExportOutcome>;
  };
  readonly projects: {
    readonly list: (input: {
      readonly cursor: string | undefined;
      readonly limit: number;
    }) =>
      | HostExportCursorPage<HostExportProjectSource>
      | Promise<HostExportCursorPage<HostExportProjectSource>>;
  };
  readonly projectMemory: {
    readonly read: (projectId: string) => ProjectMemoryView | Promise<ProjectMemoryView>;
  };
  readonly personMemory: {
    readonly entries: () => ReadonlyArray<PersonMemoryEntry>;
    readonly sync?: () => PersonMemorySyncView | undefined;
  };
  /** The instructions the person wrote for Octant. Absent sends no instructions page. */
  readonly instructions?: () => HostExportInstructions;
  /** Each Project's instructions that are not empty, sent in bounded pages. */
  readonly projectInstructions?: () => ReadonlyArray<HostExportProjectInstructions>;
  /** The review flows record. Absent sends no review flows page. */
  readonly reviewFlows?: () => ReviewFlowsDocument;
  readonly canvases: {
    readonly list: (input: {
      readonly cursor: string | undefined;
      readonly limit: number;
    }) => HostExportCursorPage<unknown> | Promise<HostExportCursorPage<unknown>>;
  };
  readonly readSettings: () => HostExportSettingsSource | Promise<HostExportSettingsSource>;
  readonly usage: {
    readonly list: (input: {
      readonly scope: "projects" | "unfiled";
      readonly afterSequence: number;
      readonly limit: number;
    }) => HostExportUsagePage | Promise<HostExportUsagePage>;
  };
  readonly retention: {
    readonly windows: (input: {
      readonly cursor: string | undefined;
      readonly limit: number;
    }) =>
      | HostExportCursorPage<ThreadRetentionWindowEntry>
      | Promise<HostExportCursorPage<ThreadRetentionWindowEntry>>;
    readonly tombstones: (input: {
      readonly cursor: string | undefined;
      readonly limit: number;
    }) =>
      | HostExportCursorPage<ThreadPurgeTombstone>
      | Promise<HostExportCursorPage<ThreadPurgeTombstone>>;
  };
}

/**
 * One local-owner cut of what this host holds.
 *
 * Thread bundles come from the existing thread export. Every large store is
 * read and emitted a page at a time; a prior page is not retained. The
 * forbidden-key walk runs on each page before it is yielded, and again on
 * the assembled bundle.
 */
export class HostExportService {
  readonly #hostId: HostId;
  readonly #clock: () => string;
  readonly #pageSize: number;
  readonly #observeResident: ((section: string, count: number) => void) | undefined;
  readonly #options: HostExportServiceOptions;

  constructor(options: HostExportServiceOptions) {
    this.#hostId = options.hostId;
    this.#clock = options.clock;
    this.#pageSize = hostExportPageLimit(options.pageSize ?? HOST_EXPORT_PAGE_SIZE);
    this.#observeResident = options.observeResident;
    this.#options = options;
  }

  async *exportPages(input: {
    readonly principal: HostExportPrincipal;
    readonly windowId: WindowId;
  }): AsyncGenerator<HostExportPage> {
    if (authorizeHostExport(input.principal).kind === "deny") {
      yield { kind: "refused", reason: "local-owner-only" };
      return;
    }

    const limit = this.#pageSize;
    let generatedAt: UtcTimestamp;
    try {
      generatedAt = decodeUtcTimestamp(this.#clock());
    } catch {
      yield { kind: "refused", reason: "unrepresentable" };
      return;
    }

    const projected = await this.#countThreads(limit);
    const header: HostExportPage = {
      kind: "header",
      octant: {
        format: HOST_EXPORT_FORMAT,
        hostId: this.#hostId,
        generatedAt,
        threadCount: projected,
      },
    };
    if (threadExportContainsForbiddenKey(header)) {
      yield { kind: "refused", reason: "unrepresentable" };
      return;
    }
    yield header;

    const exported = yield* this.#threadPages(input.windowId, limit);
    if (exported === undefined) return;
    let unrepresentable = 0;
    const projectDropped = yield* this.#projectPages(limit);
    if (projectDropped === undefined) return;
    unrepresentable += projectDropped;
    const memoryDropped = yield* this.#personMemoryPages(limit);
    if (memoryDropped === undefined) return;
    unrepresentable += memoryDropped;
    const instructions = this.#options.instructions?.();
    if (instructions !== undefined) {
      const redactedInstructions: HostExportInstructions = {
        yours: redactHostSecrets(instructions.yours).slice(0, PERSON_INSTRUCTIONS_MAX_CHARACTERS),
        ...(instructions.orchestration === undefined
          ? {}
          : {
              orchestration: redactHostSecrets(instructions.orchestration).slice(
                0,
                ORCHESTRATION_INSTRUCTIONS_MAX_CHARACTERS,
              ),
            }),
        // A window from before this text refuses a page that names it rather than
        // save an export without it, so a host that has none doesn't name it.
        ...(instructions.harness === undefined || instructions.harness === ""
          ? {}
          : {
              harness: redactHostSecrets(instructions.harness).slice(
                0,
                HARNESS_INSTRUCTIONS_MAX_CHARACTERS,
              ),
            }),
      };
      if (!(yield* this.#emit({ kind: "instructions", instructions: redactedInstructions }))) {
        return;
      }
    }
    if (!(yield* this.#projectInstructionsPages(limit))) return;
    const reviewFlows = this.#options.reviewFlows?.();
    if (
      reviewFlows !== undefined &&
      !(yield* this.#emit({ kind: "review-flows", reviewFlows: redactReviewFlows(reviewFlows) }))
    ) {
      return;
    }
    const canvasDropped = yield* this.#canvasPages(limit);
    if (canvasDropped === undefined) return;
    unrepresentable += canvasDropped;
    const settings = projectHostExportSettings(await this.#options.readSettings());
    if (!(yield* this.#emit({ kind: "settings", settings }))) return;
    const usageDropped = yield* this.#usagePages(limit);
    if (usageDropped === undefined) return;
    unrepresentable += usageDropped;
    if (!(yield* this.#retentionPages(limit))) return;
    const omissions = hostExportOmissions(unrepresentable);
    if (!(yield* this.#emit({ kind: "omissions", omissions }))) return;
    if (exported !== projected) {
      yield { kind: "refused", reason: "unrepresentable" };
      return;
    }
    yield { kind: "complete", threadCount: exported };
  }

  async #countThreads(limit: number): Promise<number> {
    let count = 0;
    for (const mode of MODES) {
      let cursor: string | undefined;
      for (;;) {
        const page = await this.#options.threads.listIds({ mode, cursor, limit });
        count += Math.min(page.items.length, limit);
        if (page.nextCursor === undefined || page.nextCursor === cursor) break;
        cursor = page.nextCursor;
      }
    }
    return count;
  }

  async *#threadPages(
    windowId: WindowId,
    limit: number,
  ): AsyncGenerator<HostExportPage, number | undefined> {
    let exported = 0;
    for (const mode of MODES) {
      let cursor: string | undefined;
      for (;;) {
        const page = await this.#options.threads.listIds({ mode, cursor, limit });
        const ids = page.items.slice(0, limit);
        if (ids.length === 0) break;
        const threads: ThreadExportBundle[] = [];
        for (const threadId of ids) {
          const outcome = await this.#options.threads.exportThread(windowId, mode, threadId);
          if (outcome.kind !== "exported" || threadExportContainsForbiddenKey(outcome.bundle)) {
            yield { kind: "refused", reason: "unrepresentable" };
            return undefined;
          }
          threads.push(outcome.bundle);
        }
        if (!(yield* this.#emit({ kind: "threads", threads }))) return undefined;
        exported += threads.length;
        if (page.nextCursor === undefined || page.nextCursor === cursor) break;
        cursor = page.nextCursor;
      }
    }
    return exported;
  }

  async *#projectPages(limit: number): AsyncGenerator<HostExportPage, number | undefined> {
    let cursor: string | undefined;
    let dropped = 0;
    for (;;) {
      const page = await this.#options.projects.list({ cursor, limit });
      const sources = page.items.slice(0, limit);
      if (sources.length === 0) break;
      const projects = sources.map((source) =>
        projectHostExportProject({
          ...source,
          name: redactBoundedTrimmed(source.name, 256),
        }),
      );
      if (!(yield* this.#emit({ kind: "projects", projects }))) return undefined;
      const memory = [];
      for (const project of projects) {
        const view = await this.#options.projectMemory.read(String(project.projectId));
        if (threadExportContainsForbiddenKey(view)) {
          dropped += 1;
          continue;
        }
        memory.push(redactProjectMemory(view));
      }
      if (
        memory.length > 0 &&
        !(yield* this.#emit({ kind: "project-memory", projectMemory: memory }))
      ) {
        return undefined;
      }
      if (page.nextCursor === undefined || page.nextCursor === cursor) break;
      cursor = page.nextCursor;
    }
    return dropped;
  }

  async *#personMemoryPages(limit: number): AsyncGenerator<HostExportPage, number | undefined> {
    const sync = this.#options.personMemory.sync?.();
    const entries =
      sync !== undefined && sync.role !== "off"
        ? sync.entries
        : this.#options.personMemory.entries();
    if (sync !== undefined && (sync.role !== "off" || sync.pendingErasure)) {
      const unconfirmedComputers = [
        ...new Set(
          [
            ...sync.unconfirmedComputers,
            ...sync.pendingComputers,
            ...(sync.pending ? sync.enrolledComputers.map(({ name }) => name) : []),
          ].map((computer) => redactHostSecrets(computer)),
        ),
      ];
      if (
        !(yield* this.#emit({
          kind: "person-memory",
          entries: [],
          sync: {
            revision: sync.revision,
            complete: !sync.pending && !sync.pendingErasure && unconfirmedComputers.length === 0,
            unconfirmedComputers,
          },
        }))
      )
        return undefined;
    }
    let dropped = 0;
    for (let start = 0; start < entries.length; start += limit) {
      const kept = [];
      for (const entry of entries.slice(start, start + limit)) {
        if (threadExportContainsForbiddenKey(entry)) {
          dropped += 1;
          continue;
        }
        kept.push(redactPersonMemoryEntry(entry));
      }
      if (kept.length > 0 && !(yield* this.#emit({ kind: "person-memory", entries: kept }))) {
        return undefined;
      }
    }
    return dropped;
  }

  async *#projectInstructionsPages(limit: number): AsyncGenerator<HostExportPage, boolean> {
    const entries = this.#options.projectInstructions?.() ?? [];
    for (let start = 0; start < entries.length; start += limit) {
      const projectInstructions = entries.slice(start, start + limit).map((entry) => ({
        ...entry,
        instructions: redactHostSecrets(entry.instructions).slice(
          0,
          PROJECT_INSTRUCTIONS_MAX_CHARACTERS,
        ),
      }));
      if (!(yield* this.#emit({ kind: "project-instructions", projectInstructions }))) {
        return false;
      }
    }
    return true;
  }

  async *#canvasPages(limit: number): AsyncGenerator<HostExportPage, number | undefined> {
    let cursor: string | undefined;
    let dropped = 0;
    for (;;) {
      const page = await this.#options.canvases.list({ cursor, limit });
      const sources = page.items.slice(0, limit);
      if (sources.length === 0) break;
      const canvases = [];
      for (const source of sources) {
        const canvas = projectHostExportCanvas(source);
        if (canvas === undefined) {
          dropped += 1;
          continue;
        }
        const redactedCanvas = redactExportCanvas(canvas);
        if (redactedCanvas === undefined) {
          dropped += 1;
          continue;
        }
        canvases.push(redactedCanvas);
      }
      if (canvases.length > 0 && !(yield* this.#emit({ kind: "canvases", canvases })))
        return undefined;
      if (page.nextCursor === undefined || page.nextCursor === cursor) break;
      cursor = page.nextCursor;
    }
    return dropped;
  }

  async *#usagePages(limit: number): AsyncGenerator<HostExportPage, number | undefined> {
    let dropped = 0;
    for (const scope of ["projects", "unfiled"] as const) {
      let afterSequence = 0;
      for (;;) {
        const page = await this.#options.usage.list({ scope, afterSequence, limit });
        const rows = [];
        for (const row of page.rows.slice(0, limit)) {
          if (threadExportContainsForbiddenKey(row)) {
            dropped += 1;
            continue;
          }
          rows.push(row);
        }
        if (rows.length > 0 && !(yield* this.#emit({ kind: "usage", usage: rows })))
          return undefined;
        if (page.nextAfterSequence === undefined || page.nextAfterSequence === afterSequence) break;
        afterSequence = page.nextAfterSequence;
      }
    }
    return dropped;
  }

  async *#retentionPages(limit: number): AsyncGenerator<HostExportPage, boolean> {
    let cursor: string | undefined;
    for (;;) {
      const page = await this.#options.retention.windows({ cursor, limit });
      const windows = page.items.slice(0, limit);
      if (windows.length > 0 && !(yield* this.#emit({ kind: "retention-windows", windows })))
        return false;
      if (windows.length === 0 || page.nextCursor === undefined || page.nextCursor === cursor)
        break;
      cursor = page.nextCursor;
    }
    cursor = undefined;
    for (;;) {
      const page = await this.#options.retention.tombstones({ cursor, limit });
      const tombstones = page.items.slice(0, limit);
      if (
        tombstones.length > 0 &&
        !(yield* this.#emit({ kind: "retention-tombstones", tombstones }))
      ) {
        return false;
      }
      if (tombstones.length === 0 || page.nextCursor === undefined || page.nextCursor === cursor)
        break;
      cursor = page.nextCursor;
    }
    return true;
  }

  /**
   * Yield one page only when the forbidden-key walk accepts it. The page
   * array is the resident set; the caller does not keep it.
   */
  *#emit(page: HostExportPage): Generator<HostExportPage, boolean> {
    const count =
      page.kind === "threads"
        ? page.threads.length
        : page.kind === "projects"
          ? page.projects.length
          : page.kind === "project-memory"
            ? page.projectMemory.length
            : page.kind === "person-memory"
              ? page.entries.length
              : page.kind === "project-instructions"
                ? page.projectInstructions.length
                : page.kind === "canvases"
                  ? page.canvases.length
                  : page.kind === "usage"
                    ? page.usage.length
                    : page.kind === "retention-windows"
                      ? page.windows.length
                      : page.kind === "retention-tombstones"
                        ? page.tombstones.length
                        : 1;
    this.#observeResident?.(page.kind, count);
    if (threadExportContainsForbiddenKey(page)) {
      yield { kind: "refused", reason: "unrepresentable" };
      return false;
    }
    yield page;
    return true;
  }
}

export interface HostExportLiveDependencies {
  readonly hostId: HostId;
  readonly clock: () => string;
  readonly threads: Pick<ThreadExportService, "exportThread"> &
    Partial<Pick<ThreadExportService, "exportThreadForHostExport">>;
  readonly connection: SqliteConnection;
  readonly listProjects: () => ReadonlyArray<HostExportProjectSource>;
  readonly readProjectMemory: (projectId: string) => ProjectMemoryView;
  readonly personMemoryEntries: () => ReadonlyArray<PersonMemoryEntry>;
  readonly personMemorySync?: () => PersonMemorySyncView | undefined;
  readonly instructions: () => HostExportInstructions;
  readonly projectInstructions: () => ReadonlyArray<HostExportProjectInstructions>;
  readonly reviewFlows?: () => ReviewFlowsDocument;
  readonly listCanvases: () => ReadonlyArray<unknown>;
  readonly readSettings: () => HostExportSettingsSource;
  readonly listProjectIds: () => ReadonlyArray<string>;
}

/** Page identities in SQL before opening transcripts. Usage and purge
 * tombstones use the same bound. Canvases are sliced before opening them. */
export function createLiveHostExportService(input: HostExportLiveDependencies): HostExportService {
  const limitOf = (limit: number) => hostExportPageLimit(limit);
  return new HostExportService({
    hostId: input.hostId,
    clock: input.clock,
    threads: {
      listIds: ({ mode, cursor, limit }) =>
        readIdPage(
          input.connection,
          THREAD_STREAM_BY_ROUTE[mode],
          offsetOf(cursor),
          limitOf(limit),
        ),
      exportThread: (windowId, mode, threadId) =>
        typeof input.threads.exportThreadForHostExport === "function"
          ? input.threads.exportThreadForHostExport(windowId, "local-window", { mode, threadId })
          : input.threads.exportThread(windowId, "local-window", { mode, threadId }),
    },
    projects: {
      list: ({ cursor, limit }) =>
        pageHostExportSlice(input.listProjects(), cursor, limitOf(limit)),
    },
    projectMemory: { read: (projectId) => input.readProjectMemory(projectId) },
    personMemory: {
      entries: input.personMemoryEntries,
      ...(input.personMemorySync === undefined ? {} : { sync: input.personMemorySync }),
    },
    instructions: () => input.instructions(),
    projectInstructions: () => input.projectInstructions(),
    ...(input.reviewFlows === undefined ? {} : { reviewFlows: input.reviewFlows }),
    canvases: {
      list: ({ cursor, limit }) =>
        pageHostExportSlice(input.listCanvases(), cursor, limitOf(limit)),
    },
    readSettings: () => input.readSettings(),
    usage: {
      list: ({ scope, afterSequence, limit }) => {
        const projectScope: UsageProjectScope =
          scope === "unfiled"
            ? { kind: "unfiled" }
            : { kind: "projects", projectIds: input.listProjectIds() };
        const result = queryUsageRecords(
          input.connection,
          {},
          limitOf(limit),
          afterSequence,
          projectScope,
        );
        const rows: HostExportUsageRow[] = [];
        for (const record of result.records) {
          try {
            rows.push(decodeHostExportUsageRow(toSafeExportRow(record)));
          } catch {
            // A row that cannot be the safe export shape is omitted by the caller scan.
          }
        }
        return {
          rows,
          nextAfterSequence: result.hasMore ? result.nextAfterSequence : undefined,
        };
      },
    },
    retention: {
      windows: ({ cursor, limit }) => {
        const bounded = limitOf(limit);
        const page = readThreadRetentionWindowPage(input.connection, offsetOf(cursor), bounded);
        return {
          items: page.windows,
          nextCursor: page.hasMore ? String(offsetOf(cursor) + page.windows.length) : undefined,
        };
      },
      tombstones: ({ cursor, limit }) => {
        const bounded = limitOf(limit);
        const page = readThreadPurgeTombstonePage(input.connection, offsetOf(cursor), bounded);
        return {
          items: page.tombstones,
          nextCursor: page.hasMore ? String(offsetOf(cursor) + page.tombstones.length) : undefined,
        };
      },
    },
  });
}

function offsetOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
}

function readIdPage(
  connection: SqliteConnection,
  aggregateType: string,
  offset: number,
  limit: number,
): HostExportCursorPage<string> {
  const rows = connection
    .prepare(`
    SELECT thread_id FROM thread_projection
    WHERE stream = ? AND lifecycle NOT IN ('deleted', 'deleting')
    ORDER BY updated_at DESC, thread_id ASC
    LIMIT ? OFFSET ?
  `)
    .all(aggregateType, limit + 1, offset);
  const ids: string[] = [];
  for (const row of rows) {
    if (isThreadIdRow(row)) ids.push(row.thread_id);
  }
  const hasMore = ids.length > limit;
  const items = hasMore ? ids.slice(0, limit) : ids;
  return { items, nextCursor: hasMore ? String(offset + items.length) : undefined };
}

function isThreadIdRow(value: unknown): value is { readonly thread_id: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "thread_id" in value &&
    typeof value.thread_id === "string"
  );
}

function redactProjectMemory(view: ProjectMemoryView): ProjectMemoryView {
  return {
    projectId: view.projectId,
    active: view.active.map((entry) => ({
      ...entry,
      content: redactHostSecrets(entry.content),
    })),
    history: view.history.map((entry) =>
      entry.status === "retracted"
        ? {
            ...entry,
            content: redactHostSecrets(entry.content),
            retractionReason: redactHostSecrets(entry.retractionReason),
          }
        : {
            ...entry,
            content: redactHostSecrets(entry.content),
          },
    ),
  };
}

function redactBoundedTrimmed(text: string, maxCharacters: number): string {
  const redacted = redactHostSecrets(text).trim();
  const bounded = (
    redacted.length <= maxCharacters ? redacted : redacted.slice(0, maxCharacters)
  ).trim();
  if (bounded.length > 0) return bounded;
  if (maxCharacters >= "[redacted secret]".length) return "[redacted secret]";
  return "[redacted]".slice(0, maxCharacters);
}

function redactPersonMemoryEntry(
  entry: PersonMemoryEntry | PersonMemorySharedEntry,
): PersonMemoryEntry | PersonMemorySharedEntry {
  const content = redactBoundedTrimmed(entry.content, PERSON_MEMORY_ENTRY_MAX_CHARACTERS);
  if ("sources" in entry) {
    return {
      ...entry,
      content,
      sources: entry.sources.map((source) => ({
        ...source,
        title: redactBoundedTrimmed(source.title, PERSON_MEMORY_TITLE_MAX_CHARACTERS),
      })),
    };
  }
  return {
    ...entry,
    content,
    computers: entry.computers.map((computer) => redactHostSecrets(computer)),
  };
}

function redactExportCanvas(canvas: HostExportCanvas): HostExportCanvas | undefined {
  const redactedDefinition = redactHostSecretsInValue(canvas.definition);
  const redactedTitle = redactBoundedTrimmed(canvas.title, 256);
  if (redactedDefinition === canvas.definition && redactedTitle === canvas.title) {
    return canvas;
  }
  const restored = {
    canvasId: canvas.canvasId,
    projectId: canvas.projectId,
    mode: canvas.mode,
    title: redactedTitle,
    updatedAt: canvas.updatedAt,
    definition: {
      ...redactedDefinition,
      schemaVersion: canvas.definition.schemaVersion,
      title: redactBoundedTrimmed(canvas.definition.title, 256),
      provenance: canvas.definition.provenance,
      blocks: redactedDefinition.blocks.map((block, index) => {
        const original = canvas.definition.blocks[index];
        return original === undefined
          ? block
          : {
              ...block,
              blockId: original.blockId,
              schemaVersion: original.schemaVersion,
              kind: original.kind,
            };
      }),
    },
  };
  return projectHostExportCanvas(restored);
}
