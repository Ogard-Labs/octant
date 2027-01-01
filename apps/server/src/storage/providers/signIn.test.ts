import { createHash } from "node:crypto";
import { expect, it, onTestFinished, vi } from "vitest";
import { dropboxScopes } from "./dropbox";
import { createStorageOnline } from "./index";

type Callback = (
  request: { method: string; url: string; headers: { host: string }; rawHeaders: string[] },
  response: { writeHead: (status: number) => void; end: () => void },
) => void;

// Exercise the callback handler without reserving the desktop redirect port.
const listener = vi.hoisted(() => ({
  once: vi.fn(),
  listen: vi.fn((_port: number, _host: string, ready: () => void) => ready()),
  unref: vi.fn(),
  close: vi.fn(),
  closeAllConnections: vi.fn(),
}));
const create = vi.hoisted(() => vi.fn((_options: unknown, _callback: Callback) => listener));
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  createServer: create,
}));

it("completes a Dropbox selection once in its initiating window using the callback and PKCE", async () => {
  const setup = { provider: "dropbox", clientId: "fixture", write: false } as const;
  let challenge: string | null;
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/oauth2/token")) {
      const form = new URLSearchParams(String(init.body));
      expect(form.get("code")).toBe("selected");
      expect(form.get("redirect_uri")).toBe("http://127.0.0.1:53683/octant/storage/dropbox");
      expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(
        challenge,
      );
      return Response.json({
        account_id: "dbid:user",
        access_token: "fixture-only",
        token_type: "bearer",
        scope: dropboxScopes(setup).join(" "),
        expires_in: 3600,
      });
    }
    expect(url.endsWith("/get_current_account")).toBe(true);
    return Response.json({ account_id: "dbid:user", root_info: { home_namespace_id: "1" } });
  });
  const online = createStorageOnline({ transport });
  onTestFinished(() => online.close());
  const { attemptId, authorizationUrl } = await online.start(setup, "owner");
  const query = new URL(authorizationUrl).searchParams;
  challenge = query.get("code_challenge");
  expect(query.get("code_challenge_method")).toBe("S256");
  expect(listener.listen).toHaveBeenCalledWith(53683, "127.0.0.1", expect.any(Function));
  const respond = (state: string) => {
    const host = "127.0.0.1:53683";
    const writeHead = vi.fn();
    create.mock.calls[0]![1](
      {
        method: "GET",
        url: "/octant/storage/dropbox?code=selected&state=" + state,
        headers: { host },
        rawHeaders: ["Host", host],
      },
      { writeHead, end: vi.fn() },
    );
    return writeHead.mock.calls[0]?.[0];
  };
  expect(respond("other")).toBe(400);
  expect(await online.finish(attemptId, "owner")).toBeUndefined();
  expect(respond(query.get("state")!)).toBe(200);
  expect(listener.close).toHaveBeenCalledOnce();
  await expect(online.finish(attemptId, "other")).rejects.toMatchObject({ reason: "refused" });
  expect(transport).not.toHaveBeenCalled();
  expect(await online.finish(attemptId, "owner")).toMatchObject({
    provider: "dropbox",
    canCreate: false,
  });
  await expect(online.finish(attemptId, "owner")).rejects.toMatchObject({ reason: "refused" });
  expect(transport).toHaveBeenCalledTimes(2);
});
