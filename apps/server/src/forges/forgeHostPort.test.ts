import { describe, expect, it, vi } from "vitest";
import type { ForgeHost } from "@octant/plugin-api/forge";
import { createForgeHostPort } from "./forgeHostPort";

const host = "gitlab.example" as ForgeHost;

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

describe("forge host port", () => {
  it("reaches only its request's forge host, over HTTPS", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("ok"));
    const { port } = createForgeHostPort({ host, effective: () => true, fetch });
    await expect(
      port.fetch(new Request("https://gitlab.example/api/v4/version")),
    ).resolves.toBeInstanceOf(Response);
    for (const url of [
      "https://elsewhere.example/api/v4/version",
      "http://gitlab.example/api/v4/version",
      "https://gitlab.example:8443/api/v4/version",
      "https://gitlab.example.evil.example/api/v4/version",
    ]) {
      await expect(port.fetch(new Request(url)), url).rejects.toThrow(/refused/);
    }
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("stops when the call settles or the plugin stops being effective", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("ok"));
    let effective = true;
    const first = createForgeHostPort({ host, effective: () => effective, fetch });
    first.settle();
    await expect(
      first.port.fetch(new Request("https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    const second = createForgeHostPort({ host, effective: () => effective, fetch });
    effective = false;
    await expect(
      second.port.fetch(new Request("https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("follows at most three redirects on the same origin and refuses one to another origin", async () => {
    const answers = [
      redirect("/api/v4/a"),
      redirect("https://gitlab.example/api/v4/b", 301),
      redirect("/api/v4/c", 307),
      new Response("done"),
    ];
    const fetch = vi.fn(async (_request: Request) => answers.shift() ?? new Response("extra"));
    const { port } = createForgeHostPort({ host, effective: () => true, fetch });
    const response = await port.fetch(new Request("https://gitlab.example/api/v4/start"));
    await expect(response.text()).resolves.toBe("done");
    expect(fetch.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual([
      "/api/v4/start",
      "/api/v4/a",
      "/api/v4/b",
      "/api/v4/c",
    ]);

    const loop = vi.fn(async (_request: Request) => redirect("/api/v4/again"));
    const looping = createForgeHostPort({ host, effective: () => true, fetch: loop });
    await expect(
      looping.port.fetch(new Request("https://gitlab.example/api/v4/x")),
    ).rejects.toThrow(/refused/);
    expect(loop).toHaveBeenCalledTimes(4);

    const away = vi.fn(async (_request: Request) => redirect("https://elsewhere.example/steal"));
    const leaving = createForgeHostPort({ host, effective: () => true, fetch: away });
    await expect(
      leaving.port.fetch(new Request("https://gitlab.example/api/v4/x")),
    ).rejects.toThrow(/refused/);
    expect(away).toHaveBeenCalledOnce();
  });
});
