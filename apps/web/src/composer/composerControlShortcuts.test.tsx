import type { CodeWorktreeRef } from "@octant/contracts/checkout-threads";
import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useRef, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBranchSelector } from "../checkout/composer/CodeBranchSelector";
import { CodeWhereControl } from "../checkout/composer/CodeWhereControl";
import { KEYBINDINGS_STORAGE_KEY } from "../keybindings/useKeybindings";
import {
  ComposerControlProvider,
  useComposerControl,
  useComposerControlRegistry,
  noteWorkspaceCovered,
  type ComposerControl,
} from "./composerControlShortcuts";

afterEach(() => {
  localStorage.removeItem(KEYBINDINGS_STORAGE_KEY);
  noteWorkspaceCovered(false);
});

const refs: ReadonlyArray<CodeWorktreeRef> = [
  { name: "main", kind: "local", isCurrent: true },
  { name: "origin/main", kind: "remote", remoteName: "origin" },
] as never;

function Shortcuts(props: { readonly covered?: boolean }) {
  useEffect(() => noteWorkspaceCovered(props.covered === true), [props.covered]);
  return null;
}

/** A composer's surface, as ThreadComposer draws one: a root its pickers join. */
function Composer(props: {
  readonly name: string;
  readonly hidden?: boolean;
  readonly children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const registry = useComposerControlRegistry(root);
  return (
    <div ref={root} hidden={props.hidden === true}>
      <ComposerControlProvider value={registry}>
        <textarea aria-label={`${props.name} prompt`} />
        {props.children}
      </ComposerControlProvider>
    </div>
  );
}

/** A picker that only records that its chord reached it. */
function Probe(props: {
  readonly control: ComposerControl;
  readonly name: string;
  readonly log: Array<string>;
  readonly acts?: boolean;
}) {
  useComposerControl(props.control, () => {
    props.log.push(`${props.name}:${props.control}`);
    return props.acts !== false;
  });
  return null;
}

/** The Where menu's panel stays mounted while closed; open is the one not marked closed. */
const openWherePanel = () => document.querySelector(".code-where__panel:not([data-closed])");

const MOD_SHIFT = { metaKey: true, shiftKey: true };

/** Presses a chord on the target; answers whether a listener took the event. */
function press(target: Element, key: string, init: KeyboardEventInit = MOD_SHIFT): boolean {
  return !fireEvent.keyDown(target, { key, ...init });
}

describe("the composer chords", () => {
  it("the model chord opens the picker of the focused composer and no other", () => {
    const log: Array<string> = [];
    render(
      <>
        <Shortcuts />
        <Composer name="First">
          <Probe control="model" log={log} name="first" />
        </Composer>
        <Composer name="Second">
          <Probe control="model" log={log} name="second" />
        </Composer>
      </>,
    );

    const second = screen.getByLabelText("Second prompt");
    second.focus();
    expect(press(second, "M")).toBe(true);
    expect(log).toEqual(["second:model"]);

    const first = screen.getByLabelText("First prompt");
    first.focus();
    expect(press(first, "M")).toBe(true);
    expect(log).toEqual(["second:model", "first:model"]);
  });

  it("with no composer focused, the chord opens the picker of the composer focused last", () => {
    const log: Array<string> = [];
    render(
      <>
        <Shortcuts />
        <button type="button">Elsewhere</button>
        <Composer name="First">
          <Probe control="model" log={log} name="first" />
        </Composer>
        <Composer name="Second">
          <Probe control="model" log={log} name="second" />
        </Composer>
      </>,
    );

    // Two composers and none ever focused: there is no composer in front.
    expect(press(document.body, "M")).toBe(false);
    expect(log).toEqual([]);

    screen.getByLabelText("First prompt").focus();
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    expect(press(screen.getByRole("button", { name: "Elsewhere" }), "M")).toBe(true);
    expect(log).toEqual(["first:model"]);
  });

  it("opens the only composer's picker without focus, but not when the workspace is covered", () => {
    const log: Array<string> = [];
    const tree = (covered: boolean) => (
      <>
        <Shortcuts covered={covered} />
        <Composer name="Only">
          <Probe control="model" log={log} name="only" />
        </Composer>
      </>
    );
    const view = render(tree(false));
    expect(press(document.body, "M")).toBe(true);
    expect(log).toEqual(["only:model"]);

    view.rerender(tree(true));
    expect(press(document.body, "M")).toBe(false);
    expect(log).toEqual(["only:model"]);
  });

  it("the chord does nothing from the code editor, a terminal or a covered workspace", () => {
    const log: Array<string> = [];
    const tree = (covered: boolean) => (
      <>
        <Shortcuts covered={covered} />
        <div className="monaco-editor">
          <textarea aria-label="Editor input" />
        </div>
        <div data-terminal-surface="">
          <textarea aria-label="Terminal input" />
        </div>
        <Composer name="Only">
          <Probe control="model" log={log} name="only" />
        </Composer>
      </>
    );
    const view = render(tree(false));

    expect(press(screen.getByLabelText("Editor input"), "M")).toBe(false);
    expect(press(screen.getByLabelText("Terminal input"), "M")).toBe(false);
    expect(log).toEqual([]);

    // A press another surface already took, and a held key, stay theirs too.
    const prompt = screen.getByLabelText("Only prompt");
    prompt.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    expect(press(prompt, "M")).toBe(true);
    expect(log).toEqual([]);
    expect(press(prompt, "M", { ...MOD_SHIFT, repeat: true })).toBe(false);
    expect(log).toEqual([]);

    // Covered, and focus is in no composer: nothing is in front.
    view.rerender(tree(true));
    expect(press(document.body, "M")).toBe(false);
    expect(log).toEqual([]);
    // The composer that holds focus is in front even then.
    prompt.focus();
    expect(press(prompt, "M")).toBe(true);
    expect(log).toEqual(["only:model"]);
  });

  it("a pane's hidden composer is never the one a chord opens", () => {
    const log: Array<string> = [];
    const tree = (hidden: boolean) => (
      <>
        <Shortcuts />
        <button type="button">Elsewhere</button>
        <Composer name="Pane" hidden={hidden}>
          <Probe control="model" log={log} name="pane" />
        </Composer>
        <Composer name="Main">
          <Probe control="model" log={log} name="main" />
        </Composer>
      </>
    );
    const view = render(tree(false));
    screen.getByLabelText("Pane prompt").focus();
    screen.getByRole("button", { name: "Elsewhere" }).focus();

    // A capture fills the pane: its composer stays mounted, hidden.
    view.rerender(tree(true));
    expect(press(document.body, "M")).toBe(true);
    expect(log).toEqual(["main:model"]);
  });

  it("the chord does nothing from an open dialog or another text field", () => {
    const log: Array<string> = [];
    render(
      <>
        <Shortcuts />
        <div role="dialog" aria-modal="true">
          <button type="button">Confirm</button>
        </div>
        <input aria-label="Search" />
        <Composer name="Only">
          <Probe control="model" log={log} name="only" />
        </Composer>
      </>,
    );
    const confirm = screen.getByRole("button", { name: "Confirm" });
    confirm.focus();
    expect(press(confirm, "M")).toBe(false);
    const search = screen.getByLabelText("Search");
    search.focus();
    expect(press(search, "M")).toBe(false);
    expect(log).toEqual([]);
  });

  it("a chord for a missing or disabled picker opens nothing", () => {
    const log: Array<string> = [];
    render(
      <>
        <Shortcuts />
        <Composer name="Only">
          <Probe acts={false} control="access" log={log} name="only" />
          <CodeWhereControl
            baseBranchPicker={<button type="button">Start from: main</button>}
            branch="main"
            disabled
            onWorkspaceChange={vi.fn()}
            workspace="managed-worktree"
            worktreeBranch="octant/fix"
          />
        </Composer>
      </>,
    );
    const prompt = screen.getByLabelText("Only prompt");
    prompt.focus();

    // The access picker declines, the model picker is not there at all, and
    // the disabled Where control refuses: the keys keep their own meaning.
    expect(press(prompt, "A")).toBe(false);
    expect(log).toEqual(["only:access"]);
    expect(press(prompt, "M")).toBe(false);
    expect(press(prompt, "X")).toBe(false);
    expect(press(prompt, "G")).toBe(false);
    expect(openWherePanel()).toBeNull();
  });

  it("the branch chord opens Where on Start from, and the worktree chord opens Where alone", async () => {
    const tree = (workspace: "managed-worktree" | "current-checkout") => (
      <>
        <Shortcuts />
        <Composer name="Code">
          <CodeWhereControl
            baseBranchPicker={
              <CodeBranchSelector
                branch="main"
                onSelectRef={vi.fn()}
                presentation="row"
                refs={refs}
                startFromOrigin={false}
              />
            }
            branch="main"
            onWorkspaceChange={vi.fn()}
            workspace={workspace}
            worktreeBranch="octant/fix"
          />
        </Composer>
      </>
    );
    const view = render(tree("managed-worktree"));
    const prompt = screen.getByLabelText("Code prompt");
    prompt.focus();

    expect(press(prompt, "X")).toBe(true);
    expect(openWherePanel()).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Choose base branch" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    view.unmount();

    const again = render(tree("managed-worktree"));
    const field = screen.getByLabelText("Code prompt");
    field.focus();
    expect(press(field, "G")).toBe(true);
    expect(openWherePanel()).not.toBeNull();
    expect(await screen.findByRole("dialog", { name: "Choose base branch" })).toBeVisible();
    expect(screen.getByRole("searchbox", { name: "Search refs" })).toBeVisible();
    again.unmount();

    // This checkout has no Start from list: the chord opens the menu alone.
    render(tree("current-checkout"));
    const last = screen.getByLabelText("Code prompt");
    last.focus();
    expect(press(last, "G")).toBe(true);
    expect(openWherePanel()).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Choose base branch" })).toBeNull();
  });

  it("follows a chord the person recorded instead of the default", () => {
    localStorage.setItem(KEYBINDINGS_STORAGE_KEY, '{"composer-model-picker":"Mod+Alt+K"}');
    const log: Array<string> = [];
    render(
      <>
        <Shortcuts />
        <Composer name="Only">
          <Probe control="model" log={log} name="only" />
        </Composer>
      </>,
    );
    const prompt = screen.getByLabelText("Only prompt");
    prompt.focus();
    expect(press(prompt, "M")).toBe(false);
    expect(press(prompt, "k", { metaKey: true, altKey: true })).toBe(true);
    expect(log).toEqual(["only:model"]);
  });
});
