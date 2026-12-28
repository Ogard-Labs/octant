import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import { useTerminalEditor } from "./terminalEditor";
import { TerminalOpenerInputsContext } from "./terminalOpenerInputs";

function inputs(applications: ReadonlyArray<OpenInApplicationId>) {
  const open = vi.fn(async () => ({ status: "opened" as const }));
  const listOpenInApplications = vi.fn(async () => [
    { id: "terminal" as const, label: "Terminal", available: true },
    { id: "finder" as const, label: "Finder", available: true },
    { id: "zed" as const, label: "Zed", available: true },
  ]);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <TerminalOpenerInputsContext
      value={{
        hostBridge: { listOpenInApplications, openTerminalPathInApplication: open },
        applications,
        serverUrl: undefined,
        windowCapability: undefined,
        openPreview: vi.fn(),
      }}
    >
      {children}
    </TerminalOpenerInputsContext>
  );
  return { open, wrapper };
}

describe("the editor a printed path opens in", () => {
  it("opens a file link in the person's editor when the opener they put first is a terminal app or the file manager", async () => {
    const { open, wrapper } = inputs(["terminal", "finder", "zed"]);
    const { result } = renderHook(() => useTerminalEditor(), { wrapper });
    await waitFor(() => expect(result.current).toBeDefined());

    await expect(
      result.current?.({ kind: "thread.checkout", threadId: "t" }, { path: "bin/run", line: 2 }),
    ).resolves.toBeUndefined();
    expect(open).toHaveBeenCalledExactlyOnceWith({
      applicationId: "zed",
      place: { kind: "thread.checkout", threadId: "t" },
      path: "bin/run",
      line: 2,
    });
  });

  it("says in one line why the host refused a path: Strict and outside the folders, or not there", async () => {
    const { open, wrapper } = inputs(["zed"]);
    const { result } = renderHook(() => useTerminalEditor(), { wrapper });
    await waitFor(() => expect(result.current).toBeDefined());
    const place = { kind: "project" as const, projectId: "p" };

    open.mockResolvedValueOnce({ status: "refused", reason: "outside-folder" } as never);
    await expect(result.current?.(place, { path: "/etc/hosts" })).resolves.toBe(
      "Strict is on, and /etc/hosts is outside this Project's folders.",
    );
    open.mockResolvedValueOnce({ status: "refused", reason: "missing" } as never);
    await expect(result.current?.(place, { path: "gone.ts" })).resolves.toBe(
      "Octant could not find gone.ts.",
    );
  });
});
