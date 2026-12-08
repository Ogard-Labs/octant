import { describe, expect, it, vi } from "vitest";
import {
  detectOpenInApplications,
  launchFileInApplication,
  launchOpenInApplication,
  openCodeCheckoutInApplicationFromServer,
  openTerminalPathInApplicationFromServer,
} from "./openInApplications";
import { decodeTerminalPathOpenRequest } from "./ipcChannels";

function mockSpawnedChild(outcome: "spawn" | "error" = "spawn") {
  return {
    unref: vi.fn(),
    once: (event: string, listener: (error?: Error) => void) => {
      if (event === outcome) {
        queueMicrotask(() => listener(outcome === "error" ? new Error("spawn ENOENT") : undefined));
      }
    },
  };
}

describe("Open in applications", () => {
  it("reports the fixed catalogue in product order and marks only installed applications available", () => {
    const existing = new Set([
      "/Applications/Visual Studio Code.app",
      "/System/Library/CoreServices/Finder.app",
    ]);
    const result = detectOpenInApplications({
      exists: (path) => existing.has(path),
      homeDirectory: "/Users/example",
      platform: "darwin",
    });

    expect(result.map((entry) => entry.id)).toEqual([
      "vscode",
      "cursor",
      "zed",
      "finder",
      "terminal",
      "ghostty",
      "xcode",
    ]);
    expect(result.find((entry) => entry.id === "vscode")).toMatchObject({
      label: "VS Code",
      available: true,
    });
    expect(result.find((entry) => entry.id === "finder")?.available).toBe(true);
    expect(result.find((entry) => entry.id === "cursor")?.available).toBe(false);
  });

  it("detects Linux editor binaries and offers Files only when xdg-open is on PATH", () => {
    const withXdg = detectOpenInApplications({
      exists: (path) => path === "/usr/bin/code" || path === "/usr/bin/xdg-open",
      homeDirectory: "/home/example",
      platform: "linux",
      pathEnv: "/usr/bin",
    });
    expect(withXdg.find((entry) => entry.id === "vscode")).toMatchObject({
      available: true,
    });
    expect(withXdg.find((entry) => entry.id === "finder")).toMatchObject({
      label: "Files",
      available: true,
    });
    expect(withXdg.find((entry) => entry.id === "xcode")?.available).toBe(false);

    const withoutXdg = detectOpenInApplications({
      exists: (path) => path === "/usr/bin/code",
      homeDirectory: "/home/example",
      platform: "linux",
      pathEnv: "/usr/bin",
    });
    expect(withoutXdg.find((entry) => entry.id === "finder")).toMatchObject({
      label: "Files",
      available: false,
    });
  });

  it("resolves the checkout through the authenticated desktop route before launching", async () => {
    const fetch = vi.fn(async () => Response.json({ checkoutRoot: "/private/repo" }));
    const launch = vi.fn();
    await openCodeCheckoutInApplicationFromServer({
      serverUrl: "http://127.0.0.1:13773",
      brokerHeaders: () => ({ "x-octant-desktop-secret": "secret" }),
      windowId: "10000000-0000-4000-8000-000000000001",
      request: {
        threadId: "20000000-0000-4000-8000-000000000001",
        applicationId: "zed",
      },
      fetch: fetch as never,
      launch,
    });

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:13773/api/desktop/code-checkout-open-target",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          windowId: "10000000-0000-4000-8000-000000000001",
          threadId: "20000000-0000-4000-8000-000000000001",
        }),
      }),
    );
    expect(launch).toHaveBeenCalledWith({ applicationId: "zed", checkoutRoot: "/private/repo" });
  });

  it("opens an installed application without a shell against the confined checkout root", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    await launchOpenInApplication({
      applicationId: "vscode",
      checkoutRoot: "/private/repo",
      exists: (path) => path === "/Applications/Visual Studio Code.app",
      homeDirectory: "/Users/example",
      platform: "darwin",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });

    expect(spawn).toHaveBeenCalledWith(
      "/usr/bin/open",
      ["-a", "/Applications/Visual Studio Code.app", "/private/repo"],
      { detached: true, shell: false, stdio: "ignore" },
    );
  });

  it("opens Linux applications with the binary and reveals folders through PATH-resolved xdg-open", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    await launchOpenInApplication({
      applicationId: "vscode",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/bin/code",
      homeDirectory: "/home/example",
      platform: "linux",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/code", ["/home/example/repo"], {
      detached: true,
      shell: false,
      stdio: "ignore",
    });

    spawn.mockClear();
    await launchOpenInApplication({
      applicationId: "finder",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/local/bin/xdg-open",
      homeDirectory: "/home/example",
      platform: "linux",
      pathEnv: "/usr/local/bin:/usr/bin",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith("/usr/local/bin/xdg-open", ["/home/example/repo"], {
      detached: true,
      shell: false,
      stdio: "ignore",
    });
  });

  it("opens Linux terminals with working-directory flags instead of a positional path", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    await launchOpenInApplication({
      applicationId: "terminal",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/bin/gnome-terminal",
      homeDirectory: "/home/example",
      platform: "linux",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith(
      "/usr/bin/gnome-terminal",
      ["--working-directory=/home/example/repo"],
      { detached: true, shell: false, stdio: "ignore" },
    );

    spawn.mockClear();
    await launchOpenInApplication({
      applicationId: "terminal",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/bin/konsole",
      homeDirectory: "/home/example",
      platform: "linux",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/konsole", ["--workdir", "/home/example/repo"], {
      detached: true,
      shell: false,
      stdio: "ignore",
    });

    spawn.mockClear();
    await launchOpenInApplication({
      applicationId: "ghostty",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/bin/ghostty",
      homeDirectory: "/home/example",
      platform: "linux",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith(
      "/usr/bin/ghostty",
      ["--working-directory=/home/example/repo"],
      { detached: true, shell: false, stdio: "ignore" },
    );

    spawn.mockClear();
    await launchOpenInApplication({
      applicationId: "terminal",
      checkoutRoot: "/home/example/repo",
      exists: (path) => path === "/usr/bin/x-terminal-emulator",
      homeDirectory: "/home/example",
      platform: "linux",
      shell: { showItemInFolder: vi.fn() },
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/x-terminal-emulator", [], {
      detached: true,
      shell: false,
      stdio: "ignore",
      cwd: "/home/example/repo",
    });
  });

  it("rejects when Linux xdg-open is missing from PATH", async () => {
    await expect(
      launchOpenInApplication({
        applicationId: "finder",
        checkoutRoot: "/home/example/repo",
        exists: () => false,
        homeDirectory: "/home/example",
        platform: "linux",
        pathEnv: "/usr/bin",
        shell: { showItemInFolder: vi.fn() },
        spawn: vi.fn(),
      }),
    ).rejects.toThrow("Octant could not open the selected application.");
  });

  it("propagates asynchronous Linux spawn failures through the launch promise", async () => {
    const spawn = vi.fn(() => mockSpawnedChild("error"));
    await expect(
      launchOpenInApplication({
        applicationId: "vscode",
        checkoutRoot: "/home/example/repo",
        exists: (path) => path === "/usr/bin/code",
        homeDirectory: "/home/example",
        platform: "linux",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      }),
    ).rejects.toThrow("Octant could not open the selected application.");
  });

  it("opens a file at its line in the chosen editor", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    const launch = (applicationId: "vscode" | "zed" | "terminal", platform: NodeJS.Platform) =>
      launchFileInApplication({
        applicationId,
        file: { path: "/Users/me/My App/src/app.ts", line: 42, column: 7 },
        exists: (path) =>
          path === "/Applications/Visual Studio Code.app" ||
          path === "/Applications/Zed.app" ||
          path === "/Applications/Zed.app/Contents/MacOS/cli" ||
          path === "/System/Applications/Utilities/Terminal.app" ||
          path === "/usr/bin/code",
        isFile: (path) => path === "/Users/me/My App/src/app.ts",
        homeDirectory: "/Users/me",
        platform,
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });

    await launch("vscode", "darwin");
    expect(spawn).toHaveBeenLastCalledWith(
      "/usr/bin/open",
      [
        "-a",
        "/Applications/Visual Studio Code.app",
        "vscode://file/Users/me/My%20App/src/app.ts:42:7",
      ],
      expect.objectContaining({ shell: false, detached: true }),
    );
    await launch("zed", "darwin");
    expect(spawn).toHaveBeenLastCalledWith(
      "/Applications/Zed.app/Contents/MacOS/cli",
      ["/Users/me/My App/src/app.ts:42:7"],
      expect.objectContaining({ shell: false }),
    );
    await launch("vscode", "linux");
    expect(spawn).toHaveBeenLastCalledWith(
      "/usr/bin/code",
      ["--goto", "/Users/me/My App/src/app.ts:42:7"],
      expect.objectContaining({ shell: false }),
    );
    // A terminal app would run the path as a command.
    await expect(launch("terminal", "darwin")).rejects.toThrow();
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it("refuses a printed path that is not a file, and resolves a relative one from the host's folder", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    await expect(
      launchFileInApplication({
        applicationId: "vscode",
        file: { path: "/Users/me/folder" },
        exists: () => true,
        isFile: () => false,
        homeDirectory: "/Users/me",
        platform: "darwin",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      }),
    ).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();

    const fetch = vi.fn(async () => Response.json({ checkoutRoot: "/Users/me/work" }));
    const launch = vi.fn();
    await openTerminalPathInApplicationFromServer({
      serverUrl: "http://127.0.0.1:13773",
      brokerHeaders: () => ({ "x-octant-desktop-secret": "secret" }),
      windowId: "10000000-0000-4000-8000-000000000001",
      request: {
        applicationId: "zed",
        place: { kind: "project", projectId: "50000000-0000-4000-8000-000000000001" },
        path: "notes/../plan.md",
        line: 3,
      },
      fetch: fetch as unknown as typeof globalThis.fetch,
      homeDirectory: "/Users/me",
      launch,
    });
    expect(
      JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body)),
    ).toEqual({
      windowId: "10000000-0000-4000-8000-000000000001",
      projectId: "50000000-0000-4000-8000-000000000001",
    });
    expect(launch).toHaveBeenCalledWith({
      applicationId: "zed",
      file: { path: "/Users/me/work/plan.md", line: 3 },
    });
  });

  it("names the Project terminal that printed a path, so the host answers with the folder it started in", async () => {
    const place = {
      kind: "project",
      projectId: "50000000-0000-4000-8000-000000000001",
      terminalId: "60000000-0000-4000-8000-000000000001",
    };
    const request = decodeTerminalPathOpenRequest({ applicationId: "zed", place, path: "plan.md" });
    expect(request.place).toEqual(place);
    expect(() =>
      decodeTerminalPathOpenRequest({
        applicationId: "zed",
        place: { ...place, terminalId: "../elsewhere" },
        path: "plan.md",
      }),
    ).toThrow();
    expect(() =>
      decodeTerminalPathOpenRequest({
        applicationId: "zed",
        place: { ...place, folder: "/" },
        path: "plan.md",
      }),
    ).toThrow();

    const fetch = vi.fn(async () => Response.json({ checkoutRoot: "/Users/me/work/notes" }));
    const launch = vi.fn();
    await openTerminalPathInApplicationFromServer({
      serverUrl: "http://127.0.0.1:13773",
      brokerHeaders: () => ({ "x-octant-desktop-secret": "secret" }),
      windowId: "10000000-0000-4000-8000-000000000001",
      request,
      fetch: fetch as unknown as typeof globalThis.fetch,
      homeDirectory: "/Users/me",
      launch,
    });
    expect(
      JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body)),
    ).toEqual({
      windowId: "10000000-0000-4000-8000-000000000001",
      projectId: place.projectId,
      terminalId: place.terminalId,
    });
    expect(launch).toHaveBeenCalledWith({
      applicationId: "zed",
      file: { path: "/Users/me/work/notes/plan.md" },
    });
  });

  it("reveals the checkout in Finder and refuses unavailable applications", async () => {
    const showItemInFolder = vi.fn();
    const common = {
      checkoutRoot: "/private/repo",
      exists: (path: string) => path === "/System/Library/CoreServices/Finder.app",
      homeDirectory: "/Users/example",
      platform: "darwin" as const,
      shell: { showItemInFolder },
      spawn: vi.fn(() => mockSpawnedChild()),
    } as const;

    await launchOpenInApplication({ ...common, applicationId: "finder" });
    expect(showItemInFolder).toHaveBeenCalledWith("/private/repo");
    await expect(launchOpenInApplication({ ...common, applicationId: "zed" })).rejects.toThrow(
      "Octant could not open the selected application.",
    );
  });
});
