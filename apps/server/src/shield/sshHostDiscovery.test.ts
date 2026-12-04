import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  discoverLocalSshSetup,
  expandSshConfigAgentPath,
  onePasswordSshAgentPath,
  parseSshConfigText,
  resolvePersonSshAgent,
} from "./sshHostDiscovery";

describe("sshHostDiscovery", () => {
  const macHome = "/Users/ada";
  const linuxHome = "/home/ada";
  const macOnePassword =
    "/Users/ada/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock";
  const linuxOnePassword = "/home/ada/.1password/agent.sock";

  it("extracts concrete non-wildcard host aliases and global IdentityAgent from SSH config", () => {
    const config = [
      "# Global 1Password config",
      "Host *",
      '  IdentityAgent "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"',
      "",
      "Host prod staging *.internal !bad",
      "  User deploy # inline comment",
      "  HostName 10.0.0.5",
      "",
      "Host web-1",
      "  User=ops",
      "  HostName=web1.example.com",
    ].join("\n");

    const parsed = parseSshConfigText(config, macHome);
    expect(parsed.globalIdentityAgent).toBe(macOnePassword);
    expect(parsed.hosts).toEqual([
      { alias: "prod", user: "deploy", hostName: "10.0.0.5" },
      { alias: "staging", user: "deploy", hostName: "10.0.0.5" },
      { alias: "web-1", user: "ops", hostName: "web1.example.com" },
    ]);
  });

  it("normalizes IdentityAgent paths and ignores none or environment placeholders", () => {
    expect(expandSshConfigAgentPath('"~/agent.sock"', macHome)).toBe("/Users/ada/agent.sock");
    expect(expandSshConfigAgentPath("none", macHome)).toBeUndefined();
    expect(expandSshConfigAgentPath("SSH_AUTH_SOCK", macHome)).toBeUndefined();
    expect(expandSshConfigAgentPath("$SSH_AUTH_SOCK", macHome)).toBeUndefined();
    expect(expandSshConfigAgentPath("relative/agent.sock", macHome)).toBeUndefined();
  });

  it("prefers 1Password IdentityAgent over macOS launchd default SSH_AUTH_SOCK", () => {
    const launchd = "/private/tmp/com.apple.launchd.abc123/Listeners";
    const resolved = resolvePersonSshAgent({
      env: { SSH_AUTH_SOCK: launchd },
      homeDir: macHome,
      platform: "darwin",
      isSocket: (path) => path === launchd || path === macOnePassword,
      readFile: (path) =>
        path === join(macHome, ".ssh", "config")
          ? 'Host *\n  IdentityAgent "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"\n'
          : undefined,
    });
    expect(resolved).toEqual({ socket: macOnePassword, kind: "onepassword" });
  });

  it("discovers the platform 1Password socket on macOS and Linux even without IdentityAgent in config", () => {
    expect(onePasswordSshAgentPath(macHome, "darwin")).toBe(macOnePassword);
    expect(onePasswordSshAgentPath(linuxHome, "linux")).toBe(linuxOnePassword);

    expect(
      resolvePersonSshAgent({
        env: {},
        homeDir: linuxHome,
        platform: "linux",
        isSocket: (path) => path === linuxOnePassword,
        readFile: () => undefined,
      }),
    ).toEqual({ socket: linuxOnePassword, kind: "onepassword" });
  });

  it("keeps an explicit non-launchd SSH_AUTH_SOCK without overriding it with 1Password", () => {
    const forwarded = "/tmp/ssh-custom-123/agent.456";
    expect(
      resolvePersonSshAgent({
        env: { SSH_AUTH_SOCK: forwarded },
        homeDir: macHome,
        platform: "darwin",
        isSocket: (path) => path === forwarded || path === macOnePassword,
        readFile: () =>
          'Host *\n  IdentityAgent "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"\n',
      }),
    ).toEqual({ socket: forwarded, kind: "ssh-agent" });
  });

  it("reads one level of Include files inside ~/.ssh, ignores escaping includes, and detects .pub files without reading private keys", () => {
    const readPaths: string[] = [];
    const sshDir = join(macHome, ".ssh");
    const files: Readonly<Record<string, string>> = {
      [join(sshDir, "config")]:
        "Include config.d/*.conf ../outside.conf\nHost app\n  User ubuntu\n",
      [join(sshDir, "config.d", "extra.conf")]: "Host db\n  HostName db.internal\n",
      [join(macHome, "outside.conf")]: "Host leaked\n",
    };

    const snapshot = discoverLocalSshSetup({
      env: {},
      homeDir: macHome,
      platform: "darwin",
      isSocket: (path) => path === macOnePassword,
      readFile: (path) => {
        readPaths.push(path);
        return files[path];
      },
      listDirectory: (dir) => {
        if (dir === sshDir) return ["config", "id_ed25519", "id_ed25519.pub"];
        if (dir === join(sshDir, "config.d")) return ["extra.conf"];
        return [];
      },
      isRegularFile: (path) => path.endsWith(".pub"),
    });

    expect(snapshot).toEqual({
      sshAgent: "onepassword",
      agentSocket: macOnePassword,
      localKeys: true,
      hosts: [
        { alias: "app", user: "ubuntu" },
        { alias: "db", hostName: "db.internal" },
      ],
    });
    expect(readPaths).not.toContain(join(sshDir, "id_ed25519"));
    expect(readPaths).not.toContain(join(macHome, "outside.conf"));
  });
});
