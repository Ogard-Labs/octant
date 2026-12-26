import type { MobileInboxRow } from "@octant/client-runtime";
import { collectionRows, memberView, type ThreadCollection } from "../inbox/threadCollections";
import { matchesSavedThread } from "../inbox/threadFilters";
import { activeThreadState } from "../inbox/threadRowState";
import type {
  MobileThreadViews,
  LiveStatusCountsV1,
  LiveStatusRowState,
  ThreadTurnProgress,
} from "@octant/contracts";
import { checkPushLabel } from "@octant/domain/push-label-policy";
import {
  LIVE_STATUS_LIMITS,
  liveStatusIsActive,
  liveStatusProgress,
} from "@octant/domain/push-notification-policy";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import { t, tShared } from "../language/translate";

const MAX_ROWS = 5;
const MAX_TITLE_BYTES = 80;
const MAX_PROJECT_BYTES = 60;
const FALLBACK_COMPUTER_NAME = t("Your computer");
const encoder = new TextEncoder();

const ROW_PRIORITY: Readonly<Record<LiveStatusRowState, number>> = {
  "approval-needed": 0,
  "needs-input": 1,
  failed: 2,
  working: 3,
  done: 4,
};

function clampBytes(value: string, maxBytes: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (encoder.encode(normalized).byteLength <= maxBytes) return normalized;
  const budget = maxBytes - encoder.encode("…").byteLength;
  let kept = "";
  let used = 0;
  for (const ch of normalized) {
    const size = encoder.encode(ch).byteLength;
    if (used + size > budget) break;
    kept += ch;
    used += size;
  }
  return `${kept.trimEnd()}…`;
}

function checkedShortLabel(value: string | undefined, maxBytes: number): string | undefined {
  const checked = checkPushLabel(value, []);
  return checked === undefined ? undefined : clampBytes(checked, maxBytes);
}

/** Maps a mobile inbox row's live state onto the closed live-status row vocabulary. */
export function liveStatusStateForInboxRow(
  row: MobileInboxRow,
  now: Date = new Date(),
): LiveStatusRowState | undefined {
  const state = activeThreadState(row, now);
  if (state === undefined) return undefined;
  if (row.status === "waiting-approval") return "approval-needed";
  if (row.waitingAsk !== undefined)
    return row.waitingAsk.question || row.waitingAsk.decision ? "needs-input" : "approval-needed";
  if (row.live === "needs-input" && row.awaitingKind === "approval") return "approval-needed";
  if (
    state === "asking" ||
    state === "changes-requested" ||
    row.status === "needs-input" ||
    row.status === "follow-up-required"
  )
    return "needs-input";
  if (row.status === "running" || state === "working") return "working";
  // Older live-status rows can name the outcome directly. A limit has no
  // equivalent in the closed live-status vocabulary and stays off the card.
  if (state === "limited") return undefined;
  if (row.status === "failed" || state === "failed") return "failed";
  return state === "finished" ? "done" : undefined;
}

export interface MobileLiveStatusRowPayload {
  readonly turnStartedAt?: string;
  readonly turnProgress?: ThreadTurnProgress;
  readonly threadId: string;
  readonly mode: "chat" | "work" | "code";
  readonly status: LiveStatusRowState;
  readonly title?: string;
  readonly projectName?: string;
  readonly updatedAt: string;
}

export interface MobileLiveStatusPayload {
  readonly v: 1;
  readonly version: 1;
  readonly hostId: string;
  readonly computerName: string;
  readonly event: "update" | "end";
  readonly counts: LiveStatusCountsV1;
  readonly rows: ReadonlyArray<MobileLiveStatusRowPayload>;
  readonly sequence: number;
  readonly occurredAt: string;
  readonly staleAt: string;
  readonly urgency: "high" | "normal";
}

export interface MobileWidgetRowPayload {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode: "chat" | "work" | "code";
  readonly status: LiveStatusRowState;
  readonly title?: string;
  readonly projectName?: string;
  readonly computerName: string;
  readonly updatedAt: string;
}

export interface MobileWidgetHostSnapshotPayload {
  readonly hostId: string;
  readonly computerName: string;
  readonly counts: LiveStatusCountsV1;
  readonly rows: ReadonlyArray<MobileWidgetRowPayload>;
  readonly updatedAt: string;
  readonly staleAt: string;
}

export interface MobileWidgetSnapshotPayload {
  readonly arrangement: MobileThreadArrangement;
  readonly version: 1;
  readonly hosts: ReadonlyArray<MobileWidgetHostSnapshotPayload>;
  readonly collections: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly hosts: ReadonlyArray<MobileWidgetHostSnapshotPayload>;
  }>;
  readonly filters: ReadonlyArray<{
    readonly id: string;
    readonly name?: string;
    readonly host: MobileWidgetHostSnapshotPayload;
  }>;
  readonly updatedAt: string;
  readonly staleAt: string;
}

/**
 * Builds the checked per-computer live-status payload from the phone's own
 * session rows. Respects `"Show thread names"` (off by default -> omits title
 * and projectName) and scrubs every label with `checkPushLabel` so secret-shaped
 * text never enters Live Activity or Android ongoing notification state.
 */
export function buildMobileLiveStatusPayload(input: {
  readonly widgetArrangement?: MobileThreadArrangement;
  readonly hostId: string;
  readonly computerName: string;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  readonly threadTitles: boolean;
  readonly sequence: number;
  readonly nowMs: number;
}): { readonly payload: MobileLiveStatusPayload; readonly hasActiveTurn: boolean } {
  const computerName =
    checkedShortLabel(input.computerName, MAX_TITLE_BYTES) ?? FALLBACK_COMPUTER_NAME;
  const hostRows = input.rows.filter((row) => row.hostId === input.hostId);

  let needsYou = 0;
  let failed = 0;
  let working = 0;
  let done = 0;
  const candidates: Array<{
    readonly row: MobileInboxRow;
    readonly status: LiveStatusRowState;
    readonly project?: string | undefined;
  }> = [];

  const now = new Date(input.nowMs);
  for (const row of hostRows) {
    const status = liveStatusStateForInboxRow(row, now);
    if (status === undefined) continue;
    if (status === "approval-needed" || status === "needs-input") needsYou += 1;
    else if (status === "failed") failed += 1;
    else if (status === "working") working += 1;
    else done += 1;
    // Use only publishable labels for ordering, never a hidden Project name.
    const project =
      input.widgetArrangement === "projects" && input.threadTitles
        ? checkedShortLabel(input.projectName(row), MAX_PROJECT_BYTES)
        : undefined;
    candidates.push({ row, status, project });
  }

  candidates.sort((left, right) => {
    const priority = ROW_PRIORITY[left.status] - ROW_PRIORITY[right.status];
    const order = input.widgetArrangement ?? "status";
    if (
      order === "status" ||
      ROW_PRIORITY[left.status] < ROW_PRIORITY.working ||
      ROW_PRIORITY[right.status] < ROW_PRIORITY.working
    ) {
      if (priority !== 0) return priority;
    } else {
      const byProject = (left.project ?? computerName).localeCompare(right.project ?? computerName);
      if (byProject !== 0) return byProject;
    }
    return right.row.freshness.localeCompare(left.row.freshness);
  });

  const rows: ReadonlyArray<MobileLiveStatusRowPayload> = candidates
    .slice(0, MAX_ROWS)
    .map(({ row, status, project }) => {
      const checkedTitle = input.threadTitles
        ? checkedShortLabel(row.title, MAX_TITLE_BYTES)
        : undefined;
      const checkedProject =
        input.widgetArrangement === "projects"
          ? project
          : input.threadTitles
            ? checkedShortLabel(input.projectName(row), MAX_PROJECT_BYTES)
            : undefined;
      return {
        threadId: row.threadId,
        mode: row.mode,
        status,
        ...liveStatusProgress(row, status, input.nowMs),
        ...(checkedTitle === undefined ? {} : { title: checkedTitle }),
        ...(checkedProject === undefined ? {} : { projectName: checkedProject }),
        updatedAt: row.freshness,
      };
    });

  const occurredAt = now.toISOString();
  const staleAt = new Date(input.nowMs + LIVE_STATUS_LIMITS.staleAfterMs).toISOString();
  const urgent = rows.some(
    (row) =>
      row.status === "approval-needed" || row.status === "needs-input" || row.status === "failed",
  );
  // The computer's own rule, so the phone and the computer start a card for
  // the same work and agree on when it has rested.
  const hasActiveTurn = liveStatusIsActive({ needsYou, failed, working, done });

  return {
    hasActiveTurn,
    payload: {
      v: 1,
      version: 1,
      hostId: input.hostId,
      computerName,
      event: "update",
      counts: { needsYou, failed, working, done },
      rows,
      sequence: input.sequence,
      occurredAt,
      staleAt,
      urgency: urgent ? "high" : "normal",
    },
  };
}

/**
 * Builds the `WidgetSnapshotV1` JSON payload for phone widgets across all paired computers, honoring each computer's own
 * `"Show thread names"` setting (off by default).
 */
export function buildMobileWidgetSnapshot(input: {
  readonly collections?: ReadonlyArray<ThreadCollection> | undefined;
  readonly viewsByHost?: ReadonlyMap<string, MobileThreadViews> | undefined;
  readonly arrangement?: MobileThreadArrangement;
  readonly hosts: ReadonlyArray<{
    readonly hostId: string;
    readonly label: string;
    readonly readAt?: number;
  }>;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  readonly threadTitlesForHost: (hostId: string) => boolean;
  readonly nowMs: number;
}): MobileWidgetSnapshotPayload {
  const updatedAt = new Date(input.nowMs).toISOString();
  const staleAt = new Date(input.nowMs + LIVE_STATUS_LIMITS.staleAfterMs).toISOString();

  function snapshotFor(
    host: (typeof input.hosts)[number],
    rows: ReadonlyArray<MobileInboxRow>,
  ): MobileWidgetHostSnapshotPayload {
    const { payload } = buildMobileLiveStatusPayload({
      hostId: host.hostId,
      widgetArrangement: input.arrangement ?? "status",
      computerName: host.label,
      rows,
      projectName: input.projectName,
      threadTitles: input.threadTitlesForHost(host.hostId),
      sequence: 1,
      nowMs: host.readAt ?? input.nowMs,
    });
    return {
      hostId: host.hostId,
      computerName: payload.computerName,
      counts: payload.counts,
      rows: payload.rows.map((row) => ({
        hostId: host.hostId,
        threadId: row.threadId,
        mode: row.mode,
        status: row.status,
        ...(row.title === undefined ? {} : { title: row.title }),
        ...(row.projectName === undefined ? {} : { projectName: row.projectName }),
        computerName: payload.computerName,
        updatedAt: row.updatedAt,
      })),
      updatedAt: payload.occurredAt,
      staleAt: payload.staleAt,
    };
  }

  const filters = input.hosts.flatMap((host) => {
    const hostId = host.hostId;
    return (input.viewsByHost?.get(hostId)?.filters ?? []).flatMap((view) => {
      if (!view.id) return [];
      const name = input.threadTitlesForHost(hostId)
        ? checkedShortLabel(view.name, MAX_PROJECT_BYTES)
        : undefined;
      const scope = { ...view, hostId };
      const rows = input.rows.filter((row) => matchesSavedThread(row, scope));
      return [
        { id: hostId + ":" + view.id, ...(name ? { name } : {}), host: snapshotFor(host, rows) },
      ];
    });
  });

  return {
    version: 1,
    arrangement: input.arrangement ?? "status",
    hosts: input.hosts.map((host) => snapshotFor(host, input.rows)),
    filters,
    collections: (input.collections ?? []).flatMap((collection) => {
      const views = input.viewsByHost;
      if (
        !views ||
        !collection.members.length ||
        collection.members.some((m) => !memberView(m, views))
      )
        return [];
      const ids = new Set(collection.members.map((m) => m.hostId));
      const members = input.hosts.filter((h) => ids.has(h.hostId));
      if (members.length !== ids.size) return [];
      const name = members.every((h) => input.threadTitlesForHost(h.hostId))
        ? checkedShortLabel(collection.name, MAX_PROJECT_BYTES)
        : undefined;
      const matches = collectionRows(input.rows, collection, views);
      return [
        {
          id: collection.id,
          ...(name ? { name } : {}),
          hosts: members.map((host) => snapshotFor(host, matches)),
        },
      ];
    }),
    updatedAt,
    staleAt,
  };
}
