import { describe, expect, it, vi } from "vitest";
import {
  applicationIconReader,
  detectOpenInApplications,
  launchFileInApplication,
  launchOpenInApplication,
  listOpenInApplications,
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

  it("reads each installed application's icon only from the path its fixed list resolves to", async () => {
    const readIcon = vi.fn(async (path: string) =>
      path.endsWith("Finder.app") ? "data:image/png;base64,RklOREVS" : undefined,
    );
    const result = await listOpenInApplications({
      exists: (path) =>
        path === "/System/Library/CoreServices/Finder.app" ||
        path === "/Users/example/Applications/Zed.app",
      homeDirectory: "/Users/example",
      platform: "darwin",
      readIcon,
    });

    expect(readIcon.mock.calls.map(([path]) => path)).toEqual([
      "/Users/example/Applications/Zed.app",
      "/System/Library/CoreServices/Finder.app",
    ]);
    expect(result.find((entry) => entry.id === "finder")).toEqual({
      id: "finder",
      label: "Finder",
      available: true,
      icon: "data:image/png;base64,RklOREVS",
    });
    // Installed, but its icon could not be read: still offered, without one.
    expect(result.find((entry) => entry.id === "zed")).toEqual({
      id: "zed",
      label: "Zed",
      available: true,
    });
    expect(result.find((entry) => entry.id === "xcode")).toEqual({
      id: "xcode",
      label: "Xcode",
      available: false,
    });
  });

  it("keeps the list when an icon cannot be read, and reads none from a Linux executable", async () => {
    const readIcon = vi.fn(async (): Promise<string | undefined> => {
      throw new Error("no icon");
    });
    const mac = await listOpenInApplications({
      exists: (path) => path === "/Applications/Xcode.app",
      homeDirectory: "/Users/example",
      platform: "darwin",
      readIcon,
    });
    expect(mac.find((entry) => entry.id === "xcode")).toEqual({
      id: "xcode",
      label: "Xcode",
      available: true,
    });
    readIcon.mockClear();
    const linux = await listOpenInApplications({
      exists: (path) => path === "/usr/bin/code",
      homeDirectory: "/home/example",
      platform: "linux",
      pathEnv: "/usr/bin",
      readIcon,
    });
    expect(linux.find((entry) => entry.id === "vscode")?.available).toBe(true);
    expect(readIcon).not.toHaveBeenCalled();
  });

  function pictures() {
    const draw = (name: string) =>
      vi.fn(async (path: string, size?: { readonly width: number }) => {
        if (path === "/gone") throw new Error("no such file");
        return {
          isEmpty: () => path === "/empty",
          toDataURL: (options?: { readonly scaleFactor?: number }) =>
            `data:image/png;base64,${name}-${String(size?.width)}-${String(options?.scaleFactor)}`,
        };
      });
    return { getFileIcon: draw("kind"), createThumbnailFromPath: draw("preview") };
  }

  it("previews a Mac application once, since its kind's icon is a blank placeholder", async () => {
    const electron = pictures();
    const read = applicationIconReader(electron, "darwin");

    expect(await read("/Applications/Zed.app")).toBe("data:image/png;base64,preview-36-undefined");
    expect(await read("/Applications/Zed.app")).toBe("data:image/png;base64,preview-36-undefined");
    expect(electron.createThumbnailFromPath).toHaveBeenCalledTimes(1);
    // No icon leaves the row to Octant's own glyph; the placeholder never stands in.
    expect(await read("/empty")).toBeUndefined();
    expect(await read("/gone")).toBeUndefined();
    expect(electron.getFileIcon).not.toHaveBeenCalled();
  });

  it("reads a Windows executable's own icon, and leaves an empty or failed one out", async () => {
    const electron = pictures();
    const read = applicationIconReader(electron, "win32");

    expect(await read("C:\\Code.exe")).toBe("data:image/png;base64,kind-undefined-2");
    expect(await read("/empty")).toBeUndefined();
    expect(await read("/gone")).toBeUndefined();
    expect(electron.createThumbnailFromPath).not.toHaveBeenCalled();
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
        kindOf: (path) => (path === "/Users/me/My App/src/app.ts" ? "file" : undefined),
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

  it("opens a printed folder in the editor without a line, and refuses a path that names neither a file nor a folder", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    const launch = (path: string, platform: NodeJS.Platform) =>
      launchFileInApplication({
        applicationId: "vscode",
        file: { path, line: 12 },
        exists: (candidate) =>
          candidate === "/Applications/Visual Studio Code.app" || candidate === "/usr/bin/code",
        kindOf: (candidate) => (candidate === "/Users/me/project" ? "folder" : undefined),
        homeDirectory: "/Users/me",
        platform,
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });

    await launch("/Users/me/project", "darwin");
    expect(spawn).toHaveBeenLastCalledWith(
      "/usr/bin/open",
      ["-a", "/Applications/Visual Studio Code.app", "/Users/me/project"],
      expect.objectContaining({ shell: false }),
    );
    await launch("/Users/me/project", "linux");
    expect(spawn).toHaveBeenLastCalledWith(
      "/usr/bin/code",
      ["/Users/me/project"],
      expect.objectContaining({ shell: false }),
    );
    // A socket, a device, or nothing at all is not opened.
    await expect(launch("/dev/null", "darwin")).rejects.toThrow();
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it("never hands an editor a printed path it could read as an option", async () => {
    const spawn = vi.fn(() => mockSpawnedChild());
    // Only an absolute path is launched, so `-n` or `--new-window` never
    // reaches an editor's command line as a flag.
    await expect(
      launchFileInApplication({
        applicationId: "zed",
        file: { path: "--new-window" },
        exists: () => true,
        kindOf: () => "file",
        homeDirectory: "/Users/me",
        platform: "linux",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      }),
    ).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();

    // The host's answer is opened only when it is an absolute path.
    const launch = vi.fn();
    const answering = (answer: unknown) =>
      openTerminalPathInApplicationFromServer({
        serverUrl: "http://127.0.0.1:13773",
        brokerHeaders: () => ({ "x-octant-desktop-secret": "secret" }),
        windowId: "10000000-0000-4000-8000-000000000001",
        request: {
          applicationId: "zed",
          place: { kind: "project", projectId: "50000000-0000-4000-8000-000000000001" },
          path: "-n",
        },
        fetch: (async () => Response.json(answer)) as unknown as typeof globalThis.fetch,
        launch,
      });
    for (const path of ["-n", "--new-window", "/Users/me/a\0b"]) {
      await expect(answering({ status: "resolved", path, kind: "file" })).rejects.toThrow();
    }
    expect(launch).not.toHaveBeenCalled();
    await answering({ status: "resolved", path: "/Users/me/work/-n", kind: "file" });
    expect(launch).toHaveBeenCalledWith({
      applicationId: "zed",
      file: { path: "/Users/me/work/-n" },
    });
  });

  it("asks the host where a printed path leads and opens only the real path it answers", async () => {
    const place = {
      kind: "project",
      projectId: "50000000-0000-4000-8000-000000000001",
      terminalId: "60000000-0000-4000-8000-000000000001",
    };
    const request = decodeTerminalPathOpenRequest({
      applicationId: "zed",
      place,
      path: "../lib/trace.js",
      line: 3,
    });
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

    let answer: unknown = { status: "resolved", path: "/Users/me/lib/trace.js", kind: "file" };
    const fetch = vi.fn(async () => Response.json(answer));
    const launch = vi.fn();
    const open = () =>
      openTerminalPathInApplicationFromServer({
        serverUrl: "http://127.0.0.1:13773",
        brokerHeaders: () => ({ "x-octant-desktop-secret": "secret" }),
        windowId: "10000000-0000-4000-8000-000000000001",
        request,
        fetch: fetch as unknown as typeof globalThis.fetch,
        launch,
      });

    await expect(open()).resolves.toEqual({ status: "opened" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:13773/api/desktop/terminal-path-target");
    expect(JSON.parse(String(init.body))).toEqual({
      windowId: "10000000-0000-4000-8000-000000000001",
      projectId: place.projectId,
      terminalId: place.terminalId,
      path: "../lib/trace.js",
    });
    expect(launch).toHaveBeenLastCalledWith({
      applicationId: "zed",
      file: { path: "/Users/me/lib/trace.js", line: 3 },
    });

    // A folder opens as a folder; a refusal opens nothing and says why.
    answer = { status: "resolved", path: "/Users/me/lib", kind: "folder" };
    await open();
    expect(launch).toHaveBeenLastCalledWith({
      applicationId: "zed",
      file: { path: "/Users/me/lib" },
    });
    answer = { status: "refused", reason: "outside-folder" };
    await expect(open()).resolves.toEqual({ status: "refused", reason: "outside-folder" });
    expect(launch).toHaveBeenCalledTimes(2);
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

  describe("on Windows", () => {
    const environment = {
      ProgramFiles: "C:\\Program Files",
      LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
      SystemRoot: "C:\\Windows",
    };
    const code = "C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe";
    const base = {
      exists: (path: string) => path === code,
      homeDirectory: "C:\\Users\\me",
      platform: "win32" as const,
      environment,
    };

    it("launches the installed Code.exe with the checkout path as one argument and no shell", async () => {
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchOpenInApplication({
        ...base,
        applicationId: "vscode",
        checkoutRoot: "C:\\Work\\My Project",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });
      expect(spawn).toHaveBeenCalledWith(
        code,
        ["C:\\Work\\My Project"],
        expect.objectContaining({ shell: false, detached: true }),
      );
    });

    it("names the file manager File Explorer and reveals the checkout through the shell, which takes a path with a comma whole", async () => {
      const explorer = "C:\\Windows\\explorer.exe";
      const exists = (path: string) => path === explorer;
      const listed = detectOpenInApplications({ ...base, exists });
      expect(listed.find((entry) => entry.id === "finder")).toMatchObject({
        label: "File Explorer",
        available: true,
      });
      const showItemInFolder = vi.fn();
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchOpenInApplication({
        ...base,
        exists,
        applicationId: "finder",
        checkoutRoot: "C:\\Work\\a,b",
        shell: { showItemInFolder },
        spawn,
      });
      expect(showItemInFolder).toHaveBeenCalledWith("C:\\Work\\a,b");
      expect(spawn).not.toHaveBeenCalled();
    });

    it("reveals a printed file in File Explorer through the shell", async () => {
      const showItemInFolder = vi.fn();
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchFileInApplication({
        ...base,
        exists: (path) => path === "C:\\Windows\\explorer.exe",
        applicationId: "finder",
        file: { path: "C:\\Work\\a,b\\app.ts", line: 4 },
        kindOf: () => "file",
        shell: { showItemInFolder },
        spawn,
      });
      expect(showItemInFolder).toHaveBeenCalledWith("C:\\Work\\a,b\\app.ts");
      expect(spawn).not.toHaveBeenCalled();
    });

    it("opens Windows Terminal in the checkout and leaves macOS-only applications unavailable", async () => {
      const wt = "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe";
      const exists = (path: string) => path === wt;
      const listed = detectOpenInApplications({ ...base, exists });
      expect(listed.find((entry) => entry.id === "terminal")).toMatchObject({
        label: "Windows Terminal",
        available: true,
      });
      expect(listed.find((entry) => entry.id === "xcode")?.available).toBe(false);
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchOpenInApplication({
        ...base,
        exists,
        applicationId: "terminal",
        checkoutRoot: "C:\\Work\\app",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });
      expect(spawn).toHaveBeenCalledWith(
        wt,
        ["-d", "C:\\Work\\app"],
        expect.objectContaining({ shell: false }),
      );
    });

    it("writes a semicolon in the checkout path as an escaped one so Windows Terminal does not start a new command", async () => {
      const wt = "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe";
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchOpenInApplication({
        ...base,
        exists: (path) => path === wt,
        applicationId: "terminal",
        checkoutRoot: "C:\\Work\\x;calc",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });
      expect(spawn).toHaveBeenCalledWith(
        wt,
        ["-d", "C:\\Work\\x\\;calc"],
        expect.objectContaining({ shell: false }),
      );
    });

    it("opens a file at its line in Code.exe", async () => {
      const spawn = vi.fn(() => mockSpawnedChild());
      await launchFileInApplication({
        ...base,
        applicationId: "vscode",
        file: { path: "C:\\Work\\a b\\app.ts", line: 4, column: 2 },
        kindOf: () => "file",
        shell: { showItemInFolder: vi.fn() },
        spawn,
      });
      expect(spawn).toHaveBeenCalledWith(
        code,
        ["--goto", "C:\\Work\\a b\\app.ts:4:2"],
        expect.objectContaining({ shell: false }),
      );
    });
  });
});
