import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import {
  decodeFolderlessThreadCommandResult,
  type FolderlessSettings,
} from "@octant/contracts/folderless-threads";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  chats,
  folderlessShellBootstrap,
  client,
  codes,
  projectWindowCapability,
  projects,
  providersWithToolModel,
  windowId,
} from "./App.test-fixtures";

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
