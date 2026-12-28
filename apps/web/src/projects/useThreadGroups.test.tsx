import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThreadGroupsHost } from "./threadGroups.test-fixture";
import { useThreadGroups } from "./useThreadGroups";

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
