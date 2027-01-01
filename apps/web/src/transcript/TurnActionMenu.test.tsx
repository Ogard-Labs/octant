import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNoteCommand,
} from "@octant/contracts/saved-notes";
import { WindowNoticeContext } from "../shell/windowNotice";
import { SavedNotesContext, type SavedNotesRead, type SavedNotesSource } from "../todos/savedNotes";
import { TranscriptDisplayMaskContext } from "./displayMask";
import { PhoneContinuationProvider } from "../continuity/PhoneContinuation";
import { TurnTime } from "./TurnHeader";
import { copyText, TurnActionMenu, type TurnAction, type TurnWords } from "./TurnActionMenu";

const actions = [
  { label: "Branch from here", value: "branch" },
  { label: "Checkpoint", value: "checkpoint" },
  { label: "Copy references", value: "copy-references" },
] as const;

function menu(onAction = vi.fn()) {
  render(
    <TurnActionMenu actions={actions} onAction={onAction}>
      <p>Please summarize this.</p>
    </TurnActionMenu>,
  );
  return onAction;
}

describe("the turn action menu", () => {
  it("offers just this turn only after a phone is chosen", async () => {
    const user = userEvent.setup();
    const target = {
      mode: "work" as const,
      threadId: "11111111-1111-4111-8111-111111111111",
      turnId: "22222222-2222-4222-8222-222222222222",
    };
    const deviceId = "33333333-3333-4333-8333-333333333333";
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json([
          { deviceId, name: "My phone" },
          { deviceId: target.threadId, name: "Tablet" },
        ]),
      )
      .mockResolvedValueOnce(Response.json({ status: "offered" }));
    render(
      <PhoneContinuationProvider
        port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
      >
        <TurnActionMenu actions={actions} onAction={vi.fn()} location={target}>
          <p>This stays here.</p>
        </TurnActionMenu>
      </PhoneContinuationProvider>,
    );
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const handoff = await screen.findByRole("menuitem", { name: /Continue on phone/ });
    expect(fetch).not.toHaveBeenCalled();
    await user.click(handoff);
    const choice = await screen.findByRole("button", { name: "My phone" });
    expect(fetch).toHaveBeenCalledOnce();
    await user.click(choice);
    expect(await screen.findByText(/Open Octant on My phone/)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      kind: "offer",
      deviceId,
      target,
    });
  });

  it("keeps secondary actions in one More actions control instead of as permanent text", () => {
    menu();

    const trigger = screen.getByRole("button", { name: "More actions" });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveClass("shell-icon-button");
    expect(trigger.className).not.toMatch(/\bbtn-icon\b/);
    expect(screen.queryByRole("button", { name: "Branch from here" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Checkpoint" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy references" })).not.toBeInTheDocument();
  });

  it("opens the same actions from the keyboard and restores focus on Escape", async () => {
    const user = userEvent.setup();
    const onAction = menu();
    const trigger = screen.getByRole("button", { name: "More actions" });

    trigger.focus();
    await user.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Branch from here" })).toHaveFocus(),
    );
    // The items are commands, so a screen reader must not announce them as
    // unchecked radio choices.
    expect(screen.queryAllByRole("menuitemradio")).toHaveLength(0);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("dismisses the open menu without firing an action and leaves the trigger focused", async () => {
    const user = userEvent.setup();
    const onAction = menu();
    const trigger = screen.getByRole("button", { name: "More actions" });

    await user.click(trigger);
    expect(await screen.findByRole("menuitem", { name: "Checkpoint" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("mirrors the same actions on the platform context menu", async () => {
    const user = userEvent.setup();
    const onAction = menu();

    fireEvent.contextMenu(screen.getByText("Please summarize this."));
    expect(await screen.findByRole("menuitem", { name: "Branch from here" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Checkpoint" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Copy references" })).toBeVisible();

    await user.click(screen.getByRole("menuitem", { name: "Copy references" }));
    expect(onAction).toHaveBeenCalledWith("copy-references");
  });

  it("dismisses the context menu on Escape without firing an action", async () => {
    const user = userEvent.setup();
    const onAction = menu();

    fireEvent.contextMenu(screen.getByText("Please summarize this."));
    expect(await screen.findByRole("menuitem", { name: "Branch from here" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("menuitem", { name: "Branch from here" })).not.toBeInTheDocument(),
    );
    expect(onAction).not.toHaveBeenCalled();
  });

  it("names the More actions control for a screen reader", () => {
    menu();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveAccessibleName(
      "More actions",
    );
  });

  it("reserves the More actions control so hover and focus cannot shift the turn", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8");
    const start = styles.indexOf(".turn-action-menu {");
    const lastRule =
      'html[data-octant-increased-contrast="true"] .turn-action-menu__more .shell-icon-button';
    const last = styles.indexOf(lastRule, start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(last).toBeGreaterThan(start);
    const block = styles.slice(start, styles.indexOf("}", last) + 1);

    expect(block).toContain("position: absolute");
    expect(block).toMatch(/\.turn-action-menu:hover \.turn-action-menu__more/);
    expect(block).toMatch(/\.turn-action-menu:focus-within \.turn-action-menu__more/);
    expect(block).toContain("opacity: 0");
    expect(block).not.toContain("display: none");
    expect(block).toMatch(/@media \(max-width: 680px\)[\s\S]*opacity: 1/);
    expect(block).toMatch(
      /\[data-octant-increased-contrast="true"\] \.turn-action-menu__more \{[^}]*opacity: 1/,
    );
  });

  it("keeps More off the first line of a reply that has no header", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8");
    const sheet = document.createElement("style");
    // The corner's own rule and the two that move it, without the hover states.
    const start = styles.indexOf(".turn-action-menu__more {");
    sheet.textContent = styles.slice(start, styles.indexOf(".turn-action-menu:hover", start));
    document.head.append(sheet);
    const placed = (reply: string) => {
      const row = document.createElement("div");
      row.innerHTML = reply;
      document.body.append(row);
      const more = row.querySelector(".turn-action-menu__more");
      const { top, bottom } = getComputedStyle(more ?? row);
      row.remove();
      return { top, bottom };
    };
    const more = '<div class="turn-action-menu__more"></div>';
    const live = '<div class="turn-header turn-live-line"></div>';
    const header = '<header class="turn-header"></header>';
    const inside = (parts: string) =>
      `<article class="turn-agent"><div class="turn-action-menu">${parts}${more}</div></article>`;
    const around = (parts: string) =>
      `<div class="turn-action-menu"><article class="turn-agent">${parts}</article>${more}</div>`;
    for (const reply of [inside, around]) {
      expect(placed(reply(`${header}<p>Text</p>`)).top).not.toBe("auto");
      const running = placed(reply(`<p>Text</p>${live}`));
      const plain = placed(reply("<p>Text</p>"));
      expect(running.top).toBe("auto");
      expect(plain.top).toBe("auto");
      expect(running.bottom).not.toBe(plain.bottom);
    }
    sheet.remove();
  });

  it("copies a message from the action beside its timestamp", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const { container } = render(
      <TurnTime at="2026-09-08T06:00:00Z" copyValue="A message to copy" />,
    );
    const action = screen.getByRole("button", { name: "Copy message" });
    expect(action.parentElement).toBe(container.querySelector("time")?.parentElement);
    await user.click(action);
    expect(writeText).toHaveBeenCalledWith("A message to copy");
  });

  it("writes the turn's references when the host exposes a clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });

    await copyText("Please summarize this.\nhttps://example.test/guide");

    expect(writeText).toHaveBeenCalledWith("Please summarize this.\nhttps://example.test/guide");
    vi.unstubAllGlobals();
  });
});

describe("keeping a message's words", () => {
  const change = vi.fn(async (_command: SavedNoteCommand) => ({ status: "saved" as const }));
  const source = (read: SavedNotesRead = { status: "loading" }): SavedNotesSource => ({
    read,
    change,
    hold: () => () => undefined,
  });
  const say = vi.fn();
  function saveMenu(
    words: TurnWords | undefined,
    options: {
      readonly actions?: ReadonlyArray<TurnAction>;
      readonly notes?: SavedNotesSource | undefined;
      readonly identities?: ReadonlyArray<string>;
    } = {},
  ) {
    const notes = "notes" in options ? options.notes : source();
    render(
      <WindowNoticeContext value={say}>
        <SavedNotesContext value={notes}>
          <TranscriptDisplayMaskContext
            value={
              options.identities === undefined
                ? undefined
                : { enabled: true, identities: options.identities }
            }
          >
            <TurnActionMenu
              actions={options.actions ?? actions}
              onAction={vi.fn()}
              {...(words === undefined ? {} : { words })}
            >
              <p>The message.</p>
            </TurnActionMenu>
          </TranscriptDisplayMaskContext>
        </SavedNotesContext>
      </WindowNoticeContext>,
    );
  }
  const open = async (name: string) => {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    return { user, row: await screen.findByRole("menuitem", { name }) };
  };
  beforeEach(() => {
    change.mockClear();
    say.mockClear();
  });

  it("saves a sent message as a prompt and says where it went", async () => {
    saveMenu({ kind: "prompt", text: "Look again\nat the **focus**" });
    const { user, row } = await open("Save as prompt");
    await user.click(row);
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith({
        title: "Saved to your prompts",
        detail: "Look again",
        tone: "success",
      }),
    );
    expect(change.mock.calls[0]?.[0]).toMatchObject({
      noteKind: "prompt",
      title: "Look again",
      text: "Look again\nat the **focus**",
    });
  });

  it("saves a reply's own prose as a note, Markdown and all", async () => {
    saveMenu({ kind: "note", text: "<think>Hm.</think>## The *answer*\n\n- one" });
    const { user, row } = await open("Save as note");
    await user.click(row);
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]?.[0]).toMatchObject({
      noteKind: "note",
      title: "The answer",
      text: "## The *answer*\n\n- one",
    });
  });

  it("names a reply after its answer, not after a line on the way to it", async () => {
    const onTheWay = "I'll read the test first.\n\n";
    const text = `${onTheWay}The test is fixed. It read the clock twice.\n\nDone.`;
    saveMenu({ kind: "note", text, steps: [{ replyBytes: onTheWay.length }] });
    const { user, row } = await open("Save as note");
    await user.click(row);
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(change.mock.calls[0]?.[0]).toMatchObject({
      title: "The test is fixed. It read the clock twice.",
      text,
    });
  });

  it("saves a masked text as it is shown", async () => {
    saveMenu(
      { kind: "prompt", text: "Write to Ada Lovelace today" },
      { identities: ["Ada Lovelace"] },
    );
    const { user, row } = await open("Save as prompt");
    await user.click(row);
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(change.mock.calls[0]?.[0])).not.toContain("Lovelace");
  });

  it("is off, never cut, for a text longer than a saved one may be", async () => {
    saveMenu({ kind: "note", text: "x".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS + 1) });
    const { row } = await open("Save as note");
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription("Too long to save");
  });

  it("is off with the reason while the list cannot be read", async () => {
    saveMenu(
      { kind: "note", text: "Words" },
      { notes: source({ status: "failed", message: "Studio cannot be reached." }) },
    );
    const { row } = await open("Save as note");
    expect(row).toHaveAccessibleDescription("Studio cannot be reached.");
  });

  it("is left out where the window has no list, and makes no menu of its own", async () => {
    saveMenu({ kind: "prompt", text: "Words" }, { notes: undefined });
    await open("Checkpoint");
    expect(screen.queryByRole("menuitem", { name: "Save as prompt" })).not.toBeInTheDocument();
    cleanup();
    saveMenu({ kind: "prompt", text: "Words" }, { actions: [] });
    expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
  });
});
