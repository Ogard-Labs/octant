import { describe, expect, it } from "vitest";
import { formatLinuxReadiness, probeLinuxReadiness } from "./linuxReadiness";
import type { ServiceCommandRunner } from "./serviceManager";

function runnerFrom(table: Readonly<Record<string, string | Error>>): ServiceCommandRunner {
  return {
    run: async (command, args) => {
      const key = `${command} ${args.join(" ")}`;
      const hit = table[key] ?? table[command];
      if (hit instanceof Error) throw hit;
      if (hit !== undefined) return { stdout: hit, stderr: "" };
      throw new Error(`unexpected command: ${key}`);
    },
  };
}

describe("Linux unattended readiness probe", () => {
  it("reports boot-ready only when systemd user manager, enabled unit and lingering are all confirmed", async () => {
    const report = await probeLinuxReadiness({
      platform: "linux",
      arch: "x64",
      uid: 1000,
      username: "alice",
      env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", PATH: "/usr/bin:/bin" },
      dataDirectory: "/tmp/data",
      installRoot: "/tmp/install",
      temporaryDirectory: "/tmp",
      isExecutable: (p) =>
        [
          "/usr/bin/systemctl",
          "/usr/bin/systemd-run",
          "/usr/bin/loginctl",
          "/usr/bin/bwrap",
          "/usr/bin/lsof",
          "/usr/bin/git",
          "/usr/local/bin/codex",
        ].includes(p),
      runner: runnerFrom({
        "/usr/bin/ldd --version": "ldd (Ubuntu GLIBC 2.39) 2.39",
        "/usr/bin/systemctl --user --no-ask-password show-environment": "HOME=/home/alice",
        "/usr/bin/systemctl --user --no-ask-password is-enabled octant.service": "enabled",
        "/usr/bin/systemctl --user --no-ask-password is-active octant.service": "active",
        "/usr/bin/systemd-run --version": "systemd 255",
        "/usr/bin/loginctl show-user 1000 --property=Linger --value": "yes\n",
        "/usr/bin/bwrap --unshare-user --ro-bind / / /bin/true": "",
      }),
      detectContainer: () => false,
      readOsRelease: async () => "Ubuntu 24.04.5 LTS",
      readFreeBytes: async () => 10 * 1024 * 1024 * 1024,
      probeCredentials: async () => ({ available: true, service: "available", tool: "available" }),
      probeCollectionLocked: async () => false,
    });
    expect(report.bootReady).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.credentials.state).toBe("ready");
    expect(report.providers.find((p) => p.name === "codex")?.inServicePath).toBe(true);
  });

  it("never claims boot readiness when lingering is disabled and names the exact administrator command", async () => {
    const report = await probeLinuxReadiness({
      platform: "linux",
      arch: "arm64",
      uid: 1000,
      username: "dev",
      env: {
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
        PATH: "/home/dev/.local/bin:/usr/bin:/bin",
      },
      dataDirectory: "/tmp/data",
      installRoot: "/tmp/install",
      temporaryDirectory: "/tmp",
      isExecutable: (p) =>
        [
          "/usr/bin/systemctl",
          "/usr/bin/loginctl",
          "/usr/bin/git",
          "/home/dev/.local/bin/claude",
        ].includes(p),
      runner: runnerFrom({
        "/usr/bin/ldd --version": "ldd (Ubuntu GLIBC 2.39) 2.39",
        "/usr/bin/systemctl --user --no-ask-password show-environment": "",
        "/usr/bin/systemctl --user --no-ask-password is-enabled octant.service": "enabled",
        "/usr/bin/systemctl --user --no-ask-password is-active octant.service": new Error(
          "inactive",
        ),
        "/usr/bin/loginctl show-user 1000 --property=Linger --value": "no\n",
      }),
      readOsRelease: async () => "Ubuntu 24.04.5 LTS",
      readFreeBytes: async () => 100 * 1024 * 1024,
      probeCredentials: async () => ({ available: true, service: "available", tool: "available" }),
      probeCollectionLocked: async () => true,
    });
    expect(report.bootReady).toBe(false);
    expect(report.lingering).toBe("disabled");
    expect(report.credentials.state).toBe("locked");
    expect(report.warnings.some((w) => w.includes("sudo loginctl enable-linger dev"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("bubblewrap"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("claude"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("locked"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("Low free space"))).toBe(true);
    expect(formatLinuxReadiness(report)).toContain("claude: shell-only");
  });

  it("reports missing systemd user manager and missing secret store honestly with a foreground remedy", async () => {
    const report = await probeLinuxReadiness({
      platform: "linux",
      arch: "x64",
      uid: 1000,
      username: "cua",
      env: { PATH: "/usr/bin:/bin" },
      dataDirectory: "/tmp/data",
      installRoot: "/tmp/install",
      temporaryDirectory: "/tmp",
      isExecutable: (p) => p === "/usr/bin/git",
      runner: runnerFrom({
        "/usr/bin/ldd --version": "musl libc (x86_64)",
      }),
      readOsRelease: async () => "Alpine Linux",
      readFreeBytes: async () => 5 * 1024 * 1024 * 1024,
      detectContainer: () => false,
      probeCredentials: async () => ({
        available: false,
        service: "unavailable",
        tool: "unavailable",
      }),
    });
    expect(report.bootReady).toBe(false);
    expect(report.userManagerAvailable).toBe(false);
    expect(report.libc).toBe("musl");
    expect(report.credentials.state).toBe("absent");
    expect(report.blockers.some((b) => b.includes("octant server run"))).toBe(true);
    expect(report.blockers.some((b) => b.includes("musl"))).toBe(true);
  });

  it("downgrades missing systemd to a warning inside containers and reports blocked bwrap without suggesting privileged mode", async () => {
    const report = await probeLinuxReadiness({
      platform: "linux",
      arch: "x64",
      uid: 10001,
      username: "octant",
      env: { PATH: "/usr/bin:/bin" },
      dataDirectory: "/data",
      installRoot: "/opt/octant-headless",
      temporaryDirectory: "/tmp",
      detectContainer: () => true,
      isExecutable: (p) => ["/usr/bin/git", "/usr/bin/lsof", "/usr/bin/bwrap"].includes(p),
      runner: runnerFrom({
        "/usr/bin/ldd --version": "ldd (Debian GLIBC 2.36) 2.36",
        "/usr/bin/bwrap --unshare-user --ro-bind / / /bin/true": new Error("EPERM"),
      }),
      readOsRelease: async () => "Debian GNU/Linux 12 (bookworm)",
      readFreeBytes: async () => 5 * 1024 * 1024 * 1024,
      probeCredentials: async () => ({
        available: false,
        service: "unavailable",
        tool: "unavailable",
      }),
    });
    expect(report.inContainer).toBe(true);
    expect(report.userNamespacesUsable).toBe(false);
    expect(report.blockers).toEqual([]);
    expect(report.warnings.some((w) => w.includes("container without systemd"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("never falls back to unconfined"))).toBe(true);
  });
});
