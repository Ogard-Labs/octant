import type {
  ForgeActivity,
  ForgeActivityAuthorRole,
  ForgeThread,
  ForgeUnavailable,
} from "@octant/plugin-host/ports/forge";

type Row = Readonly<Record<string, unknown>>;
function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Authentication and backoff apply to the whole pass, even on a secondary read. */
export function stopsObservation(failure: ForgeUnavailable): boolean {
  return (
    failure.reason === "signed-out" ||
    failure.reason === "rate-limited" ||
    failure.reason === "timeout"
  );
}

function roleOf(author: Row, member: unknown): ForgeActivityAuthorRole {
  if (
    !isRow(member) ||
    member.id !== author.id ||
    member.username !== author.username ||
    typeof member.username !== "string" ||
    !member.username.trim() ||
    member.state !== "active" ||
    (member.membership_state !== undefined && member.membership_state !== "active") ||
    (member.expires_at != null &&
      !(typeof member.expires_at === "string" && Date.parse(member.expires_at) > Date.now()))
  ) {
    return "outside";
  }
  // An ordinary bot flag covers other account types too. Only a verified
  // project or group bot qualifies independently of its access level.
  if (member.user_type === "project_bot" || member.user_type === "group_bot") return "bot";
  return member.access_level === 30 || member.access_level === 40 || member.access_level === 50
    ? "member"
    : "outside";
}

const MAX_AUTHORS = 20;
const REMOVAL = "removed this merge request from the merge train";
const ABORT = "aborted automatic add to merge train because ";

function privateNote(note: Row) {
  return note.internal === true || note.confidential === true;
}

/** GitLab does not always send the noteable IID, even for a discussion. */
function belongsTo(note: Row, mr: Row) {
  return (
    (note.project_id === undefined || note.project_id === mr.target_project_id) &&
    (note.noteable_id === undefined || note.noteable_id === mr.id) &&
    (note.noteable_iid == null || note.noteable_iid === mr.iid) &&
    (note.noteable_type === undefined || note.noteable_type === "MergeRequest")
  );
}

type Feedback = {
  readonly status: "read";
  readonly notesComplete: boolean;
  readonly discussionsComplete: boolean;
  readonly comments: ForgeActivity["comments"];
  readonly queueEnqueues: NonNullable<ForgeActivity["queueEnqueues"]>;
  readonly queueRemovals: ForgeActivity["queueRemovals"];
  readonly unresolvedThreads: ReadonlyArray<
    ForgeThread & { readonly authorRole: ForgeActivityAuthorRole }
  >;
};

/** A plain comment is a discussion too, but it has no resolution gate. */
export async function readFeedback(
  mr: Row,
  notes: ReadonlyArray<unknown>,
  discussions: ReadonlyArray<Row>,
  threadOf: (discussion: Row) => ForgeThread | undefined,
  readMember: (
    id: number,
  ) => Promise<{ readonly status: "ok"; readonly body: unknown } | ForgeUnavailable>,
): Promise<Feedback | ForgeUnavailable> {
  const members = new Map<number, unknown>();
  const role = async (author: unknown): Promise<ForgeActivityAuthorRole | ForgeUnavailable> => {
    if (!isRow(author) || !positiveId(author.id)) return "outside";
    if (!members.has(author.id)) {
      if (members.size >= MAX_AUTHORS) return "outside";
      const answer = await readMember(author.id);
      if (answer.status === "unavailable" && stopsObservation(answer)) return answer;
      members.set(author.id, answer.status === "ok" ? answer.body : undefined);
    }
    return roleOf(author, members.get(author.id));
  };

  const threadIds = new Map<number, string>();
  const unresolved: Array<{ thread: ForgeThread; author: unknown }> = [];
  let discussionsComplete = true;
  for (const discussion of discussions) {
    const entries = discussion.notes;
    if (
      typeof discussion.id !== "string" ||
      !discussion.id ||
      !Array.isArray(entries) ||
      !entries.every(isRow) ||
      entries.length === 0
    ) {
      discussionsComplete = false;
      continue;
    }
    const [first] = entries;
    if (!first || first.system === true || discussion.individual_note === true) continue;
    if (
      entries.some(
        (note) =>
          !belongsTo(note, mr) ||
          (note.system !== true &&
            (note.system !== false ||
              typeof note.resolvable !== "boolean" ||
              (note.resolvable && typeof note.resolved !== "boolean"))),
      )
    ) {
      discussionsComplete = false;
      continue;
    }
    if (!entries.some((note) => note.resolvable === true)) continue;
    for (const note of entries) {
      if (positiveId(note.id)) threadIds.set(note.id, discussion.id);
    }
    const thread = threadOf(discussion);
    if (thread === undefined || (!thread.resolved && privateNote(first))) {
      discussionsComplete = false;
    } else if (!thread.resolved) {
      unresolved.push({ thread, author: first.author });
    }
  }

  const comments: Array<ForgeActivity["comments"][number]> = [];
  const queueEnqueues: Array<{ id: string; at: string }> = [];
  const queueRemovals: Array<ForgeActivity["queueRemovals"][number]> = [];
  let notesComplete = true;
  for (const note of notes) {
    if (isRow(note) && privateNote(note)) continue;
    if (
      !isRow(note) ||
      !belongsTo(note, mr) ||
      !positiveId(note.id) ||
      typeof note.created_at !== "string" ||
      !Number.isFinite(Date.parse(note.created_at)) ||
      typeof note.system !== "boolean" ||
      typeof note.body !== "string"
    ) {
      notesComplete = false;
      continue;
    }
    const event = { id: String(note.id), at: note.created_at };
    const body = note.body;
    if (note.system) {
      if (body === REMOVAL) queueRemovals.push(event);
      else if (body.startsWith(REMOVAL + " because ") || body.startsWith(ABORT)) {
        queueRemovals.push({ ...event, reason: body.slice(body.indexOf("because ") + 8) });
      } else if (
        body.startsWith("started a [merge train](") ||
        body.startsWith("added this merge request to the [merge train](")
      ) {
        queueEnqueues.push(event);
      }
      continue;
    }
    const authorRole = await role(note.author);
    if (typeof authorRole !== "string") return authorRole;
    const author =
      isRow(note.author) && typeof note.author.username === "string" ? note.author.username : "";
    const threadId = threadIds.get(note.id);
    comments.push({
      ...event,
      body,
      author,
      authorRole,
      ...(threadId === undefined ? {} : { threadId }),
    });
  }

  const unresolvedThreads: Array<Feedback["unresolvedThreads"][number]> = [];
  for (const { thread, author } of unresolved) {
    const authorRole = await role(author);
    if (typeof authorRole !== "string") return authorRole;
    unresolvedThreads.push({ ...thread, authorRole });
  }
  return {
    status: "read",
    notesComplete,
    discussionsComplete,
    comments,
    queueEnqueues,
    queueRemovals,
    unresolvedThreads,
  };
}

export function mergeBlockers(mr: Row, complete: boolean): ForgeActivity["mergeBlockers"] {
  if (mr.has_conflicts === true) return ["conflict"];
  if (mr.draft === true || mr.work_in_progress === true) return ["draft"];
  switch (mr.detailed_merge_status) {
    case "mergeable":
      return complete ? [] : undefined;
    case "conflict":
    case "broken_status":
      return ["conflict"];
    case "draft_status":
      return ["draft"];
    case "not_approved":
    case "requested_changes":
      return ["approval"];
    case "discussions_not_resolved":
      return ["discussions"];
    case "ci_must_pass":
    case "ci_still_running":
    case "external_status_checks":
      return ["checks"];
    case "need_rebase":
      return ["rebase"];
    default:
      return ["other"];
  }
}
