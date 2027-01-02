import {
  decodeProviderInstanceId,
  decodeProviderModelId,
  type ProviderDriverKind,
} from "@octant/contracts";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  defaultOctantHarnessSettings,
} from "@octant/domain/octant-harness-policy";
import type { ProviderConnection, ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  accountRunsThreads,
  harnessOffRefusal,
  runsOnOctantHarness,
  withOctantHarnessSwitch,
  type OctantHarnessSwitchStore,
} from "./octantHarnessSwitch";

type StartInput = Parameters<ProviderConnection["start"]>[0];
type ResumeInput = Parameters<ProviderConnection["resume"]>[0];

const endpoint = { driverKind: "openai-compatible", enabled: true } as const;
const codex = { driverKind: "codex", enabled: true } as const;

function store(enabled: boolean): OctantHarnessSwitchStore {
  return {
    readShellSettings: () => ({
      settings: { octantHarness: defaultOctantHarnessSettings(enabled) },
    }),
  };
}

/** A driver whose connection only counts the sessions it was asked to open. */
function countingDriver() {
  const start = vi.fn((_input: StartInput) => Effect.succeed("started" as never));
  const resume = vi.fn((_input: ResumeInput) => Effect.succeed("resumed" as never));
  const driver = {
    kind: "openai-compatible",
    acquire: () => Effect.succeed({ start, resume } as unknown as ProviderConnection),
  } as unknown as ProviderDriver;
  return { driver, start, resume };
}

const session = {
  sessionId: "00000000-0000-4000-8000-000000000020",
  instanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000001"),
  modelId: decodeProviderModelId("model-a"),
  executionPolicy: "approval-gated",
} as unknown as StartInput;

async function open(driver: ProviderDriver, how: "start" | "resume", input = session) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(driver.acquire({} as never), (connection) =>
        Effect.result(
          how === "start"
            ? connection.start(input)
            : connection.resume(input as unknown as ResumeInput),
        ),
      ),
    ),
  );
}

describe("Octant Harness's switch on the host", () => {
  it("keeps an endpoint from threads while the harness is off, and leaves every other account alone", () => {
    expect(accountRunsThreads(store(false), endpoint)).toBe(false);
    expect(harnessOffRefusal(store(false), endpoint)).toBe(OCTANT_HARNESS_OFF_MESSAGE);
    expect(accountRunsThreads(store(false), codex)).toBe(true);
    expect(harnessOffRefusal(store(false), codex)).toBeUndefined();

    expect(accountRunsThreads(store(true), endpoint)).toBe(true);
    expect(harnessOffRefusal(store(true), endpoint)).toBeUndefined();
    expect(accountRunsThreads(store(true), { ...endpoint, enabled: false })).toBe(false);
  });

  it("knows an account the harness runs, and says no for one that is gone", () => {
    const account = decodeProviderInstanceId("00000000-0000-4000-8000-000000000001");
    const at = (driverKind: ProviderDriverKind | undefined) => ({
      readProviderInstance: () => (driverKind === undefined ? undefined : { driverKind }),
    });
    for (const kind of [
      "openai-compatible",
      "anthropic-compatible",
      "azure-foundry",
      "amazon-bedrock",
      "ollama",
    ] as const)
      expect(runsOnOctantHarness(at(kind), account)).toBe(true);
    expect(runsOnOctantHarness(at("codex"), account)).toBe(false);
    expect(runsOnOctantHarness(at(undefined), account)).toBe(false);
  });

  it("names nothing for an account that is gone, whose own refusal says so", () => {
    expect(harnessOffRefusal(store(false), undefined)).toBeUndefined();
  });

  it("refuses to start or resume a session on the driver itself while the harness is off", async () => {
    const { driver, start, resume } = countingDriver();
    const guarded = withOctantHarnessSwitch(driver, () => OCTANT_HARNESS_OFF_MESSAGE);

    expect(await open(guarded, "start")).toMatchObject({
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
    });
    expect(await open(guarded, "resume")).toMatchObject({
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
    });
    expect(start).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it("lets a one-request session borrow the endpoint while the harness is off", async () => {
    const { driver, start } = countingDriver();
    const guarded = withOctantHarnessSwitch(driver, () => OCTANT_HARNESS_OFF_MESSAGE);

    expect(await open(guarded, "start", { ...session, singleUse: true })).toMatchObject({
      success: "started",
    });
    expect(start).toHaveBeenCalledOnce();
  });

  it("opens the session of a turn already taken on while the harness is off, and no other", async () => {
    const { driver, start, resume } = countingDriver();
    const guarded = withOctantHarnessSwitch(driver, (sessionId) =>
      sessionId === String(session.sessionId) ? undefined : OCTANT_HARNESS_OFF_MESSAGE,
    );

    expect(await open(guarded, "start")).toMatchObject({ success: "started" });
    expect(await open(guarded, "resume")).toMatchObject({ success: "resumed" });
    const other = {
      ...session,
      sessionId: "00000000-0000-4000-8000-000000000021",
    } as unknown as StartInput;
    for (const how of ["start", "resume"] as const)
      expect(await open(guarded, how, other)).toMatchObject({
        failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
      });
    expect(start).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
  });

  it("asks again at each start, so turning the harness on or off needs no restart", async () => {
    const { driver, start, resume } = countingDriver();
    let refusal: string | undefined = OCTANT_HARNESS_OFF_MESSAGE;
    const guarded = withOctantHarnessSwitch(driver, () => refusal);

    await open(guarded, "start");
    refusal = undefined;
    await open(guarded, "start");
    await open(guarded, "resume");
    refusal = OCTANT_HARNESS_OFF_MESSAGE;
    await open(guarded, "resume");

    expect(start).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
  });
});
