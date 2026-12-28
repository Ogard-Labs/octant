import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasVersionId,
} from "@octant/contracts/canvas";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeCodeBranchConflicts } from "@octant/contracts/code-branch-preview";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { decodeCodeChangesSinceMessageResult } from "@octant/contracts/code-changes-since-message";
import { decodeAggregateVersion } from "@octant/contracts/events";
import { decodeProjectId } from "@octant/contracts/projects";
import { createRoot } from "react-dom/client";
import { PlanBlock } from "../canvas/blocks/PlanBlock";
import { BoardBranchConflicts } from "../checkout/BoardBranchConflicts";
import "../checkout/board-branch-preview.css";
import { CodeMessageReview } from "../checkout/CodeMessageReview";
import { ParallelRunComparisonPanel } from "../linkedThread/ParallelRunComparisonPanel";
import { reviewedAttempts } from "../linkedThread/parallelRunComparison.test-support";
import { SnoozeDialog } from "../projects/ThreadSnoozeDialog";
import "../styles/canvas.css";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import { IconDefaults } from "../ui/IconDefaults";

const checkoutId = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000001");
const threadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
const sinceOperationId = decodeCodeOperationId("20000000-0000-4000-8000-000000000003");
const projectId = decodeProjectId("20000000-0000-4000-8000-000000000004");
const readChangesSinceMessage = async () =>
  decodeCodeChangesSinceMessageResult({
    status: "ready",
    baseline: "a".repeat(40),
    tree: "b".repeat(40),
    capturedAt: "2026-12-22T09:00:00.000Z",
    changedFiles: { files: [], total: 1, truncated: false },
    diff: {
      text: "diff --git a/main.ts b/main.ts\n--- a/main.ts\n+++ b/main.ts\n@@ -1 +1 @@\n-old\n+new\n",
      truncated: false,
    },
  });

const host = document.createElement("div");
host.className = "visual-check";
host.dataset.returnProbe = "";
document.body.append(host);
const root = createRoot(host);
type Step = "read" | "review" | "return" | "snooze" | "conflicts" | "plan" | "comparison";

declare global {
  interface Window {
    showThreadReturn: (step: Step) => void;
    maskTranscriptReply: (enabled: boolean) => void;
  }
}

// Replace the warm-up scene in this disposable page. No host or network calls.
document.getElementById("root")?.setAttribute("hidden", "");
window.maskTranscriptReply = (enabled) => {
  root.render(
    <TranscriptDisplayMaskContext value={{ enabled }}>
      <article className="turn-agent visual-check__pane visual-check__pane--padded">
        <AssistantMessageBody body="**Review** [the report](https://hidden.test/report) for ops@bu**ild**er at $**12**.50/hr." />
      </article>
    </TranscriptDisplayMaskContext>,
  );
};

window.showThreadReturn = (step) => {
  const key = `return-${window.innerWidth}`;
  if (step === "comparison") {
    root.render(
      <IconDefaults>
        <ParallelRunComparisonPanel
          busy={false}
          comparison={reviewedAttempts}
          onRefresh={() => {
            host.dataset.reviewed = key;
          }}
          onBringHome={() => {
            throw new Error("Comparison must not merge a run");
          }}
        />
      </IconDefaults>,
    );
    return;
  }
  if (step === "plan") {
    const block = decodeCanvasBlock({
      kind: "plan",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "release",
      title: "Prepare the release",
      phases: [{ phaseId: "prep", title: "Preparation" }],
      tasks: [
        { taskId: "notes", phaseId: "prep", title: "Write notes", status: "todo" },
        { taskId: "build", phaseId: "prep", title: "Build packages", status: "todo" },
        {
          taskId: "review",
          phaseId: "prep",
          title: "Review release",
          status: "todo",
          dependsOn: ["notes", "build"],
        },
      ],
    });
    if (block.kind !== "plan") throw Error("Expected a release plan");
    const selected = {
      versionId: decodeCanvasVersionId("20000000-0000-4000-8000-000000000007"),
      sequence: 2,
    };
    const preview = {
      selected,
      head: selected,
      checking: false,
      unsaved: false,
      refresh: async () => undefined,
    };
    root.render(
      <IconDefaults>
        <PlanBlock block={block} runtime={{ preview }} />
      </IconDefaults>,
    );
    return;
  }
  if (step === "conflicts") {
    const other = decodeThreadId("20000000-0000-4000-8000-000000000005");
    const first = {
      projectId,
      threadId,
      checkoutId,
      title: "Review release notes",
      idle: true,
      kind: "existing-worktree" as const,
      branch: "feature/notes",
      worktree: "/work/notes",
      head: "a".repeat(40),
    };
    root.render(
      <IconDefaults>
        <BoardBranchConflicts
          rows={[
            first,
            {
              ...first,
              threadId: other,
              checkoutId: decodeCodeCheckoutId("20000000-0000-4000-8000-000000000006"),
              title: "Prepare downloads",
              branch: "feature/downloads",
              worktree: "/work/downloads",
              head: "b".repeat(40),
            },
          ]}
          scope={{
            projectId,
            revision: key,
            read: async () =>
              decodeCodeBranchConflicts([
                {
                  baseBranch: "release",
                  threads: [threadId, other],
                  paths: ["src/releases/PreviousReleaseAndDownloadHistoryPanel.tsx"],
                },
                { baseBranch: "release", threads: [other, threadId], paths: ["src/index.ts"] },
              ]),
          }}
          onPreview={({ baseBranch, sources }) => {
            host.dataset.previewPair = [key, baseBranch, ...sources.map((row) => row.branch)].join(
              " ",
            );
          }}
        />
      </IconDefaults>,
    );
    return;
  }
  if (step === "snooze") {
    const expectedVersion = decodeAggregateVersion(4);
    const repository = {
      projectId,
      forge: "gitlab" as const,
      host: "git.example.test",
      repositoryOwner: "example/mobile",
      repositoryName: "continuousintegrationanddeliveryforapplications",
    };
    root.render(
      <IconDefaults>
        <SnoozeDialog
          request={{
            title: "Review release notes",
            choosePreset: true,
            onSnooze: () => {
              throw new Error("Expected a check wait");
            },
            checkChoices: {
              threadId,
              load: async () => [
                {
                  expectedVersion,
                  target: { ...repository, number: 14, headSha: "a".repeat(40) },
                },
                {
                  expectedVersion,
                  target: { ...repository, number: 27, headSha: "b".repeat(40) },
                },
              ],
              choose: (_, { target, expectedVersion: version }) => {
                host.dataset.checkWait = `${key}-${target.forge}-${target.number}-${version}`;
              },
            },
          }}
          onClose={() => root.render(null)}
        />
      </IconDefaults>,
    );
    return;
  }
  root.render(
    <IconDefaults>
      <div className="flex h-full min-h-0 flex-col" style={{ paddingBottom: "var(--oct-space-8)" }}>
        {step === "review" ? (
          <CodeMessageReview
            request={{ checkoutId, sinceOperationId }}
            client={{ readChangesSinceMessage }}
            view={{
              checkout: { id: checkoutId },
              thread: { id: threadId, checkoutId, executionPolicy: "approval-gated" },
            }}
            onFullReview={() => {
              host.dataset.fullReview = key;
            }}
          />
        ) : (
          <TranscriptWindow
            key={key}
            className="transcript-scroll"
            items={["streaming-reply"]}
            itemKey={(item) => item}
            restoreKey={key}
            renderItem={() =>
              Array.from({ length: step === "read" ? 80 : 160 }, (_, i) => (
                <div key={i} data-line={i}>
                  Reading line {i + 1}
                </div>
              ))
            }
          />
        )}
      </div>
    </IconDefaults>,
  );
};
