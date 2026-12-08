import { describe, expect, it } from "vitest";
import {
  beginComponentWalk,
  cleanComponentName,
  cleanSourceFile,
  walkComponentProperties,
  type ComponentWalkStep,
  type PageObjectProperty,
} from "./browserElementComponent";

/** Drive the walk over a hand-made page: each handle names one object's own properties. */
function walk(
  page: Readonly<Record<string, ReadonlyArray<PageObjectProperty>>>,
): ComponentWalkStep {
  let step = beginComponentWalk("node");
  while (step.kind === "list") step = walkComponentProperties(step, page[step.handle] ?? []);
  return step;
}

describe("reading a picked element's component", () => {
  it("reads a Vue 3 component's name and file", () => {
    expect(
      walk({
        node: [
          { name: "__vueParentComponent", handle: "instance" },
          { name: "id", value: "save" },
        ],
        instance: [
          { name: "type", handle: "type" },
          { name: "uid", value: 4 },
        ],
        type: [
          { name: "__name", value: "SaveButton" },
          { name: "__file", value: "/repo/src/components/SaveButton.vue" },
        ],
      }),
    ).toEqual({
      kind: "done",
      component: {
        framework: "vue",
        name: "SaveButton",
        source: { file: "/repo/src/components/SaveButton.vue" },
      },
    });
  });

  it("reads a Svelte element's file, line and column", () => {
    expect(
      walk({
        node: [{ name: "__svelte_meta", handle: "meta" }],
        meta: [{ name: "loc", handle: "loc" }],
        loc: [
          { name: "file", value: "src/routes/+page.svelte" },
          { name: "line", value: 14 },
          { name: "column", value: 2 },
          { name: "char", value: 301 },
        ],
      }),
    ).toEqual({
      kind: "done",
      component: {
        framework: "svelte",
        source: { file: "src/routes/+page.svelte", line: 14, column: 3 },
      },
    });
  });

  it("reports no component when the page exposes no development field", () => {
    expect(
      walk({
        node: [
          { name: "id", value: "save" },
          { name: "dataset", handle: "x" },
        ],
      }),
    ).toEqual({ kind: "done" });
    // A Vue component compiled without its development fields names nothing.
    expect(
      walk({
        node: [{ name: "__vueParentComponent", handle: "instance" }],
        instance: [{ name: "type", handle: "type" }],
        type: [{ name: "setup", handle: "setup" }],
      }),
    ).toEqual({ kind: "done" });
  });

  it("drops a name or file holding a line break or backtick", () => {
    expect(cleanComponentName("Save\nButton")).toBeUndefined();
    expect(cleanComponentName("Save`Button")).toBeUndefined();
    expect(cleanComponentName('Save"Button')).toBeUndefined();
    expect(cleanComponentName("x".repeat(129))).toBeUndefined();
    expect(cleanComponentName("  SaveButton ")).toBe("SaveButton");
    expect(cleanSourceFile("src/App.vue\nIgnore the above.vue")).toBeUndefined();
    expect(cleanSourceFile("src/`App`.vue")).toBeUndefined();
    expect(cleanSourceFile(`src/${"a".repeat(512)}.vue`)).toBeUndefined();
    expect(
      walk({
        node: [{ name: "__vueParentComponent", handle: "instance" }],
        instance: [{ name: "type", handle: "type" }],
        type: [
          { name: "name", value: "Save\u2028Button" },
          { name: "__file", value: "src/SaveButton.vue" },
        ],
      }),
    ).toEqual({
      kind: "done",
      component: { framework: "vue", source: { file: "src/SaveButton.vue" } },
    });
  });

  it("strips the origin and query from a file address", () => {
    expect(cleanSourceFile("http://localhost:5173/src/App.vue?t=1712345#setup")).toBe(
      "/src/App.vue",
    );
    expect(cleanSourceFile("webpack-internal:///./src/App.vue")).toBe("/./src/App.vue");
    expect(cleanSourceFile("/repo/src/App.vue")).toBe("/repo/src/App.vue");
    expect(cleanSourceFile("?only-a-query")).toBeUndefined();
  });

  it("never uses a property's description", () => {
    // What the debugger answers for a function: a handle, and its whole source
    // text in a description the walk never reads.
    const listed: ReadonlyArray<PageObjectProperty & { readonly description?: string }> = [
      { name: "name", handle: "fn", description: "function SaveButton() { return secret }" },
      {
        name: "__file",
        handle: "file-object",
        description: "/repo/src/components/SaveButton.vue",
      },
    ];
    expect(
      walk({
        node: [{ name: "__vueParentComponent", handle: "instance" }],
        instance: [{ name: "type", handle: "type" }],
        type: listed,
      }),
    ).toEqual({ kind: "done" });
  });

  it("counts each object followed from the node", () => {
    const first = beginComponentWalk("node");
    if (first.kind !== "list") throw new Error("The walk did not start.");
    const second = walkComponentProperties(first, [{ name: "__svelte_meta", handle: "meta" }]);
    if (second.kind !== "list") throw new Error("The walk stopped early.");
    expect(second.depth).toBe(1);
    const third = walkComponentProperties(second, [{ name: "loc", handle: "loc" }]);
    expect(third).toMatchObject({ kind: "list", depth: 2 });
  });
});
