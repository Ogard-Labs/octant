import { describe, expect, it } from "vitest";
import {
  decodeGithubAuthenticationSnapshot,
  decodeGithubAuthenticationCommand,
  decodeGithubProfileList,
  decodeGithubProfileRef,
} from "./githubOnboarding";

describe("GitHub onboarding contracts", () => {
  it("accepts a bounded ready account snapshot without credential material", () => {
    expect(
      decodeGithubAuthenticationSnapshot({
        state: "ready",
        account: { login: "octant", gitProtocol: "https", scopes: ["read:org", "repo"] },
        capabilities: [{ kind: "repository-catalogue", available: true }],
      }),
    ).toMatchObject({ state: "ready", account: { login: "octant" } });
  });

  it("accepts only the pinned device-flow URL and a bounded code", () => {
    expect(
      decodeGithubAuthenticationSnapshot({
        state: "unauthorized",
        capabilities: [],
        interaction: {
          kind: "device-flow",
          verificationUri: "https://github.com/login/device",
          userCode: "ABCD-EFGH",
        },
      }),
    ).toMatchObject({ interaction: { userCode: "ABCD-EFGH" } });
    expect(() =>
      decodeGithubAuthenticationSnapshot({
        state: "unauthorized",
        capabilities: [],
        interaction: {
          kind: "device-flow",
          verificationUri: "https://attacker.example/device",
          userCode: "ABCD-EFGH",
        },
      }),
    ).toThrow();
  });

  it("rejects token-like and unknown data at the renderer boundary", () => {
    expect(() =>
      decodeGithubAuthenticationSnapshot({
        state: "ready",
        account: { login: "ghp_abcdefghijklmnopqrstuvwxyz", gitProtocol: "https", scopes: [] },
        capabilities: [],
      }),
    ).toThrow();
    expect(() =>
      decodeGithubAuthenticationCommand({ kind: "refresh", scopes: ["repo"], extra: true }),
    ).toThrow();
  });

  it("validates connected gh profile lists and rejects malformed hosts or logins", () => {
    expect(
      decodeGithubProfileList({
        status: "ready",
        profiles: [
          {
            host: "github.com",
            login: "alice",
            active: true,
            gitProtocol: "https",
            scopes: ["repo"],
            state: "ready",
          },
          {
            host: "ghe.acme.internal",
            login: "alice_corp",
            active: false,
            gitProtocol: "ssh",
            scopes: ["repo"],
            state: "non-https",
            remediation: "Configure gh on ghe.acme.internal for HTTPS to clone with Octant.",
          },
        ],
      }),
    ).toMatchObject({
      status: "ready",
      profiles: [{ host: "github.com" }, { login: "alice_corp" }],
    });
    expect(decodeGithubProfileRef({ host: "ghe.acme.internal:8443", login: "alice" })).toEqual({
      host: "ghe.acme.internal:8443",
      login: "alice",
    });
    for (const host of [
      "localhost",
      "127.0.0.1",
      "GITHUB.COM",
      "https://github.com",
      "a/b.com",
      "ghe.acme.internal:0",
      "ghe.acme.internal:8443:1",
    ]) {
      expect(() => decodeGithubProfileRef({ host, login: "alice" })).toThrow();
    }
    for (const login of ["-alice", "alice/bob", "alice:bob", "alice bob", ""]) {
      expect(() => decodeGithubProfileRef({ host: "github.com", login })).toThrow();
    }
  });
});
