import { describe, expect, it, vi } from "vitest";
import { decodeCanvasId, decodeCanvasVersionId, decodeProjectId } from "@octant/contracts";
import { createCanvasClient } from "./canvasClient";

const projectId = decodeProjectId("77777777-7777-4777-8777-777777777777");
const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");

describe("createCanvasClient", () => {
  it("asks for only the folder offer for a selected version without changing ordinary exports", async () => {
    const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
    const paths: string[] = [];
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      windowCapability: "capability",
      fetch: async (input) => {
        paths.push(new URL(String(input)).search);
        return Response.json({
          schemaVersion: 1,
          kind: "canvas-export-offers",
          canvasId,
          versionId,
          sequence: 1,
          targets: [],
        });
      },
    });
    await client.exportOffers?.(canvasId, versionId);
    await client.exportOffers?.(canvasId);
    expect(paths).toEqual([
      `?canvasId=${canvasId}&folderVersionId=${versionId}`,
      `?canvasId=${canvasId}`,
    ]);
  });

  it("checks export history without requesting offers or repeating a decision", async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        schemaVersion: 1,
        kind: "canvas-export-history",
        canvasId,
        scope: "folder",
        currentSequence: 3,
        entries: [],
      }),
    );
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      windowCapability: "capability",
      fetch,
    });
    expect(await client.exportHistory?.(canvasId, "folder")).toMatchObject({ currentSequence: 3 });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `http://127.0.0.1:13773/api/canvas/export-history?canvasId=${canvasId}&scope=folder`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("requests inventory and get-by-id routes", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/history")) {
        return new Response(
          JSON.stringify({
            kind: "ready",
            history: {
              canvasId: String(canvasId),
              currentVersionId: "22222222-2222-4222-8222-222222222222",
              entries: [
                {
                  versionId: "22222222-2222-4222-8222-222222222222",
                  sequence: 1,
                  schemaVersion: 1,
                  title: "Quarterly summary",
                  createdAt: "2026-08-01T21:00:00.000Z",
                  createdBy: {
                    kind: "local-user",
                    actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                  },
                  providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  modelId: "octant-test-model",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/inventory")) {
        return new Response(
          JSON.stringify({
            projectId: String(projectId),
            entries: [
              {
                canvasId: String(canvasId),
                projectId: String(projectId),
                mode: "chat",
                title: "Quarterly summary",
                versionCount: 1,
                currentVersionId: "22222222-2222-4222-8222-222222222222",
                currentSequence: 1,
                updatedAt: "2026-08-01T21:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          kind: "ready",
          version: {
            schemaVersion: 1,
            canvasId: String(canvasId),
            versionId: "22222222-2222-4222-8222-222222222222",
            sequence: 1,
            definition: {
              schemaVersion: 1,
              title: "Quarterly summary",
              provenance: {
                mode: "chat",
                hostId: "local",
                projectId: String(projectId),
                threadId: "99999999-9999-4999-8999-999999999999",
                actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
                providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                modelId: "octant-test-model",
                createdAt: "2026-08-01T21:00:00.000Z",
              },
              sourceManifest: [],
              blocks: [
                {
                  blockId: "block-1",
                  schemaVersion: 1,
                  kind: "heading",
                  level: 1,
                  text: "A bounded artifact",
                },
              ],
            },
            createdBy: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
            createdAt: "2026-08-01T21:00:00.000Z",
          },
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const inventory = await client.inventory(projectId, "quarter");
    expect(inventory.entries[0]?.title).toBe("Quarterly summary");
    const outcome = await client.get(canvasId);
    expect(outcome.kind).toBe("ready");
    const history = await client.history(canvasId);
    expect(history.kind).toBe("ready");
    if (history.kind === "ready") expect(history.history.entries.length).toBeGreaterThan(0);
  });

  it("asks the host for a Canvas's Project files by the Canvas and the words alone", async () => {
    const answer = { kind: "listed", paths: ["docs/notes.md"], truncated: false };
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(answer), { status: 200 }),
    );
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    await expect(client.projectFiles?.(canvasId, "notes")).resolves.toEqual(answer);
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/api/canvas/project-files");
    expect([...url.searchParams.entries()]).toEqual([
      ["canvasId", String(canvasId)],
      ["query", "notes"],
    ]);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: { "x-octant-window-capability": "capability" },
    });

    // A search the words moved past is dropped on the wire, not only ignored.
    const controller = new AbortController();
    await client.projectFiles?.(canvasId, "notes/q", controller.signal);
    expect(fetchImpl.mock.calls[1]?.[1]?.signal).toBe(controller.signal);
  });

  it("asks the host for a design's images with the window capability and no cache", async () => {
    const outcome = {
      kind: "ready",
      canvasId: String(canvasId),
      versionId: "22222222-2222-4222-8222-222222222222",
      blockId: "phone",
      assets: [{ assetId: "shot", status: "unavailable", reason: "refused" }],
    };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(outcome), { status: 200 }));
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const received = await client.designAssets?.({
      canvasId,
      versionId: outcome.versionId,
      blockId: "phone",
    });
    expect(received).toEqual(outcome);
    expect(fetchImpl).toHaveBeenCalledWith(
      `http://127.0.0.1:3000/api/canvas/design-assets?canvasId=${String(canvasId)}&versionId=${outcome.versionId}&blockId=phone`,
      expect.objectContaining({
        cache: "no-store",
        headers: { "x-octant-window-capability": "capability" },
      }),
    );
  });

  it("passes on that a video is still to come from another computer", async () => {
    const unavailable = {
      kind: "unavailable",
      canvasId: String(canvasId),
      reason: "This video is not here yet.",
    };
    const versionId = "22222222-2222-4222-8222-222222222222";
    for (const said of [{ onItsWay: true }, {}]) {
      const client = createCanvasClient({
        baseUrl: "http://127.0.0.1:3000",
        fetch: async () => Response.json({ ...unavailable, ...said }),
        windowCapability: "capability",
      });
      const asked = await client.videoTicket?.({ canvasId, versionId, blockId: "clip" });
      expect(asked).toEqual({ kind: "unavailable", reason: unavailable.reason, ...said });
    }
  });

  it("sends marks to the host and retries without it on 400 only for the newest version", async () => {
    const versionId = "22222222-2222-4222-8222-222222222222";
    const ready = {
      kind: "ready",
      canvasId: String(canvasId),
      versionId,
      blockId: "phone",
      assets: [
        { assetId: "shot", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
      ],
    };

    // Older host refuses the fourth query key with 400.
    const newestFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Artifact design assets request is invalid." }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(ready), { status: 200 }));
    const newestClient = createCanvasClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: newestFetch as unknown as typeof fetch,
      windowCapability: "capability",
    });
    expect(
      await newestClient.designAssets?.({
        canvasId,
        versionId,
        blockId: "phone",
        marks: "labelled",
        isCurrentVersion: true,
      }),
    ).toEqual(ready);
    expect(newestFetch.mock.calls.map((call) => call[0])).toEqual([
      `http://127.0.0.1:3000/api/canvas/design-assets?canvasId=${String(canvasId)}&versionId=${versionId}&blockId=phone&marks=labelled`,
      `http://127.0.0.1:3000/api/canvas/design-assets?canvasId=${String(canvasId)}&versionId=${versionId}&blockId=phone`,
    ]);

    // Older version does not retry without marks, so placeholders show instead of live replacements.
    const olderFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Artifact design assets request is invalid." }), {
        status: 400,
      }),
    );
    const olderClient = createCanvasClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: olderFetch as unknown as typeof fetch,
      windowCapability: "capability",
    });
    await expect(
      olderClient.designAssets?.({
        canvasId,
        versionId,
        blockId: "phone",
        marks: "labelled",
        isCurrentVersion: false,
      }),
    ).rejects.toThrow();
    expect(olderFetch).toHaveBeenCalledTimes(1);

    // Preview miniature (`marks=recorded`) never retries without marks.
    const miniatureFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Artifact design assets request is invalid." }), {
        status: 400,
      }),
    );
    const miniatureClient = createCanvasClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: miniatureFetch as unknown as typeof fetch,
      windowCapability: "capability",
    });
    await expect(
      miniatureClient.designAssets?.({
        canvasId,
        versionId,
        blockId: "phone",
        marks: "recorded",
        isCurrentVersion: true,
      }),
    ).rejects.toThrow();
    expect(miniatureFetch).toHaveBeenCalledTimes(1);
    expect(miniatureFetch.mock.calls[0]?.[0]).toContain("marks=recorded");
  });

  it("asks for a running design's page with the window capability and resolves it on this host", async () => {
    const ticket = "a".repeat(43);
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            kind: "ready",
            canvasId: String(canvasId),
            versionId: "22222222-2222-4222-8222-222222222222",
            blockId: "checkout",
            page: `/api/canvas/design-page?ticket=${ticket}`,
          }),
          { status: 200 },
        ),
    );
    const client = createCanvasClient({
      baseUrl: "https://octant.example:8443",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const started = await client.runDesign?.({
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222",
      blockId: "checkout",
    });
    expect(started).toEqual({
      kind: "ready",
      url: `https://octant.example:8443/api/canvas/design-page?ticket=${ticket}`,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://octant.example:8443/api/canvas/design-run");
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      headers: { "x-octant-window-capability": "capability" },
    });
    // The capability travels as a header and never in the page address.
    expect(String(started?.kind === "ready" ? started.url : "")).not.toContain("capability");

    fetchImpl.mockResolvedValueOnce(
      new Response(JSON.stringify({ kind: "unauthorized", canvasId: String(canvasId) }), {
        status: 200,
      }),
    );
    expect(
      await client.runDesign?.({
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222",
        blockId: "x",
      }),
    ).toMatchObject({ kind: "refused" });
  });

  it("reads the recipes a Canvas can start from with the window capability", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            recipes: [
              {
                id: "implementation-plan",
                title: "Implementation plan",
                summary: "Goal, tasks, and risks.",
                whenToUse: "When someone asks for a plan.",
                skeleton: [{ kind: "heading", role: "Goal" }],
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:3773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const catalog = await client.recipes?.();
    expect(catalog?.recipes.map((recipe) => String(recipe.id))).toEqual(["implementation-plan"]);
    const call = fetchImpl.mock.calls[0];
    const init = call?.[1];
    expect(String(call?.[0])).toBe("http://127.0.0.1:3773/api/canvas/recipes");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toMatchObject({ "x-octant-window-capability": "capability" });
  });

  it("asks for a frame's picture through the HTML file route's frame form", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            kind: "refused",
            code: "unauthorized",
            message: "Pictures of a frame are drawn for this computer's own windows.",
          }),
          { status: 200 },
        ),
    );
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:3773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const answer = await client.framePicture?.({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222" as never,
      frame: { blockId: "site" as never, frameId: "hero" as never },
    });
    expect(answer).toMatchObject({ kind: "refused", code: "unauthorized" });
    const call = fetchImpl.mock.calls[0];
    expect(String(call?.[0])).toBe("http://127.0.0.1:3773/api/canvas/html-file");
    expect(call?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      form: "frame-png",
      frame: { blockId: "site", frameId: "hero" },
    });
  });

  it("posts revise requests to the canvas revise route", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/revise")) {
        return new Response(
          JSON.stringify({
            kind: "accepted",
            receipt: {
              schemaVersion: 1,
              kind: "canvas-revise-receipt",
              receiptId: "55555555-5555-4555-8555-555555555555",
              requestId: "44444444-4444-4444-8444-444444444444",
              canvasId: String(canvasId),
              versionId: "33333333-3333-4333-8333-333333333333",
              sequence: 2,
              outcome: "ready",
              createdAt: "2026-08-01T21:01:00.000Z",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ kind: "unauthorized", canvasId: String(canvasId) }), {
        status: 200,
      });
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const result = await client.revise({
      schemaVersion: 1,
      kind: "canvas-revise",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      canvasId,
      expectedSequence: 1,
      prompt: "Add a summary section",
      hostId: "local" as never,
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: "99999999-9999-4999-8999-999999999999" as never,
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
    });
    expect(result.kind).toBe("accepted");
  });

  it("posts refresh and cancellation commands with typed replay outcomes", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return new Response(
        JSON.stringify({
          kind: "accepted",
          receipt: {
            schemaVersion: 1,
            kind: "canvas-refresh-receipt",
            requestId: "44444444-4444-4444-8444-444444444444",
            recipeId: "55555555-5555-4555-8555-555555555555",
            canvasId: String(canvasId),
            outcome: url.includes("cancel") ? "cancelled" : "ready",
            sources: [],
            completedAt: "2026-08-03T10:01:00.000Z",
          },
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    if (client.refresh === undefined || client.cancelRefresh === undefined) return;
    const refresh = await client.refresh({
      schemaVersion: 1,
      kind: "canvas-refresh",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      canvasId,
      recipe: {
        schemaVersion: 1,
        kind: "canvas-refresh-recipe",
        recipeId: "55555555-5555-4555-8555-555555555555" as never,
        canvasId,
        hostId: "local" as never,
        mode: "chat",
        workspace: { kind: "chat-virtual", projectId: null },
        originThreadId: "99999999-9999-4999-8999-999999999999" as never,
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
        modelId: "octant-test-model" as never,
        parameters: [{ key: "range", value: "opaque:current" }] as never,
        sourceManifest: [],
      },
      expectedSequence: 1,
      hostId: "local" as never,
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: "99999999-9999-4999-8999-999999999999" as never,
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
    });
    const cancelled = await client.cancelRefresh({
      schemaVersion: 1,
      kind: "canvas-refresh-cancel",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      recipeId: "55555555-5555-4555-8555-555555555555" as never,
      canvasId,
    });
    expect(refresh).toMatchObject({ kind: "accepted", receipt: { outcome: "ready" } });
    expect(cancelled).toMatchObject({ kind: "accepted", receipt: { outcome: "cancelled" } });
    expect(calls).toEqual([
      "http://127.0.0.1:13773/api/canvas/refresh",
      "http://127.0.0.1:13773/api/canvas/refresh-cancel",
    ]);
  });

  it("posts action execution and cancellation with typed outcomes", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return new Response(
        JSON.stringify({
          kind: "accepted",
          receipt: {
            schemaVersion: 1,
            kind: "canvas-action-receipt",
            requestId: "44444444-4444-4444-8444-444444444444",
            canvasId: String(canvasId),
            blockId: "action-1",
            capability: { command: "canvas.open-thread", effect: "read", requiresApproval: false },
            outcome: url.includes("cancel") ? "cancelled" : "completed",
            ...(url.includes("cancel")
              ? { recoveryReason: "Artifact action cancelled before it completed." }
              : { report: { kind: "opened", reference: "opaque:thread-1" } }),
            completedAt: "2026-08-03T10:01:00.000Z",
          },
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    if (client.executeAction === undefined || client.cancelAction === undefined) return;
    const executed = await client.executeAction({
      schemaVersion: 1,
      kind: "canvas-action",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      canvasId,
      block: {
        blockId: "action-1" as never,
        schemaVersion: 1,
        kind: "action",
        label: "Open thread",
        command: { command: "canvas.open-thread", threadRef: "opaque:thread-1" as never },
      },
      expectedSequence: 1,
      hostId: "local" as never,
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: "99999999-9999-4999-8999-999999999999" as never,
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
      approval: { kind: "not-required" },
    });
    const cancelled = await client.cancelAction({
      schemaVersion: 1,
      kind: "canvas-action-cancel",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      canvasId,
      blockId: "action-1" as never,
    });
    expect(executed).toMatchObject({ kind: "accepted", receipt: { outcome: "completed" } });
    expect(cancelled).toMatchObject({ kind: "accepted", receipt: { outcome: "cancelled" } });
    expect(calls).toEqual([
      "http://127.0.0.1:13773/api/canvas/action",
      "http://127.0.0.1:13773/api/canvas/action-cancel",
    ]);
  });

  it("creates a Canvas and lists thread reference cards", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/create")) {
        return new Response(
          JSON.stringify({
            kind: "accepted",
            receipt: {
              schemaVersion: 1,
              kind: "canvas-create-receipt",
              receiptId: "55555555-5555-4555-8555-555555555555",
              requestId: "44444444-4444-4444-8444-444444444444",
              canvasId: String(canvasId),
              versionId: "33333333-3333-4333-8333-333333333333",
              intent: "blank",
              originThreadId: "99999999-9999-4999-8999-999999999999",
              scope: {
                hostId: "local",
                mode: "chat",
                workspace: { kind: "chat-virtual", projectId: String(projectId) },
              },
              title: "Created",
              effectiveAuthority: {
                filesystem: false,
                shell: false,
                git: false,
                network: false,
                tools: true,
                subagents: false,
                executionPolicy: "plan",
                permissionPersistence: "current-session",
              },
              outcome: "ready",
              createdAt: "2026-08-01T21:00:00.000Z",
            },
            card: {
              schemaVersion: 1,
              kind: "canvas-reference-card",
              cardId: "66666666-6666-4666-8666-666666666666",
              canvasId: String(canvasId),
              versionId: "33333333-3333-4333-8333-333333333333",
              title: "Created",
              scope: {
                hostId: "local",
                mode: "chat",
                workspace: { kind: "chat-virtual", projectId: String(projectId) },
              },
              originThreadId: "99999999-9999-4999-8999-999999999999",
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
              actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              modelId: "octant-test-model",
              createdAt: "2026-08-01T21:00:00.000Z",
              actionCount: 0,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          mode: "chat",
          threadId: "99999999-9999-4999-8999-999999999999",
          projectId: String(projectId),
          cards: [],
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "capability",
    });
    const createResult = await client.create!({
      schemaVersion: 1,
      kind: "canvas-create",
      requestId: "44444444-4444-4444-8444-444444444444" as never,
      intent: "blank",
      hostId: "local" as never,
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId },
      originThreadId: "99999999-9999-4999-8999-999999999999" as never,
      title: "Created",
      sourceManifest: [],
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
    });
    const cards = await client.threadReferenceCards!({
      mode: "chat",
      threadId: "99999999-9999-4999-8999-999999999999",
      projectId,
    });
    expect(createResult.kind).toBe("accepted");
    expect(cards.cards).toEqual([]);
    expect(calls.some((url) => url.includes("/api/canvas/create"))).toBe(true);
    expect(calls.some((url) => url.includes("/api/canvas/thread-reference-cards"))).toBe(true);
  });
  it("reads the share overview and posts share, revoke, and access to their routes", async () => {
    const calls: Array<string> = [];
    const snapshotId = "1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a";
    const ownerId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/api/canvas/share-access")) {
        return new Response(
          JSON.stringify({
            kind: "unavailable",
            denialCode: "revoked",
            message: "This share was withdrawn.",
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/canvas/share-revoke")) {
        return new Response(
          JSON.stringify({
            kind: "denied",
            denialCode: "revoked",
            message: "This share is already revoked.",
          }),
          { status: 200 },
        );
      }
      if ((init?.method ?? "GET") === "GET") {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            kind: "canvas-share-overview",
            canvasId: String(canvasId),
            hostId: "local",
            projectId: String(projectId),
            sharingEnabled: true,
            owner: { kind: "local-user", actorId: ownerId },
            snapshots: [],
            accessLog: [],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          kind: "denied",
          denialCode: "consent-required",
          message: "Sharing needs your explicit consent.",
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:8123",
      fetch: fetchImpl as unknown as typeof globalThis.fetch,
      windowCapability: "capability",
    });

    const overview = await client.shareOverview!(canvasId);
    expect(overview.owner.actorId).toBe(ownerId);
    expect(overview.sharingEnabled).toBe(true);
    const shared = await client.share!({ canvasId } as never);
    expect(shared).toMatchObject({ kind: "denied", denialCode: "consent-required" });
    const revoked = await client.revokeShare!({ snapshotId } as never);
    expect(revoked).toMatchObject({ kind: "denied", denialCode: "revoked" });
    const accessed = await client.accessShare!({ snapshotId } as never);
    expect(accessed).toMatchObject({ kind: "unavailable", denialCode: "revoked" });
    expect(calls).toEqual([
      `GET http://127.0.0.1:8123/api/canvas/share?canvasId=${String(canvasId)}`,
      "POST http://127.0.0.1:8123/api/canvas/share",
      "POST http://127.0.0.1:8123/api/canvas/share-revoke",
      "POST http://127.0.0.1:8123/api/canvas/share-access",
    ]);
  });

  it("reads and changes public links through the public link routes", async () => {
    const calls: Array<{ readonly route: string; readonly body: string | undefined }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({
        route: `${init?.method ?? "GET"} ${url.pathname}${url.search}`,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.pathname === "/api/canvas/public-shares") {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: false,
            serviceUrl: "https://canvas.octant.sh",
            shares: [],
          }),
          { status: 200 },
        );
      }
      if (url.pathname === "/api/canvas/public-share-revoke") {
        return new Response(
          JSON.stringify({ kind: "refused", code: "not-found", message: "No such link." }),
          { status: 200 },
        );
      }
      if (init?.method === "POST") {
        return new Response(
          JSON.stringify({
            kind: "canvas-public-link-settings-refused",
            reason: "stale-version",
            message: "Settings changed elsewhere.",
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          kind: "canvas-public-link-settings",
          enabled: false,
          serviceUrl: "https://canvas.octant.sh",
          version: 0,
        }),
        { status: 200 },
      );
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:8123",
      fetch: fetchImpl as unknown as typeof globalThis.fetch,
      windowCapability: "capability",
    });

    const list = await client.publicShares!(canvasId);
    expect(list).toMatchObject({ enabled: false, shares: [] });
    const revokeRequest = {
      schemaVersion: 1,
      kind: "canvas-public-share-revoke",
      canvasId: String(canvasId),
      publicShareId: "AAAAAAAAAAAAAAAAAAAAAA",
    };
    const revoked = await client.revokePublicShare!(revokeRequest as never);
    expect(revoked).toMatchObject({ kind: "refused", code: "not-found" });
    const settings = await client.publicLinkSettings!();
    expect(settings).toMatchObject({ enabled: false, version: 0 });
    const command = {
      schemaVersion: 1,
      kind: "set-canvas-public-link-settings",
      enabled: true,
      serviceUrl: "https://canvas.octant.sh",
      expectedVersion: 0,
    };
    const result = await client.setPublicLinkSettings!(command as never);
    expect(result).toMatchObject({ reason: "stale-version" });
    expect(calls.map((call) => call.route)).toEqual([
      `GET /api/canvas/public-shares?canvasId=${String(canvasId)}`,
      "POST /api/canvas/public-share-revoke",
      "GET /api/canvas/public-link-settings",
      "POST /api/canvas/public-link-settings",
    ]);
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual(revokeRequest);
    expect(JSON.parse(calls[3]?.body ?? "{}")).toEqual(command);
  });

  it("fetches proxied map tiles with the window capability and surfaces typed unavailability", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const calls: Array<{ readonly url: string; readonly capability: string | null }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, capability: headers.get("x-octant-window-capability") });
      if (url.includes("z=12")) {
        return new Response(pngBytes, { status: 200, headers: { "content-type": "image/png" } });
      }
      return new Response(JSON.stringify({ message: "Map tile rate limit reached." }), {
        status: 429,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1:8123",
      fetch: fetchImpl as unknown as typeof globalThis.fetch,
      windowCapability: "capability",
    });

    const ready = await client.mapTile!({ canvasId, z: 12, x: 3592, y: 1621 });
    expect(ready.kind).toBe("ready");
    if (ready.kind === "ready") {
      expect(ready.blob.size).toBe(pngBytes.byteLength);
    }

    const limited = await client.mapTile!({ canvasId, z: 13, x: 0, y: 0 });
    expect(limited).toEqual({
      kind: "unavailable",
      reason: "Map tile rate limit reached.",
      retryable: true,
    });
    expect(calls[0]).toEqual({
      url: `http://127.0.0.1:8123/api/canvas/map-tile?canvasId=${encodeURIComponent(String(canvasId))}&z=12&x=3592&y=1621`,
      capability: "capability",
    });
  });
});
