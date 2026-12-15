import { describe, expect, it } from "vitest";
import {
  exactHostForgeRule,
  forgeRepositoryPathSegments,
  isForgeRepositoryPath,
  normalizeForgeHost,
  parseForgeRemote,
  sameForgeRepository,
} from "./forgeRemoteIdentity";
import { githubForgeRule, parseGithubRemote } from "./githubRemoteIdentity";

const gitlab = (hosts: ReadonlyArray<string>) => exactHostForgeRule("gitlab", new Set(hosts));

describe("forge remote identity", () => {
  it("a remote on gitlab.com with a nested group path resolves to one repository on that host", () => {
    const rules = [githubForgeRule(), gitlab(["gitlab.com"])];
    const remotes = [
      "https://gitlab.com/acme/platform/tools/deployer.git",
      "https://gitlab.com/acme/platform/tools/deployer",
      "git@gitlab.com:acme/platform/tools/deployer.git",
      "git@gitlab.com:acme/platform/tools/deployer",
      "ssh://git@gitlab.com/acme/platform/tools/deployer.git",
      "ssh://git@gitlab.com:2222/acme/platform/tools/deployer",
      "https://GitLab.com./acme/platform/tools/deployer.git",
      "https://gitlab.com:443/acme/platform/tools/deployer.git",
    ];
    for (const remote of remotes) {
      expect(parseForgeRemote(remote, rules), remote).toEqual({
        status: "resolved",
        repository: { forge: "gitlab", host: "gitlab.com", path: "acme/platform/tools/deployer" },
      });
    }
    expect(forgeRepositoryPathSegments("acme/platform/tools/deployer")).toEqual([
      "acme",
      "platform",
      "tools",
      "deployer",
    ]);
    expect(parseForgeRemote("https://gitlab.com/acme/platform/deployer/", rules)).toEqual({
      status: "unconnected",
    });
    expect(parseForgeRemote("https://token@gitlab.com/acme/deployer.git", rules)).toEqual({
      status: "unconnected",
    });
    expect(parseForgeRemote("https://gitlab.com/deployer.git", rules)).toEqual({
      status: "unconnected",
    });
    const deep = Array.from({ length: 23 }, (_, index) => `g${index}`).join("/");
    expect(parseForgeRemote(`https://gitlab.com/${deep}.git`, rules).status).toBe("unconnected");
    expect(isForgeRepositoryPath(Array.from({ length: 22 }, () => "g").join("/"))).toBe(true);
    expect(isForgeRepositoryPath("acme/../deployer")).toBe(false);
    expect(isForgeRepositoryPath("acme/.github")).toBe(true);
    expect(isForgeRepositoryPath("acme/-name")).toBe(true);
    // A GitHub host keeps exactly two segments.
    expect(parseForgeRemote("https://github.com/acme/platform/tools.git", rules)).toEqual({
      status: "unconnected",
    });
    expect(parseForgeRemote("git@github.com:Acme/App.git", rules)).toEqual({
      status: "resolved",
      repository: { forge: "github", host: "github.com", path: "Acme/App" },
    });
  });

  it("the same path on gitlab.com and on a self-managed host is two repositories", () => {
    const rules = [gitlab(["gitlab.com", "gitlab.example.org:8443"])];
    const onDotCom = parseForgeRemote("https://gitlab.com/acme/platform/app.git", rules);
    const selfManaged = parseForgeRemote(
      "https://gitlab.example.org:8443/acme/platform/app.git",
      rules,
    );
    expect(onDotCom.status).toBe("resolved");
    expect(selfManaged.status).toBe("resolved");
    if (onDotCom.status !== "resolved" || selfManaged.status !== "resolved") return;
    expect(selfManaged.repository.host).toBe("gitlab.example.org:8443");
    expect(sameForgeRepository(onDotCom.repository, selfManaged.repository)).toBe(false);
    expect(
      sameForgeRepository(onDotCom.repository, {
        forge: "gitlab",
        host: "gitlab.com",
        path: "ACME/Platform/App",
      }),
    ).toBe(true);
    expect(
      sameForgeRepository(onDotCom.repository, {
        forge: "github",
        host: "gitlab.com",
        path: "acme/platform/app",
      }),
    ).toBe(false);
  });

  it("a look-alike of a declared host stays unconnected", () => {
    const rules = [gitlab(["gitlab.com"])];
    for (const remote of [
      "https://gitlab.com.evil.com/acme/app.git",
      "git@gitlab.com-work:acme/app.git",
      "https://gitlab.com:8443/acme/app.git",
      "https://evil-gitlab.com/acme/app.git",
      "https://10.0.0.1/acme/app.git",
    ]) {
      expect(parseForgeRemote(remote, rules), remote).toEqual({ status: "unconnected" });
    }
    expect(normalizeForgeHost("GitLab.COM.")).toBe("gitlab.com");
    expect(normalizeForgeHost("192.168.0.1")).toBeUndefined();
  });

  it("a host two forges claim stays unconnected", () => {
    const rules = [githubForgeRule(new Set(["code.example.com"])), gitlab(["code.example.com"])];
    expect(parseForgeRemote("https://code.example.com/acme/app.git", rules)).toEqual({
      status: "unconnected",
    });
    expect(parseForgeRemote("https://code.example.com/acme/app.git", [])).toEqual({
      status: "unconnected",
    });
  });

  it("parseGithubRemote keeps its answers on the shared rule", () => {
    expect(
      parseGithubRemote(
        "https://ghe.example.com:8443/acme/app.git",
        new Set(["ghe.example.com:8443"]),
      ),
    ).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com:8443", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("https://github.com./acme/app.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("git@github.com:acme/platform/app.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("git@github.com:acme/.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "acme", name: ".git" },
    });
    expect(
      parseGithubRemote("git@ghe.example.com:acme/.git", new Set(["ghe.example.com"])),
    ).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com", owner: "acme", name: ".git" },
    });
  });
});
