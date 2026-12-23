import { decodeCodeCheckoutId, decodeCodeThreadId } from "@octant/contracts/code";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { decodeCodeChangesSinceMessageResult } from "@octant/contracts/code-changes-since-message";
import { createRoot } from "react-dom/client";
import { CodeMessageReview } from "../code/CodeMessageReview";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import { IconDefaults } from "../ui/IconDefaults";

const checkoutId = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000001");
const threadId = decodeCodeThreadId("20000000-0000-4000-8000-000000000002");
const sinceOperationId = decodeCodeOperationId("20000000-0000-4000-8000-000000000003");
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
type Step = "read" | "review" | "return";

declare global {
  interface Window {
    showThreadReturn: (step: Step) => void;
  }
}

// Replace the warm-up scene in this disposable page. No host or network calls.
document.getElementById("root")?.setAttribute("hidden", "");
window.showThreadReturn = (step) => {
  const key = `return-${window.innerWidth}`;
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
