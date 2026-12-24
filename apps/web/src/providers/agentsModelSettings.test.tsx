import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { ThreadHelperModel } from "@octant/contracts";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  draftAgentsModelToSend,
  readDraftAgentsModel,
  setDraftAgentsModel,
  useDraftAgentsChoice,
  type AgentsModelSettings,
} from "./agentsModelSettings";
import AgentsModelSettingsReader, {
  notifyAgentsModelSettingsChanged,
  useAgentsModelSettingsReading,
} from "./agentsModelSettingsReading";

const on: AgentsModelSettings = { perThread: true, settings: "thread-model", rolesSetUp: false };
const off: AgentsModelSettings = { ...on, perThread: false };
const picked = {
  kind: "model",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-one",
  reasoning: "high",
} as unknown as ThreadHelperModel;

/** The model roles' record as a window reads it, with one role set up or none. */
function record(input: {
  readonly helperModelsPerThread?: boolean;
  readonly helpersOfStartedThreads?: "thread-model" | "model-roles";
  readonly builder?: boolean;
}) {
  return {
    version: 1,
    configuration: {
      slots:
        input.builder === true
          ? [
              {
                id: "default",
                candidates: [
                  { providerInstanceId: "50000000-0000-4000-8000-000000000001", modelId: "m" },
                ],
              },
            ]
          : [],
      jobSlots: [],
    },
    ...(input.helperModelsPerThread === undefined
      ? {}
      : { helperModelsPerThread: input.helperModelsPerThread }),
    ...(input.helpersOfStartedThreads === undefined
      ? {}
      : { helpersOfStartedThreads: input.helpersOfStartedThreads }),
  } as never;
}

function client(routing: ReturnType<typeof vi.fn>): Pick<NativeHarnessClient, "routing"> {
  return { routing } as never;
}

afterEach(() => {
  for (const key of ["chat", "chat-welcome", "work", "code"] as const) {
    setDraftAgentsModel(key, undefined);
  }
});

describe("a start screen's choice of its agents' model", () => {
  it("is held per start screen until a thread starts with it", () => {
    const chat = renderHook(() => useDraftAgentsChoice("chat"));
    const code = renderHook(() => useDraftAgentsChoice("code"));
    expect(chat.result.current?.choice).toBeUndefined();

    act(() => chat.result.current?.onChange({ kind: "thread-model" }));
    expect(chat.result.current?.choice).toEqual({ kind: "thread-model" });
    expect(code.result.current?.choice).toBeUndefined();
    expect(readDraftAgentsModel("chat")).toEqual({ kind: "thread-model" });

    // The screen may be covered and drawn again: the window keeps the choice.
    chat.unmount();
    expect(renderHook(() => useDraftAgentsChoice("chat")).result.current?.choice).toEqual({
      kind: "thread-model",
    });

    // Starting a thread clears it, so the next new thread starts at Use Settings.
    act(() => setDraftAgentsModel("chat", undefined));
    expect(readDraftAgentsModel("chat")).toBeUndefined();
  });

  it("offers nothing where the screen has no choice to keep", () => {
    expect(renderHook(() => useDraftAgentsChoice(undefined)).result.current).toBeUndefined();
  });

  it("is sent with the creation command only while the switch is on", () => {
    setDraftAgentsModel("work", picked);
    expect(draftAgentsModelToSend("work", on)).toEqual(picked);
    // A choice made before the switch was turned off stays in the window and is not sent.
    expect(draftAgentsModelToSend("work", off)).toBeUndefined();
    expect(draftAgentsModelToSend("work", undefined)).toBeUndefined();
    expect(readDraftAgentsModel("work")).toEqual(picked);
    // Another start screen's choice is never sent for this one.
    expect(draftAgentsModelToSend("code", on)).toBeUndefined();
  });
});

describe("what a model picker reads from the model roles' record", () => {
  it("reads the switch off, the thread's model and no roles from a record that names none of them", async () => {
    const routing = vi.fn(async () => record({}));
    const { result } = renderHook(() => useAgentsModelSettingsReading(client(routing)));
    await waitFor(() =>
      expect(result.current).toEqual({
        perThread: false,
        settings: "thread-model",
        rolesSetUp: false,
      }),
    );
  });

  it("reads the switch, Settings' choice and whether a role is set up", async () => {
    const routing = vi.fn(async () =>
      record({
        helperModelsPerThread: true,
        helpersOfStartedThreads: "model-roles",
        builder: true,
      }),
    );
    const { result } = renderHook(() => useAgentsModelSettingsReading(client(routing)));
    await waitFor(() =>
      expect(result.current).toEqual({
        perThread: true,
        settings: "model-roles",
        rolesSetUp: true,
      }),
    );
  });

  it("reads again once this window saves the record and when the window regains focus", async () => {
    let saved = record({});
    const routing = vi.fn(async () => saved);
    const { result } = renderHook(() => useAgentsModelSettingsReading(client(routing)));
    await waitFor(() => expect(result.current?.perThread).toBe(false));

    saved = record({ helperModelsPerThread: true });
    act(() => notifyAgentsModelSettingsChanged());
    await waitFor(() => expect(result.current?.perThread).toBe(true));

    saved = record({ helperModelsPerThread: false });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(result.current?.perThread).toBe(false));
  });

  it("reports each reading to the window, which loads the reader after its first paint", async () => {
    let saved = record({ helperModelsPerThread: true });
    const reader = client(vi.fn(async () => saved));
    const onRead = vi.fn();
    render(<AgentsModelSettingsReader client={reader} onRead={onRead} />);
    await waitFor(() =>
      expect(onRead).toHaveBeenLastCalledWith({
        perThread: true,
        settings: "thread-model",
        rolesSetUp: false,
      }),
    );

    saved = record({});
    act(() => notifyAgentsModelSettingsChanged());
    await waitFor(() =>
      expect(onRead).toHaveBeenLastCalledWith(expect.objectContaining({ perThread: false })),
    );
  });

  it("offers no row where the window cannot read the record", async () => {
    const none = renderHook(() => useAgentsModelSettingsReading(undefined));
    expect(none.result.current).toBeUndefined();

    const routing = vi.fn(async () => {
      throw new Error("offline");
    });
    const failed = renderHook(() => useAgentsModelSettingsReading(client(routing)));
    await waitFor(() => expect(routing).toHaveBeenCalled());
    expect(failed.result.current).toBeUndefined();
  });
});
