import { describe, expect, it } from "vitest";
import { buildWindowsConfinedLaunch } from "./windowsConfinement";
import { windowsGitLaunchPath, windowsGitWritableRuntimeRoots } from "./windowsLocalGit";

describe("windowsLocalGit shell runtime roots", () => {
  it("grants usr\\bin and libexec\\git-core for a per-user mingw64 Git installation", () => {
    const executable = "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\bin\\git.exe";
    const existing = new Set([
      "c:\\users\\alice\\appdata\\local\\programs\\git\\usr\\bin",
      "c:\\users\\alice\\appdata\\local\\programs\\git\\mingw64\\libexec\\git-core",
    ]);

    const roots = windowsGitWritableRuntimeRoots(executable, {
      isRealDirectory: (path) => existing.has(path.toLowerCase()),
    });

    expect(roots).toEqual([
      "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\usr\\bin",
      "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\libexec\\git-core",
    ]);
    expect(windowsGitLaunchPath(executable, roots)).toBe(
      [
        "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\bin",
        "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\usr\\bin",
        "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\libexec\\git-core",
      ].join(";"),
    );
  });

  it("includes toolchain bin and usr\\bin when git.exe resolves inside libexec\\git-core", () => {
    const executable = "C:\\PortableGit\\ucrt64\\libexec\\git-core\\git.exe";
    const existing = new Set([
      "c:\\portablegit\\usr\\bin",
      "c:\\portablegit\\ucrt64\\bin",
      "c:\\portablegit\\ucrt64\\libexec\\git-core",
    ]);

    const roots = windowsGitWritableRuntimeRoots(executable, {
      isRealDirectory: (path) => existing.has(path.toLowerCase()),
    });

    expect(roots).toEqual(["C:\\PortableGit\\usr\\bin", "C:\\PortableGit\\ucrt64\\bin"]);
  });

  it("omits missing or symlinked shell runtime directories and unrecognized layouts", () => {
    expect(
      windowsGitWritableRuntimeRoots("C:\\PortableGit\\mingw64\\bin\\git.exe", {
        isRealDirectory: () => false,
      }),
    ).toEqual([]);

    expect(
      windowsGitWritableRuntimeRoots("C:\\CustomTools\\bin\\git.exe", {
        isRealDirectory: () => true,
      }),
    ).toEqual([]);
  });

  it("wires the portable Git shell runtime roots into AppContainer read grants for writable launches", () => {
    const executable = "C:\\PortableGit\\mingw64\\bin\\git.exe";
    const shellRuntimeRoots = windowsGitWritableRuntimeRoots(executable, {
      isRealDirectory: (path) =>
        path.toLowerCase() === "c:\\portablegit\\usr\\bin" ||
        path.toLowerCase() === "c:\\portablegit\\mingw64\\libexec\\git-core",
    });

    const launch = buildWindowsConfinedLaunch(
      {
        executable,
        args: ["-C", "C:\\Work\\repo", "commit", "-m", "hook test"],
        boundRoot: "C:\\Work\\repo",
        writeBoundRoot: true,
        temporaryDirectory: "C:\\Temp\\octant-git-1",
        networkEgress: "none",
        allowProcessExec: true,
        allowProcessFork: true,
        ownAccountAccess: "none",
        readRoots: shellRuntimeRoots,
      },
      {
        launcherPath: "C:\\Octant\\octant-windows-confine.exe",
        homeDirectory: "C:\\Users\\alice",
        readDirectory: () => [],
      },
    );

    const readGrantIndices = launch.args.flatMap((arg, index) =>
      arg === "--grant-read" ? [launch.args[index + 1]] : [],
    );
    expect(readGrantIndices).toContain("C:\\PortableGit\\mingw64\\bin");
    expect(readGrantIndices).toContain("C:\\PortableGit\\usr\\bin");
    expect(readGrantIndices).toContain("C:\\PortableGit\\mingw64\\libexec\\git-core");
  });

  it("admits a per-user AppData\\Local\\Programs\\Git install and its shell runtime roots without hitting protected stores", () => {
    const executable = "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\bin\\git.exe";
    const shellRuntimeRoots = windowsGitWritableRuntimeRoots(executable, {
      isRealDirectory: (path) =>
        path.toLowerCase() === "c:\\users\\alice\\appdata\\local\\programs\\git\\usr\\bin" ||
        path.toLowerCase() ===
          "c:\\users\\alice\\appdata\\local\\programs\\git\\mingw64\\libexec\\git-core",
    });

    const launch = buildWindowsConfinedLaunch(
      {
        executable,
        args: ["-C", "C:\\Users\\alice\\work\\repo", "commit", "-m", "hook test"],
        boundRoot: "C:\\Users\\alice\\work\\repo",
        writeBoundRoot: true,
        temporaryDirectory: "C:\\Users\\alice\\AppData\\Local\\Temp\\octant-git-1",
        networkEgress: "none",
        allowProcessExec: true,
        allowProcessFork: true,
        ownAccountAccess: "none",
        readRoots: shellRuntimeRoots,
      },
      {
        launcherPath: "C:\\Octant\\octant-windows-confine.exe",
        homeDirectory: "C:\\Users\\alice",
        readDirectory: () => [],
      },
    );

    const readGrants = launch.args.flatMap((arg, index) =>
      arg === "--grant-read" ? [launch.args[index + 1]] : [],
    );
    expect(readGrants).toContain("C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\bin");
    expect(readGrants).toContain("C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\usr\\bin");
    expect(readGrants).toContain(
      "C:\\Users\\alice\\AppData\\Local\\Programs\\Git\\mingw64\\libexec\\git-core",
    );
  });
});
