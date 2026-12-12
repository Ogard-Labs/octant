import { describe, expect, it, vi } from "vitest";
import { GithubCapabilityService } from "./githubCapabilityService";

describe("GithubCapabilityService", () => {
  it("preserves unauthorized rather than rewriting it as an unavailable host", async () => {
    const service = new GithubCapabilityService({
      observe: async () => ({ kind: "unauthorized" }),
      execute: async () => undefined,
    } as any);
    await expect(service.snapshot(new AbortController().signal)).resolves.toMatchObject({
      state: "unauthorized",
    });
  });

  it("returns a bounded device-flow interaction to the requesting client", async () => {
    const service = new GithubCapabilityService({
      observe: async () => ({ kind: "unauthorized" }),
      execute: async () => ({ kind: "device-flow", userCode: "ABCD-EFGH" }),
    } as any);

    await expect(
      service.execute(
        { kind: "setup", confirmation: "confirm-github-setup" },
        new AbortController().signal,
      ),
    ).resolves.toEqual({
      state: "unauthorized",
      capabilities: [],
      interaction: {
        kind: "device-flow",
        verificationUri: "https://github.com/login/device",
        userCode: "ABCD-EFGH",
      },
    });
  });

  it("probes again after a caller cancels while the probes are running", async () => {
    const abandoned = new AbortController();
    // A cancelled probe command reads as an operation GitHub refused.
    const probeOperations = vi.fn(async (signal: AbortSignal) => {
      const granted = signal !== abandoned.signal;
      if (!granted) abandoned.abort();
      return {
        "repository-catalogue": granted,
        "issues-read": granted,
        "pull-requests-read": granted,
        "projects-read": granted,
      };
    });
    const service = new GithubCapabilityService(
      {
        observe: async () => ({
          kind: "observed",
          accounts: [
            { login: "octocat", source: "keyring", scopes: ["repo"], gitProtocol: "https" },
          ],
        }),
      } as never,
      { probes: { probeOperations } },
    );

    await service.snapshot(abandoned.signal);

    await expect(service.snapshot(new AbortController().signal)).resolves.toMatchObject({
      capabilities: expect.arrayContaining([{ kind: "pull-requests-read", available: true }]),
    });
    expect(probeOperations).toHaveBeenCalledTimes(2);
  });

  it("advertises only live-probed operations for an observed secure account", async () => {
    const probeOperations = vi.fn(async () => ({
      "repository-catalogue": true,
      "issues-read": true,
      "pull-requests-read": true,
      "projects-read": false,
    }));
    const service = new GithubCapabilityService(
      {
        observe: async () => ({
          kind: "observed",
          accounts: [
            { login: "octocat", source: "keyring", scopes: ["repo"], gitProtocol: "https" },
          ],
        }),
      } as any,
      { probes: { probeOperations } },
    );

    await expect(service.snapshot(new AbortController().signal)).resolves.toMatchObject({
      state: "scope-limited",
      capabilities: [
        { kind: "repository-catalogue", available: true },
        { kind: "issues-read", available: true },
        { kind: "pull-requests-read", available: true },
        { kind: "projects-read", available: false },
      ],
    });
    expect(probeOperations).toHaveBeenCalledOnce();
  });

  it("keeps ordinary account and device-flow responses within the remote budget", async () => {
    const service = new GithubCapabilityService({
      observe: async () => ({
        kind: "observed",
        accounts: [
          {
            login: "octocat",
            source: "keyring",
            scopes: ["repo", "read:org"],
            gitProtocol: "https",
          },
        ],
      }),
      execute: async () => ({ kind: "device-flow", userCode: "ABCD-EFGH" }),
    } as never);
    const signal = new AbortController().signal;
    const snapshot = await service.snapshot(signal);
    const command = await service.execute(
      { kind: "setup", confirmation: "confirm-github-setup" },
      signal,
    );
    for (const response of [snapshot, command]) {
      expect(new TextEncoder().encode(JSON.stringify(response)).byteLength).toBeLessThanOrEqual(
        4_096,
      );
    }
  });

  it("caches probe results briefly and re-probes after an authentication command", async () => {
    let clock = 0;
    const probeOperations = vi.fn(async () => ({
      "repository-catalogue": true,
      "issues-read": true,
      "pull-requests-read": true,
      "projects-read": true,
    }));
    const service = new GithubCapabilityService(
      {
        observe: async () => ({
          kind: "observed",
          accounts: [
            { login: "octocat", source: "keyring", scopes: ["repo"], gitProtocol: "https" },
          ],
        }),
        execute: async () => ({ kind: "completed" }),
      } as any,
      { probes: { probeOperations }, now: () => clock },
    );
    const signal = new AbortController().signal;

    await expect(service.snapshot(signal)).resolves.toMatchObject({ state: "ready" });
    clock += 1_000;
    await service.snapshot(signal);
    expect(probeOperations).toHaveBeenCalledTimes(1);

    await service.execute(
      { kind: "refresh", confirmation: "confirm-github-refresh", scopes: ["read:project"] },
      signal,
    );
    expect(probeOperations).toHaveBeenCalledTimes(2);
  });

  it("never probes operations without an observed account", async () => {
    const probeOperations = vi.fn(async () => ({}));
    const service = new GithubCapabilityService(
      { observe: async () => ({ kind: "unauthorized" }) } as any,
      { probes: { probeOperations } },
    );

    await expect(service.snapshot(new AbortController().signal)).resolves.toMatchObject({
      state: "unauthorized",
    });
    expect(probeOperations).not.toHaveBeenCalled();
  });

  it("notifies listeners after an authentication command changes GitHub authority", async () => {
    const onAuthenticationChanged = vi.fn();
    const service = new GithubCapabilityService(
      {
        observe: async () => ({ kind: "unauthorized" }),
        execute: async () => ({ kind: "completed" }),
      } as never,
      { onAuthenticationChanged },
    );

    await service.execute(
      { kind: "logout", confirmation: "confirm-github-local-logout" },
      new AbortController().signal,
    );

    expect(onAuthenticationChanged).toHaveBeenCalledWith(
      expect.objectContaining({ state: "unauthorized", capabilities: [] }),
    );
  });

  it("fails closed when the normalized port observation violates the renderer contract", async () => {
    const service = new GithubCapabilityService({
      observe: async () => ({
        kind: "observed",
        accounts: [
          {
            login: "x".repeat(129),
            source: "keyring",
            scopes: [],
            gitProtocol: "https",
          },
        ],
      }),
    } as any);

    await expect(service.snapshot(new AbortController().signal)).resolves.toMatchObject({
      state: "unavailable",
      capabilities: [],
    });
  });

  it("lists all signed-in gh profiles and resolves only ready HTTPS profiles", async () => {
    const service = new GithubCapabilityService({
      observe: async () => ({ kind: "unauthorized" }),
      observeProfiles: async () => ({
        kind: "observed",
        profiles: [
          {
            host: "ghe.acme.internal",
            login: "corp",
            active: true,
            kind: "healthy",
            source: "keyring",
            scopes: ["repo"],
            gitProtocol: "https",
          },
          {
            host: "github.com",
            login: "ssh-only",
            active: false,
            kind: "healthy",
            source: "keyring",
            scopes: ["repo"],
            gitProtocol: "ssh",
          },
          {
            host: "github.com",
            login: "personal",
            active: true,
            kind: "healthy",
            source: "keyring",
            scopes: ["repo"],
            gitProtocol: "https",
          },
        ],
      }),
    } as any);
    const signal = new AbortController().signal;

    const listed = await service.profiles(signal);
    expect(listed.status).toBe("ready");
    expect(listed.profiles.map((p) => `${p.host}:${p.login}:${p.state}`)).toEqual([
      "github.com:personal:ready",
      "github.com:ssh-only:non-https",
      "ghe.acme.internal:corp:ready",
    ]);

    await expect(
      service.resolveReadyProfile({ host: "ghe.acme.internal", login: "corp" }, signal),
    ).resolves.toEqual({
      status: "ready",
      target: { host: "ghe.acme.internal", login: "corp", active: true },
    });
    await expect(
      service.resolveReadyProfile({ host: "github.com", login: "ssh-only" }, signal),
    ).resolves.toEqual({ status: "refused", reason: "non-https-git-protocol" });
    await expect(
      service.resolveReadyProfile({ host: "github.com", login: "missing" }, signal),
    ).resolves.toEqual({ status: "refused", reason: "unauthorized" });
  });

  it("finds each host's stored login while a token is exported beside them", async () => {
    const stored = (host: string, login: string) => ({
      host,
      login,
      active: true,
      kind: "healthy",
      source: "keyring",
      scopes: ["repo"],
      gitProtocol: "https",
    });
    const service = new GithubCapabilityService({
      observe: async () => ({ kind: "external-token" }),
      execute: async () => undefined,
      observeProfiles: async () => ({
        kind: "observed",
        externalToken: true,
        profiles: [
          stored("github.com", "personal"),
          stored("ghe.acme.internal", "corp"),
          { ...stored("plain.github.example", "plain"), source: "/home/me/.config/gh/hosts.yml" },
        ],
      }),
    } as never);
    const signal = new AbortController().signal;

    await expect(service.activeProfileOn("github.com", signal)).resolves.toEqual({
      host: "github.com",
      login: "personal",
      active: true,
    });
    await expect(service.activeProfileOn("ghe.acme.internal", signal)).resolves.toEqual({
      host: "ghe.acme.internal",
      login: "corp",
      active: true,
    });
    // A login in plain-text storage reads as gh would, but never where only a
    // ready one may stand in, as github.com's does beside an exported token.
    await expect(service.activeProfileOn("plain.github.example", signal)).resolves.toMatchObject({
      login: "plain",
    });
    await expect(
      service.activeProfileOn("plain.github.example", signal, { readyOnly: true }),
    ).resolves.toBeUndefined();
    await expect(
      service.activeProfileOn("github.com", signal, { readyOnly: true }),
    ).resolves.toMatchObject({ login: "personal" });
  });
});
