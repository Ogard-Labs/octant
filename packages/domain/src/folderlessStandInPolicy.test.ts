import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import type { MultiModelPool } from "@octant/contracts/multi-model-pool";
import type {
  ProviderInstance,
  ProviderObservedState,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import { describe, expect, it } from "vitest";
import { folderlessStandIn } from "./folderlessStandInPolicy";

const GATEWAY = "80000000-0000-4000-8000-000000000010";
const CODEX = "80000000-0000-4000-8000-000000000020";
const GEMINI = "80000000-0000-4000-8000-000000000030";

const account = (id: string, driverKind: string, patch: object = {}): ProviderInstance =>
  ({ id, displayName: driverKind, driverKind, enabled: true, ...patch }) as never;

const seen = (
  instanceId: string,
  models: ReadonlyArray<string>,
  patch: Partial<ProviderObservedState> = {},
): ProviderObservedState =>
  ({
    instanceId,
    readiness: "ready",
    models: models.map((id) => ({ id, displayName: id })),
    capabilities: { streaming: "supported" },
    ...patch,
  }) as never;

/** Octant Harness is off: the gateway's threads wait, Codex's don't. */
const registry = (patch: Partial<ProviderRegistrySnapshot> = {}): ProviderRegistrySnapshot =>
  ({
    instances: [account(GATEWAY, "openai-compatible"), account(CODEX, "codex")],
    defaults: {},
    observedStates: [
      seen(GATEWAY, ["kimi-k3"], { threadsOff: "octant-harness-off" }),
      seen(CODEX, ["gpt-5.5"]),
    ],
    ...patch,
  }) as never;

const candidate = (providerInstanceId: string, modelId: string) => ({
  hostId: "local",
  providerInstanceId,
  modelId,
});

const pool = (
  candidates: ReadonlyArray<ReturnType<typeof candidate>>,
  rules: Partial<MultiModelPool> = {},
): MultiModelPool =>
  ({
    candidates,
    mixedVendorEnabled: true,
    fallbackAllowed: true,
    higherCostFallbackAllowed: true,
    ...rules,
  }) as never;

const thread = (multiModelPool?: MultiModelPool): ThreadWithoutFolder =>
  ({
    providerInstanceId: GATEWAY,
    modelId: "kimi-k3",
    ...(multiModelPool === undefined ? {} : { multiModelPool }),
  }) as never;

const fallback = (providerInstanceId: string, modelId: string): FolderlessProviderFallback =>
  ({ providerInstanceId, modelId }) as never;

describe("who answers a conversation whose own account runs no thread", () => {
  it("is Chat's fallback on an account that runs threads", () => {
    expect(
      folderlessStandIn({
        snapshot: registry(),
        thread: thread(),
        providerFallback: fallback(CODEX, "gpt-5.5"),
      }),
    ).toEqual({ providerInstanceId: CODEX, modelId: "gpt-5.5" });
  });

  it.each([
    ["no fallback is chosen", registry(), undefined],
    ["nothing is known of the accounts", undefined, fallback(CODEX, "gpt-5.5")],
    ["the fallback is on the same account", registry(), fallback(GATEWAY, "kimi-k3-fast")],
    [
      "the fallback's account waits for Octant Harness too",
      registry({
        instances: [account(GATEWAY, "openai-compatible"), account(GEMINI, "ollama")],
        observedStates: [seen(GEMINI, ["qwen"], { threadsOff: "octant-harness-off" })],
      }),
      fallback(GEMINI, "qwen"),
    ],
    [
      "the fallback's account is turned off",
      registry({ instances: [account(CODEX, "codex", { enabled: false })] }),
      fallback(CODEX, "gpt-5.5"),
    ],
    [
      "the fallback's account is signed out",
      registry({ observedStates: [seen(CODEX, ["gpt-5.5"], { readiness: "unauthenticated" })] }),
      fallback(CODEX, "gpt-5.5"),
    ],
    [
      "the fallback's account was never checked",
      registry({ observedStates: [] }),
      fallback(CODEX, "gpt-5.5"),
    ],
    ["the fallback's model is gone", registry(), fallback(CODEX, "gpt-4")],
  ])("is nobody when %s", (_why, snapshot, providerFallback) => {
    expect(folderlessStandIn({ snapshot, thread: thread(), providerFallback })).toBeUndefined();
  });

  it("is the pool's model in a thread that has one, whatever Chat's fallback is", () => {
    const gateway = candidate(GATEWAY, "kimi-k3");
    const codex = candidate(CODEX, "gpt-5.5");
    const standIn = (multiModelPool: MultiModelPool) =>
      folderlessStandIn({
        snapshot: registry(),
        thread: thread(multiModelPool),
        providerFallback: fallback(CODEX, "gpt-5.5"),
      });
    const answers = { providerInstanceId: CODEX, modelId: "gpt-5.5" };
    expect(standIn(pool([gateway, codex]))).toEqual(answers);
    expect(standIn(pool([codex, gateway], { fallbackAllowed: false }))).toEqual(answers);

    // The host waits for these, and never turns to the fallback.
    expect(standIn(pool([gateway, codex], { mixedVendorEnabled: false }))).toBeUndefined();
    expect(standIn(pool([gateway, codex], { fallbackAllowed: false }))).toBeUndefined();
    expect(standIn(pool([gateway, candidate(CODEX, "gpt-4")]))).toBeUndefined();
  });

  it("lets a pool that may not cost more move only to a model known to cost no more", () => {
    const standIn = (own: string, other: string) => {
      const candidates = [candidate(GATEWAY, own), candidate(CODEX, other)];
      const snapshot = registry({
        observedStates: [
          // The host asks no account that waits, so what this one says it
          // serves counts for nothing.
          seen(GATEWAY, [], {
            threadsOff: "octant-harness-off",
            models: [{ id: own, displayName: own, servedModelId: "gpt-5.2-pro" }] as never,
          }),
          seen(CODEX, [other]),
        ],
      });
      return folderlessStandIn({
        snapshot,
        thread: {
          ...thread(pool(candidates, { higherCostFallbackAllowed: false })),
          modelId: own as never,
        },
        providerFallback: undefined,
      })?.modelId;
    };
    expect(standIn("gpt-5.5", "gpt-5.4")).toBe("gpt-5.4");
    expect(standIn("gpt-5.4", "gpt-5.5")).toBeUndefined();
    expect(standIn("kimi-k3", "gpt-5.4")).toBeUndefined();
  });
});
