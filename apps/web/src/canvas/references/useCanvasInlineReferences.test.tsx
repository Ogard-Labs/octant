import { renderHook } from "@testing-library/react";
import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { useInlineReferenceSearch } from "./useCanvasInlineReferences";

const CANVAS = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PROJECT = decodeProjectId("77777777-7777-4777-8777-777777777777");

function clientWith(paths: ReadonlyArray<string>) {
  return {
    inventory: vi.fn(async () => ({ projectId: PROJECT, entries: [] })),
    projectFiles: vi.fn(async () => ({ kind: "listed" as const, paths, truncated: false })),
  };
}

describe("what @ offers in a Canvas document", () => {
  it("offers the Project's files by name, each a link to its path, where the Canvas has a folder", async () => {
    const client = clientWith(["finance/Q3 report.xlsx", "README.md"]);
    const { result } = renderHook(() =>
      useInlineReferenceSearch(client as never, PROJECT, CANVAS, true),
    );
    const options = await result.current?.("Report");
    expect(client.projectFiles).toHaveBeenCalledWith(expect.anything(), "report", undefined);
    expect(options).toEqual([
      {
        href: "octant:file/finance/Q3%20report.xlsx",
        title: "Q3 report.xlsx",
        meta: "finance/Q3 report.xlsx",
      },
      { href: "octant:file/README.md", title: "README.md", meta: "README.md" },
    ]);
  });

  it("hands the file search the editor's signal, and asks nothing once the words moved on", async () => {
    const client = clientWith(["README.md"]);
    const { result } = renderHook(() =>
      useInlineReferenceSearch(client as never, PROJECT, CANVAS, true),
    );
    const live = new AbortController();
    await result.current?.("read", live.signal);
    expect(client.projectFiles).toHaveBeenCalledWith(expect.anything(), "read", live.signal);

    const passed = new AbortController();
    passed.abort();
    const options = await result.current?.("readm", passed.signal);
    expect(client.projectFiles).toHaveBeenCalledTimes(1);
    expect(options).toEqual([]);
  });

  it("asks for no files in a Canvas with no folder, or before a word is typed", async () => {
    const client = clientWith(["README.md"]);
    const chat = renderHook(() =>
      useInlineReferenceSearch(client as never, PROJECT, CANVAS, false),
    );
    await chat.result.current?.("read");
    const work = renderHook(() => useInlineReferenceSearch(client as never, PROJECT, CANVAS, true));
    await work.result.current?.("  ");
    expect(client.projectFiles).not.toHaveBeenCalled();
  });
});
