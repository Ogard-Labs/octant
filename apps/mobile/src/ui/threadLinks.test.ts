// @vitest-environment jsdom
import type { MobileInboxRow } from "@octant/client-runtime";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useThreadLinks, type ThreadLinks } from "./threadLinks";

const row = (hostId: string, threadId: string, title: string) =>
  ({ hostId, mode: "code", threadId, title }) as MobileInboxRow;

it("names and opens a thread on any paired computer, the shown computer's own first", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const onOpen = vi.fn();
  const seen: ThreadLinks[] = [];
  function Probe(props: { readonly rows: ReadonlyArray<MobileInboxRow> }) {
    seen.push(useThreadLinks(props.rows, "laptop", onOpen));
    return null;
  }
  const rows = [
    row("studio", "both", "Moved away"),
    row("studio", "there", "Release"),
    row("laptop", "both", "Moved here"),
  ];
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe, { rows })));
  act(() => root.render(createElement(Probe, { rows: rows.toReversed() })));

  const links = seen.at(-1);
  expect(links).toBe(seen[0]);
  expect(links?.titleOf("there")).toBe("Release");
  expect(links?.titleOf("both")).toBe("Moved here");
  expect(links?.titleOf("unknown")).toBeUndefined();
  links?.open("there");
  links?.open("both");
  expect(onOpen.mock.calls).toEqual([[rows[1]], [rows[2]]]);
  act(() => root.unmount());
});
