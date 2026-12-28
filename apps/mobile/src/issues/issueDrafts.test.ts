// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { issueDrafts, useIssueDraft } from "./issueDrafts";

it("keeps both views of a source issue current without editing another issue", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  function Entry({ id }: { id: string }) {
    return createElement("span", null, useIssueDraft(id));
  }
  try {
    issueDrafts.keep("one", "A");
    issueDrafts.keep("two", "B");
    await act(async () =>
      root.render(
        createElement(
          "div",
          null,
          createElement(Entry, { id: "one" }),
          createElement(Entry, { id: "two" }),
          createElement(Entry, { id: "one" }),
        ),
      ),
    );
    expect(node.textContent).toBe("ABA");
    await act(async () => issueDrafts.keep("one", "edited"));
    expect(node.textContent).toBe("editedBedited");
    await act(async () => issueDrafts.keep("one", ""));
    expect(node.textContent).toBe("B");
  } finally {
    await act(async () => root.unmount());
    issueDrafts.clear();
    vi.unstubAllGlobals();
  }
});
