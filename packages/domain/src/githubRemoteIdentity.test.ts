import { describe, expect, it } from "vitest";
import { parseGithubRemote, remoteHostOf, remoteNamedHost } from "./githubRemoteIdentity";

describe("GitHub remote identity", () => {
  it("resolves HTTPS, SCP-style, and ssh:// github.com remotes to owner and repository", () => {
    expect(parseGithubRemote("https://github.com/octant/octant.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
    expect(parseGithubRemote("https://github.com/octant/octant")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
    expect(parseGithubRemote("git@github.com:octant/octant.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
    expect(parseGithubRemote("ssh://git@github.com/octant/octant.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
    expect(parseGithubRemote("ssh://github.com/octant/octant.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
  });

  it("fails closed on userinfo, credentials, and paths that name no repository", () => {
    expect(parseGithubRemote("https://user:secret@github.com/octant/octant.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("https://token@github.com/octant/octant.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("ssh://attacker:secret@github.com/octant/octant.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("https://github.com/octant/octant/extra")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("https://10.0.0.1/octant/octant.git", new Set(["10.0.0.1"]))).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("not-a-remote")).toEqual({ status: "unconnected" });
  });

  it("resolves a remote on an admitted Enterprise host", () => {
    const admitted = new Set(["ghe.example.com"]);
    expect(parseGithubRemote("https://GHE.example.com/acme/app.git", admitted)).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("git@ghe.example.com:acme/app.git", admitted)).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("ssh://git@ghe.example.com/acme/app.git", admitted)).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com", owner: "acme", name: "app" },
    });
  });

  it("resolves a remote on a *.ghe.com host or a host labelled github without a profile", () => {
    expect(parseGithubRemote("https://acme.ghe.com/acme/app.git")).toEqual({
      status: "resolved",
      identity: { host: "acme.ghe.com", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("git@github.acme.example:acme/app.git")).toEqual({
      status: "resolved",
      identity: { host: "github.acme.example", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("https://code.github.acme.example/acme/app")).toEqual({
      status: "resolved",
      identity: { host: "code.github.acme.example", owner: "acme", name: "app" },
    });
  });

  it("keeps an HTTPS remote's port and drops an ssh remote's port", () => {
    expect(parseGithubRemote("https://github.acme.example:8443/acme/app.git")).toEqual({
      status: "resolved",
      identity: { host: "github.acme.example:8443", owner: "acme", name: "app" },
    });
    expect(
      parseGithubRemote(
        "https://ghe.example.com:8443/acme/app.git",
        new Set(["ghe.example.com:8443"]),
      ),
    ).toEqual({
      status: "resolved",
      identity: { host: "ghe.example.com:8443", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("https://github.com:443/octant/octant.git")).toEqual({
      status: "resolved",
      identity: { host: "github.com", owner: "octant", name: "octant" },
    });
    expect(parseGithubRemote("ssh://git@github.acme.example:2222/acme/app.git")).toEqual({
      status: "resolved",
      identity: { host: "github.acme.example", owner: "acme", name: "app" },
    });
    expect(
      parseGithubRemote("https://ghe.example.com:8443/acme/app.git", new Set(["ghe.example.com"])),
    ).toEqual({ status: "unconnected" });
  });

  it("leaves any other host unconnected", () => {
    expect(parseGithubRemote("https://gitlab.com/octant/octant.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("git@gitlab.com:octant/octant.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("https://ghe.example.com/acme/app.git")).toEqual({
      status: "unconnected",
    });
    expect(
      parseGithubRemote("https://ghe.example.com/acme/app.git", new Set(["other.example.com"])),
    ).toEqual({ status: "unconnected" });
    expect(parseGithubRemote("https://githubusercontent.example/acme/app.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("https://ghe.com/acme/app.git")).toEqual({ status: "unconnected" });
  });
  it("offers no sign-in to a look-alike of github.com or an SSH alias, unless gh is signed in to it", () => {
    for (const remote of [
      "https://github.com.evil.com/acme/app.git",
      "git@github.com.evil.com:acme/app.git",
      "git@github.com-work:acme/app.git",
      "ssh://git@github.com-work/acme/app.git",
      "https://github.acme.example-alias/acme/app.git",
    ]) {
      expect(parseGithubRemote(remote)).toEqual({ status: "unconnected" });
    }
    expect(
      parseGithubRemote("git@github.com-work:acme/app.git", new Set(["github.com-work"])),
    ).toEqual({
      status: "resolved",
      identity: { host: "github.com-work", owner: "acme", name: "app" },
    });
    expect(parseGithubRemote("https://api.github.com/acme/app")).toEqual({
      status: "resolved",
      identity: { host: "api.github.com", owner: "acme", name: "app" },
    });
  });

  it("leaves a trailing-dot or internationalised look-alike host unconnected", () => {
    expect(parseGithubRemote("https://github.com./acme/app.git")).toEqual({
      status: "unconnected",
    });
    expect(parseGithubRemote("git@github.com.:acme/app.git")).toEqual({ status: "unconnected" });
    expect(parseGithubRemote("https://gíthub.com/acme/app.git")).toEqual({ status: "unconnected" });
    expect(parseGithubRemote("https://github.xn--p1ai/acme/app.git")).toEqual({
      status: "resolved",
      identity: { host: "github.xn--p1ai", owner: "acme", name: "app" },
    });
  });

  it("names the host of a remote that is not connected", () => {
    expect(remoteHostOf("https://ghe.example.com:8443/acme/app.git")).toBe("ghe.example.com:8443");
    expect(remoteHostOf("git@ghe.example.com:acme/app.git")).toBe("ghe.example.com");
    expect(remoteHostOf("https://token@ghe.example.com/acme/app.git")).toBeUndefined();
    expect(remoteHostOf("/srv/git/app.git")).toBeUndefined();
  });

  it("names the host of any remote that has one, so none of them reads as github.com", () => {
    expect(remoteNamedHost("https://token@ghe.example.com/acme/app.git")).toBe("ghe.example.com");
    expect(remoteNamedHost("http://ghe.example.com/acme/app.git")).toBe("ghe.example.com");
    expect(remoteNamedHost("git@gitserver:acme/app.git")).toBe("gitserver");
    expect(remoteNamedHost("deploy@10.0.0.5:acme/app.git")).toBe("10.0.0.5");
    expect(remoteNamedHost("https://ghe.example.com./acme/app.git")).toBe("ghe.example.com");
    expect(remoteNamedHost("git@github.com:acme/app.git")).toBe("github.com");
    expect(remoteNamedHost("/srv/git/app.git")).toBeUndefined();
    expect(remoteNamedHost("file:///srv/git/app.git")).toBeUndefined();
    expect(remoteNamedHost("C:\\repos\\app")).toBeUndefined();
    expect(remoteNamedHost("../app.git")).toBeUndefined();
  });
});
