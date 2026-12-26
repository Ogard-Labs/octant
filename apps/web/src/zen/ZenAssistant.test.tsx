import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { ZenAssistantSnapshot } from "@octant/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NAVIGATOR_THREAD_ID,
  navigatorConversation,
  navigatorSnapshot,
  noNavigatorProposals,
} from "../navigator/navigatorConversation.test-fixture";
import { useNavigatorAssistant } from "../navigator/useNavigatorAssistant";
import { ZenAssistant } from "./ZenAssistant";
import { entry } from "./ZenThreadPicker.test-fixture";

afterEach(cleanup);

const snapshot: ZenAssistantSnapshot = {
  status: "ready",
  binding: {
    threadId: entry.threadId as never,
    providerId: String(entry.providerInstanceId),
    modelId: String(entry.modelId),
  },
  provider: {
    providerInstanceId: entry.providerInstanceId,
    providerLabel: "Local provider",
    modelId: entry.modelId,
    modelLabel: "Local model",
    readiness: "ready",
    toolCapability: "unsupported",
    toolCapabilityReason: "Use the manual Zen controls.",
  },
  transcript: [],
  manualControls: ["threads", "widgets", "add", "placement", "appearance"],
};

/** The host's one Navigator conversation; `commands` records what a front asked of it. */
function hostNavigator(commands: string[] = []): NavigatorAssistantClient {
  return {
    ...noNavigatorProposals,
    snapshot: async () => navigatorSnapshot(),
    execute: async (command) => {
      commands.push(command.kind);
      return { kind: "conversation-opened", snapshot: navigatorSnapshot() };
    },
  };
}

describe("ZenAssistant", () => {
  it("keeps the Zen tool-capability truth and the manual Threads fallback", async () => {
    const onOpenThreads = vi.fn();
    function Harness() {
      const controller = useNavigatorAssistant(useState(hostNavigator)[0]);
      return (
        <ZenAssistant
          controller={controller}
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenThreads={onOpenThreads}
          snapshot={snapshot}
        />
      );
    }
    render(<Harness />);

    expect(await screen.findByText(/Navigator can't change this desk/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open Threads" }));
    expect(onOpenThreads).toHaveBeenCalledOnce();
  });

  it("shows the host's Navigator conversation, not a thread of Zen's own", async () => {
    const requested: string[] = [];
    const conversation = navigatorConversation(requested);
    function Harness() {
      const controller = useNavigatorAssistant(useState(hostNavigator)[0]);
      return (
        <ZenAssistant
          controller={controller}
          conversation={conversation}
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenThreads={vi.fn()}
          snapshot={snapshot}
        />
      );
    }
    render(<Harness />);

    // The thread read is the one the host bound for Navigator; the thread in
    // Zen's own snapshot is never opened as the conversation.
    await waitFor(() => expect(requested).toEqual([String(NAVIGATOR_THREAD_ID)]));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("offers no composer until Zen has bound the conversation to its space", async () => {
    const requested: string[] = [];
    const commands: string[] = [];
    const conversation = navigatorConversation(requested);
    function Harness() {
      const controller = useNavigatorAssistant(useState(() => hostNavigator(commands))[0]);
      return (
        <ZenAssistant
          controller={controller}
          conversation={conversation}
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenThreads={vi.fn()}
          snapshot={null}
        />
      );
    }
    render(<Harness />);

    // A turn sent before the binding would be answered without Zen's actions.
    expect(await screen.findByText("Opening Navigator…")).toBeVisible();
    // While loading/binding, Zen must not flash the tool-capability unavailable warning.
    expect(screen.queryByText(/Navigator can't change this desk/)).not.toBeInTheDocument();
    await waitFor(() => expect(commands).toEqual(["open-conversation"]));
    expect(requested).toEqual([]);
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });

  it("hides the tool-capability unavailable warning and offers inline model selection when Navigator is unconfigured", async () => {
    const onChooseModel = vi.fn();
    const unconfiguredClient: NavigatorAssistantClient = {
      ...noNavigatorProposals,
      snapshot: async () =>
        navigatorSnapshot({
          status: "unconfigured",
          defaultProvider: null,
          threadId: null,
        }),
      execute: vi.fn() as never,
    };
    const conversation = navigatorConversation();
    function Harness() {
      const controller = useNavigatorAssistant(useState(() => unconfiguredClient)[0]);
      return (
        <ZenAssistant
          controller={controller}
          conversation={conversation}
          onChooseModel={onChooseModel}
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenThreads={vi.fn()}
          snapshot={null}
        />
      );
    }
    render(<Harness />);

    expect(await screen.findByText("Choose a model for Navigator")).toBeVisible();
    expect(screen.queryByText(/Navigator can't change this desk/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Navigator default model" }));
    fireEvent.click(await screen.findByRole("option", { name: "Model A" }));
    expect(onChooseModel).toHaveBeenCalledWith({
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
    });
  });
});
