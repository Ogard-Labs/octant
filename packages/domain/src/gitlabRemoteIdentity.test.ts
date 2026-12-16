import { describe, expect, it } from "vitest";
import {
  gitlabInstanceRepositoryPath,
  gitlabRemoteLocation,
  isRecognisedGitlabHost,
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
        transport: "ssh",
      },
    );
  });

  it("an HTTPS remote and an SSH remote on a GitLab in a subfolder name the same project below the subfolder", () => {
    const paths = [
      "https://gitlab.example/gitlab/team/project.git",
      "git@gitlab.example:team/project.git",
      "ssh://git@gitlab.example/team/project.git",
    ].map((remote) => {
      const location = gitlabRemoteLocation(remote);
      return location === undefined ? undefined : gitlabInstanceRepositoryPath(location, "/gitlab");
    });
    expect(paths).toEqual(["team/project", "team/project", "team/project"]);
  });

  it("an SSH remote whose top-level group shares the subfolder's name keeps that group", () => {
    const location = gitlabRemoteLocation("git@gitlab.example:gitlab/tools.git");
    expect(location && gitlabInstanceRepositoryPath(location, "/gitlab")).toBe("gitlab/tools");
  });

  it("an HTTPS remote outside the instance's subfolder names no project", () => {
    for (const remote of [
      "https://gitlab.example/team/project.git",
      "https://gitlab.example/Gitlab/team/project.git",
      "https://gitlab.example/gitlab",
    ]) {
      const location = gitlabRemoteLocation(remote);
      expect(location && gitlabInstanceRepositoryPath(location, "/gitlab"), remote).toBeUndefined();
    }
  });

  it("a remote on a GitLab served from its root keeps its whole path", () => {
    const location = gitlabRemoteLocation("https://gitlab.example/gitlab/team/project.git");
    expect(location && gitlabInstanceRepositoryPath(location, "")).toBe("gitlab/team/project");
  });
});
