import { describe, expect, it } from "vitest";
import { normalizeBrowserUrl, openingViewport } from "./browserNavigation";

describe("normalizeBrowserUrl", () => {
  it("takes an address on this computer as plain http", () => {
    expect(normalizeBrowserUrl("localhost:3000")).toBe("http://localhost:3000/");
    expect(normalizeBrowserUrl("127.0.0.1:8080/health")).toBe("http://127.0.0.1:8080/health");
    expect(normalizeBrowserUrl("app.localhost")).toBe("http://app.localhost/");
    expect(normalizeBrowserUrl("[::1]:5173")).toBe("http://[::1]:5173/");
  });

  it("takes every other address without a scheme as https", () => {
    expect(normalizeBrowserUrl("example.com/page")).toBe("https://example.com/page");
    expect(normalizeBrowserUrl("localhost.example.com")).toBe("https://localhost.example.com/");
  });

  it("keeps a scheme the person wrote", () => {
    expect(normalizeBrowserUrl("https://localhost:3000")).toBe("https://localhost:3000/");
  });
});

describe("openingViewport", () => {
  it("opens at the pane's size, less what appears under the page", () => {
    expect(openingViewport({ clientWidth: 640, clientHeight: 954 }, 42)).toEqual({
      width: 640,
      height: 912,
    });
  });

  it("stays within the sizes a page may take", () => {
    expect(openingViewport({ clientWidth: 200, clientHeight: 4000 })).toEqual({
      width: 320,
      height: 2160,
    });
  });

  it("leaves a pane that has not been laid out to the usual size", () => {
    expect(openingViewport({ clientWidth: 0, clientHeight: 0 })).toBeUndefined();
    expect(openingViewport(null)).toBeUndefined();
  });
});
