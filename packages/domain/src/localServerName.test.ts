import { describe, expect, it } from "vitest";
import { localServerName } from "./localServerName";

describe("localServerName", () => {
  it("names a server by its framework, as the framework writes itself", () => {
    expect(localServerName({ framework: "vite", processName: "node" })).toBe("Vite");
    expect(localServerName({ framework: "next", processName: "node" })).toBe("Next.js");
  });

  it("falls back to the program that listens, and to a word only a newer host knows", () => {
    expect(localServerName({ processName: "bun" })).toBe("bun");
    expect(localServerName({ framework: "constructor", processName: "node" })).toBe("constructor");
  });
});
