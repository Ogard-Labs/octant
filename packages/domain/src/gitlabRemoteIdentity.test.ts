import { describe, expect, it } from "vitest";
import { gitlabRemoteLocation, isRecognisedGitlabHost } from "./gitlabRemoteIdentity";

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
  });

  it("an altssh.gitlab.com remote resolves to gitlab.com", () => {
    expect(gitlabRemoteLocation("ssh://git@altssh.gitlab.com:443/acme/platform/tools.git")).toEqual(
      {
        host: "gitlab.com",
        path: "acme/platform/tools",
      },
    );
  });
});
