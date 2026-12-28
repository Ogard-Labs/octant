import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeShellBootstrap,
  decodeShellCommand,
  decodeShellCommandResult,
  decodeWindowId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createShellClient, ShellClientFailure } from "./shellClient";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000501");
const capability = "A".repeat(43);
const settings = {
  textThreadsEnabled: true,
  folderThreadsEnabled: true,
  sidebarWidth: 280,
  contextSidebarWidth: 360,
  lastContextSurface: "code-environment" as const,
  sidebarMaterial: "system" as const,
  modeSwitcherPresentation: "buttons" as const,
};
const bootstrap = decodeShellBootstrap({
  settings,
  workspace: {
    windowId,
    activeMode: "code",
    layouts: {
      chat: pane("00000000-0000-4000-8000-000000000511", "chat"),
      work: pane("00000000-0000-4000-8000-000000000521", "work"),
      code: pane("00000000-0000-4000-8000-000000000531", "code"),
    },
    activePaneIds: {
      chat: "00000000-0000-4000-8000-000000000512",
      work: "00000000-0000-4000-8000-000000000522",
      code: "00000000-0000-4000-8000-000000000532",
    },
    contextByMode: {
      chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
      work: { host: "local", mode: "work", projectId: null, boundRoot: null },
      code: { host: "local", mode: "code", projectId: null, boundRoot: null },
    },
    version: 0,
  },
  availableSurfaces: {
    chat: [
      { kind: "thread", label: "Thread", available: true },
      { kind: "side-chat", label: "Side Chat", available: true },
    ],
    work: [
      { kind: "thread", label: "Thread", available: true },
      { kind: "side-chat", label: "Side Chat", available: true },
    ],
    code: [
      { kind: "thread", label: "Thread", available: true },
      { kind: "side-chat", label: "Side Chat", available: true },
    ],
  },
  connectionStatus: "connected",
  environmentPresentation: {
    byTab: [],
    byMode: { chat: "hidden", work: "floating", code: "floating" },
  },
  settingsVersion: 0,
  workspaceVersion: 0,
  presentationVersion: 0,
});
const command = decodeShellCommand({
  kind: "replace-settings",
  windowId,
  expectedVersion: 0,
  settings,
});
const commandResult = decodeShellCommandResult({
  kind: "settings-replaced",
  settings,
  version: 1,
});

describe("shell client", () => {
  it("constructs the bootstrap URL and decodes a successful response", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(bootstrap));
    const client = createShellClient({
      baseUrl: "http://127.0.0.1:13773/",
      fetch,
      windowCapability: capability,
    });

    await expect(client.bootstrap()).resolves.toEqual(bootstrap);
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:13773/api/shell/bootstrap", {
      method: "POST",
      headers: { "x-octant-window-capability": capability },
    });
  });

  it("posts the encoded command body and decodes a successful response", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(commandResult));
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    await expect(client.execute(command)).resolves.toEqual(commandResult);
    expect(fetch).toHaveBeenCalledWith("http://localhost:13773/api/shell/commands", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      },
      body: JSON.stringify(command),
    });
  });

  it("posts one strict atomic split-pane command without transport decomposition", async () => {
    const dockCommand = decodeShellCommand({
      kind: "apply-workspace-operation",
      windowId,
      expectedVersion: 0,
      operation: {
        kind: "split-pane",
        mode: "code",
        targetPaneId: "00000000-0000-4000-8000-000000000541",
        surface: {
          kind: "welcome",
          id: "00000000-0000-4000-8000-000000000533",
          mode: "code",
          title: "code welcome",
        },
        splitNodeId: "00000000-0000-4000-8000-000000000551",
        newPaneNodeId: "00000000-0000-4000-8000-000000000552",
        newPaneId: "00000000-0000-4000-8000-000000000553",
        orientation: "horizontal",
        placement: "after",
        ratio: 0.5,
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(commandResult));
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    await client.execute(dockCommand);

    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(dockCommand);
  });

  it("rejects a malformed success response without exposing its body", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ ...commandResult, version: "do not expose" }),
    );
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    const failure = await rejectedFailure(client.execute(command));
    expect(failure).toMatchObject({
      category: "unavailable",
      message: "Shell service returned an invalid response.",
    });
    expect(failure.message).not.toContain("do not expose");
  });

  it("propagates a schema-decoded conflict with version details", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(
        {
          category: "conflict",
          message: "Reload authoritative state.",
          expectedVersion: 3,
          actualVersion: 4,
        },
        { status: 409 },
      ),
    );
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    await expect(client.execute(command)).rejects.toMatchObject({
      category: "conflict",
      message: "Reload authoritative state.",
      expectedVersion: 3,
      actualVersion: 4,
    });
  });

  it("rejects a malformed failure response without exposing its body", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(
        { category: "do not expose", message: "private server detail" },
        { status: 503 },
      ),
    );
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    const failure = await rejectedFailure(client.bootstrap());
    expect(failure).toMatchObject({
      category: "unavailable",
      message: "Shell service returned an invalid response.",
    });
    expect(failure.message).not.toContain("private server detail");
    expect(failure.message).not.toContain("do not expose");
  });

  it("keeps a server-declared invalid command as a definite rejection", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ category: "invalid", message: "Command rejected." }, { status: 400 }),
    );
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    await expect(client.execute(command)).rejects.toMatchObject({
      category: "invalid",
      message: "Command rejected.",
    });
  });

  it("normalizes unavailable transport without exposing the network error", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("connect ECONNREFUSED token=private");
    });
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    const failure = await rejectedFailure(client.bootstrap());
    expect(failure).toMatchObject({
      category: "unavailable",
      message: "Octant shell service is unavailable.",
    });
    expect(failure.message).not.toContain("ECONNREFUSED");
    expect(failure.message).not.toContain("private");
  });

  it("normalizes an aborted request to an actionable unavailable failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new DOMException("private abort reason", "AbortError");
    });
    const client = createShellClient({
      baseUrl: "http://localhost:13773",
      fetch,
      windowCapability: capability,
    });

    const failure = await rejectedFailure(client.bootstrap());
    expect(failure).toMatchObject({
      category: "unavailable",
      message: "Shell request was aborted.",
    });
    expect(failure.message).not.toContain("private abort reason");
  });
});

async function rejectedFailure(request: Promise<unknown>): Promise<ShellClientFailure> {
  try {
    await request;
  } catch (error) {
    expect(error).toBeInstanceOf(ShellClientFailure);
    return error as ShellClientFailure;
  }
  throw new Error("Expected shell request to reject.");
}

function pane(seed: string, mode: ThreadRoute) {
  return {
    kind: "pane" as const,
    nodeId: seed,
    paneId: seed.replace(/.$/, "2"),
    surface: {
      kind: "welcome" as const,
      id: seed.replace(/.$/, "3"),
      mode,
      title: `${mode} welcome`,
    },
  };
}
