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

/** One frame of a recorded stack, as the debugger structured it (0-based). */
export interface PageCallFrame {
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
}

/** What a React fiber offers for its source, carried while its owner is read. */
interface ReactSourceHandles {
  readonly source?: string;
  readonly stack?: string;
}

/** Where the walk stands; opaque to the host that drives it. */
export type ComponentWalkPosition =
  | { readonly at: "node" }
  | { readonly at: "vue-instance" }
  | { readonly at: "vue-type" }
  | { readonly at: "svelte-meta" }
  | { readonly at: "svelte-location" }
  | { readonly at: "react-fiber" }
  | ({ readonly at: "react-owner" } & ReactSourceHandles)
  | ({ readonly at: "react-type" } & ReactSourceHandles)
  | { readonly at: "react-source"; readonly name?: string }
  | { readonly at: "react-stack"; readonly name?: string };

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
  | {
      /** React 19's creation stack, read as structured frames: one property read. */
      readonly kind: "read-creation-stack";
      readonly handle: string;
      readonly depth: number;
      readonly position: Extract<ComponentWalkPosition, { readonly at: "react-stack" }>;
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

function svelteComponentName(file: string): string | undefined {
  const base = file.slice(file.lastIndexOf("/") + 1);
  return base.endsWith(".svelte")
    ? cleanComponentName(base.slice(0, -".svelte".length))
    : undefined;
}

/** The walk starts at the picked node's page-world object. */
export function beginComponentWalk(node: string): ComponentWalkStep {
  return { kind: "list", handle: node, depth: 0, position: { at: "node" } };
}

/**
 * Take one object's own properties and say what to list next. Only the fields
 * React, Vue 3 and Svelte development builds leave on a node are followed; a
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
      // React names the field with a per-copy suffix: `__reactFiber$x1y2z3`.
      const fiber = properties.find(
        (entry) => entry.name.startsWith("__reactFiber$") && entry.handle !== undefined,
      )?.handle;
      if (fiber !== undefined) return follow(fiber, { at: "react-fiber" });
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
      // Both versions record a 0-based column. Svelte 5 records a 1-based line;
      // Svelte 4 a 0-based one, beside the `char` offset only it records
      // (checked against both compilers' development output, 2026-12-08). Svelte
      // records no name: it names a component after its file, as
      // `SaveButton.svelte` is SaveButton.
      const line = value("line");
      const column = value("column");
      const file = cleanSourceFile(value("file"));
      const zeroBasedLine = typeof value("char") === "number";
      return reported(
        "svelte",
        file === undefined ? undefined : svelteComponentName(file),
        file,
        sourcePosition(typeof line === "number" && zeroBasedLine ? line + 1 : line),
        sourcePosition(typeof column === "number" ? column + 1 : undefined),
      );
    }
    case "react-fiber": {
      const source = handle("_debugSource");
      const stack = handle("_debugStack");
      const found: ReactSourceHandles = {
        ...(source === undefined ? {} : { source }),
        ...(stack === undefined ? {} : { stack }),
      };
      // The component that rendered the element is the fiber's owner.
      const owner = handle("_debugOwner");
      if (owner !== undefined) return follow(owner, { at: "react-owner", ...found });
      return reactSource(undefined, found);
    }
    case "react-owner": {
      const { at: _at, ...found } = step.position;
      return handle("type") === undefined
        ? reactSource(undefined, found)
        : follow(handle("type"), { at: "react-type", ...found });
    }
    case "react-type": {
      const { at: _at, ...found } = step.position;
      return reactSource(
        cleanComponentName(value("displayName")) ?? cleanComponentName(value("name")),
        found,
      );
    }
    case "react-source":
      return reported(
        "react",
        step.position.name,
        cleanSourceFile(value("fileName")),
        sourcePosition(value("lineNumber")),
        sourcePosition(value("columnNumber")),
      );
    case "react-stack":
      return reported("react", step.position.name, undefined);
  }
}

/**
 * React 17 and 18 record where an element was created as the fiber's own
 * `_debugSource`; React 19 keeps the creation stack as an `Error` in
 * `_debugStack`. Both lie one object below the fiber.
 */
function reactSource(name: string | undefined, found: ReactSourceHandles): ComponentWalkStep {
  const below = REACT_FIBER_DEPTH + 1;
  const named = name === undefined ? {} : { name };
  if (found.source !== undefined)
    return {
      kind: "list",
      handle: found.source,
      depth: below,
      position: { at: "react-source", ...named },
    };
  if (found.stack !== undefined)
    return {
      kind: "read-creation-stack",
      handle: found.stack,
      depth: below,
      position: { at: "react-stack", ...named },
    };
  return reported("react", name, undefined);
}

/** The fiber is the first object followed from the node. */
const REACT_FIBER_DEPTH = 1;

/**
 * The creation stack's first frame lies in React's own file; the first frame
 * in another file is the component that created the element. When every frame
 * lies in React's file (React shares one stack past 10,000 elements in one
 * render), only the name is reported.
 *
 * The debugger has structured frames only for an error created while it was
 * recording stacks; a desktop page's error usually predates the read. Then the
 * page's own formatted stack text (`text`) is read instead, and only a file and
 * a line are taken from it.
 */
export function walkComponentCreationStack(
  step: Extract<ComponentWalkStep, { readonly kind: "read-creation-stack" }>,
  frames: ReadonlyArray<PageCallFrame>,
  text?: string,
): ComponentWalkStep {
  if (frames.length === 0 && text !== undefined) return creatorFromStackText(step, text);
  const react = frames[0]?.url;
  const creator = frames.find((frame) => frame.url.length > 0 && frame.url !== react);
  if (creator === undefined) return reported("react", step.position.name, undefined);
  return reported(
    "react",
    step.position.name,
    cleanSourceFile(creator.url),
    sourcePosition(creator.lineNumber + 1),
    sourcePosition(creator.columnNumber + 1),
  );
}

/** How much of a page's stack text is looked at; React records ten frames. */
const STACK_TEXT_CHARACTERS = 65_536;
const STACK_TEXT_LINES = 64;
const STACK_TEXT_LINE_CHARACTERS = 4_096;

/**
 * The first frame outside React's own file, as a file and a 1-based line. The
 * text is the page's, so anything that is not a plain `at … (address:line:col)`
 * frame with an absolute address is skipped, and the column and function name
 * are never taken.
 */
function creatorFromStackText(
  step: Extract<ComponentWalkStep, { readonly kind: "read-creation-stack" }>,
  text: string,
): ComponentWalkStep {
  const frames = stackTextFrames(text);
  const react = frames[0]?.url;
  for (const frame of frames) {
    if (frame.url === react) continue;
    const file = cleanSourceFile(frame.url);
    const line = sourcePosition(frame.line);
    if (file !== undefined && line !== undefined)
      return reported("react", step.position.name, file, line);
  }
  return reported("react", step.position.name, undefined);
}

function stackTextFrames(
  text: string,
): ReadonlyArray<{ readonly url: string; readonly line: number }> {
  const frames: Array<{ readonly url: string; readonly line: number }> = [];
  for (const raw of text.slice(0, STACK_TEXT_CHARACTERS).split("\n", STACK_TEXT_LINES)) {
    const entry = raw.trim();
    if (!entry.startsWith("at ") || entry.length > STACK_TEXT_LINE_CHARACTERS) continue;
    let location = entry.slice("at ".length);
    if (location.endsWith(")")) {
      const open = location.lastIndexOf("(");
      if (open === -1) continue;
      location = location.slice(open + 1, -1);
    }
    const columnAt = location.lastIndexOf(":");
    const lineAt = columnAt <= 0 ? -1 : location.lastIndexOf(":", columnAt - 1);
    if (lineAt <= 0) continue;
    const line = location.slice(lineAt + 1, columnAt);
    const column = location.slice(columnAt + 1);
    const url = location.slice(0, lineAt);
    if (
      !/^\d{1,8}$/.test(line) ||
      !/^\d{1,8}$/.test(column) ||
      // An absolute address only: `<anonymous>`, `native` and an `eval at …`
      // frame name no file.
      !/^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|\/)/.test(url) ||
      /[\s()]/.test(url)
    )
      continue;
    frames.push({ url, line: Number(line) });
  }
  return frames;
}
