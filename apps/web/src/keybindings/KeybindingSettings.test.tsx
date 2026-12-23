import { fireEvent, render, renderHook, screen, within, act } from "@testing-library/react";
import { OCTANT_KEYBINDING_ACTIONS } from "@octant/domain";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { threadRestUndoStore } from "../app/threadRestUndoStore";
import { KeybindingSettings } from "./KeybindingSettings";
import { createKeybindingStore, useKeybindings, type KeybindingStore } from "./useKeybindings";

function memoryStore(initial = ""): KeybindingStore {
  const values = new Map<string, string>();
  if (initial.length > 0) values.set("octant.keybindings.v1", initial);
  return createKeybindingStore({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  });
}

function renderSettings(store: KeybindingStore) {
  const hook = renderHook(() => useKeybindings(store));
  const view = render(<KeybindingSettings controller={hook.result.current} />);
  const rerender = () => view.rerender(<KeybindingSettings controller={hook.result.current} />);
  return { hook, rerender };
}

describe("KeybindingSettings", () => {
  it("groups each shortcut under the area it reaches", () => {
    renderSettings(memoryStore());

    for (const action of OCTANT_KEYBINDING_ACTIONS) {
      const heading = screen.getByRole("heading", { level: 2, name: action.area });
      const group = heading.parentElement;
      if (group === null) throw new Error(`Missing ${action.area} group`);
      expect(
        within(group).getByRole("button", {
          name: `Change the chord for ${action.label}`,
        }),
      ).toBeInTheDocument();
    }
  });

  it("shows the numbered thread jumps as Not set in a browser, where the browser keeps Mod+digit for tabs", () => {
    renderSettings(memoryStore());

    expect(
      screen.getByRole("button", { name: "Change the chord for Open visible thread 1" }),
    ).toHaveTextContent("Not set");
  });

  it("keeps the saved thread and coordinator chords separate without mode shortcuts", () => {
    renderSettings(memoryStore('{"new-thread":"Mod+Alt+J","new-coordinator":"Mod+Alt+K"}'));

    expect(
      screen.getByRole("button", { name: "Change the chord for Start a new thread" }),
    ).toHaveTextContent("J");
    expect(
      screen.getByRole("button", { name: /Change the chord for .*coordinator/ }),
    ).toHaveTextContent("K");
    expect(screen.queryByRole("button", { name: /Switch to (Chat|Work|Code)/ })).toBeNull();
  });

  it("finds a shortcut by what it does or by its keys, and says when nothing matches", async () => {
    const user = userEvent.setup();
    renderSettings(memoryStore());
    const search = screen.getByRole("searchbox", { name: "Search shortcuts" });

    await user.type(search, "palette");
    expect(
      screen.getByRole("button", { name: "Change the chord for Open the command palette" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Change the chord for Start a new thread" }),
    ).toBeNull();

    await user.clear(search);
    await user.type(search, "mod+k");
    expect(
      screen.getByRole("button", { name: "Change the chord for Open the command palette" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Change the chord for Start a new thread" }),
    ).toBeNull();

    await user.clear(search);
    await user.type(search, "no such action");
    expect(screen.getByText("No shortcuts match.")).toBeInTheDocument();
    expect(
      screen.queryAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["Keybindings file"]);

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(screen.queryByText("No shortcuts match.")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Change the chord for Start a new thread" }),
    ).toBeInTheDocument();
  });

  it("keeps every area's section mounted while a search hides it, so the page's links stay", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <KeybindingSettings
        controller={renderHook(() => useKeybindings(memoryStore())).result.current}
      />,
    );
    const areas = new Set(OCTANT_KEYBINDING_ACTIONS.map((action) => action.area));

    await user.type(screen.getByRole("searchbox", { name: "Search shortcuts" }), "no such action");

    const sections = container.querySelectorAll('section[id^="keybinding-settings-"]');
    expect(sections).toHaveLength(areas.size + 1);
    for (const area of areas) {
      expect(
        container.querySelector(`#keybinding-settings-${area.toLowerCase()}`)?.closest("[hidden]"),
      ).not.toBeNull();
    }
  });

  it("keeps raw JSON behind an advanced disclosure", () => {
    renderSettings(memoryStore());

    const disclosure = screen.getByText("Edit keybindings JSON").closest("details");
    expect(disclosure).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Keybindings JSON")).not.toBeVisible();
  });

  it("records a pressed chord and puts it in the saved document", async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { hook, rerender } = renderSettings(store);

    const zen = screen.getByRole("button", { name: "Change the chord for Toggle Zen desk" });
    await user.click(zen);
    expect(zen).toHaveTextContent("Press a chord…");
    fireEvent.keyDown(zen, { key: "j", metaKey: true, altKey: true });

    expect(JSON.parse(hook.result.current.document)).toEqual({ "zen-mode": "Mod+Alt+J" });
    rerender();
    expect(
      screen.getByRole("button", { name: "Change the chord for Toggle Zen desk" }),
    ).toHaveTextContent(/J/);
  });

  it("records a chord for a picker shortcut under Composer", async () => {
    const user = userEvent.setup();
    const { hook, rerender } = renderSettings(memoryStore());

    const heading = screen.getByRole("heading", { level: 2, name: "Composer" });
    const group = heading.parentElement;
    if (group === null) throw new Error("Missing Composer group");
    const picker = within(group).getByRole("button", {
      name: "Change the chord for Open the model picker",
    });
    expect(picker).toHaveTextContent(/M/);
    await user.click(picker);
    fireEvent.keyDown(picker, { key: "k", metaKey: true, altKey: true });

    expect(JSON.parse(hook.result.current.document)).toEqual({
      "composer-model-picker": "Mod+Alt+K",
    });
    rerender();
    expect(
      screen.getByRole("button", { name: "Change the chord for Open the model picker" }),
    ).toHaveTextContent(/K/);
  });

  it("an unbound effort step shows Not set and records a chord", async () => {
    const user = userEvent.setup();
    const { hook, rerender } = renderSettings(memoryStore());

    const raise = screen.getByRole("button", {
      name: "Change the chord for Raise the effort level",
    });
    expect(raise).toHaveTextContent("Not set");
    expect(raise).not.toHaveTextContent("Unbound");
    await user.click(raise);
    fireEvent.keyDown(raise, { key: "ArrowUp", metaKey: true, altKey: true });

    expect(JSON.parse(hook.result.current.document)).toEqual({
      "composer-effort-up": "Mod+Alt+ArrowUp",
    });
    rerender();
    const recorded = screen.getByRole("button", {
      name: "Change the chord for Raise the effort level",
    });
    expect(recorded).not.toHaveTextContent("Not set");
    // Its neighbour stays unbound.
    expect(
      screen.getByRole("button", { name: "Change the chord for Lower the effort level" }),
    ).toHaveTextContent("Not set");
  });

  it("starts up where reading the storage property itself throws", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });

    try {
      // A browser with site data blocked throws from the property, not from a
      // later call, so keybindings have to survive never reaching storage at
      // all rather than taking the whole settings surface down with them.
      expect(createKeybindingStore().getSnapshot()).toBe("");
    } finally {
      if (original === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
      else Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("keeps a chord for this sitting when storage refuses to persist it", async () => {
    const user = userEvent.setup();
    const refusing = createKeybindingStore({
      getItem: () => null,
      setItem: () => {
        throw new Error("Storage is full.");
      },
    });
    const { hook, rerender } = renderSettings(refusing);

    const zen = screen.getByRole("button", { name: "Change the chord for Toggle Zen desk" });
    await user.click(zen);
    fireEvent.keyDown(zen, { key: "j", metaKey: true, altKey: true });

    // Persistence is best-effort, but the chord the user just pressed has to
    // take effect now rather than reading back as if nothing happened.
    expect(JSON.parse(hook.result.current.document)).toEqual({ "zen-mode": "Mod+Alt+J" });
    rerender();
    expect(
      screen.getByRole("button", { name: "Change the chord for Toggle Zen desk" }),
    ).toHaveTextContent(/J/);
  });

  it("keeps a recorded chord from reaching the global handler it is naming", async () => {
    const user = userEvent.setup();
    const globalHandler = vi.fn();
    document.addEventListener("keydown", globalHandler);
    const { hook } = renderSettings(memoryStore());

    try {
      const zen = screen.getByRole("button", { name: "Change the chord for Toggle Zen desk" });
      await user.click(zen);
      fireEvent.keyDown(zen, { key: "j", metaKey: true, altKey: true });

      expect(JSON.parse(hook.result.current.document)).toEqual({ "zen-mode": "Mod+Alt+J" });
      // Naming a chord must not also run it: the window-level listeners are
      // exactly the ones the chord is being bound to.
      expect(globalHandler).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", globalHandler);
    }
  });

  it("lists the terminal's way out and records it as a modified Escape", async () => {
    const user = userEvent.setup();
    const { hook } = renderSettings(memoryStore());

    const heading = screen.getByRole("heading", { level: 2, name: "Terminal" });
    const group = heading.parentElement;
    if (group === null) throw new Error("Missing Terminal group");
    const next = within(group).getByRole("button", {
      name: "Change the chord for Move focus out of the terminal to the next control",
    });
    await user.click(next);
    // A bare Escape cancels recording; one held with a modifier is the chord.
    fireEvent.keyDown(next, { key: "Escape" });
    expect(next).not.toHaveTextContent("Press a chord…");
    await user.click(next);
    fireEvent.keyDown(next, { key: "Escape", altKey: true });

    expect(JSON.parse(hook.result.current.document)).toEqual({
      "terminal-focus-next": "Alt+Escape",
    });
  });

  it("refuses a chord that would swallow ordinary typing and changes nothing", async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { hook } = renderSettings(store);

    const search = screen.getByRole("button", {
      name: "Change the chord for Find a file by name",
    });
    await user.click(search);
    fireEvent.keyDown(search, { key: "q" });

    expect(screen.getByRole("alert")).toHaveTextContent(/swallow ordinary typing/i);
    expect(hook.result.current.document).toBe("");
  });

  it("refuses to record an editor chord, says why, and changes nothing", async () => {
    const user = userEvent.setup();
    const { hook } = renderSettings(memoryStore());

    const search = screen.getByRole("button", {
      name: "Change the chord for Find a file by name",
    });
    await user.click(search);
    fireEvent.keyDown(search, { key: "z", ctrlKey: true });

    expect(screen.getByRole("alert")).toHaveTextContent("Mod+Z is Undo in text fields.");
    expect(hook.result.current.document).toBe("");
  });

  it("reports an editor chord typed into the JSON and keeps the default", async () => {
    const user = userEvent.setup();
    const { rerender } = renderSettings(memoryStore());

    await user.click(screen.getByText("Edit keybindings JSON"));
    fireEvent.change(screen.getByLabelText("Keybindings JSON"), {
      target: { value: '{"code-file-search":"Mod+C"}' },
    });
    await user.click(screen.getByRole("button", { name: "Save JSON" }));
    rerender();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "code-file-search: Mod+C is Copy in text fields. Using the default instead.",
    );
    expect(
      screen.getByRole("button", { name: "Change the chord for Find a file by name" }),
    ).toHaveTextContent("Ctrl+P");
  });

  it("names the action that will not run when two share a chord", () => {
    renderSettings(memoryStore('{"code-file-search":"Mod+K"}'));

    expect(screen.getByRole("note")).toHaveTextContent(/Shares .* with Open the command palette/);
  });

  it("shows no warning when a Review-page key shares a chord with a global action", () => {
    renderSettings(memoryStore('{"review-next":"Mod+Shift+M"}'));

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("reports an override it could not apply instead of silently using the default", () => {
    renderSettings(memoryStore('{"code-file-search":"p"}'));

    expect(screen.getByRole("alert")).toHaveTextContent(/code-file-search.*Using the default/s);
  });

  it("refuses to save malformed JSON with an error line under the field, leaving the effective chords alone", async () => {
    const user = userEvent.setup();
    const store = memoryStore();
    const { hook } = renderSettings(store);

    await user.click(screen.getByText("Edit keybindings JSON"));
    fireEvent.change(screen.getByLabelText("Keybindings JSON"), { target: { value: "{oops" } });
    await user.click(screen.getByRole("button", { name: "Save JSON" }));

    const field = screen.getByLabelText("Keybindings JSON");
    expect(screen.getByRole("alert")).toHaveTextContent(/not valid JSON/i);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(/not valid JSON/i);
    expect(hook.result.current.document).toBe("");

    fireEvent.change(field, { target: { value: "{}" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts every action back on its default at once, and takes it back with Undo", async () => {
    const user = userEvent.setup();
    const store = memoryStore('{"zen-mode":"Mod+Alt+J"}');
    const { hook, rerender } = renderSettings(store);

    await user.click(screen.getByRole("button", { name: "Reset all to defaults" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hook.result.current.document).toBe("");

    const offered = threadRestUndoStore.current();
    expect(offered?.title).toBe("Shortcuts reset");
    act(() => offered?.undo());
    expect(hook.result.current.document).toBe('{"zen-mode":"Mod+Alt+J"}');
    threadRestUndoStore.dismiss();

    // Nothing of the person's is left to put back, so nothing is offered.
    act(() => hook.result.current.resetAll());
    rerender();
    await user.click(screen.getByRole("button", { name: "Reset all to defaults" }));
    expect(threadRestUndoStore.current()).toBeUndefined();
  });
});

describe("useKeybindings", () => {
  it("keeps one action's override when another is reset", () => {
    const store = memoryStore();
    const { result } = renderHook(() => useKeybindings(store));

    act(() => result.current.bind("zen-mode", "Mod+Alt+J"));
    act(() => result.current.bind("command-palette", "Mod+Alt+K"));
    act(() => result.current.reset("zen-mode"));

    expect(JSON.parse(result.current.document)).toEqual({ "command-palette": "Mod+Alt+K" });
  });
});
