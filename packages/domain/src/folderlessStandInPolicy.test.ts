import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import type {
  ProviderInstance,
  ProviderObservedState,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import { describe, expect, it } from "vitest";
import { folderlessHarnessStanding } from "./folderlessStandInPolicy";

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

const thread = {
  providerInstanceId: GATEWAY,
  modelId: "kimi-k3",
} as unknown as ThreadWithoutFolder;

const fallback = (providerInstanceId: string, modelId: string): FolderlessProviderFallback =>
  ({ providerInstanceId, modelId }) as never;

type Input = Partial<Parameters<typeof folderlessHarnessStanding>[0]>;

/**
 * Where the message goes, in a thread whose account waits, a Chat that has no
 * fallback and a host that has no search service.
 */
const standing = (input: Input) =>
  folderlessHarnessStanding({
    snapshot: registry(),
    thread,
    providerFallback: undefined,
    webSearchReady: false,
    accountWaits: true,
    ...input,
  });

/** Who answers there, if anyone does. */
const answers = (input: Input) => {
  const at = standing(input);
  return at.kind === "answered" ? at.standIn : undefined;
};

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
    expect(answers({ snapshot, providerFallback: fallback(CODEX, "gpt-5.5") })).toEqual(
      codexAnswers,
    );
  });

  it("is the fallback only where that model can do the thread's search", () => {
    const searches = (
      codex: Partial<ProviderObservedState>,
      researchRouting: "automatic" | "searxng" | "provider-native",
      webSearchReady = false,
    ) =>
      answers({
        snapshot: registry({ observedStates: [seen(CODEX, ["gpt-5.5"], codex)] }),
        thread: { ...thread, researchEnabled: true, researchRouting },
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
});

describe("a conversation nobody answers for", () => {
  it("is held while its own account waits, and unaffected where that account runs threads", () => {
    expect(standing({})).toEqual({ kind: "held" });
    expect(
      standing({
        thread: { ...thread, providerInstanceId: CODEX as never },
        accountWaits: false,
      }),
    ).toEqual({ kind: "unaffected" });
  });
});
