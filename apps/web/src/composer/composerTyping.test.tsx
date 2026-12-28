import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposerInput, type ComposerInputElement } from "./ComposerInput";
import { noteWorkspaceCovered } from "./composerControl";
import { ThreadComposer } from "./ThreadComposer";

function Composer(props: {
  readonly name?: string;
  readonly draft?: string;
  readonly readOnly?: boolean;
  readonly disabled?: boolean;
}) {
  const [value, setValue] = useState(props.draft ?? "");
  return (
    <ThreadComposer
      input={
        <ComposerInput
          aria-label={props.name ?? "Message"}
          className="composer-input"
          disabled={props.disabled}
          readOnly={props.readOnly}
          value={value}
          onChange={({ currentTarget }) => setValue(currentTarget.value)}
        />
      }
      row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
    />
  );
}

const prompt = (name = "Message") => screen.getByLabelText<ComposerInputElement>(name);

afterEach(() => {
  noteWorkspaceCovered(false);
  document.getSelection()?.removeAllRanges();
});

describe("typing with no control focused", () => {
  it("keeps the first character once and continues typing at the saved caret", async () => {
    const user = userEvent.setup();
    render(<Composer draft="a draft" />);
    const input = prompt();
    input.setSelectionRange(2, 2);
    await user.keyboard("New ");
    expect(input).toHaveFocus();
    expect(input.value).toBe("a New draft");
    expect(input.selectionStart).toBe(6);
    await user.keyboard("{Control>}z{/Control}");
    expect(input.value).toBe("a draft");
  });

  it("uses the active split even after another pane had focus", async () => {
    const panes = (left: boolean) => (
      <>
        <section className="workspace-pane" data-active={left}>
          <Composer name="Left" draft="Keep" />
          <div role="listbox" aria-label="Left suggestions" />
        </section>
        <section className="workspace-pane" data-active={!left}>
          <Composer name="Right" />
        </section>
      </>
    );
    const view = render(panes(true));
    expect(fireEvent.keyDown(document.body, { key: "x" })).toBe(true);
    prompt("Left").focus();
    prompt("Left").blur();
    view.rerender(panes(false));
    expect(fireEvent.keyDown(document.body, { key: "Å", shiftKey: true })).toBe(false);
    await Promise.resolve();
    expect(prompt("Right")).toHaveFocus();
    expect(prompt("Right").value).toBe("Å");
    expect(prompt("Right").selectionStart).toBe(1);
    expect(prompt("Left").value).toBe("Keep");
  });

  it("keeps typing in the clicked transcript's own conversation", async () => {
    const user = userEvent.setup();
    render(
      <>
        <section className="conversation-workspace">
          <div data-transcript-window="" tabIndex={-1}>
            Transcript
          </div>
          <Composer name="Main" />
        </section>
        <section className="conversation-workspace">
          <Composer name="Side" />
          <div role="listbox" aria-label="Side chat commands" />
        </section>
      </>,
    );
    prompt("Side").focus();
    const transcript = screen.getByText("Transcript");
    await user.click(transcript);
    for (const shiftKey of [false, true]) {
      expect(fireEvent.keyDown(transcript, { key: " ", shiftKey })).toBe(true);
      expect(transcript).toHaveFocus();
    }
    await user.keyboard("/");
    expect(prompt("Main")).toHaveFocus();
    expect(prompt("Main").value).toBe("/");
    expect(prompt("Side").value).toBe("");
  });

  it("keeps sidebar results open without blocking typing back in the transcript", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input type="search" aria-label="Search" />
        <div
          role="listbox"
          className="sidebar-search-results__list"
          aria-label="Threads that match"
        />
        <div data-transcript-window="" tabIndex={-1}>
          Transcript
        </div>
        <Composer />
      </>,
    );
    const search = screen.getByRole("searchbox");
    await user.type(search, "reply");
    await user.click(screen.getByText("Transcript"));
    await user.keyboard("x");
    expect(search).toHaveValue("reply");
    expect(prompt()).toHaveFocus();
    expect(prompt().value).toBe("x");
  });

  it("leaves focused controls, editors, terminals and other keyboard surfaces alone", async () => {
    const user = userEvent.setup();
    const activate = vi.fn();
    render(
      <>
        <button type="button" onClick={activate}>
          Action
        </button>
        <input aria-label="Search" />
        <div contentEditable="true" tabIndex={0} />
        <div className="monaco-editor" tabIndex={0} />
        <div data-terminal-surface="" tabIndex={0} />
        <div role="application" tabIndex={0} />
        <Composer />
      </>,
    );
    screen.getByText("Action").focus();
    await user.keyboard(" {Enter}");
    expect(activate).toHaveBeenCalledTimes(2);
    for (const surface of document.querySelectorAll<HTMLElement>("button, input, [tabindex='0']")) {
      if (surface === prompt()) continue;
      surface.focus();
      expect(fireEvent.keyDown(surface, { key: "a" })).toBe(true);
      expect(fireEvent.keyDown(document.body, { key: "a" })).toBe(true);
      expect(surface).toHaveFocus();
      surface.blur();
      expect(fireEvent.keyDown(surface, { key: "a" })).toBe(true);
    }
    expect(prompt().value).toBe("");
  });

  it("does not take shortcuts, consumed events, composition, navigation or repeats", () => {
    render(<Composer />);
    for (const init of [
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
      { isComposing: true },
      { keyCode: 229 },
      { repeat: true },
      { key: "Dead" },
      { key: "Enter" },
      { key: "ArrowDown" },
    ]) {
      expect(fireEvent.keyDown(document.body, { key: "a", ...init })).toBe(true);
    }
    document.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    fireEvent.keyDown(document.body, { key: "a" });
    expect(prompt()).not.toHaveFocus();
    expect(prompt().value).toBe("");
  });

  it("leaves selected text, a dialog without focus and a covering page undisturbed", () => {
    const tree = (hidden: boolean) => (
      <>
        <div role="dialog" hidden={hidden} />
        <div role="dialog" aria-hidden="true" aria-label="Closed editor search" />
        <p>Selected reply</p>
        <Composer />
      </>
    );
    const view = render(tree(false));
    const type = () => fireEvent.keyDown(document.body, { key: "j" });
    expect(type()).toBe(true);
    view.rerender(tree(true));
    noteWorkspaceCovered(true);
    expect(type()).toBe(true);
    noteWorkspaceCovered(false);
    document.getSelection()?.selectAllChildren(screen.getByText("Selected reply"));
    expect(type()).toBe(true);
    expect(document.getSelection()?.toString()).toBe("Selected reply");
    document.getSelection()?.removeAllRanges();
    expect(type()).toBe(false);
    expect(prompt().value).toBe("j");
  });

  it("does not overwrite a selection saved by the unfocused draft", () => {
    render(<Composer draft="Keep me" />);
    prompt().setSelectionRange(0, 4);
    expect(fireEvent.keyDown(document.body, { key: "a" })).toBe(true);
    expect(prompt().value).toBe("Keep me");
    expect(prompt()).not.toHaveFocus();
  });

  it("never guesses between prompts or writes into an unavailable draft", () => {
    const view = render(
      <>
        <Composer name="First" />
        <Composer name="Second" />
      </>,
    );
    expect(fireEvent.keyDown(document.body, { key: "x" })).toBe(true);
    for (const tree of [
      <Composer readOnly />,
      <Composer disabled />,
      <div hidden>
        <Composer />
      </div>,
      <div inert>
        <Composer />
      </div>,
      <div className="workspace-pane" data-active="false">
        <Composer />
      </div>,
    ]) {
      view.rerender(tree);
      expect(fireEvent.keyDown(document.body, { key: "x" })).toBe(true);
    }
    expect(prompt().value).toBe("");
  });
});
