import { expect, it } from "vitest";
import { linuxEnvironment, linuxRenderer, visibleDocument } from "./smoke-worktree-frontend-linux";

it("isolates the Nightly desktop, including XDG storage, from an operator's environment", () => {
  const env = linuxEnvironment("/tmp/fixture", {
    HOME: "/home/real",
    DISPLAY: ":1",
    WAYLAND_DISPLAY: "wayland-0",
    XDG_RUNTIME_DIR: "/run/user/123",
    XDG_CONFIG_HOME: "/home/real/config",
    OCTANT_WEB_URL: "http://localhost:5173",
    NODE_OPTIONS: "--inspect",
    ELECTRON_RUN_AS_NODE: "1",
  });
  expect(env).toMatchObject({
    HOME: "/tmp/fixture",
    OCTANT_DATA_DIR: "/tmp/fixture/data",
    DISPLAY: ":1",
    WAYLAND_DISPLAY: "/run/user/123/wayland-0",
    XDG_CONFIG_HOME: "/tmp/fixture/config",
    XDG_RUNTIME_DIR: "/tmp/fixture/runtime",
  });
  for (const key of ["OCTANT_WEB_URL", "NODE_OPTIONS", "ELECTRON_RUN_AS_NODE"])
    expect(env).not.toHaveProperty(key);
});

it("requires a visible receipt for the expected fixture and distinguishes document replacements", () => {
  expect(visibleDocument("123abc-abcabc11", "123abc")).toBe("abcabc11");
  expect(visibleDocument("123abc-abcabc12", "123abc")).not.toBe("abcabc11");
  for (const input of ["", "123abc", "abcabc-11111111", "123abc-abcabc11x"])
    expect(() => visibleDocument(input, "123abc")).toThrow();
});

it("targets only one renderer from the spawned Nightly application group", async () => {
  const rows = "90 5 90\n91 90 90\n92 91 90\n93 1 93\n";
  const probe = async (pid: number) => pid === 92;
  expect(await linuxRenderer(rows, 90, probe)).toBe(92);
  for (const entries of [
    rows.replace("92 91 90", "92 91 95"),
    rows.replace("91 90", "91 89"),
    rows.replace("92 91", "92 92"),
  ])
    await expect(linuxRenderer(entries, 90, probe)).rejects.toThrow();
  await expect(linuxRenderer(rows, 90, async () => true)).rejects.toThrow();
  await expect(linuxRenderer(rows, 90, async () => false)).rejects.toThrow();
});
