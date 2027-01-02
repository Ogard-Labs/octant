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
const CLAUDE = "80000000-0000-4000-8000-000000000040";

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

/** Who answers, in a Chat that has no fallback and a host that has no search service. */
const answers = (input: Partial<Parameters<typeof folderlessStandIn>[0]>) =>
  folderlessStandIn({
    snapshot: registry(),
    thread: thread(),
    providerFallback: undefined,
    webSearchReady: false,
    ...input,
  });

const codexAnswers = { providerInstanceId: CODEX, modelId: "gpt-5.5" };

describe("who answers a conversation whose own account runs no thread", () => {
  it("is Chat's fallback on an account that runs threads", () => {
    expect(answers({ providerFallback: fallback(CODEX, "gpt-5.5") })).toEqual(codexAnswers);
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
      "the fallback's account waits for it too and was never checked",
      registry({
        instances: [account(GATEWAY, "openai-compatible"), account(GEMINI, "ollama")],
        observedStates: [],
        threadsOffInstanceIds: [GATEWAY, GEMINI] as never,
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
    ["the fallback's model is gone", registry(), fallback(CODEX, "gpt-4")],
  ])("is nobody when %s", (_why, snapshot, providerFallback) => {
    expect(answers({ snapshot, providerFallback })).toBeUndefined();
  });

  it.each([
    ["was never checked", []],
    ["is being checked", [seen(CODEX, [], { readiness: "checking" })]],
  ])("counts on an account that %s, for the host checks it as the message goes", (_when, codex) => {
    const snapshot = registry({
      observedStates: [seen(GATEWAY, ["kimi-k3"], { threadsOff: "octant-harness-off" }), ...codex],
    });
    const candidates = [candidate(GATEWAY, "kimi-k3"), candidate(CODEX, "gpt-5.5")];
    expect(answers({ snapshot, providerFallback: fallback(CODEX, "gpt-5.5") })).toEqual(
      codexAnswers,
    );
    expect(answers({ snapshot, thread: thread(pool(candidates)) })).toEqual(codexAnswers);
  });

  it("is the fallback only where that model can do the thread's search", () => {
    const searches = (
      codex: Partial<ProviderObservedState>,
      researchRouting: "automatic" | "searxng" | "provider-native",
      webSearchReady = false,
    ) =>
      answers({
        snapshot: registry({ observedStates: [seen(CODEX, ["gpt-5.5"], codex)] }),
        thread: { ...thread(), researchEnabled: true, researchRouting },
        providerFallback: fallback(CODEX, "gpt-5.5"),
        webSearchReady,
      }) !== undefined;
    const able = (...capabilities: ReadonlyArray<string>) =>
      ({
        capabilities: Object.fromEntries(
          ["streaming", ...capabilities].map((name) => [name, "supported"]),
        ),
      }) as never;
    expect(searches(able("nativeWebResearch"), "automatic")).toBe(true);
    expect(searches(able(), "automatic")).toBe(false);
    expect(searches(able("nativeWebResearch"), "searxng")).toBe(false);

    // The host's own search needs a model that takes tools.
    expect(searches(able("appManagedTools"), "automatic", true)).toBe(true);
    expect(searches(able(), "automatic", true)).toBe(false);
    expect(searches({ verifiedToolModelIds: ["gpt-5.5"] as never }, "automatic", true)).toBe(true);
  });

  it("is the pool's model in a thread that has one, whatever Chat's fallback is", () => {
    const gateway = candidate(GATEWAY, "kimi-k3");
    const codex = candidate(CODEX, "gpt-5.5");
    const standIn = (multiModelPool: MultiModelPool) =>
      answers({ thread: thread(multiModelPool), providerFallback: fallback(CODEX, "gpt-5.5") });
    expect(standIn(pool([gateway, codex]))).toEqual(codexAnswers);
    expect(standIn(pool([codex, gateway], { fallbackAllowed: false }))).toEqual(codexAnswers);

    // The host waits for these, and never turns to the fallback.
    expect(standIn(pool([gateway, codex], { mixedVendorEnabled: false }))).toBeUndefined();
    expect(standIn(pool([gateway, codex], { fallbackAllowed: false }))).toBeUndefined();
    expect(standIn(pool([gateway, candidate(CODEX, "gpt-4")]))).toBeUndefined();
  });

  it("is the fallback where the pool's model can't do the thread's search, if the fallback can", () => {
    const standIn = (claudeSearches: boolean) =>
      answers({
        snapshot: registry({
          instances: [
            account(GATEWAY, "openai-compatible"),
            account(CODEX, "codex"),
            account(CLAUDE, "claude"),
          ],
          observedStates: [
            seen(GATEWAY, ["kimi-k3"], { threadsOff: "octant-harness-off" }),
            seen(CODEX, ["gpt-5.5"]),
            seen(CLAUDE, ["opus"], {
              capabilities: {
                streaming: "supported",
                nativeWebResearch: claudeSearches ? "supported" : "unsupported",
              } as never,
            }),
          ],
        }),
        thread: {
          ...thread(pool([candidate(GATEWAY, "kimi-k3"), candidate(CODEX, "gpt-5.5")])),
          researchEnabled: true,
          researchRouting: "automatic",
        },
        providerFallback: fallback(CLAUDE, "opus"),
      });
    expect(standIn(true)).toEqual({ providerInstanceId: CLAUDE, modelId: "opus" });
    // Nobody can, so the host refuses the pool's model with that reason.
    expect(standIn(false)).toEqual(codexAnswers);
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
      return answers({
        snapshot,
        thread: {
          ...thread(pool(candidates, { higherCostFallbackAllowed: false })),
          modelId: own as never,
        },
      })?.modelId;
    };
    expect(standIn("gpt-5.5", "gpt-5.4")).toBe("gpt-5.4");
    expect(standIn("gpt-5.4", "gpt-5.5")).toBeUndefined();
    expect(standIn("kimi-k3", "gpt-5.4")).toBeUndefined();
  });
});
