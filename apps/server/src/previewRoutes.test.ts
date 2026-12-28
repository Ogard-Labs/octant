import {
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeThreadId,
  decodeProjectId,
  decodeShellBootstrap,
  decodeWindowId,
} from "@octant/contracts";
import {
  decodePreviewOpaqueRef,
  decodePreviewHostId,
  decodePreviewTargetId,
} from "@octant/contracts/previews";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createPreviewRouteHandler, resolvePreviewActiveContext } from "./previewRoutes";
import { PreviewService } from "./preview/previewService";
import { buildPdfFixture } from "./preview/previewTestFixtures";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000802");
const checkoutThreadId = decodeThreadId("00000000-0000-4000-8000-000000000803");
const hostId = decodePreviewHostId("33333333-3333-4333-8333-333333333333");
const otherHostId = decodePreviewHostId("44444444-4444-4444-8444-444444444444");
const targetId = decodePreviewTargetId("11111111-1111-4111-8111-111111111111");

function makeTarget(overrides: Record<string, unknown> = {}) {
  return {
    targetId,
    projectId,
    hostId,
    kind: "file",
    opaqueRef: "opaque-token-1",
    displayName: "notes.md",
    ...overrides,
  };
}

function makeService(
  root: string,
  records: Map<string, { relativePath: string; displayName: string }>,
) {
  return new PreviewService({
    hostId,
    budget: { maxSniffBytes: 4096, maxByteSize: 1024 * 1024, maxRenderBytes: 1024 * 1024 },
    textBudget: { maxLinesPerChunk: 4, maxBytesPerChunk: 1024 },
    targetResolver: {
      async resolve({ opaqueRef }) {
        const record = records.get(opaqueRef);
        if (record === undefined) return { ok: false, code: "not-found" };
        return { ok: true, ...record, current: () => records.get(opaqueRef) === record };
      },
    },
    projectRootResolver: {
      async resolve(id) {
        if (id !== projectId) return { ok: false, code: "unavailable" };
        return { ok: true, canonicalRoot: root };
      },
    },
    uuid: () => "66666666-6666-4666-8666-666666666666",
  });
}

function createRoute(
  service: PreviewService,
  options: {
    readonly store?: WindowAuthorityStore;
    readonly accessible?: boolean;
    readonly projectType?: "chat" | "work" | "code";
    readonly activeThreadId?: typeof checkoutThreadId;
    readonly posture?: "plan" | "approval-gated" | "full";
  } = {},
) {
  const store = options.store ?? new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createPreviewRouteHandler({
    service,
    windowAuthorityStore: store,
    hostId,
    projects: {
      bootstrap: vi.fn().mockResolvedValue({
        active:
          options.accessible === false
            ? []
            : [
                {
                  id: projectId,
                  name: "Knowledge",
                  type: options.projectType ?? "work",
                  lifecycle: "active",
                },
              ],
        archived: [],
      }),
    },
    activeContextResolver: vi.fn().mockResolvedValue({
      mode: options.projectType ?? "work",
      projectId: options.accessible === false ? null : projectId,
      ...(options.activeThreadId === undefined ? {} : { activeThreadId: options.activeThreadId }),
    }),
    ...(options.posture === undefined
      ? {}
      : { postureResolver: vi.fn().mockResolvedValue(options.posture) }),
    now: () => 1,
  });
}

describe("Preview routes", () => {
  let root: string;
  let records: Map<string, { relativePath: string; displayName: string }>;
  let service: PreviewService;
  let route: ReturnType<typeof createRoute>;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "preview-routes-")));
    records = new Map([["opaque-token-1", { relativePath: "notes.md", displayName: "notes.md" }]]);
    writeFileSync(join(root, "notes.md"), "# Title\nbody line\n");
    service = makeService(root, records);
    route = createRoute(service);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("edits the full source, refuses an intervening disk change, and never writes in Plan", async () => {
    const call = async (handler: typeof route, change?: { text: string; revision: string }) => {
      const response = await handler(
        new Request("http://127.0.0.1/api/preview/text", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify({
            target: makeTarget(),
            ...(change === undefined ? {} : { change }),
          }),
        }),
      );
      return response?.json();
    };
    const opened = await call(route);
    expect(opened).toMatchObject({ kind: "ready", text: "# Title\nbody line\n" });
    expect(JSON.stringify(opened)).not.toContain(root);
    writeFileSync(join(root, "notes.md"), "agent changes");
    expect(await call(route, { text: "my edit", revision: opened.revision })).toEqual({
      kind: "conflict",
    });
    const latest = await call(route);
    expect(
      await call(createRoute(service, { posture: "plan" }), {
        text: "no",
        revision: latest.revision,
      }),
    ).toEqual({ kind: "unauthorized" });
    expect(await call(route, { text: "my edit", revision: latest.revision })).toMatchObject({
      kind: "saved",
      text: "my edit",
    });
    expect(await call(route)).toMatchObject({ kind: "ready", text: "my edit" });
  });

  it("lets only one concurrent save replace a Work file's revision across service instances", async () => {
    const otherRoute = createRoute(makeService(root, records));
    const call = async (handler: typeof route, change?: { text: string; revision: string }) => {
      const response = await handler(
        new Request("http://127.0.0.1/api/preview/text", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify({
            target: makeTarget(),
            ...(change === undefined ? {} : { change }),
          }),
        }),
      );
      return response?.json();
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const baseline = await call(route);
      const texts = Array.from({ length: 4 }, (_, index) =>
        `Draft ${attempt}/${index}\n`.repeat(1000 + index),
      );
      const replies = await Promise.all(
        texts.map((text, index) =>
          call(index % 2 === 0 ? route : otherRoute, { text, revision: baseline.revision }),
        ),
      );
      expect(replies.filter((reply) => reply.kind === "saved")).toHaveLength(1);
      expect(replies.filter((reply) => reply.kind === "conflict")).toHaveLength(3);
      const winner = texts[replies.findIndex((reply) => reply.kind === "saved")];
      expect(readFileSync(join(root, "notes.md"), "utf8")).toBe(winner);
      expect(await call(route)).toMatchObject({ kind: "ready", text: winner });
    }
  });

  it("preserves BOM and CRLF source and refuses immutable versions and escaping links", async () => {
    const send = async (
      target: ReturnType<typeof makeTarget>,
      change?: { text: string; revision: string },
    ) => {
      const response = await route(
        new Request("http://127.0.0.1/api/preview/text", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify({ target, ...(change === undefined ? {} : { change }) }),
        }),
      );
      return response?.json();
    };
    writeFileSync(join(root, "notes.md"), "\ufeffline one\r\nline two\r\n");
    const source = await send(makeTarget());
    expect(source.text).toBe("\ufeffline one\r\nline two\r\n");
    await send(makeTarget(), {
      text: source.text.replace("one", "edited"),
      revision: source.revision,
    });
    expect(readFileSync(join(root, "notes.md"), "utf8")).toBe("\ufeffline edited\r\nline two\r\n");
    expect(await send(makeTarget({ kind: "artifact-version" }))).toEqual({ kind: "unauthorized" });
    symlinkSync("/etc/passwd", join(root, "escape.txt"));
    records.set("escape", { relativePath: "escape.txt", displayName: "escape.txt" });
    expect(await send(makeTarget({ opaqueRef: "escape" }))).toMatchObject({ kind: "unavailable" });
  });

  it("opens a markdown target and returns a ready outcome with no host path", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body.kind).toBe("ready");
    expect(body.manifest.kind).toBe("markdown");
    expect(JSON.stringify(body)).not.toContain(root);
  });

  it("delivers the verified Work PDF only with the requested first batch and within the render budget", async () => {
    const target = makeTarget({ displayName: "brief.pdf" });
    records.set(target.opaqueRef, {
      relativePath: target.displayName,
      displayName: target.displayName,
    });
    const source = Buffer.from(buildPdfFixture([["First"], ["Second"]]));
    const file = join(root, target.displayName);
    writeFileSync(file, source);
    const send = async (path: string, fields: object = {}) => {
      const response = await route(
        new Request("http://127.0.0.1/api/preview/" + path, {
          method: "POST",
          headers: { "x-octant-window-capability": capability },
          body: JSON.stringify({ target, ...fields }),
        }),
      );
      if (!response) throw Error("Missing preview response");
      if ("includePdfSource" in fields)
        expect(response.headers.get("cache-control")).toBe("no-store");
      return response.json();
    };
    const { manifest } = await send("open");
    const request = { sourceVersion: manifest.sourceVersion, afterSequence: 0, maxChunks: 1 };
    const read = (fields: object) => send("chunks", { ...request, ...fields });
    const include = { includePdfSource: true };
    expect((await read({})).chunks[0].payload).toEqual({ kind: "pdf", pageText: "First" });
    expect((await read(include)).chunks[0].payload).toEqual({
      kind: "pdf",
      pageText: "First",
      sourceBase64: source.toString("base64"),
      pageObjectNumbers: [3, 5],
    });
    expect((await read({ ...include, afterSequence: 1 })).chunks[0].payload).toEqual({
      kind: "pdf",
      pageText: "Second",
    });
    writeFileSync(file, Buffer.concat([source, Buffer.alloc(800_000)]));
    expect(await read(include)).toMatchObject({ kind: "stale" });
    const large = await send("open");
    expect(
      (await read({ ...include, sourceVersion: large.manifest.sourceVersion })).chunks[0].payload,
    ).toEqual({ kind: "pdf", pageText: "First" });
    records.clear();
    expect(await read(include)).toEqual({ kind: "unauthorized", targetId });
  });

  it("streams text chunks through the authenticated chunks route", async () => {
    writeFileSync(join(root, "notes.md"), "line1\nline2\nline3\nline4\nline5\n");
    const openResponse = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    const openBody = await openResponse?.json();
    const response = await route(
      new Request("http://127.0.0.1/api/preview/chunks", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          target: makeTarget(),
          sourceVersion: openBody.manifest.sourceVersion,
          afterSequence: 0,
          maxChunks: 2,
        }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body.kind).toBe("chunks");
    expect(body.chunks).toHaveLength(2);
  });

  it("returns unauthorized with only the target id for a target minted for another host", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget({ hostId: otherHostId }) }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "unauthorized", targetId });
  });

  it("rejects a request without a window capability with 401", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response?.status).toBe(401);
  });

  it("rejects a non-loopback host", async () => {
    const response = await route(
      new Request("http://example.com/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("rejects a GET request to the open route", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("returns unauthorized when the target project is not active for the window", async () => {
    const inaccessibleRoute = createRoute(service, { accessible: false });
    const response = await inaccessibleRoute(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "unauthorized", targetId });
  });

  it("does not treat another globally active Project as active for this window", async () => {
    const otherWindowRoute = createRoute(service, { accessible: false });
    const response = await otherWindowRoute(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(await response?.json()).toEqual({ kind: "unauthorized", targetId });
  });

  it("withholds an in-flight preview when the local window loses authority", async () => {
    const store = new WindowAuthorityStore();
    const handle = createRoute(service, { store });
    const open = service.open.bind(service);
    vi.spyOn(service, "open").mockImplementationOnce(async (request) => {
      const outcome = await open(request);
      store.revoke(windowId);
      return outcome;
    });
    const response = await handle(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: { "x-octant-window-capability": capability },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(await response?.json()).toEqual({ kind: "unauthorized", targetId });
  });

  it("resolves a local Code file choice only for the matching visible thread and Project", async () => {
    const codeFile = vi.fn(async () =>
      makeTarget({ boundCodeThreadId: checkoutThreadId, displayName: "notes.pdf" }),
    );
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handle = createPreviewRouteHandler({
      service,
      windowAuthorityStore: store,
      hostId,
      now: () => 1,
      projects: {
        bootstrap: async () => ({ active: [{ id: projectId, type: "code", lifecycle: "active" }] }),
      } as never,
      activeContextResolver: () => ({ mode: "code", projectId, activeThreadId: checkoutThreadId }),
      codeFile: codeFile as never,
    });
    const choice = {
      threadId: checkoutThreadId,
      checkoutId: otherHostId,
      projectId,
      relativePath: "notes.pdf",
    };
    const send = (body: unknown) =>
      handle(
        new Request("http://127.0.0.1/api/preview/code-file", {
          method: "POST",
          headers: { "x-octant-window-capability": capability },
          body: JSON.stringify(body),
        }),
      );
    expect(await (await send(choice))?.json()).toMatchObject({
      kind: "file",
      boundCodeThreadId: checkoutThreadId,
    });
    expect((await send({ ...choice, threadId: otherHostId }))?.status).toBe(403);
    expect((await send({ ...choice, relativePath: "../notes.pdf" }))?.status).toBe(400);
    expect(codeFile).toHaveBeenCalledTimes(1);
  });

  it("authorizes a thread-bound Code target only for the active Code thread", async () => {
    const codeRoot = realpathSync(mkdtempSync(join(tmpdir(), "preview-code-routes-")));
    writeFileSync(join(codeRoot, "notes.md"), "# Code\n");
    const codeRecords = new Map([
      ["opaque-token-1", { relativePath: "notes.md", displayName: "notes.md" }],
    ]);
    const codeService = makeService(codeRoot, codeRecords);
    try {
      const allowedRoute = createRoute(codeService, {
        projectType: "code",
        activeThreadId: checkoutThreadId,
      });
      const allowed = await allowedRoute(
        new Request("http://127.0.0.1/api/preview/open", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({ target: makeTarget({ boundCodeThreadId: checkoutThreadId }) }),
        }),
      );
      const allowedBody = await allowed?.json();
      expect(allowedBody).toMatchObject({
        kind: "ready",
        manifest: { target: { boundCodeThreadId: checkoutThreadId } },
      });

      const deniedRoute = createRoute(codeService, { projectType: "code" });
      const denied = await deniedRoute(
        new Request("http://127.0.0.1/api/preview/open", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({ target: makeTarget({ boundCodeThreadId: checkoutThreadId }) }),
        }),
      );
      expect(await denied?.json()).toEqual({ kind: "unauthorized", targetId });
    } finally {
      rmSync(codeRoot, { recursive: true, force: true });
    }
  });

  it("refresh surfaces stale when the known version no longer matches", async () => {
    const openResponse = await route(
      new Request("http://127.0.0.1/api/preview/open", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    const openBody = await openResponse?.json();
    const staleVersion = {
      ...openBody.manifest.sourceVersion,
      contentSha256: "0".repeat(64),
    };
    const response = await route(
      new Request("http://127.0.0.1/api/preview/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), knownVersion: staleVersion }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body.kind).toBe("stale");
  });

  it("cancel returns not-found when no stream is in flight", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/cancel", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "not-found" });
  });

  it("returns 404 for an unknown preview sub-route", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/unknown", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
    );
    expect(response).toBeUndefined();
  });

  it("handoff resolves a local-window reveal request to done with no path", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), kind: "reveal-in-finder" }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "done", handoffKind: "reveal-in-finder" });
    expect(JSON.stringify(body)).not.toContain(root);
    expect(JSON.stringify(body)).not.toContain("/");
  });

  it("handoff returns unauthorized with only the target id for a target minted for another host", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          target: makeTarget({ hostId: otherHostId }),
          kind: "open-external",
        }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "unauthorized", targetId });
    expect(JSON.stringify(body)).not.toContain(root);
  });

  it("handoff fails closed in plan mode", async () => {
    const planRoute = createRoute(service, { posture: "plan" });
    const response = await planRoute(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), kind: "quick-look" }),
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "unauthorized", targetId });
    expect(JSON.stringify(body)).not.toContain(root);
  });

  it("handoff rejects an invalid kind with 400", async () => {
    const response = await route(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), kind: "shell-open" }),
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("handoff surfaces cancellation as a failed reply without a path", async () => {
    const controller = new AbortController();
    controller.abort();
    const response = await route(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), kind: "open-external" }),
        signal: controller.signal,
      }),
    );
    expect(response?.status).toBe(200);
    const body = await response?.json();
    expect(body).toEqual({ kind: "failed", reason: "cancelled" });
    expect(JSON.stringify(body)).not.toContain(root);
  });

  it("admits a person-paired device to text editing while refusing hub-introduced devices and keeping Finder handoff local-only", async () => {
    const bindAs = (req: Request, admittedBy: "host-person" | "hub-roster") => {
      bindPrincipalRouteContext(req, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: "90000000-0000-4000-8000-000000000801" as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000801" as never,
          admittedBy,
        }),
        scopeId: windowId,
      });
      return req;
    };

    const pairedText = bindAs(
      new Request("http://127.0.0.1/api/preview/text", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
      "host-person",
    );
    expect(await (await route(pairedText))?.json()).toMatchObject({
      kind: "ready",
      text: "# Title\nbody line\n",
    });

    const hubText = bindAs(
      new Request("http://127.0.0.1/api/preview/text", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget() }),
      }),
      "hub-roster",
    );
    expect(await (await route(hubText))?.json()).toEqual({ kind: "unauthorized" });

    // Finder / external-editor handoff stays native to the local host even for a person-paired device.
    const pairedHandoff = bindAs(
      new Request("http://127.0.0.1/api/preview/handoff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ target: makeTarget(), kind: "reveal-in-finder" }),
      }),
      "host-person",
    );
    expect(await (await route(pairedHandoff))?.json()).toMatchObject({ kind: "unauthorized" });
  });

  it("resolves Preview open, chunks, and text editing for a person-paired deviceId with no desktop workspace while refusing hub-introduced devices and Plan writes", async () => {
    const remoteDeviceId = decodeWindowId("90000000-0000-4000-8000-000000000899");
    let projectType: "work" | "code" = "work";
    let threadPolicy: "approval-gated" | "plan" = "approval-gated";
    const remoteRoute = createPreviewRouteHandler({
      service,
      windowAuthorityStore: new WindowAuthorityStore(),
      projects: {
        bootstrap: async () => ({
          active: [{ id: projectId, type: projectType, lifecycle: "active" }],
        }),
      } as never,
      // Simulates production `shellService.bootstrap(deviceId)`: default Chat workspace with no Project.
      activeContextResolver: async () => ({ mode: "chat", projectId: null }),
      checkoutThreadResolver: async (threadId) =>
        threadId === checkoutThreadId
          ? { projectId, lifecycle: "active", executionPolicy: threadPolicy }
          : undefined,
      hostId,
      now: () => 50,
    });
    const sendAs = (
      path: string,
      body: unknown,
      admittedBy: "host-person" | "hub-roster" | undefined,
    ) => {
      const request = new Request(`http://127.0.0.1/api/preview/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: String(remoteDeviceId) as never,
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "a1000000-0000-4000-8000-000000000899" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        // Remote device scopeId is its deviceId (not registered in windowAuthorityStore).
        scopeId: remoteDeviceId,
      });
      return remoteRoute(request);
    };

    expect(
      (
        await sendAs(
          "code-file",
          {
            threadId: checkoutThreadId,
            checkoutId: otherHostId,
            projectId,
            relativePath: "notes.pdf",
          },
          "host-person",
        )
      )?.status,
    ).toBe(403);
    const pdfTarget = makeTarget({ displayName: "brief.pdf", opaqueRef: "pdf" });
    records.set("pdf", { relativePath: "brief.pdf", displayName: "brief.pdf" });
    writeFileSync(join(root, "brief.pdf"), buildPdfFixture([["Paired text"]]));
    const pdf = await (await sendAs("open", { target: pdfTarget }, "host-person"))?.json();
    const preview = await (
      await sendAs(
        "chunks",
        {
          target: pdfTarget,
          sourceVersion: pdf.manifest.sourceVersion,
          afterSequence: 0,
          includePdfSource: true,
        },
        "host-person",
      )
    )?.json();
    expect(preview.chunks[0].payload).toEqual({ kind: "pdf", pageText: "Paired text" });
    // Person-paired device reads and edits a Work file without any desktop workspace.
    const opened = await (await sendAs("open", { target: makeTarget() }, "host-person"))?.json();
    expect(opened).toMatchObject({ kind: "ready" });
    const chunks = await (
      await sendAs(
        "chunks",
        { target: makeTarget(), sourceVersion: opened.manifest.sourceVersion, afterSequence: 0 },
        "host-person",
      )
    )?.json();
    expect(chunks).toMatchObject({ kind: "chunks" });
    const readText = await (await sendAs("text", { target: makeTarget() }, "host-person"))?.json();
    expect(readText).toMatchObject({ kind: "ready", text: "# Title\nbody line\n" });
    const saved = await (
      await sendAs(
        "text",
        {
          target: makeTarget(),
          change: { revision: readText.revision, text: "# Title\nedited remotely\n" },
        },
        "host-person",
      )
    )?.json();
    expect(saved).toMatchObject({ kind: "saved", text: "# Title\nedited remotely\n" });
    expect(readFileSync(join(root, "notes.md"), "utf8")).toBe("# Title\nedited remotely\n");

    // Code thread-bound target resolves through checkoutThreadResolver and refuses archived/other-project threads.
    projectType = "code";
    const codeTarget = makeTarget({ boundCodeThreadId: checkoutThreadId });
    const codeOpened = await (await sendAs("open", { target: codeTarget }, "host-person"))?.json();
    expect(codeOpened).toMatchObject({ kind: "ready" });
    expect(
      await (
        await sendAs(
          "chunks",
          {
            target: codeTarget,
            sourceVersion: codeOpened.manifest.sourceVersion,
            afterSequence: 0,
          },
          "host-person",
        )
      )?.json(),
    ).toMatchObject({ kind: "chunks" });
    // Foreign host and unknown thread remain refused even for a person-paired device.
    expect(
      await (
        await sendAs("open", { target: makeTarget({ hostId: otherHostId }) }, "host-person")
      )?.json(),
    ).toMatchObject({ kind: "unauthorized" });
    expect(
      await (
        await sendAs(
          "open",
          { target: makeTarget({ boundCodeThreadId: "00000000-0000-4000-8000-000000000999" }) },
          "host-person",
        )
      )?.json(),
    ).toMatchObject({ kind: "unauthorized" });

    // Hub-introduced and restricted devices remain refused on both open and text.
    projectType = "work";
    for (const admittedBy of [undefined, "hub-roster"] as const) {
      expect(
        await (await sendAs("open", { target: makeTarget() }, admittedBy))?.json(),
      ).toMatchObject({ kind: "unauthorized" });
      expect(await (await sendAs("text", { target: makeTarget() }, admittedBy))?.json()).toEqual({
        kind: "unauthorized",
      });
    }

    // Finder handoff stays local-window-only even for a person-paired device.
    expect(
      await (
        await sendAs("handoff", { target: makeTarget(), kind: "reveal-in-finder" }, "host-person")
      )?.json(),
    ).toMatchObject({ kind: "unauthorized" });
  });
});

describe("resolvePreviewActiveContext", () => {
  it("derives the active Project and Code thread from the active pane's surface", () => {
    const bootstrap = decodeShellBootstrap({
      settings: {
        chatEnabled: true,
        workEnabled: true,
        sidebarWidth: 280,
        contextSidebarWidth: 360,
        lastContextSurface: null,
        sidebarMaterial: "system",
        modeSwitcherPresentation: "buttons",
      },
      workspace: {
        windowId,
        activeMode: "code",
        layouts: {
          chat: {
            kind: "pane",
            nodeId: "00000000-0000-4000-8000-000000000901",
            paneId: "00000000-0000-4000-8000-000000000902",
            surface: {
              kind: "welcome",
              id: "00000000-0000-4000-8000-000000000903",
              mode: "chat",
              title: "Chat",
            },
          },
          work: {
            kind: "pane",
            nodeId: "00000000-0000-4000-8000-000000000904",
            paneId: "00000000-0000-4000-8000-000000000905",
            surface: {
              kind: "welcome",
              id: "00000000-0000-4000-8000-000000000906",
              mode: "work",
              title: "Work",
            },
          },
          code: {
            kind: "pane",
            nodeId: "00000000-0000-4000-8000-000000000907",
            paneId: "00000000-0000-4000-8000-000000000908",
            surface: {
              kind: "code-file",
              id: "00000000-0000-4000-8000-000000000909",
              threadId: checkoutThreadId,
              mode: "code",
              title: "Code",
              relativePath: "notes.md",
            },
          },
        },
        activePaneIds: {
          chat: "00000000-0000-4000-8000-000000000902",
          work: "00000000-0000-4000-8000-000000000905",
          code: "00000000-0000-4000-8000-000000000908",
        },
        contextByMode: {
          chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
          work: { host: "local", mode: "work", projectId: null, boundRoot: null },
          code: { host: "local", mode: "code", projectId, boundRoot: "/repo" },
        },
        version: 0,
      },
      availableSurfaces: {
        chat: [],
        work: [],
        code: [],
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

    expect(resolvePreviewActiveContext(bootstrap)).toEqual({
      mode: "code",
      projectId,
      activeThreadId: checkoutThreadId,
    });
    const tab = decodeShellBootstrap({
      ...bootstrap,
      workspace: {
        ...bootstrap.workspace,
        layouts: {
          ...bootstrap.workspace.layouts,
          code: {
            ...bootstrap.workspace.layouts.code,
            surface: {
              kind: "preview",
              id: "00000000-0000-4000-8000-000000000909",
              mode: "code",
              title: "report.pdf",
              targetKind: "file",
              targetId,
              projectId,
              hostId,
              opaqueRef: "token",
              displayName: "report.pdf",
              boundCodeThreadId: checkoutThreadId,
            },
          },
        },
      },
    });
    const target = {
      projectId,
      boundCodeThreadId: checkoutThreadId,
      targetId,
      hostId,
      opaqueRef: decodePreviewOpaqueRef("token"),
      kind: "file",
    } as const;
    expect(resolvePreviewActiveContext(tab, target)).toMatchObject({
      activeThreadId: checkoutThreadId,
    });
    expect(
      resolvePreviewActiveContext(tab, { ...target, opaqueRef: decodePreviewOpaqueRef("other") }),
    ).not.toHaveProperty("activeThreadId");
  });

  it("uses the active split pane's own Project and admits split-pane Projects without cross-project thread mismatch", () => {
    const projectB = decodeProjectId("00000000-0000-4000-8000-000000000812");
    const projectC = decodeProjectId("00000000-0000-4000-8000-000000000813");
    const threadInB = decodeThreadId("00000000-0000-4000-8000-000000000814");
    const otherThreadInB = decodeThreadId("00000000-0000-4000-8000-000000000815");
    const paneAId = "00000000-0000-4000-8000-000000000908";
    const paneBId = "00000000-0000-4000-8000-000000000918";

    const makeSplitBootstrap = (activeCodePaneId: string) =>
      decodeShellBootstrap({
        settings: {
          chatEnabled: true,
          workEnabled: true,
          sidebarWidth: 280,
          contextSidebarWidth: 360,
          lastContextSurface: null,
          sidebarMaterial: "system",
          modeSwitcherPresentation: "buttons",
        },
        workspace: {
          windowId,
          activeMode: "code",
          layouts: {
            chat: {
              kind: "pane",
              nodeId: "00000000-0000-4000-8000-000000000901",
              paneId: "00000000-0000-4000-8000-000000000902",
              surface: {
                kind: "welcome",
                id: "00000000-0000-4000-8000-000000000903",
                mode: "chat",
                title: "Chat",
              },
            },
            work: {
              kind: "pane",
              nodeId: "00000000-0000-4000-8000-000000000904",
              paneId: "00000000-0000-4000-8000-000000000905",
              surface: {
                kind: "welcome",
                id: "00000000-0000-4000-8000-000000000906",
                mode: "work",
                title: "Work",
              },
            },
            code: {
              kind: "split",
              nodeId: "00000000-0000-4000-8000-000000000910",
              orientation: "horizontal",
              ratio: 0.5,
              first: {
                kind: "pane",
                nodeId: "00000000-0000-4000-8000-000000000907",
                paneId: paneAId,
                surface: {
                  kind: "code-file",
                  id: "00000000-0000-4000-8000-000000000909",
                  threadId: checkoutThreadId,
                  mode: "code",
                  title: "Project A",
                  relativePath: "a.md",
                },
              },
              second: {
                kind: "pane",
                nodeId: "00000000-0000-4000-8000-000000000917",
                paneId: paneBId,
                context: { host: "local", mode: "code", projectId: projectB, boundRoot: "/repo-b" },
                surface: {
                  kind: "code-file",
                  id: "00000000-0000-4000-8000-000000000919",
                  threadId: threadInB,
                  mode: "code",
                  title: "Project B",
                  relativePath: "b.md",
                },
              },
            },
          },
          activePaneIds: {
            chat: "00000000-0000-4000-8000-000000000902",
            work: "00000000-0000-4000-8000-000000000905",
            code: activeCodePaneId,
          },
          contextByMode: {
            chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
            work: { host: "local", mode: "work", projectId: null, boundRoot: null },
            code: { host: "local", mode: "code", projectId, boundRoot: "/repo-a" },
          },
          version: 0,
        },
        availableSurfaces: { chat: [], work: [], code: [] },
        connectionStatus: "connected",
        environmentPresentation: {
          byTab: [],
          byMode: { chat: "hidden", work: "floating", code: "floating" },
        },
        settingsVersion: 0,
        workspaceVersion: 0,
        presentationVersion: 0,
      });

    // When the active split pane holds Project B, resolvePreviewActiveContext
    // returns Project B paired with Project B's thread (never lead Project A + threadInB).
    const activeB = makeSplitBootstrap(paneBId);
    expect(resolvePreviewActiveContext(activeB)).toEqual({
      mode: "code",
      projectId: projectB,
      activeThreadId: threadInB,
    });

    // When the lead pane (Project A) is active, targeting Project B still admits
    // Project B and resolves Project B's visible thread (not Project A's thread).
    const activeA = makeSplitBootstrap(paneAId);
    expect(
      resolvePreviewActiveContext(activeA, {
        projectId: projectB,
        boundCodeThreadId: threadInB,
      }),
    ).toEqual({
      mode: "code",
      projectId: projectB,
      activeThreadId: threadInB,
    });

    // A bound thread not open in any visible pane of Project B yields no activeThreadId.
    expect(
      resolvePreviewActiveContext(activeA, {
        projectId: projectB,
        boundCodeThreadId: otherThreadInB,
      }),
    ).toEqual({
      mode: "code",
      projectId: projectB,
    });

    // A Project not admitted by the window falls back to the active pane's Project
    // so resolvePreviewAuthority refuses it.
    expect(resolvePreviewActiveContext(activeA, { projectId: projectC })).toEqual({
      mode: "code",
      projectId,
      activeThreadId: checkoutThreadId,
    });
  });
});
