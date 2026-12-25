import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  CodeCheckoutFetchCadence,
  type CheckoutFetchFolder,
  type CheckoutFetchTarget,
  type CodeCheckoutFetchCadenceOptions,
} from "./codeCheckoutFetchCadence";
import type { RemoteFetchResult } from "./gitMutationPort";

const projectA = decodeProjectId("11111111-1111-4111-8111-111111111111");
const projectB = decodeProjectId("22222222-2222-4222-8222-222222222222");
const projectC = decodeProjectId("33333333-3333-4333-8333-333333333333");

function target(
  projectId: typeof projectA,
  overrides: Partial<Pick<CheckoutFetchTarget, "autoPull" | "git" | "checkoutId">> = {},
) {
  return {
    projectId,
    checkoutRoot: `/repos/${String(projectId)}`,
    remote: "origin",
    prepare: () => ({
      checkoutId: `checkout-${String(projectId)}`,
      git: "host" as const,
      autoPull: false,
      ...overrides,
    }),
  };
}

const behindFolder: CheckoutFetchFolder = {
  branch: "main",
  upstreamRemote: "origin",
  defaultBranch: "main",
  clean: true,
  commitsAhead: 0,
  commitsBehind: 2,
  stateToken: "token",
  headOid: "a".repeat(40),
};

function cadence(overrides: Partial<CodeCheckoutFetchCadenceOptions> & { now?: { ms: number } }) {
  const now = overrides.now ?? { ms: 1_000_000 };
  const fetch = vi.fn(async (): Promise<RemoteFetchResult> => ({ status: "fetched" }));
  const readFolder = vi.fn(async () => behindFolder);
  const pull = vi.fn(async () => ({ status: "applied" as const }));
  const log = vi.fn();
  const instance = new CodeCheckoutFetchCadence({
    targets: () => [target(projectA)],
    intervalSeconds: () => undefined,
    fetch,
    readFolder,
    pull,
    log,
    clock: () => now.ms,
    ...overrides,
  });
  return { instance, fetch, readFolder, pull, log, now };
}

describe("CodeCheckoutFetchCadence", () => {
  it("fetches every 30 seconds by default and never when the person turned it off", async () => {
    const { instance, fetch, now } = cadence({});
    await instance.pass();
    await instance.settled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutRoot: `/repos/${String(projectA)}`, timeoutMs: 300_000 }),
      expect.any(AbortSignal),
    );

    now.ms += 29_000;
    await instance.pass();
    await instance.settled();
    expect(fetch).toHaveBeenCalledTimes(1);

    now.ms += 1_000;
    await instance.pass();
    await instance.settled();
    expect(fetch).toHaveBeenCalledTimes(2);

    const off = cadence({ intervalSeconds: () => 0 });
    await off.instance.pass();
    await off.instance.settled();
    expect(off.fetch).not.toHaveBeenCalled();
    expect(off.instance.stopReason(projectA)).toBe("off");
  });

  it("resolves current access only for due remotes with a free slot", async () => {
    const prepare = vi.fn(target(projectA).prepare);
    const { instance, fetch, now } = cadence({
      targets: () => [target(projectB), target(projectC), { ...target(projectA), prepare }],
    });
    await instance.pass();
    await instance.settled();
    expect(prepare).not.toHaveBeenCalled();
    await instance.pass();
    await instance.settled();
    expect(prepare).toHaveBeenCalledOnce();
    now.ms += 5_000;
    await instance.pass();
    expect(prepare).toHaveBeenCalledOnce();
    prepare.mockReturnValue({ checkoutId: "current", git: "confined", autoPull: false });
    now.ms += 25_000;
    await instance.pass();
    await instance.settled();
    await instance.pass();
    await instance.settled();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: projectA, git: "confined", checkoutId: "current" }),
      expect.any(AbortSignal),
    );
  });

  it("never fetches a remote whose access check failed", async () => {
    const { instance, fetch } = cadence({
      targets: () => [
        {
          ...target(projectA),
          prepare: () => {
            throw new Error("No access decision");
          },
        },
        target(projectB),
      ],
    });
    await instance.pass();
    await instance.settled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: projectB }),
      expect.any(AbortSignal),
    );
  });

  it("runs at most two fetches at once across the host", async () => {
    const release: Array<() => void> = [];
    const fetch = vi.fn(
      () =>
        new Promise<RemoteFetchResult>((resolve) => {
          release.push(() => resolve({ status: "fetched" }));
        }),
    );
    const { instance } = cadence({
      targets: () => [target(projectA), target(projectB), target(projectC)],
      fetch,
    });
    await instance.pass();
    expect(fetch).toHaveBeenCalledTimes(2);
    await instance.pass();
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const done of release.splice(0)) done();
    await instance.settled();
    await instance.pass();
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const done of release.splice(0)) done();
    await instance.settled();
  });

  it("backs off a repository whose credentials the remote refused and says why", async () => {
    const fetch = vi.fn(
      async (): Promise<RemoteFetchResult> => ({
        status: "failed",
        reason: "auth-failed",
      }),
    );
    const { instance, now } = cadence({ fetch, intervalSeconds: () => 5 });
    await instance.pass();
    await instance.settled();
    expect(instance.stopReason(projectA)).toBe("auth-failed");
    expect(instance.stopReason(projectB)).toBeUndefined();

    // The five-second interval alone would allow another fetch; the
    // backoff, which starts at 30 seconds, holds it.
    now.ms += 10_000;
    await instance.pass();
    await instance.settled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("pulls a Project's own folder after a fetch only when auto-pull is on and the rule allows it", async () => {
    const off = cadence({});
    await off.instance.pass();
    await off.instance.settled();
    expect(off.readFolder).not.toHaveBeenCalled();
    expect(off.pull).not.toHaveBeenCalled();

    const on = cadence({ targets: () => [target(projectA, { autoPull: true })] });
    await on.instance.pass();
    await on.instance.settled();
    expect(on.pull).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutRoot: `/repos/${String(projectA)}` }),
      behindFolder,
      expect.any(AbortSignal),
    );

    for (const folder of [
      { ...behindFolder, branch: "feature" },
      { ...behindFolder, clean: false },
      { ...behindFolder, commitsAhead: 1 },
      { ...behindFolder, commitsBehind: 0 },
      { ...behindFolder, defaultBranch: undefined },
      // A fetch of a fork's other remote never moves a branch that tracks origin.
      { ...behindFolder, upstreamRemote: "upstream" },
      { ...behindFolder, upstreamRemote: undefined },
    ]) {
      const left = cadence({
        targets: () => [target(projectA, { autoPull: true })],
        readFolder: vi.fn(async () => folder),
      });
      await left.instance.pass();
      await left.instance.settled();
      expect(left.pull).not.toHaveBeenCalled();
    }
  });

  it("fetches the most overdue repository first, so slow ones cannot starve the rest", async () => {
    const release = new Map<string, () => void>();
    const fetch = vi.fn(
      (input: CheckoutFetchTarget) =>
        new Promise<RemoteFetchResult>((resolve) => {
          release.set(String(input.projectId), () => resolve({ status: "fetched" }));
        }),
    );
    const now = { ms: 1_000_000 };
    const { instance } = cadence({
      targets: () => [target(projectA), target(projectB), target(projectC)],
      fetch,
      now,
    });
    await instance.pass();
    expect(fetch.mock.calls.map(([input]) => input.projectId)).toEqual([projectA, projectB]);
    // A and B finish long after their interval; C has waited since the start.
    now.ms += 60_000;
    release.get(String(projectA))?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await instance.pass();
    expect(fetch.mock.calls.at(-1)?.[0].projectId).toBe(projectC);
    for (const done of release.values()) done();
    await instance.settled();
  });

  it("reads no Project while both fetch slots are busy", async () => {
    const release: Array<() => void> = [];
    const targets = vi.fn(() => [target(projectA), target(projectB), target(projectC)]);
    const { instance } = cadence({
      targets,
      fetch: vi.fn(
        () =>
          new Promise<RemoteFetchResult>((resolve) => {
            release.push(() => resolve({ status: "fetched" }));
          }),
      ),
    });
    await instance.pass();
    await instance.pass();
    expect(targets).toHaveBeenCalledTimes(1);
    for (const done of release.splice(0)) done();
    await instance.settled();
  });

  it("leaves the folder for the next fetch while a turn runs in it", async () => {
    const { instance, log } = cadence({
      targets: () => [target(projectA, { autoPull: true })],
      pull: vi.fn(async () => ({ status: "turn-running" as const })),
    });
    await instance.pass();
    await instance.settled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("turn-running"));
  });

  it("logs a refused auto-pull on the host and leaves the folder as it was", async () => {
    const { instance, log } = cadence({
      targets: () => [target(projectA, { autoPull: true })],
      pull: vi.fn(async () => ({ status: "rejected" as const })),
    });
    await instance.pass();
    await instance.settled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("rejected"));
  });
});
