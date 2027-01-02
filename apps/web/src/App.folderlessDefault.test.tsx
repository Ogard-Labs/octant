import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import {
  decodeFolderlessThreadCommandResult,
  type FolderlessSettings,
} from "@octant/contracts/folderless-threads";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  backFromLaunchHome,
  chats,
  folderlessShellBootstrap,
  client,
  codes,
  projectWindowCapability,
  projects,
  providersWithToolModel,
  windowId,
} from "./App.test-fixtures";
import { noticePill } from "./composer/composerNotices.test-support";
import { GATEWAY, GATEWAY_SEEN } from "./settings/harness/harness.test-support";

/** A host whose Chat has no default model yet, and how it answers the write that sets one. */
function chatWithoutDefault(answer: (settings: FolderlessSettings) => unknown) {
  const base = chats();
  let settings: FolderlessSettings | undefined;
  const read = async () => {
    const loaded = await base.bootstrap();
    if (settings === undefined) {
      const {
        defaultModelId: _model,
        defaultProviderInstanceId: _provider,
        ...unset
      } = loaded.settings;
      settings = unset;
    }
    return { ...loaded, settings };
  };
  const posts: Array<string | undefined> = [];
  const folderlessThreadClient: FolderlessThreadClient = {
    ...base,
    bootstrap: vi.fn(read),
    execute: vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      if (command.kind !== THREAD_COMMAND.text.updateSettings) return base.execute(command);
      posts.push(command.defaultModelId);
      // An answer crosses the network, so the window draws before it arrives.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const { settings: current } = await read();
      settings = {
        ...current,
        ...(command.defaultProviderInstanceId === undefined
          ? {}
          : { defaultProviderInstanceId: command.defaultProviderInstanceId }),
        ...(command.defaultModelId === undefined ? {} : { defaultModelId: command.defaultModelId }),
        version: (current.version + 1) as FolderlessSettings["version"],
      };
      try {
        return decodeFolderlessThreadCommandResult(answer(settings));
      } catch (error) {
        settings = current;
        throw error;
      }
    }),
  };
  return { folderlessThreadClient, posts };
}

const refuse = () => {
  throw new FolderlessThreadClientFailure(
    { category: "unavailable", message: "The default Chat provider is not ready." },
    503,
  );
};
const save = (settings: FolderlessSettings) => ({ kind: "settings-updated", settings });

/** Long enough for a write that is repeated at once to be sent many times over. */
async function settle() {
  const end = performance.now() + 600;
  await waitFor(() => expect(performance.now()).toBeGreaterThan(end));
}

describe("the automatic Chat default", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is sent once to a host that refuses it, and again to the next host", async () => {
    const refusing = chatWithoutDefault(refuse);
    const accepting = chatWithoutDefault(save);
    const shared = {
      checkoutThreadClient: codes(),
      isNarrow: false,
      launch: { serverUrl: "http://127.0.0.1:13773", windowId },
      projectClient: projects(),
      projectWindowCapability,
      providerClient: providersWithToolModel(),
      shellClient: client(folderlessShellBootstrap()),
    };
    const { rerender } = render(
      <App {...shared} folderlessThreadClient={refusing.folderlessThreadClient} />,
    );
    await waitFor(() => expect(refusing.posts).not.toHaveLength(0), { timeout: 10_000 });
    await settle();
    expect(refusing.posts).toEqual(["gpt-5"]);

    rerender(<App {...shared} folderlessThreadClient={accepting.folderlessThreadClient} />);
    await waitFor(() => expect(accepting.posts).not.toHaveLength(0));
    await settle();
    expect(accepting.posts).toEqual(["gpt-5"]);
    expect(refusing.posts).toEqual(["gpt-5"]);
  });
});

describe("a window whose only account waits for Octant Harness", () => {
  const OFF =
    "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";

  // An open Chat loads both parts lazily, one inside the other. Their first load
  // on a busy runner takes longer than a query waits.
  beforeAll(async () => {
    await Promise.all([
      import("./environment/FolderlessEnvironment"),
      import("./folderless/FolderlessWorkspace"),
    ]);
  }, 30_000);

  it("says so for a new Chat and over an open one, and starts neither", async () => {
    const user = userEvent.setup();
    const folderlessThreadClient = chats();
    const chosen = (await folderlessThreadClient.bootstrap()).settings.defaultProviderInstanceId;
    if (chosen === undefined) throw new Error("Expected Chat's saved default");
    render(
      <App
        checkoutThreadClient={codes()}
        folderlessThreadClient={folderlessThreadClient}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={{
          ...providersWithToolModel(),
          bootstrap: async () => ({
            instances: [{ ...GATEWAY, id: chosen }],
            defaults: { permissionPersistence: "current-session", version: 0 as never },
            observedStates: [
              { ...GATEWAY_SEEN, instanceId: chosen, threadsOff: "octant-harness-off" },
            ],
            threadsOffInstanceIds: [chosen],
          }),
        }}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Blocked");
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(OFF);

    await user.click((await screen.findAllByRole("button", { name: /Older chat/ }))[0]!);
    await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    await waitFor(() => expect(noticePill()).toHaveTextContent(OFF));
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    const sent = vi.mocked(folderlessThreadClient.execute).mock.calls.map(([{ kind }]) => kind);
    expect(sent).not.toContain(THREAD_COMMAND.text.create);
    expect(sent).not.toContain(THREAD_COMMAND.text.sendTurn);
  });
});
