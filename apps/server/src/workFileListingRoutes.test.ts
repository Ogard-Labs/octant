import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodePreviewHostId,
  decodeWindowId,
  decodeWorkCitedFileResultEnvelope,
  decodeWorkFileListingResult,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { approvedWorkingFolderChoices } from "./approvedWorkingFolders";
import { createWorkFileListingRouteHandler } from "./workFileListingRoutes";
import { WorkFilePreviewRefs } from "./folder/workFilePreviewRefs";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { Schema } from "effect";
import { DeviceId, StableHostId, RemoteSessionId } from "@octant/contracts/remote-access";

/**
 * Route coverage for the confined Work folder listing that makes the Files
 * panel reachable in Work. The route grants nothing on its own: the folder it
 * lists is the one the window's Project is already bound to, so the tests that
 * matter are the ones proving a caller cannot name its own root or reach a
 * Project this window has no claim on.
 */

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = "00000000-0000-4000-8000-000000000902";
const threadId = "00000000-0000-4000-8000-000000000903";
const listingUrl = `http://127.0.0.1/api/work/files/listing?projectId=${projectId}&threadId=${threadId}`;

function listedResult() {
  return decodeWorkFileListingResult({
    status: "listed",
    listing: {
      kind: "work-file-listing",
      threadId,
      projectId,
      entries: [{ kind: "file", path: "summary.md", byteLength: 12, origin: "untouched" }],
      truncated: false,
      observedAt: "2026-09-04T10:00:00.000Z",
    },
  });
}

function workProject() {
  return {
    id: projectId,
    type: "work",
    lifecycle: "active",
    binding: { canonicalRoot: "/work" },
  };
}

function createRoute(overrides: Record<string, unknown> = {}) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const list = vi.fn().mockResolvedValue(listedResult());
  const handler = createWorkFileListingRouteHandler({
    service: { list, ...overrides } as never,
    persistence: { readProject: () => workProject() } as never,
    projects: { bootstrap: async () => ({ active: [workProject()] }) } as never,
    windowAuthorityStore: store,
    now: () => 0,
  });
  return { handler, list };
}

function authorized(url = listingUrl): Request {
  return new Request(url, { headers: { "x-octant-window-capability": capability } });
}

describe("Work file listing route", () => {
  it("lists an admitted server folder thread without resolving a folder on this host", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const localList = vi.fn();
    const readProject = vi.fn();
    const serverList = vi.fn(async () => listedResult());
    const handler = createWorkFileListingRouteHandler({
      service: { list: localList } as never,
      persistence: { readProject } as never,
      projects: { bootstrap: vi.fn() } as never,
      server: { holds: () => true, list: serverList },
      windowAuthorityStore: store,
      now: () => 0,
    });
    const response = await handler(authorized());
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({ status: "listed" });
    expect(serverList).toHaveBeenCalledWith(
      expect.objectContaining({ windowId, projectId, threadId }),
    );
    expect(localList).not.toHaveBeenCalled();
    expect(readProject).not.toHaveBeenCalled();
  });

  it("withholds a server reading after its window capability is revoked", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handler = createWorkFileListingRouteHandler({
      service: { list: vi.fn() } as never,
      persistence: { readProject: vi.fn() } as never,
      projects: { bootstrap: vi.fn() } as never,
      server: {
        holds: () => true,
        list: async () => {
          store.revoke(windowId);
          return listedResult();
        },
      },
      windowAuthorityStore: store,
      now: () => 0,
    });
    const response = await handler(authorized());
    expect(response?.status).toBe(403);
    expect(JSON.stringify(await response?.json())).not.toContain("summary.md");
  });

  it("lists a server folder thread for a device the host's own person paired, and refuses a restricted device before dispatching", async () => {
    const store = new WindowAuthorityStore();
    const serverList = vi.fn(async () => listedResult());
    const handler = createWorkFileListingRouteHandler({
      service: { list: vi.fn() } as never,
      persistence: { readProject: vi.fn() } as never,
      projects: { bootstrap: vi.fn() } as never,
      server: { holds: () => true, list: serverList },
      windowAuthorityStore: store,
      now: () => 0,
    });
    const fromDevice = (admittedBy: "host-person" | "hub-roster", lifetime?: AbortSignal) => {
      const request = new Request(listingUrl);
      bindPrincipalRouteContext(request, {
        principal: {
          admittedBy,
          kind: "remote-device",
          deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-00000000c001"),
          hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
            "00000000-0000-4000-8000-00000000c003",
          ),
        },
        scopeId: windowId,
        ...(lifetime === undefined ? {} : { abortSignal: lifetime }),
      });
      return handler(request);
    };
    expect((await fromDevice("hub-roster"))?.status).toBe(403);
    expect(serverList).not.toHaveBeenCalled();

    const session = new AbortController();
    const listed = await fromDevice("host-person", session.signal);
    expect(listed?.status).toBe(200);
    expect(serverList).toHaveBeenCalledWith(expect.objectContaining({ windowId, projectId }));

    // A revoke ends the device session, which aborts its request lifetime.
    serverList.mockImplementationOnce(async () => {
      session.abort();
      return listedResult();
    });
    expect((await fromDevice("host-person", session.signal))?.status).toBe(403);
  });

  it("lists the folder the window's Project is bound to", async () => {
    const { handler, list } = createRoute();

    const response = await handler(authorized());

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({ status: "listed" });
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ rootPath: "/work" }));
  });

  it("refuses a caller that supplies no window capability", async () => {
    const { handler, list } = createRoute();

    const response = await handler(new Request(listingUrl));

    expect(response?.status).toBe(401);
    expect(list).not.toHaveBeenCalled();
  });

  it("refuses a Project this window cannot reach", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const list = vi.fn();
    const handler = createWorkFileListingRouteHandler({
      service: { list } as never,
      persistence: { readProject: () => workProject() } as never,
      projects: { bootstrap: async () => ({ active: [] }) } as never,
      windowAuthorityStore: store,
      now: () => 0,
    });

    const response = await handler(authorized());

    expect(response?.status).toBe(404);
    expect(list).not.toHaveBeenCalled();
  });

  it("resolves a printed path only in a Project the window can reach, and never without its capability", async () => {
    const resolvePrinted = vi.fn().mockResolvedValue({ status: "refused", reason: "missing" });
    const { handler } = createRoute({ resolvePrinted });
    const printedUrl = `http://127.0.0.1/api/work/files/printed-path?projectId=${projectId}&path=notes%2Fplan.md`;

    const response = await handler(authorized(printedUrl));
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ status: "refused", reason: "missing" });
    expect(resolvePrinted).toHaveBeenCalledWith(
      expect.objectContaining({ projectId, rootPath: "/work", path: "notes/plan.md" }),
    );

    expect((await handler(new Request(printedUrl)))?.status).toBe(401);
    // A root the caller names is not a parameter the route reads.
    expect((await handler(authorized(`${printedUrl}&rootPath=%2F`)))?.status).toBe(400);
    expect(resolvePrinted).toHaveBeenCalledOnce();

    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const unreachable = createWorkFileListingRouteHandler({
      service: { list: vi.fn(), resolvePrinted } as never,
      persistence: { readProject: () => workProject() } as never,
      projects: { bootstrap: async () => ({ active: [] }) } as never,
      windowAuthorityStore: store,
      now: () => 0,
    });
    expect((await unreachable(authorized(printedUrl)))?.status).toBe(404);
    expect(resolvePrinted).toHaveBeenCalledOnce();
  });

  it("reads a relative printed path from the folder its terminal started in, only for a terminal the window reaches", async () => {
    const resolvePrinted = vi.fn().mockResolvedValue({ status: "refused", reason: "missing" });
    const terminalId = "00000000-0000-4000-8000-000000000904";
    const startedIn = vi.fn((_window: string, _project: string, terminal: string) =>
      terminal === terminalId ? "/work/notes" : undefined,
    );
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handler = createWorkFileListingRouteHandler({
      service: { list: vi.fn(), resolvePrinted } as never,
      persistence: { readProject: () => workProject() } as never,
      projects: { bootstrap: async () => ({ active: [workProject()] }) } as never,
      projectTerminals: { startedIn } as never,
      windowAuthorityStore: store,
      now: () => 0,
    });
    const printedUrl = `http://127.0.0.1/api/work/files/printed-path?projectId=${projectId}&path=plan.md`;

    expect((await handler(authorized(`${printedUrl}&terminalId=${terminalId}`)))?.status).toBe(200);
    expect(startedIn).toHaveBeenCalledWith(windowId, projectId, terminalId);
    expect(resolvePrinted).toHaveBeenLastCalledWith(
      expect.objectContaining({ rootPath: "/work", startedIn: "/work/notes", path: "plan.md" }),
    );

    // A terminal this window does not reach answers nothing; the path is read
    // from the Project's folder as if no terminal were named.
    const other = "00000000-0000-4000-8000-000000000905";
    expect((await handler(authorized(`${printedUrl}&terminalId=${other}`)))?.status).toBe(200);
    expect(resolvePrinted.mock.lastCall?.[0]).not.toHaveProperty("startedIn");

    expect((await handler(authorized(`${printedUrl}&terminalId=not-an-id`)))?.status).toBe(400);
    expect(resolvePrinted).toHaveBeenCalledTimes(2);
  });

  it("tells only the host's own person that a server Project's printed path has no preview", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const resolvePrinted = vi.fn();
    const handler = createWorkFileListingRouteHandler({
      service: { list: vi.fn(), resolvePrinted } as never,
      persistence: { readProject: vi.fn() } as never,
      projects: { bootstrap: vi.fn() } as never,
      server: { holds: () => true, list: vi.fn() },
      windowAuthorityStore: store,
      now: () => 0,
    });
    const printedUrl = `http://127.0.0.1/api/work/files/printed-path?projectId=${projectId}&path=plan.md`;

    const atWindow = await handler(authorized(printedUrl));
    expect(atWindow?.status).toBe(200);
    await expect(atWindow?.json()).resolves.toEqual({ status: "refused", reason: "no-preview" });

    const fromDevice = new Request(printedUrl);
    bindPrincipalRouteContext(fromDevice, {
      principal: {
        admittedBy: "hub-roster",
        kind: "remote-device",
        deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-00000000c001"),
        hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
          "00000000-0000-4000-8000-00000000c003",
        ),
      },
      scopeId: windowId,
    });
    expect((await handler(fromDevice))?.status).toBe(403);
    expect((await handler(new Request(printedUrl)))?.status).toBe(401);
    expect(resolvePrinted).not.toHaveBeenCalled();
  });

  it("refuses a checkout Project asked for through the Work listing", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const list = vi.fn();
    const codeProject = { id: projectId, type: "code", lifecycle: "active" };
    const handler = createWorkFileListingRouteHandler({
      service: { list } as never,
      persistence: { readProject: () => codeProject } as never,
      projects: { bootstrap: async () => ({ active: [codeProject] }) } as never,
      windowAuthorityStore: store,
      now: () => 0,
    });

    const response = await handler(authorized());

    expect(response?.status).toBe(404);
    expect(list).not.toHaveBeenCalled();
  });

  it("refuses a query that tries to name its own window or an unknown parameter", async () => {
    const { handler, list } = createRoute();

    const named = await handler(authorized(`${listingUrl}&windowId=${windowId}`));
    const unknown = await handler(authorized(`${listingUrl}&rootPath=/etc`));

    expect(named?.status).toBe(400);
    expect(unknown?.status).toBe(400);
    expect(list).not.toHaveBeenCalled();
  });

  it("refuses a write attempt on a read-only route", async () => {
    const { handler, list } = createRoute();

    const response = await handler(
      new Request(listingUrl, {
        method: "POST",
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(400);
    expect(list).not.toHaveBeenCalled();
  });

  it("leaves every other path to the rest of the server", async () => {
    const { handler } = createRoute();

    await expect(
      handler(authorized("http://127.0.0.1/api/work/mutations")),
    ).resolves.toBeUndefined();
  });
});

describe("Work cited-file routes", () => {
  const previewHostId = decodePreviewHostId("00000000-0000-4000-8000-0000000009f0");
  const otherWindowId = decodeWindowId("00000000-0000-4000-8000-0000000009f1");
  const otherCapability = `${"B".repeat(42)}A`;
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);

  function citedUrl(filePath: string): string {
    const query = new URLSearchParams({ projectId, threadId, path: filePath });
    return `http://127.0.0.1/api/work/files/cited?${query.toString()}`;
  }

  it("opens Project and extra-folder citations through opaque preview refs, and opens outside citations read-only under Full access", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "octant-work-cited-")));
    try {
      const mainRoot = join(base, "work-project");
      const extraRoot = join(base, "extra");
      const outside = join(base, "outside");
      await mkdir(join(mainRoot, "notes"), { recursive: true });
      await mkdir(extraRoot, { recursive: true });
      await mkdir(outside, { recursive: true });
      await writeFile(join(mainRoot, "notes", "plan.md"), "# Plan\n");
      await writeFile(join(extraRoot, "brief.md"), "# Brief\n");
      await writeFile(join(outside, "scratch.html"), "<h1>Scratch</h1>\n");
      await writeFile(join(outside, "diagram.png"), pngBytes);
      await writeFile(join(outside, "binary.bin"), new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00]));
      await symlink(join(outside, "scratch.html"), join(mainRoot, "escape.html"));

      const project = {
        id: projectId,
        type: "work",
        lifecycle: "active",
        binding: { canonicalRoot: mainRoot },
        bindingHistory: [{ revisionId: "00000000-0000-4000-8000-0000000000b1" }],
        extraFolders: [{ canonicalRoot: extraRoot, addedAt: "2026-12-11T00:00:00.000Z" }],
      };
      const store = new WindowAuthorityStore();
      store.register({ windowId, capability, now: 0 });
      store.register({ windowId: otherWindowId, capability: otherCapability, now: 0 });
      const previewRefs = new WorkFilePreviewRefs({
        hostId: previewHostId,
        uuid: () => crypto.randomUUID(),
      });
      let strict = false;
      const handler = createWorkFileListingRouteHandler({
        service: { list: vi.fn() } as never,
        persistence: { readProject: () => project } as never,
        projects: { bootstrap: async () => ({ active: [project] }) } as never,
        windowAuthorityStore: store,
        readThread: () => ({ projectId: projectId as never }),
        previewRefs,
        resolveStrict: () => strict,
        protectedRefusal: (path) =>
          path.endsWith(".secret") ? "Protected by your list." : undefined,
        now: () => 0,
      });

      // Inside main folder -> opaque preview ref
      const mainRes = await handler(authorized(citedUrl("notes/plan.md")));
      expect(mainRes?.status).toBe(200);
      const mainEnv = decodeWorkCitedFileResultEnvelope(await mainRes?.json());
      expect(mainEnv.result).toMatchObject({
        status: "project-file",
        path: "notes/plan.md",
        previewHostId,
      });
      if (mainEnv.result.status !== "project-file") throw new Error("expected project-file");
      expect(
        previewRefs.lookup({
          ...mainEnv.result.preview,
          projectId: projectId as never,
          hostId: previewHostId,
        })?.relativePath,
      ).toBe("notes/plan.md");

      // Inside extra folder -> opaque preview ref
      const extraRes = await handler(authorized(citedUrl(join(extraRoot, "brief.md"))));
      expect(extraRes?.status).toBe(200);
      const extraEnv = decodeWorkCitedFileResultEnvelope(await extraRes?.json());
      expect(extraEnv.result).toMatchObject({
        status: "project-file",
        path: join(extraRoot, "brief.md"),
        previewHostId,
      });

      // Outside Project under Full access -> read-only host text & image staged for this window only
      const hostRes = await handler(authorized(citedUrl(join(outside, "scratch.html"))));
      expect(hostRes?.status).toBe(200);
      const hostEnv = decodeWorkCitedFileResultEnvelope(await hostRes?.json());
      expect(hostEnv.result).toMatchObject({
        status: "host-file",
        path: join(outside, "scratch.html"),
      });
      if (hostEnv.result.status !== "host-file") throw new Error("expected host-file");
      const contentUrl = `http://127.0.0.1/api/work/files/cited-content/${hostEnv.result.content.contentId}`;
      const ownRead = await handler(authorized(contentUrl));
      expect(ownRead?.status).toBe(200);
      expect(await ownRead?.text()).toBe("<h1>Scratch</h1>\n");
      const otherRead = await handler(
        new Request(contentUrl, { headers: { "x-octant-window-capability": otherCapability } }),
      );
      expect(otherRead?.status).toBe(403);

      const imageRes = await handler(authorized(citedUrl(join(outside, "diagram.png"))));
      expect(imageRes?.status).toBe(200);
      const imageEnv = decodeWorkCitedFileResultEnvelope(await imageRes?.json());
      expect(imageEnv.result).toMatchObject({
        status: "host-image",
        path: join(outside, "diagram.png"),
        mediaType: "image/png",
      });
      if (imageEnv.result.status !== "host-image") throw new Error("expected host-image");
      const imageRead = await handler(
        authorized(
          `http://127.0.0.1/api/work/files/cited-content/${imageEnv.result.content.contentId}`,
        ),
      );
      expect(imageRead?.status).toBe(200);
      expect(Buffer.compare(new Uint8Array(await imageRead!.arrayBuffer()), pngBytes)).toBe(0);

      // Non-image binary stays behind the read-only binary notice
      const binRes = await handler(authorized(citedUrl(join(outside, "binary.bin"))));
      const binEnv = decodeWorkCitedFileResultEnvelope(await binRes?.json());
      expect(binEnv.result).toEqual({
        status: "host-read-only",
        path: join(outside, "binary.bin"),
        byteLength: 5,
        reason: "binary",
      });

      // Protected files are refused for everyone
      await writeFile(join(outside, "keys.secret"), "TOP_SECRET");
      const secretRes = await handler(authorized(citedUrl(join(outside, "keys.secret"))));
      const secretEnv = decodeWorkCitedFileResultEnvelope(await secretRes?.json());
      expect(secretEnv.result).toEqual({
        status: "refused",
        reason: "protected",
        message: "Protected by your list.",
      });

      // Under Strict, outside paths and symlinks escaping the Project are refused
      strict = true;
      for (const path of [join(outside, "scratch.html"), "escape.html"]) {
        const strictRes = await handler(authorized(citedUrl(path)));
        const strictEnv = decodeWorkCitedFileResultEnvelope(await strictRes?.json());
        expect(strictEnv.result).toMatchObject({
          status: "refused",
          reason: "strict",
          message: expect.stringContaining("Strict is on"),
        });
      }

      // Non-host-person paired device cannot open files outside the Project
      strict = false;
      const restrictedReq = new Request(citedUrl(join(outside, "scratch.html")));
      bindPrincipalRouteContext(restrictedReq, {
        principal: {
          admittedBy: "hub-roster",
          kind: "remote-device",
          deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-00000000c001"),
          hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
            "00000000-0000-4000-8000-00000000c003",
          ),
        },
        scopeId: windowId,
      });
      const restrictedRes = await handler(restrictedReq);
      expect(restrictedRes?.status).toBe(200);
      expect(decodeWorkCitedFileResultEnvelope(await restrictedRes?.json()).result).toMatchObject({
        status: "refused",
        reason: "person-only",
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("refuses cited files for a server folder Project cleanly", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handler = createWorkFileListingRouteHandler({
      service: { list: vi.fn() } as never,
      persistence: { readProject: vi.fn() } as never,
      projects: { bootstrap: vi.fn() } as never,
      server: { holds: () => true, list: vi.fn() },
      windowAuthorityStore: store,
      now: () => 0,
    });

    const response = await handler(authorized(citedUrl("notes/plan.md")));
    expect(response?.status).toBe(200);
    expect(decodeWorkCitedFileResultEnvelope(await response?.json()).result).toMatchObject({
      status: "refused",
      reason: "on-server",
    });
  });

  it("keeps the Project root distinct from an extra workingFolderId when encoding cited preview paths", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "octant-work-cited-extra-")));
    try {
      const mainRoot = join(base, "main");
      const extraRoot = join(base, "extra");
      await mkdir(mainRoot, { recursive: true });
      await mkdir(extraRoot, { recursive: true });
      await writeFile(join(mainRoot, "notes.md"), "# Main notes\n");
      await writeFile(join(extraRoot, "notes.md"), "# Extra notes\n");

      const project = {
        id: projectId,
        type: "work",
        lifecycle: "active",
        binding: { canonicalRoot: mainRoot },
        bindingHistory: [{ revisionId: "00000000-0000-4000-8000-0000000000b1" }],
        extraFolders: [{ canonicalRoot: extraRoot, addedAt: "2026-12-11T00:00:00.000Z" }],
      };
      const extraChoice = approvedWorkingFolderChoices(project as never).find(
        (choice) => choice.kind === "extra",
      );
      if (extraChoice === undefined) throw new Error("expected extra working folder choice");

      const store = new WindowAuthorityStore();
      store.register({ windowId, capability, now: 0 });
      const previewRefs = new WorkFilePreviewRefs({
        hostId: previewHostId,
        uuid: () => crypto.randomUUID(),
      });
      const handler = createWorkFileListingRouteHandler({
        service: { list: vi.fn() } as never,
        persistence: { readProject: () => project } as never,
        projects: { bootstrap: async () => ({ active: [project] }) } as never,
        windowAuthorityStore: store,
        readThread: () => ({ projectId: projectId as never, workingFolderId: extraChoice.id }),
        previewRefs,
        now: () => 0,
      });

      const response = await handler(authorized(citedUrl("notes.md")));
      expect(response?.status).toBe(200);
      const envelope = decodeWorkCitedFileResultEnvelope(await response?.json());
      expect(envelope.result).toMatchObject({
        status: "project-file",
        path: join(extraRoot, "notes.md"),
        previewHostId,
      });
      if (envelope.result.status !== "project-file") throw new Error("expected project-file");
      expect(
        previewRefs.lookup({
          ...envelope.result.preview,
          projectId: projectId as never,
          hostId: previewHostId,
        })?.relativePath,
      ).toBe("notes.md");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
