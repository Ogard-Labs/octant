import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type { AgentRunReviewResponse } from "@octant/contracts";
import { resultPacketFixture } from "../agents/agentActivityFixtures";
import { DockBarTestHost } from "../shell/dockBarHost.test-support";
import { DockReviewTool } from "../shell/DockReviewTool";
import { ReviewWorkspace } from "./ReviewWorkspace";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

vi.mock("../shell/DockReviewTool", () => ({
  DockReviewTool: vi.fn(() => <button>Discard local changes</button>),
}));

const metadata = {
  capturedAt: decodeUtcTimestamp("2026-10-04T10:00:00.000Z"),
  baseTree: "a".repeat(40),
  resultTree: "b".repeat(40),
  changedPaths: ["src/parser.ts", "image.png", "new.txt"],
  truncated: true,
};
const packet = resultPacketFixture({
  review: metadata,
  files: { status: "recorded", items: [], reviewStatus: "available" },
});
const threadId = decodeThreadId(String(packet.parentThreadId));
const diff = [
  "diff --git a/src/parser.ts b/src/parser.ts",
  "--- a/src/parser.ts",
  "+++ b/src/parser.ts",
  "@@ -1 +1 @@",
  "-previous generation",
  "+captured child change",
  "diff --git a/image.png b/image.png",
  "Binary files a/image.png and b/image.png differ",
  "",
].join("\n");

function available(
  generation = packet.generation,
): Extract<AgentRunReviewResponse, { readonly status: "available" }> {
  return {
    runId: packet.runId,
    parentThreadId: packet.parentThreadId,
    generation,
    status: "available",
    snapshot: { ...metadata, diff },
  };
}

it("brings a reopened message to the front even if its last review was left on Local commits", async () => {
  const user = userEvent.setup();
  const request = { checkoutId: undefined, sinceOperationId: "message-id" as never };
  const { rerender } = render(
    <ReviewWorkspace threadId={threadId} requestedCodeReviewFile={request} />,
  );
  const changes = await screen.findByRole("button", { name: "Discard local changes" });
  await user.click(screen.getByText("Local commits"));
  expect(changes).not.toBeVisible();
  rerender(<ReviewWorkspace threadId={threadId} requestedCodeReviewFile={request} />);
  expect(changes).not.toBeVisible();
  rerender(<ReviewWorkspace threadId={threadId} requestedCodeReviewFile={{ ...request }} />);
  expect(changes).toBeVisible();
});

it("leaves only the view on screen in charge of the pane's bar", async () => {
  // Views stay mounted once opened, so each must take its controls with it.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const user = userEvent.setup();
  render(
    <DockBarTestHost placement="side">
      <ReviewWorkspace
        checkoutId={decodeCodeCheckoutId("20000000-0000-4000-8000-000000000001")}
        serverUrl="http://127.0.0.1:1"
        threadId={threadId}
        windowCapability="capability"
      />
    </DockBarTestHost>,
  );
  const bar = within(screen.getByTestId("bar"));
  const controls = () =>
    bar.getAllByRole("button").flatMap((each) => each.getAttribute("aria-label") ?? []);
  await screen.findByRole("button", { name: "Discard local changes" });
  await user.click(bar.getByRole("button", { name: "History" }));
  await bar.findByRole("button", { name: "Refresh history" });
  expect(controls()).toEqual(["Refresh history"]);
  await user.click(bar.getByRole("button", { name: "Local commits" }));
  expect(controls()).toEqual(["More review actions", "Refresh local commits"]);
  await user.click(bar.getByRole("button", { name: "Working tree" }));
  expect(controls()).toEqual([]);
  vi.unstubAllGlobals();
});

describe("saved child review", () => {
  beforeEach(() => {
    vi.mocked(DockReviewTool).mockClear();
  });
  it("opens only the requested captured file and keeps all partial and binary changes reachable", async () => {
    const user = userEvent.setup();
    const review = vi.fn(async () => available());
    const onOpenFile = vi.fn();
    const view = render(
      <ReviewWorkspace
        threadId={threadId}
        agentRunClient={{ review }}
        requestedAgentReview={{ packet, filePath: "src/parser.ts" }}
        onOpenFile={onOpenFile}
      />,
    );
    expect(await screen.findByRole("table", { name: "Diff for src/parser.ts" })).toHaveTextContent(
      "captured child change",
    );
    expect(screen.getByRole("heading", { name: "Attempt 1 changes" })).toBeVisible();
    expect(screen.getByText(/This captured comparison is partial/)).toBeVisible();
    expect(review).toHaveBeenCalledWith(packet.runId, 1);
    await user.click(screen.getByText("Attribution", { selector: "summary" }));
    const attribution = screen.getByRole("group", { name: "Review attribution" });
    expect(attribution).toHaveTextContent(packet.runId);
    expect(attribution).toHaveTextContent("/workspace/child");
    expect(attribution).toHaveTextContent(metadata.baseTree);
    await user.click(screen.getByRole("button", { name: "All captured changes" }));
    expect(screen.getByRole("region", { name: "image.png" })).toHaveTextContent(
      "without a textual diff",
    );
    expect(screen.getByText(/new.txt.*has no retained diff/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^(Open|Discard|Stage|Commit)/ }),
    ).not.toBeInTheDocument();
    expect(DockReviewTool).not.toHaveBeenCalled();
    expect(onOpenFile).not.toHaveBeenCalled();
    view.rerender(
      <ReviewWorkspace
        threadId={threadId}
        agentRunClient={{ review }}
        requestedAgentReview={{ packet, filePath: "src/parser.ts" }}
      />,
    );
    expect(screen.getByRole("table", { name: "Diff for src/parser.ts" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "image.png" })).not.toBeInTheDocument();
  });

  it.each(["missing client method", "unavailable capture", "wrong generation"])(
    "shows %s without substituting the live checkout",
    async (scenario) => {
      const response: AgentRunReviewResponse =
        scenario === "wrong generation"
          ? available(2)
          : {
              runId: packet.runId,
              parentThreadId: packet.parentThreadId,
              generation: 1,
              status: "unavailable",
            };
      const review = vi.fn(async () => response);
      render(
        <ReviewWorkspace
          threadId={threadId}
          agentRunClient={scenario === "missing client method" ? {} : { review }}
          requestedAgentReview={{ packet }}
        />,
      );
      expect(await screen.findByText("Saved review unavailable.")).toBeVisible();
      expect(screen.queryByText("captured child change")).not.toBeInTheDocument();
      expect(DockReviewTool).not.toHaveBeenCalled();
    },
  );

  it("drops a slow earlier generation and explains a reported file missing from the capture", async () => {
    let resolveFirst: ((response: AgentRunReviewResponse) => void) | undefined;
    const first = new Promise<AgentRunReviewResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const secondPacket = { ...packet, generation: 2 };
    const review = vi.fn(async (_runId, generation) => (generation === 1 ? first : available(2)));
    const view = render(
      <ReviewWorkspace
        threadId={threadId}
        agentRunClient={{ review }}
        requestedAgentReview={{ packet }}
      />,
    );
    view.rerender(
      <ReviewWorkspace
        threadId={threadId}
        agentRunClient={{ review }}
        requestedAgentReview={{ packet: secondPacket, filePath: "unreported.ts" }}
      />,
    );
    expect(await screen.findByText(/unreported.ts.*not in this captured comparison/)).toBeVisible();
    await act(async () => {
      resolveFirst?.({
        ...available(),
        snapshot: { ...metadata, diff: diff.replace("captured child change", "obsolete content") },
      });
    });
    const saved = screen.getByRole("region", { name: "Saved agent review" });
    expect(within(saved).getByRole("heading", { name: "Attempt 2 changes" })).toBeVisible();
    expect(saved).not.toHaveTextContent("obsolete content");
    expect(DockReviewTool).not.toHaveBeenCalled();
  });
});
