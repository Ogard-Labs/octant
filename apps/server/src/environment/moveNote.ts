import { createHash, randomUUID } from "node:crypto";
import type { ThreadPlan, ThreadPlanStep } from "@octant/contracts";
import {
  PERSONAL_MOVE_NOTE_BYTES,
  type MovedConversation,
} from "@octant/contracts/thread-move-requests";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import {
  readFolderlessContent,
  writeFolderlessContent,
} from "../persistence/folderlessThreadProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { redactHostSecrets } from "../process/secretRedaction";
import { portableText } from "./movePreflight";

interface MoveNoteInput {
  readonly hasCheckout: boolean;
  readonly conversation: MovedConversation;
  readonly sourceName: string;
  readonly deliveryTarget?: string | undefined;
  readonly plan?:
    | (Pick<ThreadPlan, "title" | "status"> & {
        readonly steps: ReadonlyArray<Pick<ThreadPlanStep, "title" | "status">>;
      })
    | undefined;
  readonly testVerdict?: string | undefined;
  readonly newFiles: number;
  readonly projectTerminals: number;
  readonly schedules: number;
  readonly summary?: string | undefined;
}

// Include spaces in paths, even at the cost of dropping the rest of that line.
const folder =
  /(?:file:\/\/|\/(?:Users|home|private|var|root|tmp|Volumes)\/|\b[a-z]:[\\/]|\\\\)[^\r\n"'`)]*/gi;
const session = /\b(?:provider[-_ ]?)?(?:session|resume)[-_ ]?(?:id|token|key)\b/i;

export function scrubLocalFolders(text: string, sourceName: string) {
  const name =
    portableText(sourceName) && !/[\\/\r\n]/.test(sourceName) ? sourceName : "the source computer";
  return text.replace(folder, () => "a folder on " + name);
}

function portableNote(text: string) {
  return text.isWellFormed() && !session.test(text) && !text.match(folder) && portableText(text);
}

export function safeMoveText(text: string, sourceName: string) {
  const clean = scrubLocalFolders(
    redactSecretsAndPrivateKeys(redactHostSecrets(text)),
    sourceName,
  ).trim();
  return clean && portableNote(clean) ? clean : undefined;
}

function changedPaths(conversation: MovedConversation) {
  const paths = new Set<string>();
  for (const files of [conversation.files, ...(conversation.commits ?? []).map((c) => c.files)]) {
    for (const file of files ?? []) {
      paths.add(file.path);
      if (paths.size === 200) return [...paths];
    }
  }
  return [...paths];
}

export function buildMoveNote(input: MoveNoteInput) {
  const { conversation, plan, sourceName, newFiles, schedules } = input;
  const last = conversation.turns.at(-1);
  const sections: string[] = [];
  function add(title: string, body?: string, limit?: number) {
    if (!body) return;
    const safe = safeMoveText(body, sourceName);
    if (!safe) return;
    const text = limit ? safe.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") : safe;
    sections.push("## " + title + "\n" + text);
  }
  add("The agent's summary", input.summary);
  add("Objective", [conversation.title, input.deliveryTarget].filter(Boolean).join("\n"));
  add("Latest instructions", last?.userText, 4000);
  add("The agent's latest answer", last?.attempts.at(-1)?.responses.join("\n"), 4000);
  if (plan)
    add(
      "Plan",
      [
        plan.title + " (" + plan.status + ")",
        ...plan.steps.map((step) => "- [" + step.status + "] " + step.title),
      ].join("\n"),
    );
  if (input.hasCheckout) {
    add(
      "Changed files",
      changedPaths(conversation)
        .map((path) => "- " + path)
        .join("\n"),
    );
    add("Last test result", input.testVerdict);
  }
  add(
    "What stayed behind",
    [
      ...(newFiles ? [String(newFiles) + (newFiles === 1 ? " new file" : " new files")] : []),
      ...(input.projectTerminals
        ? [
            String(input.projectTerminals) +
              (input.projectTerminals === 1 ? " Project terminal" : " Project terminals"),
          ]
        : []),
      ...(schedules ? [String(schedules) + (schedules === 1 ? " schedule" : " schedules")] : []),
      "Sign-ins, memory and tool activity stay on the source computer.",
    ].join("\n"),
  );
  while (sections.length) {
    const text = sections.join("\n\n");
    if (Buffer.byteLength(text) <= PERSONAL_MOVE_NOTE_BYTES && portableNote(text)) return text;
    sections.pop();
  }
  return undefined;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Note integrity is independent of the reviewed conversation and never blocks recovery.
export function checkedMoveNote(text: string | undefined, expected: string | undefined) {
  return text &&
    expected &&
    Buffer.byteLength(text) <= PERSONAL_MOVE_NOTE_BYTES &&
    digest(text) === expected &&
    portableNote(text)
    ? text
    : undefined;
}

export function storeMoveNote(connection: SqliteConnection, threadId: string, text: string) {
  const contentId = randomUUID();
  const sum = digest(text);
  writeFolderlessContent(connection, {
    contentId,
    threadId,
    role: "move-note",
    body: text,
    digest: sum,
    byteLength: Buffer.byteLength(text),
  });
  return { contentId, digest: sum };
}

export function readMoveNote(
  connection: SqliteConnection,
  threadId: string,
  contentId?: string,
  expected?: string,
) {
  if (!contentId || !expected) return;
  const stored = readFolderlessContent(connection, contentId);
  if (stored?.threadId === threadId && stored.role === "move-note" && stored.digest === expected)
    return checkedMoveNote(stored.body, expected);
}
