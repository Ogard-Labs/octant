import { describe, expect, it } from "vitest";
import { githubForgeRule } from "./githubRemoteIdentity";
import { resolveForgeRepository } from "./forgeRemoteIdentity";
import {
  gitlabForgeRule,
  gitlabRemoteLocation,
  isRecognisedGitlabHost,
  parseGitlabRemote,
} from "./gitlabRemoteIdentity";

describe("GitLab remote identity", () => {
  it("recognises gitlab.com and hosts with a gitlab label by name", () => {
    for (const host of [
      "gitlab.com",
      "gitlab.example.org",
      "code.gitlab.corp.io",
      "gitlab.io:8443",
    ]) {
      expect(isRecognisedGitlabHost(host), host).toBe(true);
    }
  });

  it("a look-alike of gitlab.com is never offered a sign-in line", () => {
    for (const host of [
      "gitlab.com.evil.com",
      "gitlab.com-work",
      "notgitlab.com",
      "gitlab-mirror.example.org",
      "git.example.org",
      "gitlab",
    ]) {
      expect(isRecognisedGitlabHost(host), host).toBe(false);
      expect(parseGitlabRemote(`https://${host}/acme/tools`, new Set()).status, host).toBe(
        "unconnected",
      );
    }
  });

  it("claims no host GitHub recognises, so one host never has two forges", () => {
    for (const host of [
      "github.com",
      "github.gitlab.example",
      "gitlab.github.example",
      "acme.ghe.com",
    ]) {
      expect(isRecognisedGitlabHost(host), host).toBe(false);
    }
    const rules = [githubForgeRule(), gitlabForgeRule(new Set())];
    expect(resolveForgeRepository("github.gitlab.example", "acme/tools", rules)).toMatchObject({
      status: "resolved",
      repository: { forge: "github" },
    });
  });

  it("an altssh.gitlab.com remote resolves to gitlab.com", () => {
    expect(gitlabRemoteLocation("ssh://git@altssh.gitlab.com:443/acme/platform/tools.git")).toEqual(
      {
        host: "gitlab.com",
        path: "acme/platform/tools",
      },
    );
    expect(
      parseGitlabRemote("ssh://git@altssh.gitlab.com:443/acme/platform/tools.git", new Set()),
    ).toEqual({
      status: "resolved",
      repository: { forge: "gitlab", host: "gitlab.com", path: "acme/platform/tools" },
    });
  });

  it("connects another host only where glab holds a login on it", () => {
    const remote = "git@code.example.org:acme/platform/tools.git";
    expect(parseGitlabRemote(remote, new Set()).status).toBe("unconnected");
    expect(parseGitlabRemote(remote, new Set(["code.example.org"]))).toEqual({
      status: "resolved",
      repository: { forge: "gitlab", host: "code.example.org", path: "acme/platform/tools" },
    });
  });
});
