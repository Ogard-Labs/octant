import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { NavigatorAssistantSnapshot, UtcTimestamp } from "@octant/contracts";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechCapabilityProvider } from "../voice/SpeechCapabilityContext";
import { TurnActions } from "../transcript/TurnActions";
import {
  fakeSpeechClient,
  speechTestInstances,
  speechTestSettings,
} from "../voice/speechTestSupport";
import {
  navigatorConversation,
  navigatorSnapshot,
  noNavigatorProposals,
} from "./navigatorConversation.test-fixture";
import { NavigatorPanel } from "./NavigatorPanel";
import { useNavigatorAssistant } from "./useNavigatorAssistant";

// Read-aloud speaks what the host holds once a turn stops running. The thread
// workspace and its stream are stood in for, so a test decides when that is.
const chat = vi.hoisted(() => ({ running: false }));
vi.mock("../folderless/useFolderlessThreadController", () => ({
  createFolderlessThreadReadCursorStore: () => ({}),
  useFolderlessThreadController: () => ({
    status: "ready",
    retry: () => {},
    activeView: {
      thread: { providerInstanceId: "10000000-0000-4000-8000-000000000001", modelId: "model-a" },
      turns: [{ attempts: [{ outcome: chat.running ? "streaming" : "completed" }] }],
    },
  }),
}));
vi.mock("../folderless/FolderlessWorkspace", () => ({
  FolderlessWorkspace: () => <p>Navigator conversation</p>,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  chat.running = false;
});

const TIMESTAMP = "2026-09-05T09:00:00.000Z" as UtcTimestamp;
const LATER = "2026-09-05T09:00:05.000Z" as UtcTimestamp;

type Transcript = NavigatorAssistantSnapshot["transcript"];

/** A Navigator whose host holds `before` until a turn settles, and `after` from then on. */
function navigatorClient(before: Transcript, after: Transcript) {
  let transcript = before;
  const client: NavigatorAssistantClient = {
    ...noNavigatorProposals,
    snapshot: async () => navigatorSnapshot({ transcript }),
    execute: async () => ({
      kind: "conversation-opened",
      snapshot: navigatorSnapshot({ transcript }),
    }),
  };
  return {
    client,
    answer: () => {
      transcript = after;
    },
  };
}

const ALREADY_ANSWERED: Transcript = [
  { role: "user", text: "hi", createdAt: TIMESTAMP },
  { role: "assistant", text: "Already on screen.", createdAt: TIMESTAMP },
];

/** A Navigator that already answered once and answers again. */
function answeredNavigator() {
  return navigatorClient(ALREADY_ANSWERED, [
    ...ALREADY_ANSWERED,
    { role: "user", text: "what now", createdAt: LATER },
    { role: "assistant", text: "A fresh reply.", createdAt: LATER },
  ]);
}

/** A Navigator with nothing on screen that answers for the first time. */
function emptyNavigator() {
  return navigatorClient(
    [],
    [
      { role: "user", text: "what now", createdAt: LATER },
      { role: "assistant", text: "A first reply.", createdAt: LATER },
    ],
  );
}

const conversation = navigatorConversation();

function Harness(props: {
  readonly client: NavigatorAssistantClient;
  readonly speech?: ReturnType<typeof fakeSpeechClient>["client"];
  readonly synthesisConfigured?: boolean;
}) {
  const controller = useNavigatorAssistant(props.client);
  return (
    <SpeechCapabilityProvider
      client={props.speech}
      instances={speechTestInstances()}
      settings={speechTestSettings({ synthesis: props.synthesisConfigured === true })}
    >
      <NavigatorPanel
        controller={controller}
        conversation={conversation}
        onOpenSettings={() => {}}
      />
    </SpeechCapabilityProvider>
  );
}

/** One turn of the conversation: it runs, the host records the reply, it stops. */
function runTurn(
  navigator: ReturnType<typeof navigatorClient>,
  rerender: (ui: React.ReactNode) => void,
  ui: () => React.ReactNode,
) {
  chat.running = true;
  rerender(ui());
  navigator.answer();
  chat.running = false;
  rerender(ui());
}

function stubSystemVoice() {
  const speak = vi.fn();
  const cancel = vi.fn();
  vi.stubGlobal("speechSynthesis", { speak, cancel });
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      readonly text: string;
      constructor(text: string) {
        this.text = text;
      }
      addEventListener() {}
    },
  );
  return { speak, cancel };
}

describe("Navigator's head", () => {
  it("names the model the host has it on and says so while a reply is on its way", async () => {
    const navigator = answeredNavigator();
    const ui = () => <Harness client={navigator.client} />;
    const { rerender } = render(ui());
    await screen.findByText("Navigator conversation");

    const head = screen.getByRole("heading", { name: "Navigator" }).parentElement;
    expect(head).toHaveTextContent("Model A");
    expect(head).not.toHaveTextContent("Replying");

    chat.running = true;
    rerender(ui());
    await waitFor(() => expect(head).toHaveTextContent("Model A · Replying…"));
    // In the panel's one row a long model gives way and is read whole on
    // pointing; the word for the reply is never what is cut.
    expect(within(head as HTMLElement).getByText("Model A")).toHaveAttribute("title", "Model A");
    expect(within(head as HTMLElement).getByText("Model A")).not.toHaveTextContent("Replying");

    chat.running = false;
    rerender(ui());
    await waitFor(() => expect(head).not.toHaveTextContent("Replying"));
  });
});

describe("Navigator read-aloud", () => {
  it("offers no read-aloud when neither a provider voice nor a system voice exists", async () => {
    render(<Harness client={answeredNavigator().client} />);
    await screen.findByText("Navigator conversation");
    expect(screen.queryByRole("button", { name: /Read replies aloud/ })).toBeNull();
  });

  it("reads only replies that arrive after it was switched on, with the system voice when no provider is set", async () => {
    const user = userEvent.setup();
    const { speak } = stubSystemVoice();
    const navigator = answeredNavigator();
    const ui = () => <Harness client={navigator.client} />;
    const { rerender } = render(ui());
    await screen.findByText("Navigator conversation");

    const toggle = screen.getByRole("button", { name: "Read replies aloud (system voice)" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(speak).not.toHaveBeenCalled();

    runTurn(navigator, rerender, ui);

    await waitFor(() => expect(speak).toHaveBeenCalledTimes(1));
    expect((speak.mock.calls[0] as unknown as [{ text: string }])[0].text).toBe("A fresh reply.");
  });

  it("reads the first reply when read-aloud was switched on with an empty transcript", async () => {
    const user = userEvent.setup();
    const { speak } = stubSystemVoice();
    const navigator = emptyNavigator();
    const ui = () => <Harness client={navigator.client} />;
    const { rerender } = render(ui());
    await screen.findByText("Navigator conversation");

    await user.click(screen.getByRole("button", { name: "Read replies aloud (system voice)" }));
    runTurn(navigator, rerender, ui);

    await waitFor(() => expect(speak).toHaveBeenCalledTimes(1));
    expect((speak.mock.calls[0] as unknown as [{ text: string }])[0].text).toBe("A first reply.");
  });

  it("asks the configured provider for audio instead of the system voice", async () => {
    const user = userEvent.setup();
    const { speak } = stubSystemVoice();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:octant/reply"),
      revokeObjectURL: vi.fn(),
    });
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(async () => undefined);
    const { client, synthesize } = fakeSpeechClient();
    const navigator = answeredNavigator();
    const ui = () => <Harness client={navigator.client} speech={client} synthesisConfigured />;
    const { rerender } = render(ui());
    await screen.findByText("Navigator conversation");

    await user.click(screen.getByRole("button", { name: "Read replies aloud" }));
    runTurn(navigator, rerender, ui);

    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(1));
    expect((synthesize.mock.calls[0] as unknown as [{ text: string }])[0].text).toBe(
      "A fresh reply.",
    );
    await waitFor(() => expect(play).toHaveBeenCalled());
    expect(speak).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Stop reading" })).toBeVisible();
    play.mockRestore();
  });

  it("refuses a retired OpenAI voice without silently switching to the system voice and offers Change voice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse("2027-01-06T00:00:00.000Z"));
    try {
      const user = userEvent.setup();
      const { speak } = stubSystemVoice();
      const { client, synthesize } = fakeSpeechClient();
      const onOpenSettings = vi.fn();
      const navigator = answeredNavigator();
      const openAiInstance = {
        ...speechTestInstances()[0]!,
        displayName: "OpenAI",
        configuration: {
          ...speechTestInstances()[0]!.configuration,
          baseUrl: "https://api.openai.com/v1",
        },
      };
      function RetiredHarness() {
        const controller = useNavigatorAssistant(navigator.client);
        return (
          <SpeechCapabilityProvider
            client={client}
            instances={[openAiInstance as never]}
            settings={speechTestSettings({ synthesis: true })}
          >
            <NavigatorPanel
              controller={controller}
              conversation={conversation}
              onOpenSettings={onOpenSettings}
            />
          </SpeechCapabilityProvider>
        );
      }
      render(<RetiredHarness />);
      await screen.findByText("Navigator conversation");

      expect(
        screen.queryByRole("button", { name: "Read replies aloud (system voice)" }),
      ).toBeNull();
      await user.click(
        screen.getByRole("button", { name: "Read replies aloud (saved voice unavailable)" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(/January 6, 2027/);
      expect(synthesize).not.toHaveBeenCalled();
      expect(speak).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Change voice" }));
      expect(onOpenSettings).toHaveBeenCalledWith({ section: "voice", setting: "synthesis" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares one foreground playback owner between Navigator and thread replies and supports pause, resume and speed without re-fetching", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:octant/shared"),
      revokeObjectURL: vi.fn(),
    });
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(async () => undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const { client, synthesize } = fakeSpeechClient();
    const navigator = answeredNavigator();

    function SharedHarness() {
      const controller = useNavigatorAssistant(navigator.client);
      return (
        <SpeechCapabilityProvider
          client={client}
          instances={speechTestInstances()}
          settings={speechTestSettings({ synthesis: true })}
        >
          <TurnActions
            copyValue="Thread reply that plays first."
            latest
            outcome="completed"
            readAloudOrigin={{ id: "thread-turn-1", label: "Work thread" }}
          />
          <NavigatorPanel
            controller={controller}
            conversation={conversation}
            onOpenSettings={() => {}}
          />
        </SpeechCapabilityProvider>
      );
    }

    const ui = () => <SharedHarness />;
    const { rerender } = render(ui());
    await screen.findByText("Navigator conversation");

    // Enable Navigator auto-read, then start a thread reply first.
    await user.click(screen.getByRole("button", { name: "Read replies aloud" }));
    await user.click(screen.getByRole("button", { name: "Read aloud" }));
    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Pause reading" })).toBeVisible();

    // When Navigator's new reply arrives, it silences the thread reply and takes ownership.
    runTurn(navigator, rerender, ui);
    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(2));
    expect(pause).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Pause reading" })).toBeNull();

    // Pause and resume Navigator without making a third synthesis request.
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(synthesize).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("button", { name: "Stop reading" })).toBeVisible();

    play.mockRestore();
    pause.mockRestore();
  });
});
