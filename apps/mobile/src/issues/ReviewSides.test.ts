// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ReviewSides } from "./ReviewSides";

it("keeps the reading position and draft for each side with only the listed side active", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const live = new Set<string>();
  function Detail({ id }: { readonly id: string }) {
    useEffect(() => {
      live.add(id);
      return () => {
        live.delete(id);
      };
    }, [id]);
    return createElement("textarea", { id });
  }
  async function show(list: "issues" | "pulls", selected: boolean) {
    await act(async () => {
      root.render(
        createElement(ReviewSides, {
          list,
          pulls: createElement(Detail, { id: "pull" }),
          issues: selected ? createElement(Detail, { id: "issue" }) : null,
        }),
      );
    });
  }
  try {
    await show("pulls", false);
    const pull = container.querySelector("textarea")!;
    pull.value = "Review note";
    pull.scrollTop = 91;
    await show("issues", false);
    expect(live.size).toBe(0);
    expect(pull.style.display).toBe("none");
    await show("issues", true);
    expect([...live]).toEqual(["issue"]);
    const issue = container.querySelector<HTMLTextAreaElement>("#issue")!;
    issue.value = "Comment";
    await show("pulls", true);
    expect([...live]).toEqual(["pull"]);
    expect(issue.style.display).toBe("none");
    expect(pull.style.display).not.toBe("none");
    expect(pull.value).toBe("Review note");
    expect(pull.scrollTop).toBe(91);
    await show("issues", true);
    expect([...live]).toEqual(["issue"]);
    expect(issue.value).toBe("Comment");
  } finally {
    await act(async () => root.unmount());
  }
});
