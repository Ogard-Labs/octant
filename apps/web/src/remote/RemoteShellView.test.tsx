import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it, vi } from "vitest";
import { useSyncExternalStore } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_AGENT_GRANT_LIMITS } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  createInMemoryDeviceKeyStore,
  createRemoteSessionBridge,
  mapBridgeStateToHostHealth,
  PLATFORM_LISTENER_TRUST,
} from "@octant/client-runtime";
import {
  createFakeRemoteServer,
  fingerprintFromPem,
  HOST_ID,
  HOST_KEY_FINGERPRINT,
  ORIGIN,
  TICKET_ID,
} from "../../../../packages/client-runtime/src/remoteConnectionFixtures";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { continuationLink } from "../continuity/continuationLink";
import { makeSnapshot } from "../settings/hostUpdateManagement.test-support";
import { RemotePairingView } from "./RemotePairingView";
import { RemoteShellView } from "./RemoteShellView";
import { canvasFixture } from "../canvas/test-fixtures";
// The first Providers visit renders through Suspense. Load its module graph
// during test collection so a cold transform cannot outlast the first query.
import "../shell/SettingsView";

// The Canvas these tests open holds code, which colours itself through the
// editor's engine. The engine does not run in jsdom, and starting it can
// outlive the test and query a missing OS theme.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const hostId = decodeStableHostId(HOST_ID);
const now = "2026-08-03T00:00:00.000Z";
const providerInstanceId = "10000000-0000-4000-8000-000000000001";
const folderlessThreadId = "40000000-0000-4000-8000-000000000001";
const memoryProjectId = "30000000-0000-4000-8000-000000000001";

async function waitUntil(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for condition.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function pemFromPublicKey(publicKey: CryptoKey): Promise<string> {
  const spki = await crypto.subtle.exportKey("spki", publicKey);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(spki)));
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += 64) {
    lines.push(base64.slice(i, i + 64));
  }
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

const folderlessThread = {
  id: folderlessThreadId,
  projectId: memoryProjectId,
  title: "Planning from the phone",
  lifecycle: "active",
  providerInstanceId,
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be concise.",
  version: 1,
  createdAt: now,
  updatedAt: now,
};

const capabilities = {
  streaming: "supported",
  resume: "unsupported",
  interruption: "supported",
  approvals: "unsupported",
  userQuestions: "unsupported",
  reasoning: "supported",
  usage: "unavailable",
  toolActivity: "unsupported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "unavailable",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "unavailable",
  citations: "unavailable",
};

interface ProductRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly headers: Headers;
}

/** A fake host that answers the reads the remote workspace performs. */
const folderProjectId = "30000000-0000-4000-8000-000000000002";
const checkoutProjectId = "30000000-0000-4000-8000-000000000003";
const bindingRevisionId = "31000000-0000-4000-8000-000000000001";
const boundProject = {
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  binding: { canonicalRoot: "/repos/octant" },
  bindingRevisionId,
};
// What the fake host says of the checkout Project's Git remotes; a test may replace it.
let remoteFacts: { remotes: string[]; upstreamRemote?: string; defaultRemote?: string } = {
  remotes: ["upstream", "fork"],
  defaultRemote: "upstream",
};

const preparedCheckout = {
  id: "70000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  observedAt: now,
};

function answerProduct(
  seen: ProductRequest[],
  withCanvas = false,
  withToolPrompt = false,
  withBoundProjects = false,
) {
  let toolPromptAnswered = false;
  const createdWork: unknown[] = [];
  return (input: ProductRequest): Response => {
    seen.push(input);
    const { method, path, body } = input;
    if (method === "POST" && path === "/api/host-control/update") {
      return Response.json(makeSnapshot());
    }
    // The feed is refused so the test counts how many streams a browser asks for.
    if (method === "GET" && path === "/api/machine/changes") {
      return Response.json({ category: "unauthorized" }, { status: 403 });
    }
    if (withBoundProjects && method === "GET" && path === "/api/projects/bootstrap") {
      return Response.json({
        active: [
          { ...boundProject, id: folderProjectId, name: "Reports", type: "work" },
          {
            ...boundProject,
            id: checkoutProjectId,
            name: "Octant",
            type: "code",
            codeAccessPersistence: "current-session",
            connectedRepository: { host: "github.com", owner: "acme", repository: "octant" },
            defaultPermissionMode: "full-access",
          },
        ],
        archived: [],
        availability: [folderProjectId, checkoutProjectId].map((projectId) => ({
          projectId,
          status: "available",
          observedAt: now,
        })),
        memory: [],
      });
    }
    if (withBoundProjects && method === "GET" && path.startsWith("/api/work/")) {
      return Response.json({ threads: createdWork, runtime: [] });
    }
    if (withBoundProjects && method === "POST" && path === "/api/work/threads/commands") {
      const command = body as Record<string, unknown>;
      if (command.kind === WIRE_THREAD_COMMAND.folder.create) {
        const thread = {
          id: command.threadId,
          projectId: command.projectId,
          title: command.title,
          lifecycle: "active",
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          bindingRevisionId: command.bindingRevisionId,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        createdWork.push(thread);
        return Response.json({ kind: "thread-created", thread });
      }
    }
    if (withBoundProjects && method === "POST" && path === "/api/code/commands") {
      const command = body as Record<string, unknown>;
      if (command.kind === "get-worktree-remote-facts") {
        return Response.json({
          kind: "worktree-remote-facts-retrieved",
          projectId: checkoutProjectId,
          facts: remoteFacts,
        });
      }
      if (command.kind === "prepare-code-project-checkout") {
        return Response.json({
          kind: "checkout-prepared",
          bindingRevisionId,
          checkout: preparedCheckout,
        });
      }
      if (command.kind === WIRE_THREAD_COMMAND.checkout.create) {
        return Response.json({ kind: "thread-created", thread: command.thread });
      }
    }
    if (method === "POST" && path === "/api/extensions/snapshot") {
      return Response.json({ sequence: 1, snapshotAt: now, packages: [], collisions: [] });
    }
    if (withToolPrompt && method === "POST" && path === "/api/extensions/tool-approvals") {
      if ((body as { readonly kind?: string }).kind === "decide") {
        toolPromptAnswered = true;
        return Response.json({ accepted: true });
      }
      return Response.json(
        toolPromptAnswered
          ? []
          : [
              {
                approvalId: "70000000-0000-4000-8000-000000000001",
                threadId: folderlessThreadId,
                projectId: memoryProjectId,
                extensionId: "70000000-0000-4000-8000-000000000002",
                packageId: "70000000-0000-4000-8000-000000000003",
                componentId: "server",
                serverName: "notes",
                providerToolName: "plugin__notes__search",
                mcpToolName: "search",
                inputJson: '{"q":"plan"}',
                requestedAt: now,
                rememberable: true,
                answerCovers: "server",
              },
            ],
      );
    }
    if (method === "GET" && path === "/api/canvas/thread-reference-cards") {
      return Response.json({
        mode: "chat",
        threadId: folderlessThreadId,
        projectId: memoryProjectId,
        cards: withCanvas
          ? [
              {
                schemaVersion: 1,
                kind: "canvas-reference-card",
                cardId: "20000000-0000-4000-8000-000000000001",
                canvasId: "20000000-0000-4000-8000-000000000002",
                versionId: "20000000-0000-4000-8000-000000000003",
                title: canvasFixture.title,
                scope: {
                  hostId: "local",
                  mode: "chat",
                  workspace: { kind: "chat-virtual", projectId: memoryProjectId },
                },
                originThreadId: folderlessThreadId,
                status: "ready",
                authority: {
                  filesystem: false,
                  shell: false,
                  git: false,
                  network: false,
                  tools: true,
                  subagents: false,
                  executionPolicy: "plan",
                  permissionPersistence: "current-session",
                },
                actorId: "99999999-9999-4999-8999-999999999999",
                providerInstanceId,
                modelId: "model-a",
                createdAt: now,
                actionCount: 0,
              },
            ]
          : [],
      });
    }
    if (withCanvas && method === "GET" && path === "/api/canvas/get") {
      return Response.json({
        kind: "ready",
        workspace: { kind: "chat-virtual", projectId: memoryProjectId },
        version: {
          schemaVersion: 1,
          canvasId: "20000000-0000-4000-8000-000000000002",
          versionId: "20000000-0000-4000-8000-000000000003",
          sequence: 1,
          definition: canvasFixture,
          createdBy: { kind: "local-user", actorId: "99999999-9999-4999-8999-999999999999" },
          createdAt: now,
        },
      });
    }
    if (withCanvas && method === "GET" && path === "/api/canvas/history") {
      return Response.json({
        kind: "ready",
        history: {
          canvasId: "20000000-0000-4000-8000-000000000002",
          currentVersionId: "20000000-0000-4000-8000-000000000003",
          entries: [],
        },
      });
    }
    if (withCanvas && method === "GET" && path === "/api/canvas/public-shares") {
      return Response.json({
        schemaVersion: 1,
        kind: "canvas-public-share-list",
        canvasId: "20000000-0000-4000-8000-000000000002",
        enabled: true,
        serviceUrl: "https://shares.example.test",
        shares: [
          {
            publicShareId: "AAAAAAAAAAAAAAAAAAAAAA",
            canvasId: "20000000-0000-4000-8000-000000000002",
            url: "https://shares.example.test/s/AAAAAAAAAAAAAAAAAAAAAA",
            serviceUrl: "https://shares.example.test",
            versionId: "20000000-0000-4000-8000-000000000003",
            sequence: 1,
            publishedAt: now,
            updatedAt: now,
            expiresAt: null,
            passwordProtected: false,
            status: "active",
          },
        ],
      });
    }
    if (method === "GET" && path === "/api/chat/bootstrap") {
      return Response.json({
        settings: {
          defaultProviderInstanceId: providerInstanceId,
          defaultModelId: "model-a",
          defaultResearchEnabled: false,
          defaultResearchRouting: "automatic",
          defaultPersonalityInstructions: "Be concise.",
          version: 1,
          updatedAt: now,
        },
        threads: [folderlessThread],
      });
    }
    if (method === "GET" && path === "/api/chat/navigation") {
      return Response.json({
        threads: [
          {
            id: folderlessThreadId,
            title: folderlessThread.title,
            providerInstanceId,
            updatedAt: now,
            lastSequence: 1,
          },
        ],
      });
    }
    if (method === "GET" && path === `/api/chat/threads/${folderlessThreadId}`) {
      return Response.json({
        thread: folderlessThread,
        turns: [],
        lastSequence: 1,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      });
    }
    if (method === "GET" && path === `/api/chat/threads/${folderlessThreadId}/events`) {
      return new Response("", {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    }
    if (method === "POST" && path === "/api/chat/commands") {
      const command = body as { readonly kind?: string };
      if (command.kind === WIRE_THREAD_COMMAND.text.sendTurn) {
        return Response.json({
          kind: "turn-created",
          turn: {
            id: "90000000-0000-4000-8000-000000000001",
            threadId: folderlessThreadId,
            sequence: 1,
            userMessageRef: {
              contentId: "90000000-0000-4000-8000-000000000002",
              digest: "a".repeat(64),
              byteLength: 5,
            },
            attachmentIds: [],
            attempts: [],
            createdAt: now,
          },
        });
      }
      return Response.json(
        { category: "invalid", message: "Unexpected command." },
        { status: 400 },
      );
    }
    if (
      method === "GET" &&
      (path === "/api/work/threads/bootstrap" || path === "/api/work/navigation")
    ) {
      const folderThread = {
        id: "20000000-0000-4000-8000-000000000001",
        projectId: "30000000-0000-4000-8000-000000000002",
        title: "Remote Work",
        lifecycle: "active",
        providerInstanceId,
        modelId: "model-a",
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      return Response.json({
        threads: [folderThread],
        runtime: [],
      });
    }
    if (method === "GET" && path === "/api/code/bootstrap") {
      return Response.json({
        settings: {
          defaultExecutionPolicy: "plan",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: now,
        },
        threads: [],
        checkouts: [],
        activity: [],
      });
    }
    if (method === "GET" && path === "/api/providers/bootstrap") {
      return Response.json({
        instances: [
          {
            id: providerInstanceId,
            displayName: "Codex local",
            driverKind: "codex",
            configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
            enabled: true,
            environmentPolicy: "inherit-host",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          // Signs in with a subscription, so the Providers page asks the
          // host's credential store whether its grant is stored.
          {
            id: "10000000-0000-4000-8000-000000000002",
            displayName: "Claude personal",
            driverKind: "claude",
            configuration: {
              kind: "claude-agent-sdk",
              binaryPath: "/opt/homebrew/bin/claude",
              authentication: "subscription",
            },
            enabled: true,
            environmentPolicy: "inherit-host",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        ],
        defaults: { permissionPersistence: "current-session", version: 1 },
        observedStates: [
          {
            instanceId: providerInstanceId,
            readiness: "ready",
            processState: "running",
            models: [
              {
                id: "model-a",
                displayName: "Model A",
                source: "discovered",
                verification: "verified",
                reasoning: "supported",
                inputModalities: ["text"],
                options: [],
              },
            ],
            capabilities,
            observedAt: now,
          },
        ],
      });
    }
    if (method === "GET" && path === "/api/active-work") {
      return Response.json({
        rows: [
          {
            kind: "thread",
            mode: "work",
            threadId: "20000000-0000-4000-8000-000000000001",
            title: "Remote Work",
            projectName: "Reports",
            board: { status: "waiting", reason: "awaiting-input" },
            pullRequests: [],
            issues: [],
            updatedAt: now,
          },
        ],
        truncated: false,
      });
    }
    if (method === "GET" && path === "/api/replica-sync/status") {
      return Response.json({
        kind: "replica-sync-status",
        thisComputer: "founder",
        members: [
          {
            displayName: "Studio Mac",
            role: { kind: "founder" },
            revoked: false,
            left: false,
            thisComputer: true,
          },
        ],
        status: {
          lastPublish: { kind: "not-available" },
          lastPull: { kind: "not-available" },
          queued: { kind: "not-available" },
        },
      });
    }
    if (method === "GET" && path === "/api/projects/bootstrap") {
      return Response.json({
        active: [
          {
            id: memoryProjectId,
            name: "Remote Chat",
            lifecycle: "active",
            pinned: true,
            rank: "0/1",
            version: 1,
            createdAt: now,
            updatedAt: now,
            type: "chat",
          },
        ],
        archived: [],
        availability: [],
        memory: [],
      });
    }
    if (method === "GET" && path === "/api/diagnostics/bundle/preview") {
      return Response.json({
        bundleVersion: 1,
        generatedAt: now,
        sections: [
          {
            id: "providers",
            title: "Providers",
            includes: "Each enabled provider by kind.",
            entries: 2,
            available: true,
          },
        ],
        neverIncluded: ["Messages, prompts, replies, or notes."],
      });
    }
    if (method === "POST" && path === "/api/diagnostics/bundle") {
      return Response.json({
        kind: "exported",
        files: [{ path: "readme.txt", contents: "Octant support bundle" }],
        receipt: {
          bundleId: "00000000-0000-4000-8000-000000000001",
          exportedAt: now,
          destinationCategory: "browser-download",
          sections: ["providers"],
          fileCount: 1,
          byteCount: 21,
        },
      });
    }
    if (method === "GET" && path === "/api/agent-grants") {
      return Response.json({ kind: "grants", grants: [agentGrantView] });
    }
    return Response.json(
      { category: "unavailable", message: "Not on this host." },
      { status: 404 },
    );
  };
}

const agentGrantView = {
  grant: {
    grantId: "63000000-0000-4000-8000-000000000001",
    scopeId: "63000000-0000-4000-8000-000000000003",
    name: "Home bot",
    scope: {
      projects: [],
      modes: ["code"],
      highestLevel: "ask-first",
      threads: "own",
      tools: ["start_work", "read_thread"],
      limits: DEFAULT_AGENT_GRANT_LIMITS,
      direct: false,
    },
    state: "active",
    generation: 1,
    keys: [],
    createdAt: "2026-11-11T10:00:00.000Z",
    expiresAt: "2026-12-11T10:00:00.000Z",
  },
  pendingClaims: [],
  directKey: false,
  threadsStarted: 0,
  turnsToday: 0,
};

async function readyBridge(
  seen: ProductRequest[] = [],
  withCanvas = false,
  actsAsHostPerson?: boolean,
  withToolPrompt = false,
  withBoundProjects = false,
  accessLevel?: "read-only" | "approve-and-steer" | (() => "read-only" | "full"),
) {
  const handleProductRequest = answerProduct(seen, withCanvas, withToolPrompt, withBoundProjects);
  const server = createFakeRemoteServer(
    typeof accessLevel === "function"
      ? {
          handleProductRequest,
          get accessLevel() {
            return accessLevel();
          },
          get actsAsHostPerson() {
            return accessLevel() === "full";
          },
        }
      : {
          handleProductRequest,
          ...(actsAsHostPerson === undefined ? {} : { actsAsHostPerson }),
          ...(accessLevel === undefined ? {} : { accessLevel }),
        },
  );
  const pairingStore = createInMemoryDeviceKeyStore();
  const keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pem = await pemFromPublicKey(keyPair.publicKey);
  const deviceId = "22222222-2222-4222-8222-222222222222";
  server.registerDevice({
    deviceId,
    publicKeyPem: pem,
    fingerprint: fingerprintFromPem(pem),
  });
  const deviceKeyId = await pairingStore.set(keyPair, { origin: ORIGIN, hostId, deviceId });
  const bridge = createRemoteSessionBridge({
    fetch: server.fetch,
    deviceKeyStore: pairingStore,
  });
  bridge.connect({
    ticketId: TICKET_ID,
    hostId,
    deviceId,
    credentialGeneration: 1,
    deviceKeyId,
    origin: ORIGIN,
    hostKeyFingerprint: HOST_KEY_FINGERPRINT,
    listenerTrust: PLATFORM_LISTENER_TRUST,
  });
  await waitUntil(() => bridge.getState().kind === "ready");
  return { bridge, server, pairingStore, deviceKeyId, deviceId };
}

describe("RemoteShellView", () => {
  it("opens a moved thread only in a paired browser and preserves its read-only access", async () => {
    const seen: ProductRequest[] = [];
    const { bridge, server, pairingStore, deviceId, deviceKeyId } = await readyBridge(
      seen,
      false,
      false,
      false,
      true,
      "read-only",
    );
    bridge.disconnect();
    await pairingStore.updateMetadata(deviceKeyId, {
      deviceId,
      credentialGeneration: 1,
      hostKeyFingerprint: HOST_KEY_FINGERPRINT,
      listenerTrust: PLATFORM_LISTENER_TRUST,
    });
    const url = continuationLink(ORIGIN, "chat", folderlessThreadId);
    if (!url) throw new Error("No continuation link.");
    const before = window.location.href;
    window.history.replaceState(null, "", "/" + new URL(url).search);
    const other = createRemoteSessionBridge({
      fetch: server.fetch,
      deviceKeyStore: createInMemoryDeviceKeyStore(),
    });
    const saved = createRemoteSessionBridge({ fetch: server.fetch, deviceKeyStore: pairingStore });
    try {
      const unpaired = render(<RemotePairingView baseUrl={ORIGIN} sessionClient={other} />);
      expect(
        await screen.findByRole("heading", { name: "Pair this browser with Octant" }),
      ).toBeVisible();
      expect(seen).toEqual([]);
      expect(screen.queryByText(folderlessThread.title)).toBeNull();
      unpaired.unmount();
      const paired = render(<RemotePairingView baseUrl={ORIGIN} sessionClient={saved} />);
      try {
        expect(
          await screen.findByRole("region", { name: "Conversation" }, { timeout: 10000 }),
        ).toBeVisible();
        expect(
          seen.some(
            (r) => r.method === "GET" && r.path === "/api/chat/threads/" + folderlessThreadId,
          ),
        ).toBe(true);
        expect(screen.queryByRole("textbox", { name: /message/i })).toBeNull();
        expect(seen.some((r) => r.path === "/api/chat/commands")).toBe(false);
      } finally {
        paired.unmount();
      }
    } finally {
      window.history.replaceState(null, "", before);
      other.disconnect();
      saved.disconnect();
    }
  }, 20000);

  it("opens the paired desktop workspace without browser management controls", async () => {
    const { bridge } = await readyBridge();
    const page = render(
      <RemoteShellView pairedDesktop bridge={bridge} origin={ORIGIN} onReset={vi.fn()} />,
    );
    try {
      expect(await screen.findByRole("navigation", { name: "Thread list" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "End remote session" })).toBeNull();
      expect(screen.queryByRole("note", { name: "Only on that computer" })).toBeNull();
    } finally {
      page.unmount();
      bridge.disconnect();
    }
  });

  it("offers remote setup and thread rules on a client-only paired desktop at Full standing", async () => {
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    const page = render(
      <RemoteShellView pairedDesktop bridge={bridge} origin={ORIGIN} onReset={vi.fn()} />,
    );
    try {
      const settings = await screen.findByRole("region", { name: "Computer settings" });
      expect(within(settings).getByRole("button", { name: "Providers" })).toBeInTheDocument();
      expect(within(settings).queryByRole("button", { name: "Paired devices" })).toBeNull();
      for (const name of [
        "Updates",
        "Sync",
        "Orchestration",
        "Navigator & background tasks",
        "Threads",
        "Compaction",
      ])
        expect(within(settings).getByRole("button", { name })).toBeInTheDocument();
      expect(within(settings).queryByRole("button", { name: "Extensions" })).toBeNull();
    } finally {
      page.unmount();
      bridge.disconnect();
    }
  });

  it("opens an app's sign-in approval from the sign-in page's link, which stays at the web app's root", async () => {
    // The packaged web app loads its scripts relative to the page, so only a
    // link at the root reaches a page that runs.
    globalThis.history.replaceState(null, "", "/?appSignIn=AAAAAAAAAAAAAAAAAAAAAA");
    const { bridge } = await readyBridge();
    const page = render(<RemoteShellView bridge={bridge} origin={ORIGIN} onReset={vi.fn()} />);
    try {
      // This fake host keeps no sign-ins, so the screen says the one named is not waiting.
      expect(await screen.findByText("This sign-in is not waiting")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Thread list" })).toBeNull();
    } finally {
      page.unmount();
      bridge.disconnect();
      globalThis.history.replaceState(null, "", "/");
    }
  });

  it("a failed connection names the stage that stopped it, shows next steps and copies the report", async () => {
    // A browser's fetch hides why it failed, so the transport stages read unknown.
    const bridge = createRemoteSessionBridge({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
      deviceKeyStore: createInMemoryDeviceKeyStore(),
    });
    bridge.connect({
      ticketId: TICKET_ID,
      hostId,
      deviceId: "22222222-2222-4222-8222-222222222222",
      credentialGeneration: 1,
      deviceKeyId: "missing-key",
      origin: ORIGIN,
      hostKeyFingerprint: HOST_KEY_FINGERPRINT,
      listenerTrust: PLATFORM_LISTENER_TRUST,
    });
    await waitUntil(() => bridge.getState().kind === "unavailable");
    const user = userEvent.setup();
    const writeText = vi.fn(async (_value: string) => undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      expect(await screen.findByText(/^Stopped at:/)).toHaveTextContent(
        "Stopped at: Connecting (this window can't see which step)",
      );
      expect(screen.getByText(/Octant is running on it/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Copy connection report" }));
      expect(await screen.findByText("Report copied.")).toBeVisible();
      const report = writeText.mock.calls[0]?.[0] ?? "";
      expect(report).toContain("Octant connection report");
      expect(report).toContain("address: unknown");
      expect(report).not.toContain(new URL(ORIGIN).hostname);
    } finally {
      if (clipboard === undefined) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", clipboard);
      bridge.disconnect();
    }
  });

  it("passes a local credential cleanup warning after revocation unmounts the shell", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge();
    const onReset = vi.fn();
    vi.spyOn(bridge, "forgetDeviceKey").mockRejectedValueOnce(
      new Error("Local credential cleanup failed."),
    );
    function PairedShell() {
      const state = useSyncExternalStore(bridge.subscribe, bridge.getState);
      return state.kind === "ready" ? (
        <RemoteShellView bridge={bridge} onReset={onReset} />
      ) : (
        <div>Pairing entry</div>
      );
    }
    render(<PairedShell />);

    await user.click(await screen.findByRole("button", { name: "Revoke this device…" }));
    const revokeSelfDialog = await screen.findByRole("dialog", { name: "Revoke this device?" });
    await user.click(within(revokeSelfDialog).getByRole("button", { name: "Revoke device" }));
    expect(await screen.findByText("Pairing entry")).toBeInTheDocument();

    await waitFor(() =>
      expect(onReset).toHaveBeenCalledWith(
        "Remote device was revoked, but this browser could not remove its local credential.",
      ),
    );
  });

  it("opens a text thread from the paired host and sends a real turn over the remote session", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge, server } = await readyBridge(
      seen,
      false,
      false,
      false,
      false,
      "approve-and-steer",
    );
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    expect(await screen.findByText("This Mac")).toBeInTheDocument();
    expect(mapBridgeStateToHostHealth(bridge.getState())).toBe("healthy");

    const list = await screen.findByRole("navigation", { name: "Thread list" });
    await user.click(await within(list).findByRole("button", { name: "Planning from the phone" }));

    const composer = await screen.findByRole("textbox", { name: /message/i }, { timeout: 5000 });
    await user.type(composer, "Hello");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(
        seen.some(
          (request) =>
            request.method === "POST" &&
            request.path === "/api/chat/commands" &&
            (request.body as { kind?: string }).kind === WIRE_THREAD_COMMAND.text.sendTurn,
        ),
      ).toBe(true);
    });
    expect(server.productProofVerified()).toBe(true);
    for (const request of seen) {
      expect(request.headers.get("x-octant-window-capability")).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /verify .* mutation/i })).not.toBeInTheDocument();
  });

  it("lists the host's active work in a paired browser and opens a row in its own mode there", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={() => undefined} />);

    const toggle = await screen.findByRole("button", { name: "Active work" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(seen.some((request) => request.path === "/api/active-work")).toBe(false);
    await user.click(toggle);
    // The panel is its own chunk, loaded on this click.
    const waiting = await screen.findByRole(
      "region",
      { name: "Needs you (1)" },
      { timeout: 10_000 },
    );
    expect(within(waiting).getByText("Waiting for a decision or answer")).toBeVisible();

    await user.click(within(waiting).getByRole("button", { name: /Remote Work/ }));
    expect(screen.queryByRole("region", { name: "Needs you (1)" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remote Work" })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
  });

  it("opens one change feed for a browser the host's own person paired and none for a read-only browser", async () => {
    const feedRequests = (seen: ProductRequest[]) =>
      seen.filter((request) => request.path === "/api/machine/changes").length;

    const person: ProductRequest[] = [];
    const personBridge = (await readyBridge(person, false, true)).bridge;
    const personView = render(<RemoteShellView bridge={personBridge} onReset={() => undefined} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Active work" }));
    await screen.findByRole("region", { name: "Needs you (1)" }, { timeout: 10_000 });
    await waitFor(() => expect(feedRequests(person)).toBe(1), { timeout: 10_000 });
    // The workspace, active work and change notices share that one stream, and
    // a refused one is not asked for again.
    await new Promise((settle) => setTimeout(settle, 800));
    expect(feedRequests(person)).toBe(1);
    personView.unmount();

    const restricted: ProductRequest[] = [];
    const restrictedBridge = (
      await readyBridge(restricted, false, false, false, false, "read-only")
    ).bridge;
    render(<RemoteShellView bridge={restrictedBridge} onReset={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "Active work" }));
    await screen.findByRole("region", { name: "Active work" });
    await new Promise((settle) => setTimeout(settle, 800));
    expect(feedRequests(restricted)).toBe(0);
  }, 30_000);

  it("keeps the open thread's workspace mounted when active work opens it again", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={() => undefined} />);
    const openFromActiveWork = async () => {
      await user.click(await screen.findByRole("button", { name: "Active work" }));
      const waiting = await screen.findByRole(
        "region",
        { name: "Needs you (1)" },
        { timeout: 10_000 },
      );
      await user.click(within(waiting).getByRole("button", { name: /Remote Work/ }));
    };
    await openFromActiveWork();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remote Work" })).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    // A workspace mounted afresh draws new elements, so the same ones still
    // in the page show it was kept. Counting its requests instead raced the
    // first open's own late reads under load.
    const workspace = await screen.findByRole(
      "region",
      { name: "Thread workspace" },
      { timeout: 10_000 },
    );
    await openFromActiveWork();
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Active work" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("region", { name: "Thread workspace" })).toBe(workspace);
    expect(screen.getByRole("button", { name: "Remote Work" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  }, 30_000);

  it("lets a read-only browser watch Chat without offering sends, approval, or thread creation", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge([], false, false, true, true, "read-only");
    try {
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      const list = await screen.findByRole("navigation", { name: "Thread list" });
      await user.click(await within(list).findByRole("button", { name: folderlessThread.title }));

      expect(await screen.findByRole("region", { name: "Conversation" })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: /message/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "New thread" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();

      expect(
        within(list).queryByRole("textbox", { name: "First message" }),
      ).not.toBeInTheDocument();
    } finally {
      bridge.disconnect();
    }
  });

  it("reads a thread's Browser prompts and captures for a browser the host's own person paired, and for no other", async () => {
    const user = userEvent.setup();
    const browserReads = async (person: boolean) => {
      const seen: ProductRequest[] = [];
      const { bridge } = await readyBridge(
        seen,
        false,
        person,
        true,
        true,
        person ? undefined : "approve-and-steer",
      );
      try {
        const view = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
        const list = await screen.findByRole("navigation", { name: "Thread list" });
        await user.click(await within(list).findByRole("button", { name: folderlessThread.title }));
        await screen.findByRole("region", { name: "Conversation" });
        await new Promise((resolve) => setTimeout(resolve, 300));
        view.unmount();
        return seen
          .map((request) => request.path)
          .filter((path) => path.startsWith("/api/browser/"));
      } finally {
        bridge.disconnect();
      }
    };
    expect(await browserReads(true)).toContain("/api/browser/approvals");
    expect(await browserReads(false)).toEqual([]);
  });

  it("updates an open browser when the host changes its device access level", async () => {
    const user = userEvent.setup();
    let level: "read-only" | "full" = "read-only";
    const { bridge, server } = await readyBridge([], false, false, true, true, () => level);
    const sessionId = server.issuedSessionId();
    try {
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      const list = await screen.findByRole("navigation", { name: "Thread list" });
      await user.click(await within(list).findByRole("button", { name: folderlessThread.title }));
      await screen.findByRole("region", { name: "Conversation" });
      expect(screen.queryByRole("textbox", { name: /message/i })).not.toBeInTheDocument();

      level = "full";
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await screen.findByRole("textbox", { name: /message/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New thread" })).toBeInTheDocument();

      level = "read-only";
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => {
        expect(screen.queryByRole("textbox", { name: /message/i })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "New thread" })).not.toBeInTheDocument();
      });
      expect(server.issuedSessionId()).toBe(sessionId);
    } finally {
      bridge.disconnect();
    }
  });

  it("shows a level changed on the computer in the open device panel", async () => {
    let level: "read-only" | "full" = "read-only";
    const { bridge } = await readyBridge([], false, false, false, false, () => level);
    try {
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      const panel = await screen.findByRole("region", { name: "This browser device" });
      expect(await within(panel).findByText("Read only")).toBeInTheDocument();
      expect(within(panel).getByText(/can read this computer but not change it/i)).toBeVisible();

      level = "full";
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await within(panel).findByText("Full")).toBeInTheDocument();
      expect(within(panel).queryByText("Read only")).not.toBeInTheDocument();
      expect(within(panel).queryByText(/not change it/i)).not.toBeInTheDocument();

      level = "read-only";
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await within(panel).findByText("Read only")).toBeInTheDocument();
      expect(within(panel).getByText(/can read this computer but not change it/i)).toBeVisible();
    } finally {
      bridge.disconnect();
    }
  });

  it("opens a paired Chat Canvas and copies its public link without owner controls or window authority", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge, server } = await readyBridge(seen, true);
    try {
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      const threads = await screen.findByRole("navigation", { name: "Thread list" });
      await user.click(
        await within(threads).findByRole("button", { name: folderlessThread.title }),
      );
      await user.click(await screen.findByRole("button", { name: "Thread actions" }));
      // The thread has a Canvas, so the menu shows it rather than a create form.
      await user.click(await screen.findByRole("menuitem", { name: "Show artifact" }));
      const canvas = await screen.findByRole("dialog", { name: canvasFixture.title });
      await within(canvas).findByText("Q3 Overview");
      // Share stands in the toolbar; the menu, when there is one, holds no
      // owner tools.
      const more = within(canvas).queryByRole("button", { name: "More artifact actions" });
      if (more !== null) {
        await user.click(more);
        expect(screen.queryByRole("menuitem", { name: "Refine…" })).not.toBeInTheDocument();
        expect(screen.queryByRole("menuitem", { name: "Export…" })).not.toBeInTheDocument();
        await user.keyboard("{Escape}");
      }
      await user.click(within(canvas).getByRole("button", { name: "Share" }));
      await user.click(await screen.findByRole("button", { name: "Copy link" }));
      expect(await navigator.clipboard.readText()).toBe(
        "https://shares.example.test/s/AAAAAAAAAAAAAAAAAAAAAA",
      );
      expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
      expect(server.productProofVerified()).toBe(true);
      const canvasRequests = seen.filter((request) => request.path.startsWith("/api/canvas/"));
      expect(canvasRequests.some((request) => request.path === "/api/canvas/public-shares")).toBe(
        true,
      );
      expect(
        canvasRequests.every(
          (request) =>
            request.method === "GET" && !request.headers.has("x-octant-window-capability"),
        ),
      ).toBe(true);
    } finally {
      bridge.disconnect();
    }
  });

  it("shows ordinary conversations in one list without a mode switch or separate Chat entry", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge([], false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
    const list = within(await screen.findByRole("navigation", { name: "Thread list" }));
    const oldChat = await list.findByRole("button", { name: folderlessThread.title });
    const oldWork = await list.findByRole("button", { name: "Remote Work" });
    expect(screen.queryByRole("button", { name: /^(Chat|Work|Code)$/ })).toBeNull();
    const newThread = await list.findByRole("button", { name: "New thread" });
    await waitFor(() => expect(newThread).toBeEnabled());
    await user.click(newThread);
    const draft = await list.findByRole("textbox", { name: "First message" });
    await user.type(draft, "Plan a trip");
    await user.click(oldChat);
    expect(oldChat).toHaveAttribute("aria-current", "true");
    await user.click(oldWork);
    expect(oldChat).not.toHaveAttribute("aria-current");
    expect(oldWork).toHaveAttribute("aria-current", "true");
    expect(draft).toHaveValue("Plan a trip");
    expect(screen.queryByRole("button", { name: /read code bootstrap/i })).not.toBeInTheDocument();
  });

  it("marks local-host-only surfaces unavailable without action buttons", async () => {
    const { bridge } = await readyBridge();
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    expect(await screen.findByText("Only on that computer")).toBeInTheDocument();
    expect(screen.getByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("Provider credentials")).toBeInTheDocument();
    expect(screen.getAllByText("Unavailable remotely").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByRole("button", { name: /approve/i })).not.toBeInTheDocument();
  });

  it("offers a browser the host's own person paired default access, and marks local only what the host forwards to no device", async () => {
    const { bridge } = await readyBridge([], false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const localOnly = await screen.findByRole("note", { name: "Only on that computer" });
    await waitFor(() => expect(within(localOnly).queryByText("Approvals")).toBeNull());
    expect(within(localOnly).queryByText("Extensions")).toBeNull();
    expect(within(localOnly).queryByText("Provider setup")).toBeNull();
    expect(within(localOnly).queryByText("Provider credentials")).toBeNull();
    expect(within(localOnly).queryByText("Host controls")).toBeNull();
    expect(within(localOnly).queryByText("Paired devices")).toBeNull();
    expect(within(localOnly).getByText("Remote listener")).toBeInTheDocument();
    expect(within(localOnly).queryByText(/cannot bind folders, approve tool use/)).toBeNull();

    const defaults = await screen.findByRole("region", { name: "Default access" });
    expect(
      await within(defaults).findByRole("combobox", { name: "Default access for new threads" }),
    ).toHaveTextContent("Plan");
  });

  it("offers a restricted session no default access setting, whether its host says so or does not say", async () => {
    for (const actsAsHostPerson of [false, undefined]) {
      const { bridge } = await readyBridge([], false, actsAsHostPerson);
      const { unmount } = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

      const localOnly = await screen.findByRole("note", { name: "Only on that computer" });
      expect(within(localOnly).getByText("Approvals")).toBeInTheDocument();
      expect(within(localOnly).getByText("Extensions")).toBeInTheDocument();
      await screen.findByRole("button", { name: folderlessThread.title });
      expect(screen.queryByRole("region", { name: "Default access" })).toBeNull();
      unmount();
    }
  });

  it("shows a waiting tool prompt to the host's own person, who may allow only this tool", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const list = await screen.findByRole("navigation", { name: "Thread list" });
    await user.click(await within(list).findByRole("button", { name: "Planning from the phone" }));
    expect(
      await screen.findByRole("button", { name: "Allow all tools of this server" }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Allow only this tool" }));

    await waitFor(() =>
      expect(
        seen
          .filter((request) => request.path === "/api/extensions/tool-approvals")
          .map((request) => request.body),
      ).toContainEqual({
        kind: "decide",
        approvalId: "70000000-0000-4000-8000-000000000001",
        decision: "approved",
        remember: true,
      }),
    );
  });

  it("shows a restricted session the tool prompt with one approval and a denial, and nothing to remember", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge([], false, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const list = await screen.findByRole("navigation", { name: "Thread list" });
    await user.click(await within(list).findByRole("button", { name: "Planning from the phone" }));
    expect(
      await screen.findByRole("button", { name: "Allow all tools of this server" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow only this tool" })).toBeNull();
  });

  it("keeps an unsent thread through reconnect but discards it when write access is removed", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    let level: "read-only" | "full" = "full";
    const { bridge } = await readyBridge(seen, false, true, false, true, () => level);
    const page = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
    try {
      const open = async () => {
        const button = await screen.findByRole("button", { name: "New thread" });
        await waitFor(() => expect(button).toBeEnabled());
        await user.click(button);
      };
      await open();
      await user.type(screen.getByRole("textbox", { name: "First message" }), "Draft a letter");
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Project for the new thread" }),
        "Reports",
      );
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Model for the new thread" }),
        /Model A/,
      );
      await chooseSelectFieldOption(
        user,
        screen.getByRole("combobox", { name: "Access for the new thread" }),
        "Plan",
      );
      act(() => bridge.connection()?.disconnect());
      await screen.findByText("Connection stale");
      act(() => bridge.reconnect());
      await waitFor(() => expect(bridge.getState().kind).toBe("ready"));
      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
          "Draft a letter",
        );
        expect(
          screen.getByRole("combobox", { name: "Project for the new thread" }),
        ).toHaveTextContent("Reports");
        expect(
          screen.getByRole("combobox", { name: "Model for the new thread" }),
        ).toHaveTextContent("Model A");
        expect(
          screen.getByRole("combobox", { name: "Access for the new thread" }),
        ).toHaveTextContent("Plan");
      });
      expect(
        seen.some(
          (request) =>
            (request.body as { kind?: string } | undefined)?.kind ===
            WIRE_THREAD_COMMAND.folder.create,
        ),
      ).toBe(false);

      level = "read-only";
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(screen.queryByRole("button", { name: "New thread" })).toBeNull());
      level = "full";
      document.dispatchEvent(new Event("visibilitychange"));
      await open();
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
    } finally {
      page.unmount();
      bridge.disconnect();
    }
  });

  it("follows the draft destination for access defaults while another conversation is selected", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge([], false, true, false, true);
    const page = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
    try {
      const list = within(await screen.findByRole("navigation", { name: "Thread list" }));
      const opener = await list.findByRole("button", { name: "New thread" });
      await waitFor(() => expect(opener).toBeEnabled());
      await user.click(opener);
      const project = list.getByRole("combobox", { name: "Project for the new thread" });
      const defaults = () => within(screen.getByRole("region", { name: "Default access" }));
      await chooseSelectFieldOption(user, project, "Reports");
      expect(await defaults().findByText("Reports")).toBeVisible();
      await user.click(await list.findByRole("button", { name: folderlessThread.title }));
      expect(defaults().getByText("Reports")).toBeVisible();
      await chooseSelectFieldOption(user, project, "Octant");
      expect(await defaults().findByText("Octant")).toBeVisible();
      expect(defaults().queryByText("Reports")).toBeNull();
    } finally {
      page.unmount();
      bridge.disconnect();
    }
  });

  it("starts a folder thread in a Project from a browser the host's own person paired", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const work = await screen.findByRole("navigation", { name: "Thread list" });
    const opener = await within(work).findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
    await user.type(
      await within(work).findByRole("textbox", { name: "First message" }),
      "Draft a report",
    );
    await chooseSelectFieldOption(
      user,
      within(work).getByRole("combobox", { name: "Project for the new thread" }),
      "Reports",
    );
    await user.click(within(work).getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(
        seen
          .filter((request) => request.path === "/api/work/threads/commands")
          .map((request) => request.body),
      ).toContainEqual(
        expect.objectContaining({
          kind: WIRE_THREAD_COMMAND.folder.create,
          projectId: folderProjectId,
          bindingRevisionId,
          providerInstanceId,
          modelId: "model-a",
          hostId: "local",
        }),
      ),
    );
    expect(
      await within(work).findByRole("button", { name: "Draft a report", current: true }),
    ).toBeInTheDocument();
  });

  it("starts a checkout thread at its Project's mode, Full access included, from a browser the host's own person paired", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const code = await screen.findByRole("navigation", { name: "Thread list" });
    const opener = await within(code).findByRole("button", { name: "New thread" });
    await waitFor(() => expect(opener).toBeEnabled());
    await user.click(opener);
    await user.type(
      await within(code).findByRole("textbox", { name: "First message" }),
      "Review this PR, do not merge",
    );
    await user.click(within(code).getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(
        seen
          .filter((request) => request.path === "/api/code/commands")
          .map((request) => request.body),
      ).toContainEqual(
        expect.objectContaining({
          kind: WIRE_THREAD_COMMAND.checkout.create,
          thread: expect.objectContaining({
            projectId: checkoutProjectId,
            checkoutId: preparedCheckout.id,
            title: "Review this PR, do not merge",
            executionPolicy: "full-access",
            // The repository the Project is connected to, the remote the host
            // names as the repository's default, and the branch the checkout
            // is on: what the host reads, with nothing assumed.
            deliveryTarget: expect.objectContaining({
              branchIntent: "main",
              remoteName: "upstream",
              proposedBaseRepository: "acme/octant",
              proposedBaseBranch: "main",
              outcomeKind: "local-implementation",
            }),
          }),
        }),
      ),
    );
  });

  it("refuses to start a checkout thread when the host cannot say which remote the repository delivers to", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const known = remoteFacts;
    remoteFacts = { remotes: ["upstream", "fork"] };
    try {
      const { bridge } = await readyBridge(seen, false, true, false, true);
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

      const code = await screen.findByRole("navigation", { name: "Thread list" });
      const opener = await within(code).findByRole("button", { name: "New thread" });
      await waitFor(() => expect(opener).toBeEnabled());
      await user.click(opener);
      await user.type(
        await within(code).findByRole("textbox", { name: "First message" }),
        "Fix the build",
      );
      await user.click(within(code).getByRole("button", { name: "Send" }));

      expect(
        await within(code).findByText(/has more than one remote and none is its default/),
      ).toBeInTheDocument();
      expect(
        seen.some(
          (request) =>
            (request.body as { kind?: string } | undefined)?.kind ===
            WIRE_THREAD_COMMAND.checkout.create,
        ),
      ).toBe(false);
    } finally {
      remoteFacts = known;
    }
  });

  it("offers a restricted session no way to start a folder thread, and a checkout thread only in the Projects its host lists", async () => {
    const user = userEvent.setup();
    const { bridge } = await readyBridge([], false, false, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const list = within(await screen.findByRole("navigation", { name: "Thread list" }));
    await user.click(await list.findByRole("button", { name: "New thread" }));
    expect(await list.findByRole("textbox", { name: "First message" })).toBeInTheDocument();
    expect(list.queryByRole("button", { name: /Add Project from a folder/ })).toBeNull();
    await user.click(list.getByRole("combobox", { name: "Project for the new thread" }));
    expect(await screen.findByRole("option", { name: "Octant" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Reports" })).toBeNull();
    expect(screen.queryByRole("option", { name: "No Project" })).toBeNull();
  });

  it("opens the host's Extensions and Providers settings for a browser the host's own person paired", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const settings = await screen.findByRole("region", { name: "Computer settings" });
    await user.click(await within(settings).findByRole("button", { name: "Providers" }));
    expect(await within(settings).findByText("Codex local")).toBeInTheDocument();

    expect(await within(settings).findByText("Provider catalog")).toBeInTheDocument();
    expect(seen.map((request) => request.path)).not.toContain("/api/providers/discovery/scan");

    // The Providers page asks the host's credential store over the session.
    await waitFor(() =>
      expect(seen.map((request) => request.path)).toContain("/api/providers/credentials/status"),
    );
    await user.click(within(settings).getByRole("button", { name: "Connectors" }));
    await waitFor(() =>
      expect(seen.map((request) => request.path)).toContain("/api/extensions/snapshot"),
    );
    // Agent access lists the grants over the session, where a grant can be made.
    await user.click(within(settings).getByRole("button", { name: "Agent access" }));
    await waitFor(() => expect(seen.map((request) => request.path)).toContain("/api/agent-grants"));
    for (const request of seen) {
      expect(request.headers.get("x-octant-window-capability")).toBeNull();
    }
  });

  it("saves a diagnostics bundle through a browser download for a browser the host's own person paired at Full", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const downloads: string[] = [];
    URL.createObjectURL = vi.fn(() => "blob:octant");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    try {
      const { bridge } = await readyBridge(seen, false, true, false, false, () => "full");
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

      const settings = await screen.findByRole("region", { name: "Computer settings" });
      await user.click(await within(settings).findByRole("button", { name: "Diagnostics" }));
      await user.click(await within(settings).findByRole("button", { name: "Save diagnostics…" }));
      await user.click(await within(settings).findByRole("button", { name: "Save file" }));

      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(downloads[0]).toMatch(/^octant-diagnostics-.*\.zip$/);
      const exportRequest = seen.find(
        (request) => request.method === "POST" && request.path === "/api/diagnostics/bundle",
      );
      expect(exportRequest?.body).toEqual({ destinationCategory: "browser-download" });
      expect(exportRequest?.headers.get("x-octant-window-capability")).toBeNull();
    } finally {
      click.mockRestore();
    }
  });

  it.each([
    ["a read-only", { actsAsHostPerson: false, accessLevel: "read-only" as const }],
    [
      "an approve-and-steer",
      { actsAsHostPerson: false, accessLevel: "approve-and-steer" as const },
    ],
    ["a hub-introduced", { actsAsHostPerson: false, accessLevel: undefined }],
  ])(
    "offers %s session no diagnostics and never asks the host for one",
    async (_name, standing) => {
      const seen: ProductRequest[] = [];
      const { bridge } = await readyBridge(
        seen,
        false,
        standing.actsAsHostPerson,
        false,
        false,
        standing.accessLevel,
      );
      render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

      await screen.findByRole("note", { name: "Only on that computer" });
      expect(screen.queryByRole("button", { name: "Diagnostics" })).toBeNull();
      expect(seen.some((request) => request.path.startsWith("/api/diagnostics"))).toBe(false);
    },
  );

  it("offers a browser the host's own person paired the Claude and Codex tool setup", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const settings = await screen.findByRole("region", { name: "Computer settings" });
    await user.click(await within(settings).findByRole("button", { name: "Claude and Codex" }));
    await act(async () => {
      await import("../shell/SettingsView");
    });
    // The panel is the one a window shows, not the page that sends a person to the computer.
    await waitFor(() => expect(settings.textContent).toMatch(/MCP servers and plugins/), {
      timeout: 4000,
    });
    expect(screen.queryByText(/Open Octant on this computer/)).toBeNull();
  });

  it("shows the computer's MCP servers over the session", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const settings = await screen.findByRole("region", { name: "Computer settings" });
    await user.click(await within(settings).findByRole("button", { name: "MCP servers" }));
    await waitFor(() =>
      expect(seen.map((request) => request.path)).toContain("/api/extensions/connections"),
    );
  });

  it("loads updates over the paired session on demand and removes them when access changes to read-only", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const updates = () => seen.filter((request) => request.path === "/api/host-control/update");
    let level: "read-only" | "full" = "full";
    const { bridge } = await readyBridge(seen, false, true, false, false, () => level);
    const view = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
    try {
      const settings = await screen.findByRole("region", { name: "Computer settings" });
      const button = await within(settings).findByRole("button", { name: "Updates" });
      expect(updates()).toEqual([]);
      await user.click(button);
      expect(
        await within(settings).findByRole("combobox", { name: "Automatic updates" }),
      ).toBeVisible();
      expect(updates()).toMatchObject([{ method: "POST", body: { action: "inspect" } }]);
      expect(updates()[0]?.headers.get("x-octant-window-capability")).toBeNull();
      level = "read-only";
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(button).not.toBeInTheDocument());
      expect(screen.queryByRole("combobox", { name: "Automatic updates" })).toBeNull();
    } finally {
      view.unmount();
      bridge.disconnect();
    }
  });

  it("offers a browser the host's own person paired the host's permission lists, over the session", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const settings = await screen.findByRole("region", { name: "Computer settings" });
    await user.click(await within(settings).findByRole("button", { name: "Permissions" }));
    await waitFor(
      () => {
        const paths = seen.map((request) => request.path);
        expect(paths).toContain("/api/protected-files");
        expect(paths).toContain("/api/access/safe-networks");
        expect(paths).toContain("/api/shield/servers");
        expect(paths).toContain("/api/code/archived-worktrees");
      },
      { timeout: 4000 },
    );
    for (const request of seen) {
      expect(request.headers.get("x-octant-window-capability")).toBeNull();
    }
  });

  it("offers a device that is not the host's person, at any level, no Permissions section and asks the host for none of its lists", async () => {
    for (const accessLevel of ["read-only", "approve-and-steer"] as const) {
      const seen: ProductRequest[] = [];
      const { bridge } = await readyBridge(seen, false, false, false, false, accessLevel);
      const view = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);
      await screen.findByRole("note", { name: "Only on that computer" });
      expect(screen.queryByRole("button", { name: "Permissions" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Updates" })).toBeNull();
      expect(seen.map((request) => request.path)).not.toContain("/api/host-control/update");
      expect(seen.map((request) => request.path)).not.toContain("/api/protected-files");
      view.unmount();
    }
  });

  it("offers a restricted session and a Read only one only the agent grants among host settings", async () => {
    for (const accessLevel of [undefined, "read-only"] as const) {
      const user = userEvent.setup();
      const seen: ProductRequest[] = [];
      const { bridge } = await readyBridge(seen, false, false, false, false, accessLevel);
      const view = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

      const settings = await screen.findByRole("region", { name: "Computer settings" });
      expect(
        within(settings)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Agent access"]);
      await user.click(within(settings).getByRole("button", { name: "Agent access" }));
      await user.click(await within(settings).findByRole("button", { name: "Revoke Home bot" }));
      expect(within(settings).queryByRole("button", { name: "New agent grant…" })).toBeNull();
      // Only a device paired Read only is kept from stopping the running turns.
      expect(screen.queryByRole("checkbox", { name: "Also stop its running turns" }) === null).toBe(
        accessLevel === "read-only",
      );
      view.unmount();
    }
  });

  it("shows sync status and the computers read-only, with nothing to set up or revoke", async () => {
    const { bridge } = await readyBridge();
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    expect(
      await screen.findByText(
        "Set up sync, join, and revoke in the Octant app on the computer running Octant.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Set up sync · this computer")).toBeInTheDocument();
    for (const name of [
      "Set up sync",
      "Ask to join",
      "Check the store",
      /^Revoke (?!this device)/,
      "Approve…",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("shows device self-service and host health, and turns stale without offering to send", async () => {
    const { bridge } = await readyBridge([], false, true);
    render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    expect(await screen.findByRole("region", { name: "This browser device" })).toBeInTheDocument();
    expect(await screen.findByText("Remote browser", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /revoke all/i })).not.toBeInTheDocument();
    // Device details and the session's access level arrive independently.
    // Disconnect only once this device can start a thread.
    await waitFor(() => expect(screen.getByRole("button", { name: "New thread" })).toBeEnabled());

    bridge.connection()?.disconnect();
    await waitFor(() => expect(bridge.getState().kind).toBe("stale"));

    expect(screen.getByText("This Mac")).toBeInTheDocument();
    expect(screen.getByText("Connection stale")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New thread" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDisabled();
  });

  it("wires Remove on paired-device alerts to revokeDevice for a Full host-person paired browser and hides it when restricted", async () => {
    const user = userEvent.setup();
    const pairedAlert = {
      kind: "paired-device",
      alertId: "00000000-0000-4000-8000-000000000b01",
      deviceId: "00000000-0000-4000-8000-000000000b02",
      name: "Ada's phone",
      deviceKeyFingerprint: "d".repeat(64),
      raisedAt: "2026-11-29T12:00:00.000Z",
      privateAddress: "192.168.1.20",
    } as const;

    const makeBridge = async (actsAsHostPerson: boolean) => {
      const seen: ProductRequest[] = [];
      let revoked = false;
      const base = answerProduct(seen, false, false, false);
      const handleProductRequest = (request: ProductRequest): Response => {
        if (request.method === "GET" && request.path === "/api/new-device-alerts") {
          seen.push(request);
          return Response.json({
            alerts: revoked ? [] : [pairedAlert],
            removesHere: actsAsHostPerson,
          });
        }
        if (request.method === "POST" && request.path === "/api/remote/devices/revoke") {
          seen.push(request);
          revoked = true;
          return Response.json({ receipt: { status: "ok" } });
        }
        return base(request);
      };
      const server = createFakeRemoteServer({ handleProductRequest, actsAsHostPerson });
      const pairingStore = createInMemoryDeviceKeyStore();
      const keyPair = (await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"],
      )) as CryptoKeyPair;
      const pem = await pemFromPublicKey(keyPair.publicKey);
      const deviceId = "22222222-2222-4222-8222-222222222222";
      server.registerDevice({
        deviceId,
        publicKeyPem: pem,
        fingerprint: fingerprintFromPem(pem),
      });
      const deviceKeyId = await pairingStore.set(keyPair, { origin: ORIGIN, hostId, deviceId });
      const bridge = createRemoteSessionBridge({
        fetch: server.fetch,
        deviceKeyStore: pairingStore,
      });
      bridge.connect({
        ticketId: TICKET_ID,
        hostId,
        deviceId,
        credentialGeneration: 1,
        deviceKeyId,
        origin: ORIGIN,
        hostKeyFingerprint: HOST_KEY_FINGERPRINT,
        listenerTrust: PLATFORM_LISTENER_TRUST,
      });
      await waitUntil(() => bridge.getState().kind === "ready");
      return { bridge, seen };
    };

    const full = await makeBridge(true);
    const fullView = render(<RemoteShellView bridge={full.bridge} onReset={vi.fn()} />);
    const removeButton = await screen.findByRole("button", {
      name: "Remove Ada's phone from this computer",
    });
    await user.click(removeButton);
    await waitFor(() =>
      expect(
        full.seen.some(
          (req) =>
            req.method === "POST" &&
            req.path === "/api/remote/devices/revoke" &&
            (req.body as { deviceId?: string })?.deviceId === pairedAlert.deviceId,
        ),
      ).toBe(true),
    );
    fullView.unmount();

    const restricted = await makeBridge(false);
    const restrictedView = render(<RemoteShellView bridge={restricted.bridge} onReset={vi.fn()} />);
    expect(await screen.findByText("Ada's phone paired with this computer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove Ada's phone/ })).toBeNull();
    restrictedView.unmount();
  });

  it("mounts Automatic models, Desktop recipes, Artifacts, and editable Sync/Mirror in Computer settings for a Full host-person paired browser and hides them when restricted", async () => {
    const user = userEvent.setup();
    const seen: ProductRequest[] = [];
    const { bridge } = await readyBridge(seen, false, true);
    const view = render(<RemoteShellView bridge={bridge} onReset={vi.fn()} />);

    const settings = await screen.findByRole("region", { name: "Computer settings" });
    // Sync settings stay closed until opened so initial shell mount avoids eager reads.
    expect(seen.map((request) => request.path)).not.toContain("/api/replica-membership/state");

    await user.click(await within(settings).findByRole("button", { name: "Sync" }));
    await waitFor(
      () => {
        const paths = seen.map((request) => request.path);
        expect(paths).toContain("/api/replica-store/settings");
        expect(paths).toContain("/api/replica-membership/state");
        expect(paths).toContain("/api/artifacts/mirror");
      },
      { timeout: 4000 },
    );

    await user.click(await within(settings).findByRole("button", { name: "Orchestration" }));
    await waitFor(
      () => {
        const paths = seen.map((request) => request.path);
        expect(paths).toContain("/api/native-harness/routing");
        expect(paths).toContain("/api/agent-run-settings");
      },
      { timeout: 4000 },
    );

    await user.click(
      await within(settings).findByRole("button", { name: "Navigator & background tasks" }),
    );
    await waitFor(
      () => {
        const paths = seen.map((request) => request.path);
        expect(paths).toContain("/api/shell/settings");
        expect(paths).toContain("/api/person-memory");
      },
      { timeout: 4000 },
    );

    await user.click(within(settings).getByRole("button", { name: "Desktop recipes" }));
    expect(await within(settings).findByText("Desktop recipes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Artifacts" }));
    await waitFor(
      () => expect(seen.map((request) => request.path)).toContain("/api/artifacts/library"),
      { timeout: 4000 },
    );
    // The library is a page with no Back of its own; the dialog it stands in
    // has a way out a finger can press.
    const library = await screen.findByRole("dialog", { name: "Artifact library" });
    await user.click(within(library).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Artifact library" })).toBeNull(),
    );

    for (const request of seen) {
      expect(request.headers.get("x-octant-window-capability")).toBeNull();
    }
    view.unmount();

    const restrictedSeen: ProductRequest[] = [];
    const { bridge: restrictedBridge } = await readyBridge(restrictedSeen, false, false);
    const restrictedView = render(<RemoteShellView bridge={restrictedBridge} onReset={vi.fn()} />);
    await screen.findByRole("note", { name: "Only on that computer" });
    expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Orchestration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Navigator & background tasks" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Desktop recipes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Artifacts" })).toBeNull();
    expect(restrictedSeen.map((request) => request.path)).not.toContain(
      "/api/replica-store/settings",
    );
    expect(restrictedSeen.map((request) => request.path)).not.toContain(
      "/api/replica-membership/state",
    );
    expect(restrictedSeen.map((request) => request.path)).not.toContain("/api/artifacts/mirror");
    restrictedView.unmount();
  });
});
