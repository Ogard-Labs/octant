import type { ConnectRelayRoute } from "@octant/client-runtime/connect-tunnel";
import type { RelayRoute } from "@octant/client-runtime/relay-tunnel";
import { EventEmitter } from "node:events";
import { PairedBrowserStreams } from "./pairedBrowserStreams";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { KeptListenerConnections } from "@octant/client-runtime/kept-listener-connections";
import {
  ListenerTrustRefused,
  ListenerUnreachable,
} from "@octant/client-runtime/remote-listener-trust";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { createHostControlClient } from "@octant/client-runtime/host-control-client";
import { createPairedProviderUsageLimits } from "@octant/client-runtime/paired-provider-usage-limits";
import { createPairedThreadSecretsClient } from "@octant/client-runtime/paired-thread-secrets-client";
import {
  MAX_FOLDER_ATTACHMENT_BYTES,
  decodeAggregateVersion,
  decodeCodePlannerProposalId,
  decodeProviderInstance,
  decodeRelayAddress,
} from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { MAX_CHECKOUT_ATTACHMENT_BYTES } from "@octant/contracts/checkout-threads";
import { decodeHostId } from "@octant/contracts/host";
import { decodeProjectId } from "@octant/contracts/projects";
import {
  SAVED_NOTE_LIST_MAX,
  SAVED_NOTE_LIST_MAX_CHARACTERS,
  decodeSavedNoteListView,
} from "@octant/contracts/saved-notes";
import {
  TODO_MAX_PROJECTS,
  TODO_MAX_TAGS,
  TODO_PROJECT_NAME_MAX_CHARACTERS,
  TODO_TAG_MAX_CHARACTERS,
  TODO_TITLE_MAX_CHARACTERS,
} from "@octant/contracts/todos";
import {
  installPairedComputerIpcHandlers,
  PAIRED_COMPUTER_CHANNELS,
  PairedComputerPins,
} from "./pairedComputers";
import {
  PAIRED_COMPUTER_ALLOWED_REQUESTS,
  PAIRED_COMPUTER_REQUEST_LIMITS,
  requestPairedComputer,
  type PairedComputerAnswer,
} from "./pairedComputerRequests";

const ORIGIN = "https://100.101.102.103:8443";
const OTHER_ORIGIN = "https://100.101.102.104:8443";
const PIN = "sha256-pinned";
const COOKIE = "__Secure-octant-remote-session=abc123_-";

let directory: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "octant-paired-requests-"));
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function pinsWith(origins: ReadonlyArray<string> = [ORIGIN]): PairedComputerPins {
  const pins = new PairedComputerPins(join(mkdtempSync(join(directory, "pins-")), "pins.json"));
  for (const origin of origins) pins.record({ origin, displayName: "Studio Mac", pin: PIN });
  return pins;
}

function transport(answer: () => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const sent = vi.fn<typeof globalThis.fetch>(async () => await answer());
  const fetchFor = vi.fn(() => sent);
  return { sent, fetchFor };
}

async function ask(
  request: unknown,
  options: { pins?: PairedComputerPins; answer?: () => Response | Promise<Response> } = {},
) {
  const { sent, fetchFor } = transport(options.answer);
  const answer = await requestPairedComputer({
    request,
    pins: options.pins ?? pinsWith(),
    fetchFor,
  });
  return { answer, sent, fetchFor };
}

const hello = { origin: ORIGIN, method: "GET", path: "/api/remote/hello?clientNonce=abc" };

describe("a window's request to a paired computer", () => {
  it("passes only live Browser replies to the viewer and keeps a refusal finite", async () => {
    const request = {
      origin: ORIGIN,
      method: "POST",
      path: "/api/browser/remote-control/watch",
      body: "{}",
    };
    const pins = pinsWith();
    const openBrowserStream = vi.fn(() => "stream-id");
    const { fetchFor } = transport(
      () => new Response("picture", { headers: { "content-type": "application/x-ndjson" } }),
    );
    expect(
      await requestPairedComputer({ request, pins, fetchFor, openBrowserStream }),
    ).toMatchObject({ status: "answered", browserStreamId: "stream-id" });
    const denied = transport(() => Response.json({ status: "refused" }, { status: 403 }));
    expect(
      await requestPairedComputer({ request, pins, fetchFor: denied.fetchFor, openBrowserStream }),
    ).toMatchObject({ status: "answered", httpStatus: 403 });
    expect(openBrowserStream).toHaveBeenCalledTimes(1);
  });

  it("keeps a live page with its window and drops a pending frame after the computer is forgotten", async () => {
    const streams = new PairedBrowserStreams();
    const owner = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const other = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const cancelled = vi.fn();
    let paired = true;
    const body = new TransformStream<Uint8Array, Uint8Array>();
    const writer = body.writable.getWriter();
    void writer.closed.catch(cancelled);
    const id = streams.open(owner, body.readable, () => paired);
    expect(await streams.next(other, id, false)).toBeNull();
    const first = streams.next(owner, id, false);
    await writer.write(Uint8Array.of(1));
    expect(await first).toEqual(Uint8Array.of(1));
    const pending = streams.next(owner, id, false);
    paired = false;
    await writer.write(Uint8Array.of(2));
    expect(await pending).toBeNull();
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
    expect(owner.listenerCount("destroyed")).toBe(0);
  });

  it("is sent over the connection held to that computer's pin, with the signed request's headers", async () => {
    const { answer, sent, fetchFor } = await ask({
      origin: ORIGIN,
      method: "POST",
      path: "/api/code/local-servers/commands",
      headers: {
        Cookie: COOKIE,
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
        "x-octant-device-proof": "proof",
        "x-octant-csrf": "csrf",
        "x-octant-command-id": "command",
      },
      body: '{"command":"list"}',
    });

    expect(fetchFor).toHaveBeenCalledWith(ORIGIN, { current: { kind: "pinned", pin: PIN } });
    expect(sent).toHaveBeenCalledOnce();
    const [url, init] = sent.mock.calls[0] ?? [];
    expect(url).toBe(`${ORIGIN}/api/code/local-servers/commands`);
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("manual");
    expect(init?.headers).toMatchObject({ cookie: COOKIE, origin: ORIGIN });
    expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe('{"command":"list"}');
    expect(answer).toMatchObject({ status: "answered", httpStatus: 200 });
  });

  it("forwards the batched open follow-ups read for a paired computer", async () => {
    const { answer, sent } = await ask({
      origin: ORIGIN,
      method: "GET",
      path: "/api/code/follow-ups",
    });

    expect(sent).toHaveBeenCalledOnce();
    expect(sent.mock.calls[0]?.[0]).toBe(`${ORIGIN}/api/code/follow-ups`);
    expect(answer).toMatchObject({ status: "answered", httpStatus: 200 });
  });

  it("passes the selected computer's desktop frame back as image bytes", async () => {
    const body = new Uint8Array([137, 80, 78, 71]);
    const { answer, sent } = await ask(
      { origin: ORIGIN, method: "POST", path: "/api/code/desktops/frame", body: "{}" },
      { answer: () => new Response(body, { headers: { "content-type": "image/png" } }) },
    );
    expect(sent.mock.calls[0]?.[0]).toBe(ORIGIN + "/api/code/desktops/frame");
    expect(answer).toMatchObject({ status: "answered", body });
  });

  it("allows reading active work from a paired computer", async () => {
    const { answer, sent } = await ask({
      origin: ORIGIN,
      method: "GET",
      path: "/api/active-work",
    });
    expect(sent.mock.calls[0]?.[0]).toBe(ORIGIN + "/api/active-work");
    expect(answer).toMatchObject({ status: "answered", httpStatus: 200 });
  });

  it("goes only to a listed origin, matched exactly", async () => {
    for (const origin of [
      OTHER_ORIGIN,
      "https://100.101.102.103:9443",
      "http://100.101.102.103:8443",
      `${ORIGIN}/`,
      "https://example.com",
      42,
      undefined,
    ]) {
      const { answer, fetchFor } = await ask({ ...hello, origin });
      expect(answer).toEqual({
        status: "refused",
        message: "Octant isn't paired with that computer.",
      });
      expect(fetchFor).not.toHaveBeenCalled();
    }
  });

  it("is refused for a computer forgotten before it was sent, and its answer is dropped when it is forgotten while the request is out", async () => {
    const pins = pinsWith();
    pins.forget(ORIGIN);
    const gone = await ask(hello, { pins });
    expect(gone.fetchFor).not.toHaveBeenCalled();
    expect(gone.answer.status).toBe("refused");

    const live = pinsWith();
    const raced = await ask(hello, {
      pins: live,
      answer: () => {
        live.forget(ORIGIN);
        return Response.json({ secret: "session" });
      },
    });
    expect(raced.answer).toEqual({
      status: "refused",
      message: "Octant isn't paired with that computer.",
    });
  });

  it("refuses a computer re-paired under another key while the request was out", async () => {
    const pins = pinsWith();
    const raced = await ask(hello, {
      pins,
      answer: () => {
        pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: "sha256-replaced" });
        return Response.json({});
      },
    });
    expect(raced.answer.status).toBe("refused");
  });

  it("carries attachment metadata only on an attachment route", async () => {
    const headers = {
      "content-type": "image/png",
      "x-octant-code-thread-id": "11111111-1111-4111-8111-111111111111",
      "x-octant-code-attachment-id": "22222222-2222-4222-8222-222222222222",
      "x-octant-code-display-name": "image.png",
    };
    const upload = await ask({
      ...hello,
      method: "PUT",
      path: "/api/code/attachments",
      headers,
      body: new Uint8Array([1, 2, 3]),
    });
    expect(upload.answer.status).toBe("answered");
    expect(upload.sent).toHaveBeenCalledWith(
      expect.stringContaining("/api/code/attachments"),
      expect.objectContaining({ method: "PUT", headers: expect.objectContaining(headers) }),
    );
    const other = await ask({ ...hello, path: "/api/projects/bootstrap", headers });
    expect(other.answer.status).toBe("refused");
    expect(other.sent).not.toHaveBeenCalled();
  });

  it("returns complete thread event frames and cancels the buffered batch", async () => {
    const cancelled = vi.fn();
    const path = "/api/chat/threads/11111111-1111-4111-8111-111111111111/events?afterSequence=0";
    const { answer } = await ask(
      { ...hello, path },
      {
        answer: () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"sequence":1}\n{"sequence":'));
              },
              cancel: cancelled,
            }),
            { headers: { "content-type": "application/x-ndjson" } },
          ),
      },
    );
    expect(answer.status).toBe("answered");
    if (answer.status !== "answered") return;
    expect(new TextDecoder().decode(answer.body)).toBe('{"sequence":1}\n');
    expect(cancelled).toHaveBeenCalled();
    expect(
      (await ask({ ...hello, path: path.replace("11111111-1111-4111-8111-111111111111", "bad") }))
        .answer.status,
    ).toBe("refused");
    expect((await ask({ ...hello, path, method: "POST" })).answer.status).toBe("refused");
  });

  it("supports video playback through the paired host with a single byte range", async () => {
    const clip = { ...hello, path: `/api/video/clip?ticket=${"a".repeat(43)}` };
    const request = await ask(
      { ...clip, headers: { range: "bytes=0-" } },
      {
        answer: () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 206,
            headers: { "content-range": "bytes 0-2/3" },
          }),
      },
    );
    expect(request.sent.mock.calls[0]?.[1]?.headers).toMatchObject({ range: "bytes=0-" });
    expect(request.answer).toMatchObject({ status: "answered", httpStatus: 206 });

    for (const refused of [
      clip,
      { ...clip, headers: { range: "bytes=0-2,4-6" } },
      { ...hello, headers: { range: "bytes=0-" } },
      { ...clip, method: "POST", headers: { range: "bytes=0-" } },
      {
        ...hello,
        method: "POST",
        path: "/api/video/jobs/a1b2c3d4-0000-4000-8000-000000000001/stop",
      },
    ]) {
      const result = await ask(refused);
      expect(result.answer.status).toBe("refused");
      expect(result.sent).not.toHaveBeenCalled();
    }
  });

  it("names no arbitrary URL: only the listed paths and methods get through", async () => {
    const refused = [
      { path: "//example.com/api/remote/hello" },
      { path: "https://example.com/api/remote/hello" },
      { path: "api/remote/hello" },
      { path: "/api/remote/../auth/sign-out" },
      { path: "/api/remote/%2e%2e/x" },
      { path: "/api/remote/" },
      { path: "/api/remote/auth/push-token", method: "POST" },
      { path: "/api/remote/hello/extra" },
      { path: "/api/remote/auth/session" },
      { path: "/api/remote/hello", method: "POST" },
      { path: "/api/code/local-servers/other", method: "POST" },
      { path: "/api/browser/remote-control/other", method: "POST" },
      { path: "/api/browser/page-offer/other", method: "POST" },
      { path: "/api/browser/page-offer/claim", method: "GET" },
      { path: "/api/browser/remote-control/stream", method: "GET" },
      { path: "/api/remote/auth/device", method: "POST" },
      { path: "/api/remote/hello#fragment" },
      { path: "/api/desktop/provider-sign-in/begin", method: "POST" },
      { path: "/api/desktop/provider-sign-in/poll", method: "POST" },
      { path: "/api/providers/device-sign-in/begin", method: "GET" },
      { path: "/api/shell/settings", method: "PUT" },
      { path: "/api/native-harness/routing", method: "POST" },
      {
        path: "/api/native-harness/routing/projects/70000000-0000-4000-8000-000000000002",
        method: "PUT",
      },
      { path: "/api/agent-run-settings", method: "POST" },
      { path: "/api/review-flows", method: "POST" },
      { path: "/api/review-flows/commands", method: "PUT" },
      { path: "/api/replica-membership/state", method: "POST" },
      { path: "/api/replica-membership/commands", method: "GET" },
      { path: "/api/threads/tool-call-records", method: "GET" },
      { path: "/api/remote\\hello" },
      { path: "/api/remote/hello\r\nHost: evil" },
      { path: "/api/threads" },
      { path: "/api/server-proxy/abc/index.html" },
      { path: "/api/server-proxy/grants/extra" },
      { path: "/api/host/resources/extra" },
      { path: "/" },
      { path: 42 },
      { path: `/api/remote/${"a".repeat(PAIRED_COMPUTER_REQUEST_LIMITS.pathChars)}` },
      { method: "PUT" },
      { method: "DELETE" },
      { method: "CONNECT" },
      { method: "get" },
      { method: undefined },
    ];
    for (const change of refused) {
      const { answer, fetchFor } = await ask({ ...hello, ...change });
      expect(answer.status, JSON.stringify(change)).toBe("refused");
      expect(fetchFor).not.toHaveBeenCalled();
    }
    for (const { method, path, requiredQuery } of PAIRED_COMPUTER_ALLOWED_REQUESTS) {
      const filled = path.replaceAll(":id", "a1b2c3d4-0000-4000-8000-000000000001");
      const query = new URLSearchParams(requiredQuery).toString();
      const { answer } = await ask({
        ...hello,
        method,
        path:
          path === "/api/remote/hello"
            ? `${path}?clientNonce=abc`
            : query === ""
              ? filled
              : `${filled}?${query}`,
        ...(method === "GET" ? {} : { body: "{}" }),
        ...(method === "GET" && path === "/api/video/clip"
          ? { headers: { range: "bytes=0-" } }
          : {}),
      });
      expect(answer.status, `${method} ${path}`).toBe("answered");
    }
    expect(PAIRED_COMPUTER_ALLOWED_REQUESTS.map(({ method, path }) => `${method} ${path}`)).toEqual(
      [
        "GET /api/remote/hello",
        "POST /api/remote/devices/computer-links",
        "POST /api/remote/pairing",
        "POST /api/remote/pairing/status",
        "POST /api/remote/negotiate",
        "POST /api/remote/auth/challenge",
        "POST /api/remote/auth/session",
        "POST /api/remote/auth/server-proxy-session",
        "GET /api/remote/auth/device",
        "GET /api/remote/relay-address",
        "GET /api/remote/routes",
        "POST /api/remote/auth/sign-out",
        "POST /api/remote/auth/rotate-key",
        "POST /api/remote/auth/revoke-self",
        "POST /api/server-proxy/grants",
        "GET /api/server-proxy/forwards",
        "POST /api/server-proxy/forwards",
        "POST /api/server-proxy/forwards/close",
        "GET /api/host/resources",
        "POST /api/code/local-servers/commands",
        "POST /api/code/desktops",
        "POST /api/code/desktops/frame",
        "POST /api/browser/scope",
        "POST /api/browser/contexts",
        "POST /api/browser/contexts/current",
        "POST /api/browser/contexts/inspect",
        "POST /api/browser/page-offer/claim",
        "POST /api/browser/page-offer/release",
        "POST /api/browser/page-offer/dismiss",
        "POST /api/browser/contexts/take-over",
        "POST /api/browser/contexts/hand-back",
        "POST /api/browser/contexts/cancel",
        "POST /api/browser/contexts/stop",
        "POST /api/browser/contexts/release",
        "POST /api/browser/actions",
        "POST /api/browser/remote-control/watch",
        "POST /api/browser/remote-control/stream",
        "POST /api/browser/remote-control/input",
        "POST /api/browser/remote-control/file",
        "POST /api/browser/task-profile/current",
        "POST /api/browser/task-profile",
        "POST /api/browser/captures",
        "POST /api/browser/captures/image",
        "POST /api/browser/captures/take",
        "POST /api/browser/steps",
        "POST /api/browser/downloads",
        "POST /api/browser/download-permissions",
        "POST /api/browser/upload-permissions",
        "POST /api/browser/session-grants",
        "POST /api/browser/profiles",
        "POST /api/browser/extensions",
        "POST /api/browser/flows",
        "POST /api/browser/approvals",
        "POST /api/browser/credential-use",
        "GET /api/todos",
        "GET /api/todos/changes",
        "POST /api/todos/commands",
        "GET /api/todos/notes",
        "POST /api/todos/notes/commands",
        "GET /api/chat/bootstrap",
        "GET /api/chat/navigation",
        "GET /api/work/threads/bootstrap",
        "GET /api/work/navigation",
        "GET /api/reply-detail",
        "GET /api/conversation-inputs",
        "GET /api/work/requests",
        "GET /api/code/attachments",
        "GET /api/work/attachments",
        "POST /api/chat/commands",
        "POST /api/work/threads/commands",
        "POST /api/work/coordinator/commands",
        "POST /api/work/coordinator/proposals/commands",
        "POST /api/work/turns",
        "POST /api/work/turns/cancel",
        "POST /api/work/turns/rewind",
        "POST /api/work/mutations",
        "POST /api/work/requests/commands",
        "POST /api/chat/attachments",
        "PUT /api/code/attachments",
        "PUT /api/work/attachments",
        "DELETE /api/code/attachments",
        "DELETE /api/work/attachments",
        "GET /api/chat/threads/:id",
        "GET /api/chat/threads/:id/window",
        "GET /api/chat/threads/:id/events",
        "GET /api/work/turns/transcript/:id",
        "GET /api/work/turns/window/:id",
        "GET /api/work/turns/stream/:id",
        "GET /api/work/coordinator/:id",
        "GET /api/code/content/:id",
        "GET /api/chat/attachments/:id",
        "DELETE /api/chat/attachments/:id",
        "GET /api/code/bootstrap",
        "GET /api/code/navigation",
        "GET /api/code/follow-ups",
        "GET /api/video/jobs",
        "POST /api/video/clip",
        "GET /api/video/clip",
        "GET /api/code/threads/:id",
        "GET /api/code/threads/:id/conversation",
        "GET /api/code/threads/:id/conversation/window",
        "GET /api/code/threads/:id/follow-up",
        "POST /api/code/threads/:id/follow-up",
        "GET /api/code/threads/:id/events",
        "GET /api/code/threads/:id/operations/:id/events",
        "GET /api/code/threads/:id/operations/:id/steps",
        "GET /api/code/threads/:id/operations/:id/evidence/:id",
        "POST /api/code/commands",
        "POST /api/code/evidence/batch",
        "PUT /api/code/evidence",
        "POST /api/code/cleaned-up-worktrees/restore",
        "GET /api/code/planner/:id",
        "POST /api/code/planner/proposals/commands",
        "GET /api/projects/bootstrap",
        "POST /api/folders/browse",
        "POST /api/folders/select",
        "POST /api/projects/repository-bootstrap/clone",
        "POST /api/projects/repository-bootstrap/clone/status",
        "POST /api/projects/repository-bootstrap/clone/cancel",
        "POST /api/projects/repository-bootstrap/land-files",
        "POST /api/projects/commands",
        "GET /api/github/profiles",
        "POST /api/github/catalogue/reads",
        "POST /api/github/catalogue/recents",
        "POST /api/github/clone/commands",
        "GET /api/github/clone/operations",
        "GET /api/projects/memory/proposals",
        "POST /api/projects/memory/proposals/decide",
        "GET /api/credential-requests",
        "POST /api/credential-requests",
        "GET /api/credential-requests/actions",
        "POST /api/credential-requests/start",
        "GET /api/secret-stores/command-bindings",
        "POST /api/secret-stores/command-bindings",
        "GET /api/shell/settings",
        "POST /api/shell/settings",
        "GET /api/native-harness/routing",
        "PUT /api/native-harness/routing",
        "GET /api/agent-run-settings",
        "PUT /api/agent-run-settings",
        "GET /api/review-flows",
        "PUT /api/review-flows",
        "GET /api/person-memory",
        "POST /api/person-memory/commands",
        "GET /api/providers/bootstrap",
        "GET /api/provider-usage-limits",
        "POST /api/providers/commands",
        "POST /api/providers/oauth",
        "POST /api/providers/device-sign-in/begin",
        "POST /api/providers/device-sign-in/poll",
        "POST /api/providers/credentials/status",
        "POST /api/providers/credentials/set",
        "POST /api/providers/credentials/remove",
        "POST /api/providers/credentials/keys/list",
        "POST /api/providers/credentials/keys/add",
        "POST /api/providers/credentials/keys/rename",
        "POST /api/providers/credentials/keys/replace",
        "POST /api/providers/credentials/keys/remove",
        "POST /api/providers/credentials/keys/set-active",
        "POST /api/providers/credentials/keys/move",
        "POST /api/providers/discovery/scan",
        "POST /api/providers/discovery/connect",
        "POST /api/providers/discovery/use-scanned-binary",
        "POST /api/provider-cloud",
        "POST /api/code/project-terminals",
        "POST /api/threads/tool-call-records",
        "GET /api/replica-sync/status",
        "GET /api/replica-store/settings",
        "POST /api/replica-store/commands",
        "GET /api/replica-membership/state",
        "POST /api/replica-membership/commands",
        "GET /api/artifacts/mirror",
        "POST /api/artifacts/mirror",
        "POST /api/host-control/update",
        "GET /api/host-control/thread-retention",
        "GET /api/pending-requests",
        "GET /api/active-work",
        "POST /api/extensions/tool-approvals",
        "POST /api/extensions/snapshot",
        "POST /api/extensions/connections",
        "POST /api/extensions/user-servers",
        "POST /api/extensions/sign-in",
        "POST /api/extensions/mcp-sign-in/relay",
        "POST /api/thread-secrets/paired",
      ],
    );
  });

  it("carries a checkout thread's reads and commands to a paired computer", async () => {
    const thread = "a1b2c3d4-0000-4000-8000-000000000001";
    const operation = "a1b2c3d4-0000-4000-8000-000000000002";
    const content = "a1b2c3d4-0000-4000-8000-000000000003";
    for (const request of [
      { method: "GET", path: "/api/code/bootstrap" },
      { method: "GET", path: `/api/code/threads/${thread}` },
      { method: "GET", path: `/api/code/threads/${thread}/conversation/window?limit=1` },
      { method: "GET", path: `/api/code/threads/${thread}/events?afterSequence=4&wait=0` },
      {
        method: "GET",
        path: `/api/code/threads/${thread}/operations/${operation}/events?afterCursor=0`,
      },
      {
        method: "GET",
        path: `/api/code/threads/${thread}/operations/${operation}/evidence/${content}`,
      },
      { method: "POST", path: "/api/code/evidence/batch", body: "{}" },
      { method: "GET", path: "/api/pending-requests" },
      { method: "POST", path: "/api/extensions/tool-approvals", body: "{}" },
      { method: "POST", path: "/api/code/commands", body: "{}" },
    ]) {
      const { answer } = await ask({ origin: ORIGIN, ...request });
      expect(answer.status, `${request.method} ${request.path}`).toBe("answered");
    }
  });

  it("carries Code follow-up reads and commands only for lowercase thread UUIDs", async () => {
    const thread = "a1b2c3d4-0000-4000-8000-000000000001";
    const path = `/api/code/threads/${thread}/follow-up`;
    const read = await ask({ ...hello, path });
    expect(read.answer.status).toBe("answered");
    expect(read.sent).toHaveBeenCalledWith(
      `${ORIGIN}${path}`,
      expect.objectContaining({ method: "GET" }),
    );

    const update = await ask({ ...hello, method: "POST", path, body: "{}" });
    expect(update.answer.status).toBe("answered");
    expect(update.sent).toHaveBeenCalledWith(
      `${ORIGIN}${path}`,
      expect.objectContaining({ method: "POST" }),
    );

    const wrongMethod = await ask({ ...hello, method: "PUT", path });
    expect(wrongMethod.answer.status).toBe("refused");
    expect(wrongMethod.fetchFor).not.toHaveBeenCalled();

    for (const malformedPath of [
      "/api/code/threads/not-a-thread/follow-up",
      `/api/code/threads/${thread.toUpperCase()}/follow-up`,
    ]) {
      const malformed = await ask({ ...hello, path: malformedPath });
      expect(malformed.answer.status, malformedPath).toBe("refused");
      expect(malformed.fetchFor).not.toHaveBeenCalled();
    }
  });

  it("refuses thread events that would wait, and an id segment that is not a UUID", async () => {
    const thread = "a1b2c3d4-0000-4000-8000-000000000001";
    for (const path of [
      // Without wait=0 the host holds the read open past this channel's limit.
      `/api/code/threads/${thread}/events?afterSequence=4`,
      `/api/code/threads/${thread}/events?afterSequence=4&wait=1`,
      "/api/code/threads/not-a-thread",
      `/api/code/threads/${thread.toUpperCase()}`,
      `/api/code/threads/${thread}/extra`,
      "/api/code/threads/../bootstrap",
      `/api/code/threads/${thread}/operations/${thread}/evidence/not-a-content-id`,
    ]) {
      const { answer, fetchFor } = await ask({ origin: ORIGIN, method: "GET", path });
      expect(answer.status, path).toBe("refused");
      expect(fetchFor).not.toHaveBeenCalled();
    }
  });

  it("carries a thread's first prompt with its thread header, and PUT nowhere else", async () => {
    const thread = "a1b2c3d4-0000-4000-8000-000000000001";
    const { answer, sent } = await ask({
      origin: ORIGIN,
      method: "PUT",
      path: "/api/code/evidence",
      headers: { "content-type": "text/plain", "x-octant-code-thread-id": thread },
      body: "Fix the failing test",
    });
    expect(answer.status).toBe("answered");
    expect(sent.mock.calls[0]?.[1]?.headers).toMatchObject({ "x-octant-code-thread-id": thread });

    const elsewhere = await ask({ origin: ORIGIN, method: "PUT", path: "/api/code/commands" });
    expect(elsewhere.answer.status).toBe("refused");
  });

  it("refuses a header a signed request does not carry, a foreign cookie, and a body on GET", async () => {
    const refused = [
      { headers: { host: "example.com" } },
      { headers: { authorization: "Bearer x" } },
      { headers: { "x-octant-window-capability": "capability" } },
      { headers: { cookie: "__Host-other=1" } },
      { headers: { cookie: `${COOKIE}; other=1` } },
      { headers: { origin: "https://example.com" } },
      { headers: { "sec-fetch-site": "cross-site" } },
      { headers: { "x-octant-csrf": "a\r\nb" } },
      { headers: { accept: 42 } },
      { headers: ["cookie", COOKIE] },
      { body: "text" },
      { method: "POST", body: { json: true } },
      { method: "POST", body: "x".repeat(PAIRED_COMPUTER_REQUEST_LIMITS.requestBodyBytes + 1) },
    ];
    for (const change of refused) {
      const { answer, fetchFor } = await ask({ ...hello, ...change });
      expect(answer.status, JSON.stringify(change)).toBe("refused");
      expect(fetchFor).not.toHaveBeenCalled();
    }
  });

  it("allows a bounded 10 MiB only for destination attachment uploads", async () => {
    const destinations = [
      ["POST", "/api/chat/attachments", MAX_CHECKOUT_ATTACHMENT_BYTES],
      ["PUT", "/api/code/attachments", MAX_CHECKOUT_ATTACHMENT_BYTES],
      ["PUT", "/api/work/attachments", MAX_FOLDER_ATTACHMENT_BYTES],
    ] as const;
    const overEightMiB = new Uint8Array(8 * 1_024 * 1_024 + 1);
    for (const [method, path, limit] of destinations) {
      const accepted = await ask({ ...hello, method, path, body: overEightMiB });
      expect(accepted.answer.status).toBe("answered");
      expect(accepted.sent).toHaveBeenCalledOnce();

      const boundary = await ask({
        ...hello,
        method,
        path,
        body: new Uint8Array(limit),
      });
      expect(boundary.answer.status).toBe("answered");

      const tooLarge = await ask({
        ...hello,
        method,
        path,
        body: new Uint8Array(limit + 1),
      });
      expect(tooLarge.answer.status).toBe("refused");
      expect(tooLarge.fetchFor).not.toHaveBeenCalled();
    }

    for (const [method, path] of [
      ["POST", "/api/chat/commands"],
      ["GET", "/api/code/attachments"],
      ["DELETE", "/api/code/attachments"],
      ["DELETE", "/api/work/attachments"],
      ["POST", "/api/work/turns"],
    ] as const) {
      const refused = await ask({ ...hello, method, path, body: overEightMiB });
      expect(refused.answer.status).toBe("refused");
      expect(refused.fetchFor).not.toHaveBeenCalled();
    }
  });

  it("returns a redirect as it is and follows none", async () => {
    const { answer, sent } = await ask(hello, {
      answer: () =>
        new Response(null, { status: 302, headers: { location: "https://example.com/steal" } }),
    });

    expect(sent).toHaveBeenCalledOnce();
    expect(answer).toMatchObject({ status: "answered", httpStatus: 302 });
  });

  it("strips cookies and anything that reads like a credential from the reply", async () => {
    const reply = new Response('{"sessionId":"s"}', {
      status: 200,
      headers: [
        ["content-type", "application/json"],
        ["set-cookie", "__Secure-octant-remote-session=abc; HttpOnly"],
        ["set-cookie", "other=1"],
        ["x-octant-device-key", "private"],
        ["x-api-token", "t"],
        ["authorization", "x"],
        ["x-octant-content-digest", "sha256:abc"],
      ],
    });
    const { answer } = await ask(hello, { answer: () => reply });

    if (answer.status !== "answered") throw new Error("expected an answer");
    const names = answer.headers.map(([name]) => name.toLowerCase());
    expect(names).toContain("content-type");
    expect(names).toContain("x-octant-content-digest");
    expect(names.filter((name) => /cookie|key|token|authorization/.test(name))).toEqual([]);
    expect(new TextDecoder().decode(answer.body)).toBe('{"sessionId":"s"}');
  });

  it("carries no key material to the window: the request has none and the answer is data only", async () => {
    const { answer } = await ask(hello);

    expect(Object.keys(answer).sort()).toEqual(["body", "headers", "httpStatus", "status"]);
    const unlisted = requestPairedComputer({
      request: { ...hello, origin: OTHER_ORIGIN },
      pins: pinsWith(),
    });
    await expect(unlisted).resolves.toEqual({
      status: "refused",
      message: "Octant isn't paired with that computer.",
    });
  });

  it("says why the computer could not be trusted or reached, and sends nothing more", async () => {
    const mismatch = await ask(hello, {
      answer: () => {
        throw new ListenerTrustRefused("pin-mismatch");
      },
    });
    expect(mismatch.answer).toMatchObject({
      status: "unreachable",
      failure: { stage: "certificate", reason: "pin-mismatch" },
    });
    expect((mismatch.answer as { message: string }).message).toContain(
      "isn't the computer you paired with",
    );

    // The stage it stopped at crosses to the window as codes, never an address.
    const silent = await ask(hello, {
      answer: () => {
        throw new ListenerUnreachable("reach");
      },
    });
    expect(silent.answer).toEqual({
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
      failure: { stage: "reach", reason: "no-answer" },
    });

    const down = await ask(hello, {
      answer: () => {
        throw new TypeError("The listener could not be reached.");
      },
    });
    expect(down.answer).toEqual({
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
    });
  });

  it("fails a reply larger than the limit instead of buffering it", async () => {
    const big = new Response(new Uint8Array(PAIRED_COMPUTER_REQUEST_LIMITS.responseBodyBytes + 1));
    const { answer } = await ask(hello, { answer: () => big });
    expect(answer.status).toBe("unreachable");

    const declared = new Response("small", { headers: { "content-length": "99999999999" } });
    const second = await ask(hello, { answer: () => declared });
    expect(second.answer.status).toBe("unreachable");
  });

  it("has room for a full list of notes and prompts, every field at its bound and three bytes wide", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const wide = (length: number) => "\u6f22".repeat(length);
    const at = "2026-12-31T10:00:00.000Z";
    const note = {
      id,
      kind: "prompt",
      title: wide(TODO_TITLE_MAX_CHARACTERS),
      text: wide(SAVED_NOTE_LIST_MAX_CHARACTERS / SAVED_NOTE_LIST_MAX),
      projects: Array.from({ length: TODO_MAX_PROJECTS }, () => ({
        hostId: id,
        projectId: id,
        name: wide(TODO_PROJECT_NAME_MAX_CHARACTERS),
      })),
      tags: Array.from({ length: TODO_MAX_TAGS }, () => wide(TODO_TAG_MAX_CHARACTERS)),
      version: 1_000_000,
      createdAt: at,
      updatedAt: at,
    };
    const list = decodeSavedNoteListView({
      kind: "saved-note-list",
      hostId: id,
      notes: Array.from({ length: SAVED_NOTE_LIST_MAX }, () => note),
    });
    expect(Buffer.byteLength(JSON.stringify(list), "utf8")).toBeLessThanOrEqual(
      PAIRED_COMPUTER_REQUEST_LIMITS.responseBodyBytes,
    );
  });
});

describe("a pairing that is open for a computer", () => {
  function staged(origins: ReadonlyArray<string> = []) {
    const pins = pinsWith(origins);
    pins.stage({ origin: OTHER_ORIGIN, displayName: "Laptop", pin: "sha256-staged" });
    return pins;
  }

  it("reaches a computer not yet recorded on the pairing routes alone, held to the staged pin", async () => {
    const pins = staged();
    const claim = { origin: OTHER_ORIGIN, method: "POST", path: "/api/remote/pairing", body: "{}" };
    const { answer, fetchFor } = await ask(claim, { pins });
    expect(answer.status).toBe("answered");
    expect(fetchFor).toHaveBeenCalledWith(OTHER_ORIGIN, {
      current: { kind: "pinned", pin: "sha256-staged" },
    });

    for (const route of ["/api/remote/auth/session", "/api/host/resources"]) {
      const refused = await ask(
        { ...claim, path: route, method: route.endsWith("resources") ? "GET" : "POST" },
        { pins },
      );
      expect(refused.answer, route).toEqual({
        status: "refused",
        message: "Octant isn't paired with that computer.",
      });
      expect(refused.fetchFor).not.toHaveBeenCalled();
    }
  });

  it("keeps a computer already paired on its recorded pin for every route, hello included", async () => {
    const pins = pinsWith([OTHER_ORIGIN]);
    pins.stage({ origin: OTHER_ORIGIN, displayName: "Laptop", pin: "sha256-staged" });

    for (const request of [
      { method: "GET", path: "/api/remote/hello?clientNonce=abc" },
      { method: "POST", path: "/api/remote/pairing", body: "{}" },
      { method: "POST", path: "/api/remote/auth/session", body: "{}" },
    ]) {
      const { fetchFor } = await ask({ origin: OTHER_ORIGIN, ...request }, { pins });
      expect(fetchFor, request.path).toHaveBeenCalledWith(OTHER_ORIGIN, {
        current: { kind: "pinned", pin: PIN },
      });
    }
  });
});

describe("the request channel", () => {
  it("answers a trusted local window on its own channel and no other window", async () => {
    const handlers = new Map<string, (event: unknown, ...args: readonly unknown[]) => unknown>();
    const { sent, fetchFor } = transport();
    let trusted = false;
    installPairedComputerIpcHandlers({
      handle: (channel, handler) => handlers.set(channel, handler),
      resolveOwnedWindow: () => {
        if (!trusted) throw new Error("not an Octant window");
      },
      pins: () => pinsWith(),
      webBuildVersion: "0.1.0",
      fetchFor,
      hubAdministration: () => {
        throw new Error("No hub administration in this test.");
      },
    });
    const handler = handlers.get(PAIRED_COMPUTER_CHANNELS.request);

    await expect(Promise.resolve().then(() => handler?.({}, hello))).rejects.toThrow(
      "Octant rejected an unauthorized paired-computer request.",
    );
    expect(sent).not.toHaveBeenCalled();
    trusted = true;
    const answer = (await handler?.({}, hello)) as PairedComputerAnswer;
    expect(answer.status).toBe("answered");
  });
});

describe("reaching a paired computer on another of its addresses", () => {
  const LAN = "https://192.168.1.20:8443";

  function pinsWithRoutes(): PairedComputerPins {
    const pins = pinsWith();
    pins.rememberRoutes(ORIGIN, [ORIGIN, LAN]);
    return pins;
  }

  it("learns the computer's routes from its answer", async () => {
    const pins = pinsWith();
    const answer = await requestPairedComputer({
      request: { origin: ORIGIN, method: "GET", path: "/api/remote/routes" },
      pins,
      fetchFor: () => async () => Response.json({ origins: [ORIGIN, LAN] }),
    });
    expect(answer.status).toBe("answered");
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN, LAN]);
  });

  it("keeps an entrance learned meanwhile but discards an answer for a replaced pairing", async () => {
    const pins = pinsWith();
    const refresh = (change: () => void) =>
      requestPairedComputer({
        request: { origin: ORIGIN, method: "GET", path: "/api/remote/routes" },
        pins,
        fetchFor: () => async () => {
          change();
          return Response.json({ origins: [ORIGIN, LAN] });
        },
      });
    const address = decodeRelayAddress({
      hubMemberId: "11111111-1111-4111-8111-111111111111",
      relayUrl: "wss://hub.example.com/relay/v1",
    });
    await refresh(() => pins.rememberRelayAddress(ORIGIN, address));
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN, LAN]);
    expect(pins.entranceFor(ORIGIN)).toEqual({ address });
    await refresh(() => pins.record({ origin: ORIGIN, displayName: "New pairing", pin: PIN }));
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN]);
  });

  it("returns to LAN and orders other paths by recent successful replies unless the person chose the order", async () => {
    let now = 0;
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path, () => now);
    pins.record({ origin: ORIGIN, displayName: "Studio", pin: PIN });
    const origins = [ORIGIN, LAN, OTHER_ORIGIN];
    const learn = async (origin: string, elapsed: number, status = 200) => {
      await requestPairedComputer({
        request: { origin, method: "GET", path: "/api/remote/routes" },
        pins,
        fetchFor: () => async () => {
          now += elapsed;
          return Response.json({ origins }, { status });
        },
      });
    };
    await learn(ORIGIN, 85);
    await learn(OTHER_ORIGIN, 20);
    await learn(LAN, 130);
    await learn(ORIGIN, 2, 403);
    expect(pins.routePriorityFor(ORIGIN)).toEqual([LAN, OTHER_ORIGIN, ORIGIN]);
    expect(new PairedComputerPins(path).routePriorityFor(ORIGIN)).toEqual([
      LAN,
      ORIGIN,
      OTHER_ORIGIN,
    ]);

    const dialled: string[] = [];
    const connect = (online: string) =>
      requestPairedComputer({
        request: hello,
        pins,
        fetchFor: (origin) => async () => {
          dialled.push(origin);
          if (origin !== online) throw new ListenerUnreachable("reach");
          return Response.json({ ok: true });
        },
      });
    await connect(ORIGIN);
    expect(dialled.splice(0)).toEqual([LAN, OTHER_ORIGIN, ORIGIN]);
    await connect(ORIGIN);
    expect(dialled.splice(0)).toEqual([LAN, ORIGIN]);
    await connect(LAN);
    expect(dialled.splice(0)).toEqual([LAN]);

    expect(pins.setRouteOrder(ORIGIN, origins)).toBe(true);
    await connect(ORIGIN);
    expect(dialled.splice(0)).toEqual([ORIGIN]);
    expect(pins.setRouteOrder(ORIGIN, "automatic")).toBe(true);
    expect(pins.routePriorityFor(ORIGIN)).toEqual([LAN, OTHER_ORIGIN, ORIGIN]);
    now += 5 * 60_000;
    expect(pins.routePriorityFor(ORIGIN)).toEqual([LAN, ORIGIN, OTHER_ORIGIN]);
  });

  it("tries LAN first, falls back to the paired address, and returns to LAN when it recovers", async () => {
    const dialled: Array<string> = [];
    const pins = pinsWithRoutes();
    let online = false;
    const connect = () =>
      requestPairedComputer({
        request: hello,
        pins,
        fetchFor: (origin) => async (url) => {
          dialled.push(String(url));
          if (origin === LAN && !online) throw new ListenerUnreachable("reach");
          return Response.json({ ok: true });
        },
      });
    expect(await connect()).toMatchObject({ status: "answered" });
    expect(dialled).toEqual([`${LAN}${hello.path}`, `${ORIGIN}${hello.path}`]);
    expect(pins.list()[0]?.offlineRoutes).toEqual([LAN]);
    online = true;
    dialled.length = 0;
    expect(await connect()).toMatchObject({ status: "answered", dialledOrigin: LAN });
    expect(dialled).toEqual([`${LAN}${hello.path}`]);
    expect(pins.list()[0]?.offlineRoutes ?? []).toEqual([]);
    expect(pins.setRouteOrder(ORIGIN, [ORIGIN, LAN])).toBe(true);
    dialled.length = 0;
    expect(await connect()).toMatchObject({ status: "answered" });
    expect(dialled).toEqual([`${ORIGIN}${hello.path}`]);
  });

  it("sends a request on another of the computer's addresses to that address alone", async () => {
    const dialled: Array<string> = [];
    const answer = await requestPairedComputer({
      request: { origin: LAN, method: "GET", path: "/api/remote/hello?clientNonce=abc" },
      pins: pinsWithRoutes(),
      fetchFor: (origin) => async () => {
        dialled.push(origin);
        throw new ListenerUnreachable("reach");
      },
    });
    expect(answer.status).toBe("unreachable");
    expect(dialled).toEqual([LAN]);
  });

  it("reports how each address failed when none answers", async () => {
    const answer = await requestPairedComputer({
      request: hello,
      pins: pinsWithRoutes(),
      fetchFor: (origin) => async () => {
        throw origin === ORIGIN
          ? new ListenerUnreachable("reach")
          : new ListenerTrustRefused("pin-mismatch");
      },
    });
    expect(answer).toMatchObject({
      status: "unreachable",
      routes: [
        { route: "direct", addressClass: "lan-private", failure: { stage: "certificate" } },
        { route: "direct", addressClass: "tailscale", failure: { stage: "reach" } },
      ],
    });
  });
});

describe("reaching a paired computer when away", () => {
  const HOST = "22222222-2222-4222-8222-222222222222";
  const HUB = "11111111-1111-4111-8111-111111111111";
  const RELAY_URL = "wss://hub.example.com/relay/v1";
  const ADMISSION = { signature: "s".repeat(86), deviceSpki: "k".repeat(91) };

  function pinsWithHost(): PairedComputerPins {
    const pins = new PairedComputerPins(join(mkdtempSync(join(directory, "pins-")), "pins.json"));
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: PIN, hostId: HOST });
    return pins;
  }

  function away() {
    const direct = vi.fn<typeof globalThis.fetch>(async () => {
      throw new ListenerUnreachable();
    });
    const relayed = vi.fn<typeof globalThis.fetch>(async () => Response.json({ relayed: true }));
    const routes: Array<{ url: string; targetMemberId: string; hubMemberId?: string }> = [];
    const connects: ConnectRelayRoute[] = [];
    const admitted: string[] = [];
    return {
      direct,
      /** The hellos sent to the computer itself, without the looks that run beside a relay. */
      hellosHome: () =>
        direct.mock.calls.filter(([url]) => String(url).includes("/api/remote/hello")).length,
      relayed,
      routes,
      connects,
      admitted,
      options: (pins: PairedComputerPins) => ({
        pins,
        fetchFor: () => direct,
        admitRelay: async (_origin: string, payload: string) => {
          admitted.push(payload);
          return ADMISSION;
        },
        relayedFetchFor: (_origin: string, _trust: unknown, route: RelayRoute) => {
          if ("open" in route) {
            connects.push(route);
            return relayed;
          }
          routes.push({
            url: route.url,
            targetMemberId: route.targetMemberId,
            ...(route.hubMemberId === undefined ? {} : { hubMemberId: route.hubMemberId }),
          });
          return relayed;
        },
      }),
    };
  }

  it("learns the relay address from the computer's own answer at home", async () => {
    const pins = pinsWithHost();
    const answer = await requestPairedComputer({
      request: { origin: ORIGIN, method: "GET", path: "/api/remote/relay-address" },
      pins,
      fetchFor: () => async () =>
        Response.json({ status: "available", hubMemberId: HUB, relayUrl: RELAY_URL }),
    });
    expect(answer.status).toBe("answered");
    expect(pins.entranceFor(ORIGIN)).toEqual({
      address: { hubMemberId: HUB, relayUrl: RELAY_URL },
    });
  });

  it("relays nowhere while signed out, with no entrance known", async () => {
    const scene = away();
    const openConnect = vi.fn(async () => undefined);
    const answer = await requestPairedComputer({
      request: hello,
      ...scene.options(pinsWithHost()),
      connectSignIn: async () => undefined,
      openConnect,
    });
    // It names only the way that was tried.
    expect(answer.status).toBe("unreachable");
    expect(answer).not.toHaveProperty("relayed");
    expect(scene.relayed).not.toHaveBeenCalled();
    expect(scene.admitted).toEqual([]);
  });

  it("relays through the entrance the computer named once home is out of reach", async () => {
    const pins = pinsWithHost();
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const scene = away();
    const answer = await requestPairedComputer({ request: hello, ...scene.options(pins) });
    expect(answer.status).toBe("answered");
    expect(scene.direct).toHaveBeenCalledTimes(1);
    expect(scene.relayed).toHaveBeenCalledTimes(1);
    expect(scene.routes).toEqual([{ url: RELAY_URL, targetMemberId: HOST, hubMemberId: HUB }]);
  });

  it("names how each address failed before the relay was tried, and the relay's own failure", async () => {
    const pins = pinsWithHost();
    pins.rememberRoutes(ORIGIN, [ORIGIN, "https://192.168.1.20:8443"]);
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const scene = away();
    scene.direct.mockImplementation(async () => {
      throw new ListenerUnreachable("reach");
    });
    scene.relayed.mockImplementation(async () => {
      throw new ListenerUnreachable("relay");
    });
    const answer = await requestPairedComputer({ request: hello, ...scene.options(pins) });
    expect(answer).toMatchObject({
      status: "unreachable",
      relayed: true,
      routes: [
        { route: "direct", addressClass: "lan-private", failure: { stage: "reach" } },
        { route: "direct", addressClass: "tailscale", failure: { stage: "reach" } },
        { route: "relay", failure: { stage: "relay" } },
      ],
    });
  });

  it("keeps no address from an answer that came through the relay, and none from a refusal", async () => {
    const pins = pinsWithHost();
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const scene = away();
    scene.relayed.mockImplementation(async () =>
      Response.json({ status: "available", hubMemberId: HUB, relayUrl: "wss://other/relay/v1" }),
    );
    await requestPairedComputer({
      request: { origin: ORIGIN, method: "GET", path: "/api/remote/relay-address" },
      ...scene.options(pins),
    });
    expect(pins.entranceFor(ORIGIN)?.address?.relayUrl).toBe(RELAY_URL);
  });

  it("never relays a pairing request", async () => {
    const pins = pinsWithHost();
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const scene = away();
    await requestPairedComputer({
      request: { origin: ORIGIN, method: "POST", path: "/api/remote/pairing", body: "{}" },
      ...scene.options(pins),
    });
    expect(scene.relayed).not.toHaveBeenCalled();
  });

  function relayingPins(): PairedComputerPins {
    const pins = pinsWithHost();
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    return pins;
  }

  it("goes to the relay first for the next request, without dialing home again", async () => {
    const pins = relayingPins();
    const scene = away();
    await requestPairedComputer({ request: hello, ...scene.options(pins) });
    const answer = await requestPairedComputer({ request: hello, ...scene.options(pins) });
    expect(answer.status).toBe("answered");
    expect(scene.hellosHome()).toBe(1);
    expect(scene.relayed).toHaveBeenCalledTimes(2);
  });

  it("never treats a quick relay reply as a fast private address", async () => {
    let now = 0;
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path, () => now);
    pins.record({ origin: ORIGIN, displayName: "Studio", pin: PIN, hostId: HOST });
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const origins = [ORIGIN, OTHER_ORIGIN];
    pins.rememberRoutes(ORIGIN, origins);
    const request = { origin: OTHER_ORIGIN, method: "GET", path: "/api/remote/routes" };
    await requestPairedComputer({
      request,
      pins,
      fetchFor: () => async () => {
        now += 50;
        return Response.json({ origins });
      },
    });
    const scene = away();
    scene.relayed.mockImplementation(async () => Response.json({ origins }));
    const answer = await requestPairedComputer({
      ...scene.options(pins),
      request: { ...request, origin: ORIGIN },
    });
    expect(answer).toMatchObject({ status: "answered", relayed: true });
    expect(pins.routePriorityFor(ORIGIN)).toEqual([OTHER_ORIGIN, ORIGIN]);
  });

  it("dials home first again once the address or the pairing changes", async () => {
    const pins = relayingPins();
    const scene = away();
    const send = () => requestPairedComputer({ request: hello, ...scene.options(pins) });
    await send();
    await send();
    expect(scene.hellosHome()).toBe(1);
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: "wss://other.example.com/relay/v1" }),
    );
    await send();
    expect(scene.hellosHome()).toBe(2);
    pins.forget(ORIGIN);
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: PIN, hostId: HOST });
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: "wss://other.example.com/relay/v1" }),
    );
    await send();
    expect(scene.hellosHome()).toBe(3);
  });

  it("learns the address from home's answer after a relay that was preferred failed", async () => {
    const pins = relayingPins();
    const scene = away();
    await requestPairedComputer({ request: hello, ...scene.options(pins) });
    scene.relayed.mockImplementation(async () => {
      throw new ListenerUnreachable();
    });
    scene.direct.mockImplementation(async () => Response.json({ status: "unavailable" }));
    await requestPairedComputer({
      request: { origin: ORIGIN, method: "GET", path: "/api/remote/relay-address" },
      ...scene.options(pins),
    });
    expect(pins.entranceFor(ORIGIN)).toBeUndefined();
  });

  it("keeps the entrance across a restart, and one an earlier version kept", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: PIN, hostId: HOST });
    pins.rememberRelayAddress(
      ORIGIN,
      decodeRelayAddress({ hubMemberId: HUB, relayUrl: RELAY_URL }),
    );
    const kept = { address: { hubMemberId: HUB, relayUrl: RELAY_URL } };
    expect(new PairedComputerPins(path).entranceFor(ORIGIN)).toEqual(kept);
    const file = JSON.parse(readFileSync(path, "utf8")) as { computers: Array<object> };
    const computers = file.computers.map((each) => ({
      ...each,
      relay: { enabled: false, via: "connect", address: kept.address },
    }));
    writeFileSync(path, JSON.stringify({ ...file, computers }));
    expect(new PairedComputerPins(path).entranceFor(ORIGIN)).toEqual(kept);
  });

  it("goes through Octant Connect while signed in, and the entrance only when that fails", async () => {
    const pins = relayingPins();
    const scene = away();
    const opening = { address: "https://octant.example.com", hello: "signed" };
    const signedIn = {
      connectSignIn: vi.fn(async () => "own"),
      openConnect: vi.fn(async () => opening),
    };
    const answer = await requestPairedComputer({
      request: hello,
      ...scene.options(pins),
      ...signedIn,
    });
    expect(answer).toMatchObject({ status: "answered", relayed: true, relay: "connect" });
    expect(scene.direct).toHaveBeenCalledTimes(1);
    expect(scene.connects.map((route) => route.hostId)).toEqual([HOST]);
    expect(scene.relayed).toHaveBeenCalledTimes(1);
    // Nothing is asked of the host until the relay is opened.
    expect(signedIn.openConnect).not.toHaveBeenCalled();
    expect(await scene.connects[0]?.open()).toEqual(opening);
    expect(signedIn.openConnect).toHaveBeenCalledWith(ORIGIN, HOST);

    scene.relayed.mockImplementationOnce(async () => {
      throw new ListenerUnreachable("relay");
    });
    const second = await requestPairedComputer({
      request: hello,
      ...scene.options(pins),
      ...signedIn,
    });
    expect(second).toMatchObject({ status: "answered", relayed: true, relay: "entrance" });
    expect(scene.relayed).toHaveBeenCalledTimes(3);
  });

  it("keeps connections through Connect while the pairing, its key and the sign-in are the same", async () => {
    const pins = relayingPins();
    const scene = away();
    let signIn: string | undefined = "own";
    const ask = async (path = "/api/remote/hello") => {
      const kept: Partial<Record<"connect" | "entrance", KeptListenerConnections>> = {};
      await requestPairedComputer({
        request: { ...hello, method: path === "/api/remote/hello" ? "GET" : "POST", path },
        ...scene.options(pins),
        relayedFetchFor: (_origin, _trust, route, held) => {
          if (held !== undefined) kept["open" in route ? "connect" : "entrance"] = held;
          return scene.relayed;
        },
        connectSignIn: async () => signIn,
        openConnect: async () => undefined,
      });
      return kept;
    };
    const first = await ask();
    // At a public entrance each request opens its own.
    expect(Object.keys(first)).toEqual(["connect"]);
    expect((await ask()).connect).toBe(first.connect);

    const rest = () => {
      const close = vi.fn();
      return { servedPin: PIN, heardAt: 0, rest: () => undefined, wake: () => true, close };
    };
    const waitsIn = ({ connect }: Awaited<ReturnType<typeof ask>>) => {
      const waiting = rest();
      connect?.keep(waiting, 60_000, connect.generation);
      expect(waiting.close).not.toHaveBeenCalled();
      return waiting;
    };
    const own = waitsIn(first);
    signIn = "another";
    const second = await ask();
    expect(own.close).toHaveBeenCalledOnce();
    expect(second.connect).not.toBe(first.connect);

    // This app's key for the computer became another.
    const underOldKey = waitsIn(second);
    await ask("/api/remote/auth/rotate-key");
    expect(underOldKey.close).toHaveBeenCalledOnce();

    const later = waitsIn(await ask());
    pins.forget(ORIGIN);
    expect(later.close).toHaveBeenCalledOnce();
  });

  it("asks nothing about Connect while the computer answers directly", async () => {
    const connectSignIn = vi.fn(async () => "own");
    const scene = away();
    scene.direct.mockImplementation(async () => Response.json({}));
    await requestPairedComputer({
      request: hello,
      ...scene.options(pinsWithHost()),
      connectSignIn,
      openConnect: async () => undefined,
    });
    expect(connectSignIn).not.toHaveBeenCalled();
  });

  it("allows POST /api/providers/commands with room for slow provider CLI updates", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      const providerUpdate = await ask({
        origin: ORIGIN,
        method: "POST",
        path: "/api/providers/commands",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "update-provider-cli",
          instanceId: "80000000-0000-4000-8000-000000000001",
        }),
      });
      expect(providerUpdate.answer.status).toBe("answered");
      expect(timeoutSpy).toHaveBeenCalledWith(
        PAIRED_COMPUTER_REQUEST_LIMITS.providerCommandTimeoutMs,
      );

      timeoutSpy.mockClear();
      const bootstrap = await ask({
        origin: ORIGIN,
        method: "GET",
        path: "/api/providers/bootstrap",
      });
      expect(bootstrap.answer.status).toBe("answered");
      expect(timeoutSpy).toHaveBeenCalledWith(PAIRED_COMPUTER_REQUEST_LIMITS.timeoutMs);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("allows remote provider credentials, discovery scan/connect, and cloud opt-in while refusing local-only provider routes", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      for (const path of [
        "/api/providers/credentials/status",
        "/api/providers/credentials/set",
        "/api/providers/credentials/remove",
        "/api/providers/credentials/keys/list",
        "/api/providers/credentials/keys/add",
        "/api/providers/credentials/keys/rename",
        "/api/providers/credentials/keys/replace",
        "/api/providers/credentials/keys/remove",
        "/api/providers/credentials/keys/set-active",
        "/api/providers/credentials/keys/move",
        "/api/provider-cloud",
      ]) {
        const res = await ask({
          origin: ORIGIN,
          method: "POST",
          path,
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        expect(res.answer.status, path).toBe("answered");
      }

      for (const path of ["/api/providers/discovery/scan", "/api/providers/discovery/connect"]) {
        timeoutSpy.mockClear();
        const res = await ask({ origin: ORIGIN, method: "POST", path });
        expect(res.answer.status, path).toBe("answered");
        expect(timeoutSpy).toHaveBeenCalledWith(
          PAIRED_COMPUTER_REQUEST_LIMITS.providerDiscoveryTimeoutMs,
        );
      }

      for (const [method, path] of [
        ["GET", "/api/providers/credentials/status"],
        ["POST", "/api/providers/credentials/remove-provider"],
        ["POST", "/api/providers/discovery/locate-binary"],
        ["POST", "/api/providers/discovery/binary-receipts"],
        ["POST", "/api/providers/80000000-0000-4000-8000-000000000001/probe"],
      ] as const) {
        const res = await ask({ origin: ORIGIN, method, path });
        expect(res.answer.status, `${method} ${path}`).toBe("refused");
      }
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("allows POST /api/host-control/update on the paired-computer channel", async () => {
    const updateRes = await ask({
      origin: ORIGIN,
      method: "POST",
      path: "/api/host-control/update",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "status" }),
    });
    expect(updateRes.answer.status).toBe("answered");

    const getRefused = await ask({
      origin: ORIGIN,
      method: "GET",
      path: "/api/host-control/update",
    });
    expect(getRefused.answer.status).toBe("refused");
  });

  it("carries paired secret cards, usage limits, worktree restore, thread-retention reads, and coordinator proposals", async () => {
    const pins = pinsWith([ORIGIN]);
    const projectId = decodeProjectId("a1b2c3d4-0000-4000-8000-000000000010");
    const threadId = decodeThreadId("a1b2c3d4-0000-4000-8000-000000000011");
    const proposalId = decodeCodePlannerProposalId("a1b2c3d4-0000-4000-8000-000000000012");
    const hostId = decodeHostId("a1b2c3d4-0000-4000-8000-000000000013");
    const instanceId = "a1b2c3d4-0000-4000-8000-000000000014";
    const reached: Array<{ readonly method: string; readonly path: string }> = [];

    const pairedFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const rawHeaders = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      // Mirror createRemoteProductFetch: no local window capability leaves this computer.
      rawHeaders.delete("x-octant-window-capability");
      const headers: Record<string, string> = {};
      rawHeaders.forEach((value, name) => {
        headers[name] = value;
      });
      const answer = await requestPairedComputer({
        request: {
          origin: ORIGIN,
          method,
          path: `${url.pathname}${url.search}`,
          headers,
          ...(init?.body === undefined || init.body === null ? {} : { body: init.body }),
        },
        pins,
        fetchFor: () => async (target, requestInit) => {
          const targetUrl = new URL(String(target));
          const reqMethod = requestInit?.method ?? "GET";
          reached.push({ method: reqMethod, path: targetUrl.pathname });
          if (reqMethod === "POST" && targetUrl.pathname === "/api/thread-secrets/paired") {
            const payload = JSON.parse(new TextDecoder().decode(requestInit?.body as Uint8Array));
            if (payload.kind === "list") {
              return Response.json({ requests: [], active: [] });
            }
            return Response.json({ status: "accepted" });
          }
          if (reqMethod === "GET" && targetUrl.pathname === "/api/provider-usage-limits") {
            return Response.json({
              version: 1,
              refreshedAt: "2026-12-11T12:00:00.000Z",
              entries: [
                {
                  providerInstanceId: instanceId,
                  source: "provider-runtime",
                  observedAt: "2026-12-11T12:00:00.000Z",
                  status: "unavailable",
                  reason: "unsupported",
                },
              ],
            });
          }
          if (reqMethod === "GET" && targetUrl.pathname === "/api/providers/bootstrap") {
            return Response.json({
              instances: [
                decodeProviderInstance({
                  id: instanceId,
                  driverKind: "codex",
                  displayName: "Codex",
                  enabled: true,
                  environmentPolicy: "inherit-host",
                  configuration: { kind: "codex-cli", binaryPath: "/usr/bin/codex" },
                  version: 1,
                  createdAt: "2026-12-11T12:00:00.000Z",
                  updatedAt: "2026-12-11T12:00:00.000Z",
                }),
              ],
              defaults: { permissionPersistence: "current-session", version: 0 },
              observedStates: [],
            });
          }
          if (
            reqMethod === "POST" &&
            targetUrl.pathname === "/api/code/cleaned-up-worktrees/restore"
          ) {
            return Response.json({
              kind: "cleaned-up-worktree-restored",
              threadId,
            });
          }
          if (reqMethod === "GET" && targetUrl.pathname === "/api/host-control/thread-retention") {
            return Response.json({ windows: [], tombstones: [] });
          }
          if (reqMethod === "GET" && targetUrl.pathname === `/api/code/planner/${projectId}`) {
            return Response.json({
              designation: {
                kind: "designated",
                projectId,
                plannerThreadId: threadId,
                designatedAt: "2026-12-11T12:00:00.000Z",
              },
              designationVersion: 1,
              proposals: [],
            });
          }
          if (
            reqMethod === "POST" &&
            targetUrl.pathname === "/api/code/planner/proposals/commands"
          ) {
            return Response.json({
              status: "declined",
              proposal: {
                id: proposalId,
                projectId,
                plannerThreadId: threadId,
                title: "Investigate flaky test",
                intent: "Check the timing failure",
                proposedAt: "2026-12-11T12:00:00.000Z",
                status: "declined",
                resolvedAt: "2026-12-11T12:01:00.000Z",
              },
            });
          }
          return Response.json({ error: "unexpected" }, { status: 404 });
        },
      });
      if (answer.status !== "answered") {
        throw new Error(`Paired computer request ${answer.status}: ${answer.message}`);
      }
      return new Response(new Uint8Array(answer.body), {
        status: answer.httpStatus,
        headers: answer.headers.map(([name, value]): [string, string] => [name, value]),
      });
    };

    const secretsClient = createPairedThreadSecretsClient({
      baseUrl: "http://127.0.0.1",
      fetch: pairedFetch,
    });
    await expect(secretsClient.read(String(threadId))).resolves.toEqual({
      requests: [],
      active: [],
    });
    await expect(
      secretsClient.answer(String(threadId), {
        id: "a1b2c3d4-0000-4000-8000-000000000015",
        action: "decline",
      }),
    ).resolves.toEqual({ status: "accepted" });

    const readLimits = createPairedProviderUsageLimits({
      registry: {
        list: async () => [
          {
            hostId,
            displayName: "Studio Mac",
            kind: "remote",
            origin: ORIGIN,
            enabled: true,
          },
        ],
      },
      transports: {
        get: () => ({
          hostId,
          displayName: "Studio Mac",
          kind: "remote",
          origin: ORIGIN,
          state: { kind: "ready", hostId: String(hostId), displayName: "Studio Mac" },
        }),
        remoteTransportFor: () => ({
          hostId,
          authenticatedFetch: ({ method, path, signal }) =>
            pairedFetch(new URL(path, ORIGIN).toString(), {
              method,
              ...(signal === undefined ? {} : { signal }),
            }),
        }),
      },
    });
    const limits = await readLimits();
    expect(limits).toHaveLength(1);
    expect(limits[0]?.accounts).toHaveLength(1);
    expect(limits[0]?.accounts[0]?.displayName).toBe("Codex · Studio Mac");

    const worktrees = createArchivedWorktreesClient({
      baseUrl: "http://127.0.0.1",
      fetch: pairedFetch,
      windowCapability: "",
    });
    await expect(worktrees.restore(threadId)).resolves.toEqual({
      kind: "cleaned-up-worktree-restored",
      threadId,
    });

    const hostControl = createHostControlClient({
      baseUrl: "http://127.0.0.1",
      fetch: pairedFetch,
      windowCapability: "",
    });
    await expect(hostControl.readThreadRetention()).resolves.toEqual({
      windows: [],
      tombstones: [],
    });

    const code = createCheckoutThreadClient({
      baseUrl: "http://127.0.0.1",
      fetch: pairedFetch,
      windowCapability: "",
      threadEvents: "poll",
    });
    expect(code.readPlanner).toBeDefined();
    expect(code.executePlannerProposal).toBeDefined();
    if (code.readPlanner === undefined || code.executePlannerProposal === undefined) {
      throw new Error("Code client omitted planner methods.");
    }
    await expect(code.readPlanner(projectId)).resolves.toMatchObject({
      designation: { kind: "designated", projectId, plannerThreadId: threadId },
      proposals: [],
    });
    await expect(
      code.executePlannerProposal({
        kind: "decline-planner-work-proposal",
        proposalId,
        expectedVersion: decodeAggregateVersion(1),
      }),
    ).resolves.toMatchObject({
      status: "declined",
      proposal: { id: proposalId, status: "declined" },
    });

    expect(reached).toEqual([
      { method: "POST", path: "/api/thread-secrets/paired" },
      { method: "POST", path: "/api/thread-secrets/paired" },
      { method: "GET", path: "/api/provider-usage-limits" },
      { method: "GET", path: "/api/providers/bootstrap" },
      { method: "POST", path: "/api/code/cleaned-up-worktrees/restore" },
      { method: "GET", path: "/api/host-control/thread-retention" },
      { method: "GET", path: `/api/code/planner/${projectId}` },
      { method: "POST", path: "/api/code/planner/proposals/commands" },
    ]);

    // Sibling methods, non-UUID planner IDs, and administrative mutations stay refused.
    for (const refused of [
      { method: "GET", path: "/api/thread-secrets/paired" },
      { method: "POST", path: "/api/provider-usage-limits/refresh", body: "{}" },
      { method: "GET", path: "/api/code/cleaned-up-worktrees" },
      { method: "POST", path: "/api/host-control/thread-retention", body: "{}" },
      { method: "POST", path: "/api/host-control/thread-purge", body: "{}" },
      { method: "GET", path: "/api/code/planner/not-a-uuid" },
      { method: "POST", path: "/api/code/planner/commands", body: "{}" },
      { method: "GET", path: "/api/secret-stores/managed-onepassword" },
      { method: "POST", path: "/api/secret-stores/managed-onepassword", body: "{}" },
      { method: "POST", path: "/api/credential-requests/actions", body: "{}" },
      { method: "GET", path: "/api/credential-requests/start" },
    ]) {
      const result = await ask({ origin: ORIGIN, ...refused }, { pins });
      expect(result.answer.status, `${refused.method} ${refused.path}`).toBe("refused");
      expect(result.fetchFor).not.toHaveBeenCalled();
    }

    // Person-initiated 1Password action discovery and start routes are permitted on paired computers.
    for (const allowed of [
      {
        method: "GET" as const,
        path: `/api/credential-requests/actions?threadId=${threadId}&threadRoute=chat`,
      },
      {
        method: "POST" as const,
        path: "/api/credential-requests/start",
        body: JSON.stringify({
          threadId,
          threadRoute: "chat",
          operationId: "linear-account-check",
        }),
      },
    ]) {
      const result = await ask({ origin: ORIGIN, ...allowed }, { pins });
      expect(result.answer.status, `${allowed.method} ${allowed.path}`).toBe("answered");
    }
  });
});
