// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeCanvasPlanPhaseId,
  decodeCanvasPlanTaskId,
  decodeCanvasVersion,
  type CanvasPlanBlock,
} from "@octant/contracts";
import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import { ThemeProvider } from "../../design-system/theme";
import {
  addBoardCard,
  addBoardColumn,
  editBoardCard,
  moveBoardCard,
  moveBoardColumn,
  removeBoardCard,
  removeBoardColumn,
  renameBoardColumn,
} from "./canvasBoardEdits";
import { CanvasDetailView } from "./CanvasDetailView";
import { CanvasWhiteboardView } from "./CanvasWhiteboardView";
import { formatCanvasSnapshot } from "./canvasSnapshot";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
const clipboardMock = vi.hoisted(() => ({
  copied: [] as string[],
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async (value: string) => {
    clipboardMock.copied.push(value);
  }),
  getStringAsync: vi.fn(async () => ""),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const canvasId = decodeCanvasId("20000000-0000-4000-8000-000000000101");
const versionId = "20000000-0000-4000-8000-000000000102";
const approvalId = "20000000-0000-4000-8000-000000000103";
const shareId = "a".repeat(22);
const now = "2026-11-24T12:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  clipboardMock.copied.length = 0;
});

function sampleVersion(sequence = 1, planOverride?: CanvasPlanBlock) {
  const planBlock = planOverride ?? {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "plan-1",
    kind: "plan",
    title: "Launch board",
    view: "kanban",
    phases: [
      { phaseId: "phase-1", title: "Ready" },
      { phaseId: "phase-2", title: "Done" },
    ],
    tasks: [
      {
        taskId: "task-1",
        phaseId: "phase-1",
        title: "Draft announcement",
        status: "todo",
        notes: "Keep it short",
      },
    ],
  };

  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId,
    versionId,
    sequence,
    createdBy: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    createdAt: now,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Release overview",
      sourceManifest: [],
      provenance: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: "40000000-0000-4000-8000-000000000001",
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
        createdAt: now,
      },
      blocks: [
        planBlock,
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blockId: "design-1",
          kind: "design",
          title: "Landing preview",
          size: "phone",
          runsScript: true,
          frames: [{ frameId: "frame-1", title: "Hero", html: "<div>Hello</div>" }],
        },
      ],
    },
  });
}

async function renderView(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: element,
      }),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return root;
}

function query(id: string): HTMLElement | null {
  const node = document.querySelector(`[data-testid="${id}"]`);
  return node instanceof HTMLElement ? node : null;
}

function byTestId(id: string): HTMLElement {
  const node = query(id);
  if (node === null) throw new Error(`No element with testID ${id}.`);
  return node;
}

/** The choices of how long the link on the card lasts, as the phone shows them. */
function offeredDays(): ReadonlyArray<string> {
  const before = "mobile-canvas-public-link-expiry-";
  return [...document.querySelectorAll(`[data-testid^="${before}"]`)].map((node) =>
    String(node.getAttribute("data-testid")).slice(before.length),
  );
}

async function press(id: string) {
  await act(async () => {
    byTestId(id).click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function typeInto(id: string, value: string) {
  const field = byTestId(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Canvas board edit helpers and snapshot formatting", () => {
  it("adds, renames, moves, and removes board columns and cards while preserving valid references", () => {
    const base = sampleVersion().definition.blocks[0];
    if (base?.kind !== "plan") throw new Error("Expected plan block");

    const addedCol = addBoardColumn(base, "Review", "phase-3");
    expect(addedCol.ok).toBe(true);
    if (!addedCol.ok) return;
    expect(addedCol.block.phases.map((p) => p.title)).toEqual(["Ready", "Done", "Review"]);

    const renamedCol = renameBoardColumn(addedCol.block, decodeCanvasPlanPhaseId("phase-3"), "QA");
    expect(renamedCol.ok).toBe(true);
    if (!renamedCol.ok) return;
    expect(renamedCol.block.phases[2]?.title).toBe("QA");

    const movedCol = moveBoardColumn(renamedCol.block, decodeCanvasPlanPhaseId("phase-3"), "left");
    expect(movedCol.ok).toBe(true);
    if (!movedCol.ok) return;
    expect(movedCol.block.phases.map((p) => p.title)).toEqual(["Ready", "QA", "Done"]);

    const addedCard = addBoardCard(movedCol.block, {
      phaseId: decodeCanvasPlanPhaseId("phase-3"),
      title: "Verify links",
      notes: "Test mobile clipboard",
      taskId: "task-2",
    });
    expect(addedCard.ok).toBe(true);
    if (!addedCard.ok) return;

    const editedCard = editBoardCard(addedCard.block, decodeCanvasPlanTaskId("task-2"), {
      title: "Verify public links",
      status: "doing",
    });
    expect(editedCard.ok).toBe(true);
    if (!editedCard.ok) return;
    expect(editedCard.block.tasks[1]).toMatchObject({
      title: "Verify public links",
      status: "doing",
    });

    const movedCard = moveBoardCard(editedCard.block, decodeCanvasPlanTaskId("task-2"), {
      phaseId: decodeCanvasPlanPhaseId("phase-2"),
    });
    expect(movedCard.ok).toBe(true);
    if (!movedCard.ok) return;
    expect(String(movedCard.block.tasks[1]?.phaseId)).toBe("phase-2");

    // Removing a column keeps its cards by moving them to the nearest column.
    const removedCol = removeBoardColumn(movedCard.block, decodeCanvasPlanPhaseId("phase-2"));
    expect(removedCol.ok).toBe(true);
    if (!removedCol.ok) return;
    expect(String(removedCol.block.tasks[1]?.phaseId)).toBe("phase-3");

    const removedCard = removeBoardCard(removedCol.block, decodeCanvasPlanTaskId("task-2"));
    expect(removedCard.ok).toBe(true);
    if (!removedCard.ok) return;
    expect(removedCard.block.tasks).toHaveLength(1);

    // Refuses removing the last column.
    const oneCol = removeBoardColumn(removedCard.block, decodeCanvasPlanPhaseId("phase-3"));
    expect(oneCol.ok).toBe(true);
    if (!oneCol.ok) return;
    expect(removeBoardColumn(oneCol.block, decodeCanvasPlanPhaseId("phase-1")).ok).toBe(false);
  });

  it("writes a whiteboard into the snapshot as its sections' notes and its connections", () => {
    const base = sampleVersion();
    const snapshot = formatCanvasSnapshot({
      ...base,
      definition: { ...base.definition, blocks: [onboardingWorkshopWhiteboardExample()] },
    });
    expect(snapshot).toContain("### Onboarding workshop");
    expect(snapshot).toContain("#### Where people stall");
    expect(snapshot).toContain("- Nobody finds the import button");
    expect(snapshot).toContain("#### Connections");
  });

  it("draws a whiteboard on the phone with every note readable in a list below it", async () => {
    await renderView(
      createElement(CanvasWhiteboardView, { block: onboardingWorkshopWhiteboardExample() }),
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("Where people stall");
    expect(text).toContain("Show a finished artifact while the first one is written");
    expect(text).toContain("Start from a sample Project → Test with five people");
  });

  it("formats a portable Markdown snapshot of blocks without internal host paths", () => {
    const snapshot = formatCanvasSnapshot(sampleVersion());
    expect(snapshot).toContain("# Release overview");
    expect(snapshot).toContain("Version 1");
    expect(snapshot).toContain("## Launch board");
    expect(snapshot).toContain("- [ ] Draft announcement — Keep it short");
    expect(snapshot).toContain("### Landing preview");
  });
});

describe("mobile Canvas detail parity", () => {
  it("supports board edits, tags, snapshot copy, public links, and design network toggle for a host-person session", async () => {
    let currentVersion = sampleVersion(1);
    let tags: ReadonlyArray<string> = ["release"];
    let networkAllowed = false;
    let mostLinkDays: number | undefined;
    let published: Record<string, unknown> = {
      kind: "refused",
      code: "refused",
      message: "Your computers have 5 public links together.",
    };
    let shares: Array<Record<string, unknown>> = [
      {
        publicShareId: shareId,
        canvasId: String(canvasId),
        url: "https://share.example.test/s/abc",
        serviceUrl: "https://share.example.test",
        versionId,
        sequence: 1,
        publishedAt: now,
        updatedAt: now,
        expiresAt: "2026-12-01T12:00:00.000Z",
        passwordProtected: false,
        status: "active",
      },
    ];
    const calls: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];

    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path, body }) => {
        const parsed =
          body === undefined ? undefined : (JSON.parse(String(body)) as Record<string, unknown>);
        calls.push({ method, path, body: parsed });

        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: currentVersion });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: true,
            serviceUrl: "https://share.example.test",
            shares,
          });
        }
        if (path.startsWith("/api/canvas/network-access") && method === "GET") {
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: networkAllowed,
          });
        }
        if (path === "/api/canvas/network-access" && method === "POST") {
          networkAllowed = Boolean(parsed?.allowed);
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: networkAllowed,
          });
        }
        if (path === "/api/canvas/document-revise") {
          const nextBlocks = parsed?.blocks as CanvasPlanBlock[];
          const nextPlan = nextBlocks.find((b) => b.kind === "plan");
          currentVersion = sampleVersion(currentVersion.sequence + 1, nextPlan);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            versionId: String(parsed?.versionId),
            sequence: currentVersion.sequence,
          });
        }
        if (path === "/api/artifacts/tag") {
          const tag = String(parsed?.tag ?? "");
          tags =
            parsed?.kind === "canvas-tag-add"
              ? [...tags, tag]
              : tags.filter((entry) => entry !== tag);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            sequence: 1,
            tags,
          });
        }
        if (path === "/api/canvas/export-prepare") {
          return Response.json({
            kind: "approval",
            ...(mostLinkDays === undefined ? {} : { mostLinkDays }),
            card: {
              schemaVersion: 1,
              kind: "canvas-export-approval",
              approvalId,
              canvasId: String(canvasId),
              versionId: String(currentVersion.versionId),
              sequence: currentVersion.sequence,
              targetId: "public-link",
              destinationLabel: "Public link",
              format: "share-document",
              title: "Release overview",
              payload: '{"title":"Release overview"}',
              payloadDigest: `sha256:${"a".repeat(64)}`,
              byteLength: 28,
              expiresAt: "2026-11-24T12:10:00.000Z",
              destinationNote: "Anyone with the link can open it.",
              destinationLinkTerms: {
                defaultExpiryDays: 7,
                allowsPassword: true,
              },
            },
          });
        }
        if (path === "/api/canvas/export-decide") {
          if (parsed?.decision === "denied") {
            return Response.json({ kind: "denied", message: "Nothing was published." });
          }
          return Response.json({
            kind: "exported",
            record: {
              schemaVersion: 1,
              kind: "canvas-export",
              exportId: "20000000-0000-4000-8000-000000000199",
              canvasId: String(canvasId),
              versionId: String(currentVersion.versionId),
              sequence: currentVersion.sequence,
              targetId: "public-link",
              destinationLabel: "Public link",
              format: "share-document",
              payloadDigest: `sha256:${"a".repeat(64)}`,
              approvalId,
              outcome: published,
            },
          });
        }
        if (path === "/api/canvas/public-share-revoke") {
          shares = shares.map((share) => ({ ...share, status: "revoked" }));
          return Response.json({
            kind: "revoked",
            share: shares[0],
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    };

    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        initialTags: tags,
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
      }),
    );

    // 1. Copy snapshot
    await press("mobile-canvas-copy-snapshot");
    expect(clipboardMock.copied[0]).toContain("# Release overview");
    expect(byTestId("mobile-canvas-notice").textContent).toBe("Snapshot copied.");

    // 2. Board edit: add column, add card, move card across columns, remove card
    await typeInto("mobile-canvas-board-add-column-input", "Blocked");
    await press("mobile-canvas-board-add-column-submit");
    expect(
      calls.some(
        (call) =>
          call.path === "/api/canvas/document-revise" &&
          JSON.stringify(call.body).includes("Blocked"),
      ),
    ).toBe(true);

    await typeInto("mobile-canvas-board-add-card-input-phase-1", "Check analytics");
    await press("mobile-canvas-board-add-card-submit-phase-1");
    expect(
      calls.some(
        (call) =>
          call.path === "/api/canvas/document-revise" &&
          JSON.stringify(call.body).includes("Check analytics"),
      ),
    ).toBe(true);

    await press("mobile-canvas-board-move-card-next-task-1");
    await press("mobile-canvas-board-remove-card-task-1");

    // 3. Tag add & remove
    await typeInto("mobile-canvas-tag-input", "launch");
    await press("mobile-canvas-tag-add");
    expect(byTestId("mobile-canvas-tag-launch")).toBeTruthy();
    await press("mobile-canvas-tag-remove-release");
    expect(query("mobile-canvas-tag-release")).toBeNull();

    // 4. Public-link copy, create/update, and revoke
    await press(`mobile-canvas-public-link-copy-${shareId}`);
    expect(clipboardMock.copied).toContain("https://share.example.test/s/abc");

    await press("mobile-canvas-public-link-create");
    expect(byTestId("mobile-canvas-public-link-approval")).toBeTruthy();
    expect(byTestId("mobile-canvas-public-link-note").textContent).toBe(
      "Anyone with the link can open it.",
    );
    expect(offeredDays()).toEqual(["1", "7", "30", "90", "365", "never"]);
    await press("mobile-canvas-public-link-deny");
    // The same card where the account's links may last 30 days at most.
    mostLinkDays = 30;
    await press("mobile-canvas-public-link-create");
    expect(offeredDays()).toEqual(["1", "7", "30"]);
    const notice = () => byTestId("mobile-canvas-public-link-notice").textContent;
    await press("mobile-canvas-public-link-approve");
    expect(notice()).toBe("Your computers have 5 public links together.");
    published = {
      kind: "receipt",
      receipt: { kind: "link", href: "https://share.example.test/s/new" },
    };
    await press("mobile-canvas-public-link-create");
    await press("mobile-canvas-public-link-approve");
    expect(notice()).toBe("Published https://share.example.test/s/new");
    for (const [expiresAt, ends] of [
      ["2027-01-27T10:00:00.000Z", "Expires 2027-01-27"],
      [null, "Never expires"],
    ] as const) {
      const href = "https://share.example.test/s/new";
      published = { kind: "receipt", receipt: { kind: "link", href, expiresAt } };
      await press("mobile-canvas-public-link-create");
      await press("mobile-canvas-public-link-approve");
      expect(notice()).toBe(`Published ${href} · ${ends}`);
    }

    await press(`mobile-canvas-public-link-revoke-${shareId}`);
    await press(`mobile-canvas-public-link-revoke-confirm-${shareId}`);
    expect(calls.some((call) => call.path === "/api/canvas/public-share-revoke")).toBe(true);

    // 5. Design network switch
    const networkToggle = byTestId("mobile-canvas-network-switch");
    const networkInput = networkToggle.querySelector("input");
    await act(async () => {
      (networkInput instanceof HTMLElement ? networkInput : networkToggle).click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      calls.some(
        (call) =>
          call.method === "POST" &&
          call.path === "/api/canvas/network-access" &&
          (call.body as { allowed?: boolean }).allowed === true,
      ),
    ).toBe(true);
  });

  it("hides all Canvas mutation controls for watching, restricted, and stale sessions while preserving read-only snapshot and link copy", async () => {
    const calls: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path }) => {
        calls.push({ method, path });
        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: sampleVersion(1) });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: true,
            serviceUrl: "https://share.example.test",
            shares: [
              {
                publicShareId: shareId,
                canvasId: String(canvasId),
                url: "https://share.example.test/s/abc",
                serviceUrl: "https://share.example.test",
                versionId,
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
        return new Response("Forbidden", { status: 403 });
      }),
    };

    for (const standing of [
      { actsAsHostPerson: false, watchingOnly: false, stale: false },
      { actsAsHostPerson: true, watchingOnly: true, stale: false },
      { actsAsHostPerson: true, watchingOnly: false, stale: true },
    ]) {
      calls.length = 0;
      const root = await renderView(
        createElement(CanvasDetailView, {
          transport,
          canvasId: String(canvasId),
          initialTags: ["release"],
          ...standing,
        }),
      );
      expect(query("mobile-canvas-copy-snapshot")).not.toBeNull();
      expect(query(`mobile-canvas-public-link-copy-${shareId}`)).not.toBeNull();
      expect(query("mobile-canvas-board-add-column-input")).toBeNull();
      expect(query("mobile-canvas-board-add-card-input-phase-1")).toBeNull();
      expect(query("mobile-canvas-board-remove-card-task-1")).toBeNull();
      expect(query("mobile-canvas-tag-input")).toBeNull();
      expect(query("mobile-canvas-tag-remove-release")).toBeNull();
      expect(query("mobile-canvas-public-link-create")).toBeNull();
      expect(query(`mobile-canvas-public-link-revoke-${shareId}`)).toBeNull();
      expect(query("mobile-canvas-network-section")).toBeNull();
      expect(calls.some((call) => call.path.includes("network-access"))).toBe(false);
      act(() => root.unmount());
      document.body.replaceChildren();
    }
  });

  it("opens at a design sent from the computer and names the Canvas it read", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ path }) =>
        path.startsWith("/api/canvas/get")
          ? Response.json({ kind: "ready", version: sampleVersion(1) })
          : new Response("Forbidden", { status: 403 }),
      ),
    };
    const onTitle = vi.fn();
    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        actsAsHostPerson: false,
        watchingOnly: false,
        stale: false,
        focusBlockId: "design-1",
        onTitle,
      }),
    );
    expect(byTestId("mobile-canvas-focused-block").textContent).toContain("Landing preview");
    expect(onTitle).toHaveBeenCalledWith(String(canvasId), "Release overview");
  });

  it("preserves exact Artifact tag case and retains board drafts when the host rejects a save", async () => {
    let tags: ReadonlyArray<string> = ["Release"];
    const tagRequests: Array<{ readonly kind?: unknown; readonly tag?: unknown }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ path, body }) => {
        const parsed =
          body === undefined ? undefined : (JSON.parse(String(body)) as Record<string, unknown>);
        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: sampleVersion(1) });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: false,
            shares: [],
          });
        }
        if (path.startsWith("/api/canvas/network-access")) {
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: false,
          });
        }
        if (path === "/api/canvas/document-revise") {
          return Response.json({
            kind: "denied",
            denialCode: "stale-version",
            message: "This board changed on the host.",
          });
        }
        if (path === "/api/artifacts/tag") {
          tagRequests.push({ kind: parsed?.kind, tag: parsed?.tag });
          const tag = String(parsed?.tag ?? "");
          tags =
            parsed?.kind === "canvas-tag-add"
              ? [...tags, tag]
              : tags.filter((entry) => entry !== tag);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            sequence: 1,
            tags,
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    };

    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        initialTags: tags,
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
      }),
    );

    // Removing a mixed-case desktop tag preserves its exact case, and adding a mixed-case tag keeps its case.
    await press("mobile-canvas-tag-remove-Release");
    expect(query("mobile-canvas-tag-Release")).toBeNull();
    await typeInto("mobile-canvas-tag-input", "  Launch-QA  ");
    await press("mobile-canvas-tag-add");
    expect(byTestId("mobile-canvas-tag-Launch-QA")).toBeTruthy();
    expect(tagRequests).toEqual([
      { kind: "canvas-tag-remove", tag: "Release" },
      { kind: "canvas-tag-add", tag: "Launch-QA" },
    ]);

    // When the host refuses a board save, the new-column and new-card drafts remain intact.
    await typeInto("mobile-canvas-board-add-column-input", "Blocked");
    await press("mobile-canvas-board-add-column-submit");
    expect(byTestId("mobile-canvas-notice").textContent).toBe("This board changed on the host.");
    expect((byTestId("mobile-canvas-board-add-column-input") as HTMLInputElement).value).toBe(
      "Blocked",
    );

    await typeInto("mobile-canvas-board-add-card-input-phase-1", "Check analytics");
    await press("mobile-canvas-board-add-card-submit-phase-1");
    expect((byTestId("mobile-canvas-board-add-card-input-phase-1") as HTMLInputElement).value).toBe(
      "Check analytics",
    );
  });
});
