import { describe, expect, it } from "vitest";
import { judgeSiteLoad, sitePath } from "./siteLoads";

const PAGE = { origin: "http://127.0.0.1:50123", serverPort: 5173 };
const judge = (url: string, isTopFrame?: boolean) => judgeSiteLoad(PAGE, { url, isTopFrame });

describe("where a site may take the phone's web view", () => {
  it("loads its own pages, and its server's own address on this page", () => {
    expect(judge("http://127.0.0.1:50123/a?b=1#c")).toEqual({ kind: "load" });
    for (const own of ["http://localhost:5173", "http://127.0.0.1:5173", "https://[::1]:5173"]) {
      expect(judge(`${own}/a?b=1#c`)).toEqual({
        kind: "move",
        url: "http://127.0.0.1:50123/a?b=1#c",
      });
    }
  });

  it("names another server on the computer rather than asking to open it on the phone", () => {
    expect(judge("http://localhost:3000/")).toEqual({
      kind: "other-local",
      address: "localhost:3000",
    });
    expect(judge("http://localhost/")).toEqual({ kind: "other-local", address: "localhost:80" });
  });

  it("asks before it opens another site, showing where it goes", () => {
    expect(judge("https://user@example.com/a")).toEqual({
      kind: "ask",
      url: "https://user@example.com/a",
      address: "example.com",
    });
    expect(judge("mailto:a@example.com")).toMatchObject({
      kind: "ask",
      address: "mailto:a@example.com",
    });
  });

  it.each([
    "octant://inbox",
    "intent://x#Intent;scheme=octant;end",
    "file:///etc/hosts",
    "javascript:alert(1)",
    "data:text/html,x",
    "blob:http://127.0.0.1:50123/1",
    "not an address",
  ])("refuses %s outright", (url) => {
    expect(judge(url)).toEqual({ kind: "refuse" });
  });

  it("lets a frame inside the page show another site, and nothing that reaches an app", () => {
    expect(judge("https://player.example.com/", false)).toEqual({ kind: "load" });
    expect(judge("about:srcdoc", false)).toEqual({ kind: "load" });
    expect(judge("octant://inbox", false)).toEqual({ kind: "refuse" });
  });

  it("knows the page's place, and never takes the one-time address for one", () => {
    expect(sitePath(PAGE.origin, "http://127.0.0.1:50123/a?b=1#c")).toBe("/a?b=1");
    expect(sitePath(PAGE.origin, "http://127.0.0.1:50123/.octant/open/ab")).toBeUndefined();
    expect(sitePath(PAGE.origin, "https://example.com/")).toBeUndefined();
  });
});
