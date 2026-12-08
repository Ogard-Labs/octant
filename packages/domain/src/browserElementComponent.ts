import type { BrowserElementComponent } from "@octant/contracts/product-feedback";

/**
 * One own property of a page object as the debugger listed it: its name, a
 * string, number or boolean value, or a handle to an object or function. A
 * property's `description` is never part of it: for a function the debugger
 * puts the whole function source there, and the picker reads no script text.
 */
export interface PageObjectProperty {
  readonly name: string;
  readonly value?: string | number | boolean;
  readonly handle?: string;
}

/** Where the walk stands; opaque to the host that drives it. */
export type ComponentWalkPosition =
  | { readonly at: "node" }
  | { readonly at: "vue-instance" }
  | { readonly at: "vue-type" }
  | { readonly at: "svelte-meta" }
  | { readonly at: "svelte-location" };

/**
 * The next object the host asks the debugger to list, or the answer. `depth`
 * counts the objects followed from the picked node (the node itself is 0), so
 * the host can hold the walk to the person's Settings › Limits values.
 */
export type ComponentWalkStep =
  | {
      readonly kind: "list";
      readonly handle: string;
      readonly depth: number;
      readonly position: ComponentWalkPosition;
    }
  | { readonly kind: "done"; readonly component?: BrowserElementComponent };

const unsafeText = /[\u0000-\u001f\u007f-\u009f\u2028\u2029`'"]/;

/**
 * A component name the page reported, or nothing. A name that could break out
 * of the line the message gives it is dropped, not repaired.
 */
export function cleanComponentName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name.length > 0 && name.length <= 128 && !unsafeText.test(name) ? name : undefined;
}

/**
 * A source file the page reported, without the dev server's origin or a cache
 * query (`http://localhost:5173/src/App.vue?t=1` becomes `/src/App.vue`).
 */
export function cleanSourceFile(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cut = value.search(/[?#]/);
  const file = (cut === -1 ? value : value.slice(0, cut))
    .replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*/, "")
    .trim();
  return file.length > 0 && file.length <= 512 && !unsafeText.test(file) ? file : undefined;
}

function sourcePosition(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10_000_000
    ? value
    : undefined;
}

function reported(
  framework: BrowserElementComponent["framework"],
  name: string | undefined,
  file: string | undefined,
  line?: number,
  column?: number,
): ComponentWalkStep {
  if (name === undefined && file === undefined) return { kind: "done" };
  return {
    kind: "done",
    component: {
      framework,
      ...(name === undefined ? {} : { name }),
      ...(file === undefined
        ? {}
        : {
            source: {
              file,
              ...(line === undefined ? {} : { line }),
              ...(line === undefined || column === undefined ? {} : { column }),
            },
          }),
    },
  };
}

/** The walk starts at the picked node's page-world object. */
export function beginComponentWalk(node: string): ComponentWalkStep {
  return { kind: "list", handle: node, depth: 0, position: { at: "node" } };
}

/**
 * Take one object's own properties and say what to list next. Only the fields
 * Vue 3 and Svelte development builds leave on a node are followed; a
 * production build leaves none, and the walk reports nothing.
 */
export function walkComponentProperties(
  step: Extract<ComponentWalkStep, { readonly kind: "list" }>,
  properties: ReadonlyArray<PageObjectProperty>,
): ComponentWalkStep {
  const handle = (name: string) => properties.find((entry) => entry.name === name)?.handle;
  const value = (name: string) => properties.find((entry) => entry.name === name)?.value;
  const follow = (next: string | undefined, at: ComponentWalkPosition): ComponentWalkStep =>
    next === undefined
      ? { kind: "done" }
      : { kind: "list", handle: next, depth: step.depth + 1, position: at };
  switch (step.position.at) {
    case "node": {
      const vue = handle("__vueParentComponent");
      if (vue !== undefined) return follow(vue, { at: "vue-instance" });
      return follow(handle("__svelte_meta"), { at: "svelte-meta" });
    }
    case "vue-instance":
      return follow(handle("type"), { at: "vue-type" });
    case "vue-type":
      return reported(
        "vue",
        cleanComponentName(value("name")) ?? cleanComponentName(value("__name")),
        cleanSourceFile(value("__file")),
      );
    case "svelte-meta":
      return follow(handle("loc"), { at: "svelte-location" });
    case "svelte-location": {
      // Svelte records a 1-based line and a 0-based column.
      const column = value("column");
      return reported(
        "svelte",
        undefined,
        cleanSourceFile(value("file")),
        sourcePosition(value("line")),
        sourcePosition(typeof column === "number" ? column + 1 : undefined),
      );
    }
  }
}
