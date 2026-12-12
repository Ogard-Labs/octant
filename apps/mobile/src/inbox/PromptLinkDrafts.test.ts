// @vitest-environment jsdom
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import type { MobilePromptLinkTarget } from "../notifications/deepLinks";
import { MobileThreadsProvider } from "./MobileThreadsContext";
import { NewThreadProvider, useNewThreadPage } from "./NewThreadContext";

const projectAId = "20000000-0000-4000-8000-000000000021";
const projectBId = "20000000-0000-4000-8000-000000000022";

const {
  listInbox,
  codeProjects,
  workProjects,
  modelsState,
  discardPickedCopy,
  pasteImage,
  attachControls,
} = vi.hoisted(() => ({
  listInbox: vi.fn(async () => ({ rows: [] })),
  codeProjects: vi.fn(async () => [
    {
      projectId: "20000000-0000-4000-8000-000000000021",
      name: "Alpha",
      connectedRepository: "ogard-labs/alpha",
    },
    {
      projectId: "20000000-0000-4000-8000-000000000022",
      name: "Beta",
      connectedRepository: "ogard-labs/beta",
    },
  ]),
  workProjects: vi.fn(async () => []),
  modelsState: {
    value: {
      options: [
        {
          id: "10000000-0000-4000-8000-000000000001::gpt-5",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
          label: "GPT-5",
          detail: "OpenAI",
          driverKind: "codex",
          attachmentModalities: ["image"],
        },
        {
          id: "10000000-0000-4000-8000-000000000002::sonnet",
          providerInstanceId: "10000000-0000-4000-8000-000000000002",
          modelId: "sonnet",
          label: "Sonnet",
          detail: "Anthropic",
          driverKind: "claude",
          attachmentModalities: ["image"],
        },
      ],
      providerDirectory: [],
      loading: false,
      loaded: true,
      error: undefined,
      refresh: async () => undefined,
    },
  },
  discardPickedCopy: vi.fn(),
  pasteImage: vi.fn(async () => ({
    status: "picked" as const,
    displayName: "diagram.png",
    mediaType: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  })),
  attachControls: {
    onPasteImage: undefined as (() => void) | undefined,
  },
}));

vi.mock("../outbox/OutboxContext", () => ({
  OutboxProvider: (props: { readonly children: unknown }) => props.children,
  useOutbox: () => ({ waitingFor: () => [] }),
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: listInbox,
  fetchMobileWorkProjects: workProjects,
  fetchMobileCodeProjects: codeProjects,
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));
vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => modelsState.value,
}));
vi.mock("../ui/AttachSourceSheet", () => ({
  AttachSourceSheet: (props: { readonly onPasteImage?: () => void }) => {
    attachControls.onPasteImage = props.onPasteImage;
    return null;
  },
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
vi.mock("./thread/pickAttachment", () => ({
  pickAttachment: async () => ({
    status: "picked",
    uri: "file:///tmp/attached-photo.png",
    fileName: "attached-photo.png",
    mediaType: "image/png",
  }),
  pasteClipboardImage: pasteImage,
  discardPickedCopy,
}));

const hostId = "11111111-1111-4111-8111-111111111111";
const standing = {
  deviceId: "33333333-3333-4333-8333-333333333333",
  deviceLabel: "Phone",
  origin: "https://mac.example.test",
  credentialGeneration: 1,
  createdAt: "2026-11-23T00:00:00.000Z",
  expiresAt: "2026-12-23T00:00:00.000Z",
  lastSeenAt: "2026-11-23T07:00:00.000Z",
  state: "active",
  actsAsHostPerson: true,
  accessLevel: "full" as const,
};
const hostTransport: MobileRemoteTransport = {
  hostId,
  authenticatedFetch: vi.fn(async () => Response.json(standing)),
};
const mockSession = {
  environment: { kind: "live" },
  hosts: [{ hostId, label: "Mac", hostKeyFingerprint: "fp", keyId: "k" }],
  hostsLoaded: true,
  health: [{ hostId, label: "Mac", kind: "ready" }],
  placementHostId: hostId,
  inboxHostFilter: "all",
  setInboxHostFilter: vi.fn(),
  setPlacementHostId: vi.fn(),
  refreshHosts: vi.fn(),
  transport: hostTransport,
  transports: [hostTransport],
  transportForHost: () => hostTransport,
};
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => mockSession,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  vi.clearAllMocks();
});

function Probe(props: { readonly onPage: (page: ReturnType<typeof useNewThreadPage>) => void }) {
  props.onPage(useNewThreadPage());
  return null;
}

async function mount(children: ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        SafeAreaProvider,
        {
          initialMetrics: {
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, left: 0, right: 0, bottom: 0 },
          },
        },
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(MobileThreadsProvider, { children }),
        }),
      ),
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return container;
}

describe("prompt links in NewThreadContext", () => {
  it("asks before replacing an open draft, retains the displaced draft, and isolates staged attachments", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    const onPromptLinkOpened = vi.fn();

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      triggerLink = setLink;
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => {
          onPromptLinkOpened();
          setLink(undefined);
        },
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));
    expect(page).toBeDefined();

    // User types a draft and attaches an image in Chat.
    await act(async () => {
      page?.onChangePrompt("My unsent local draft");
      attachControls.onPasteImage?.();
    });
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);

    // Incoming prompt link must NOT silently discard the unsent draft or its attachment.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Linked prompt from URL",
        removedHiddenChars: 1,
        projectId: projectBId,
      });
    });
    expect(onPromptLinkOpened).toHaveBeenCalledTimes(1);
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.pendingPromptLink?.prompt).toBe("Linked prompt from URL");

    // Keeping current draft leaves everything untouched.
    await act(async () => {
      page?.pendingPromptLink?.onKeep();
    });
    expect(page?.pendingPromptLink).toBeUndefined();
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.savedDrafts).toHaveLength(0);

    // Re-opening link and confirming replacement moves the displaced draft + attachment into savedDrafts
    // and leaves the incoming linked prompt with zero inherited attachments.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Linked prompt from URL",
        removedHiddenChars: 1,
        projectId: projectBId,
      });
    });
    await act(async () => {
      page?.pendingPromptLink?.onReplace();
    });
    expect(page?.prompt).toBe("Linked prompt from URL");
    expect(page?.mode).toBe("code");
    expect(page?.attachments.held).toHaveLength(0);
    expect(page?.savedDrafts).toHaveLength(1);
    expect(page?.savedDrafts[0]?.prompt).toBe("My unsent local draft");
    expect(page?.savedDrafts[0]?.attachmentCount).toBe(1);
    expect(page?.draftNotice).toContain("Removed 1 hidden character");

    // Restoring the saved draft brings back both its text and attachment, retaining the linked prompt.
    await act(async () => {
      page?.savedDrafts[0]?.onRestore();
    });
    expect(page?.prompt).toBe("My unsent local draft");
    expect(page?.mode).toBe("chat");
    expect(page?.attachments.held).toHaveLength(1);
    expect(page?.savedDrafts[0]?.prompt).toBe("Linked prompt from URL");
  });

  it("consumes prompt-link project and model hints once so later reloads never reapply old selections", async () => {
    let page: ReturnType<typeof useNewThreadPage> | undefined;
    let triggerLink: ((link: MobilePromptLinkTarget | undefined) => void) | undefined;
    let forceRender: (() => void) | undefined;

    function Harness() {
      const [link, setLink] = useState<MobilePromptLinkTarget | undefined>();
      const [, setTick] = useState(0);
      triggerLink = setLink;
      forceRender = () => setTick((n) => n + 1);
      return createElement(NewThreadProvider, {
        onOpenPage: () => undefined,
        onOpenThread: () => undefined,
        promptLinkStart: link,
        onPromptLinkOpened: () => setLink(undefined),
        children: createElement(Probe, {
          onPage: (next) => {
            page = next;
          },
        }),
      });
    }

    await mount(createElement(Harness));

    // Open a Code prompt link selecting Beta project and Sonnet model on an empty composer.
    await act(async () => {
      triggerLink?.({
        mode: "code",
        prompt: "Audit beta",
        removedHiddenChars: 0,
        projectId: projectBId,
        provider: "claude",
        model: "sonnet",
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(page?.selectedProjectId).toBe(projectBId);
    expect(page?.modelLabel).toBe("Sonnet");

    // User switches to Alpha project.
    await act(async () => {
      page?.onSelectProject(projectAId);
    });
    expect(page?.selectedProjectId).toBe(projectAId);

    // Simulate a subsequent models array reload (new reference): Alpha must NOT revert to Beta!
    modelsState.value = {
      ...modelsState.value,
      options: [...modelsState.value.options],
    };
    await act(async () => {
      forceRender?.();
    });
    expect(page?.selectedProjectId).toBe(projectAId);
  });
});
