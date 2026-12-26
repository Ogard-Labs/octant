import { describe, expect, it, vi } from "vitest";
import {
  PACKAGE_FETCH_ALLOWED_HEADER_NAMES,
  PACKAGE_FETCH_USER_AGENT,
  PackageFetchesDisabledError,
  createPackageFetch,
  packageHeadersAreAllowlisted,
  packageRequestHeaders,
} from "./packageHttps";

describe("package HTTPS", () => {
  it("constrains User-Agent to the version-free package string", () => {
    expect(PACKAGE_FETCH_USER_AGENT).toBe("octant-packages");
    expect(PACKAGE_FETCH_USER_AGENT).not.toMatch(/\d/);
    const headers = packageRequestHeaders({ accept: "application/json" });
    expect(headers["user-agent"]).toBe(PACKAGE_FETCH_USER_AGENT);
    expect(Object.keys(headers).sort()).toEqual(["accept", "user-agent"]);
    expect(packageHeadersAreAllowlisted(headers)).toBe(true);
  });

  it("drops non-allowlisted headers before the request leaves", () => {
    const headers = packageRequestHeaders({
      accept: "application/vnd.github+json",
      "user-agent": "Bun/1.2.0",
      cookie: "session=nope",
      "x-octant-version": "9.9.9",
    });
    expect(headers).toEqual({
      accept: "application/vnd.github+json",
      "user-agent": PACKAGE_FETCH_USER_AGENT,
    });
    expect([...PACKAGE_FETCH_ALLOWED_HEADER_NAMES].sort()).toEqual(Object.keys(headers).sort());
  });

  it("forces allowlisted headers on every wrapped fetch call", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = createPackageFetch({
      fetch: async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const headers = Object.fromEntries(new Headers(init?.headers).entries());
        calls.push({ url, headers });
        expect(packageHeadersAreAllowlisted(headers)).toBe(true);
        expect(headers["user-agent"]).toBe(PACKAGE_FETCH_USER_AGENT);
        return new Response("{}", { status: 200 });
      },
    });

    await fetchImpl("https://registry.npmjs.org/-/package/example/dist-tags", {
      headers: { accept: "application/json", "x-runtime": "leak" },
    });
    await fetchImpl("https://registry.npmjs.org/example");
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(Object.keys(call.headers).sort()).toEqual(
        call.headers.accept === undefined ? ["user-agent"] : ["accept", "user-agent"],
      );
      expect(call.headers["user-agent"]).toBe(PACKAGE_FETCH_USER_AGENT);
    }
  });

  it("makes no request when package downloads are turned off", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    const fetchImpl = createPackageFetch({
      fetch: fetchSpy,
      isAllowed: () => false,
    });
    await expect(fetchImpl("https://registry.npmjs.org/example")).rejects.toBeInstanceOf(
      PackageFetchesDisabledError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
