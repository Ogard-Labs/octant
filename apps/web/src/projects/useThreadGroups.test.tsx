import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { openThreadGroups, ThreadGroupsHost } from "./threadGroups.test-fixture";
import { useNewThreadGroup, useThreadGroups } from "./useThreadGroups";

describe("reading the sidebar's groups", () => {
  it("asks the computer for nothing while groups are off, and reads them again when it changes them", async () => {
    const host = new ThreadGroupsHost();
    const fetchPort = vi.fn(host.fetch);
    const { result, rerender } = renderHook(
      (props: { enabled: boolean; refreshToken: number }) =>
        useThreadGroups({
          ...props,
          baseUrl: "http://localhost:1234",
          windowCapability: "test-window",
          fetchPort,
        }),
      { initialProps: { enabled: false, refreshToken: 0 } },
    );
    await act(() => vi.dynamicImportSettled());
    expect(result.current).toBeUndefined();
    expect(fetchPort).not.toHaveBeenCalled();

    rerender({ enabled: true, refreshToken: 0 });
    await waitFor(() => expect(result.current?.groups).toEqual([]));
    host.run({ kind: "create-folder", mode: "code", name: "Release" });
    rerender({ enabled: true, refreshToken: 1 });
    await waitFor(() =>
      expect(result.current?.groups.map(({ name }) => name)).toEqual(["Release"]),
    );

    rerender({ enabled: false, refreshToken: 1 });
    expect(result.current).toBeUndefined();
  });
});

describe("making a group while groups are off", () => {
  const pair = [
    { mode: "work", threadId: "plan" },
    { mode: "code", threadId: "build" },
  ] as const;

  it("turns groups on, then makes the one asked for once the computer's groups are read", async () => {
    const { groups } = await openThreadGroups();
    const turnOn = vi.fn(async () => true);
    const { result, rerender } = renderHook(
      (props: { on: boolean }) =>
        useNewThreadGroup({ groups: props.on ? groups() : undefined, turnOn }),
      { initialProps: { on: false } },
    );
    await act(async () => result.current(pair));
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(groups().groups).toEqual([]);
    rerender({ on: true });
    await waitFor(() => expect(groups().groups).toHaveLength(1));
    expect(groups().groupOf(pair[0])).toBe(groups().groupOf(pair[1]));
    // Once only, and with groups on the next one is made at once.
    rerender({ on: true });
    await act(async () => result.current([]));
    await waitFor(() => expect(groups().groups).toHaveLength(2));
    expect(turnOn).toHaveBeenCalledTimes(1);
  });

  it("makes none when the computer refused to turn groups on", async () => {
    const { groups } = await openThreadGroups();
    const { result, rerender } = renderHook(
      (props: { on: boolean }) =>
        useNewThreadGroup({ groups: props.on ? groups() : undefined, turnOn: async () => false }),
      { initialProps: { on: false } },
    );
    await act(async () => result.current(pair));
    rerender({ on: true });
    await act(async () => undefined);
    expect(groups().groups).toEqual([]);
  });
});
