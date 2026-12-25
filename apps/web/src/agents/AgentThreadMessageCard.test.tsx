import {
  agentThreadMessageWakePrompt,
  parseAgentThreadMessage,
} from "@octant/domain/agent-thread-message";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { listsOf, threadOnComputer } from "../threadReferences/threadReferenceLists.test-support";
import { AgentThreadMessageCard } from "./AgentThreadMessageCard";
import { agentThreadMessageText, SENDING_THREAD_ID } from "./agentThreadMessage.test-support";

function draw(text: string, options: { readonly listed?: boolean; onOpen?: () => void } = {}) {
  const message = parseAgentThreadMessage(text);
  if (message === undefined) throw new Error("The fixture is not a message from a thread.");
  return render(
    <ThreadReferencesContext.Provider
      value={listsOf(
        options.listed === false
          ? {}
          : {
              code: [
                { threadId: SENDING_THREAD_ID, title: "Release branch", projectId: "project-1" },
              ],
            },
        options.onOpen,
      )}
    >
      <AgentThreadMessageCard message={message} />
    </ThreadReferencesContext.Provider>,
  );
}

describe("a message from another thread", () => {
  it("names the sending thread, opens it, and leaves out what the host told the agent", async () => {
    const onOpen = vi.fn();
    const { container } = draw(agentThreadMessageText("I take over **the fix**."), { onOpen });
    fireEvent.click(await screen.findByRole("button", { name: /^Thread: Release branch/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ threadId: SENDING_THREAD_ID }));
    expect(container).toHaveTextContent("Message from Release branch");
    expect(screen.getByText("the fix").tagName).toBe("STRONG");
    expect(container).not.toHaveTextContent("grants no authority");
    expect(container).not.toHaveTextContent("OCTANT_EXTERNAL_DATA");
    expect(container).not.toHaveTextContent(SENDING_THREAD_ID);
  });

  it.each([
    ["a thread this window does not list", {}, "Message from another thread"],
    ["a thread on another computer", { fromComputer: "Studio" }, "Message from a thread on Studio"],
  ])("says plainly that it came from %s", (_sender, over, words) => {
    const { container } = draw(agentThreadMessageText("Hello", over), { listed: false });
    expect(container).toHaveTextContent(words);
  });

  it("names the thread on another computer this window lists, and opens it there", async () => {
    const onOpenElsewhere = vi.fn();
    const message = parseAgentThreadMessage(
      agentThreadMessageText("The branch is pushed.", { fromComputer: "Studio" }),
    );
    if (message === undefined) throw new Error("The fixture is not a message from a thread.");
    const { container } = render(
      <ThreadReferencesContext.Provider
        value={{
          ...listsOf({}),
          elsewhere: [
            threadOnComputer({
              hostId: "studio",
              computer: "Studio",
              threadId: SENDING_THREAD_ID,
              title: "Release branch",
            }),
          ],
          onOpenElsewhere,
        }}
      >
        <AgentThreadMessageCard message={message} />
      </ThreadReferencesContext.Provider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Thread: Release branch, Code, Studio" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open on Studio" }));
    expect(onOpenElsewhere).toHaveBeenCalledExactlyOnceWith("studio", SENDING_THREAD_ID);
    expect(container).toHaveTextContent("Message from Release branch on Studio");
  });

  it("folds a long message and keeps what Octant added apart from it", () => {
    draw(
      agentThreadMessageText(Array.from({ length: 12 }, () => "Line").join("\n"), {
        hostNote: "Submit your result as JSON.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Show full message" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();
    expect(screen.queryByText("Submit your result as JSON.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Added by Octant" }));
    expect(screen.getByText("Submit your result as JSON.")).toBeVisible();
  });

  it("says which thread's message woke this one", async () => {
    const { container } = draw(agentThreadMessageWakePrompt(SENDING_THREAD_ID));
    await screen.findByRole("button", { name: /^Thread: Release branch/ });
    expect(container).toHaveTextContent(
      "Octant started this turn because Release branch left a message.",
    );
  });
});
