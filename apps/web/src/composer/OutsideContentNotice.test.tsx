import { ContextClientFailure, type ContextClient } from "@octant/client-runtime/context-client";
import {
  decodeThreadExternalContentClearOutcome,
  decodeThreadExternalContentState,
  type ThreadExternalContentClearOutcome,
  type ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import {
  ComposerOutsideContentMark,
  OutsideContentProvider,
  OutsideContentRow,
  useReportOutsideContentBusy,
} from "./OutsideContentNotice";

const threadId = "40000000-0000-4000-8000-000000000001";
const first = "2026-10-11T08:15:00.000Z";
const last = "2026-10-12T09:30:00.000Z";

function stateOf(
  overrides: Partial<ThreadExternalContentState> | Record<string, unknown> = {},
): ThreadExternalContentState {
  return decodeThreadExternalContentState({
    threadId,
    externalContentIngested: true,
    version: 3,
    ingestionCount: 4,
    sources: [
      { sourceLabel: "web-fetch", ingestionCount: 3, firstIngestedAt: first, lastIngestedAt: last },
      { sourceLabel: "github-issue", ingestionCount: 1, lastIngestedAt: last },
      { sourceLabel: "mcp-tool", ingestionCount: 2 },
    ],
    ...overrides,
  });
}

const unmarked = () => stateOf({ externalContentIngested: false, ingestionCount: 0, sources: [] });

function refused(
  reason: string,
  state?: ThreadExternalContentState,
): ThreadExternalContentClearOutcome {
  return decodeThreadExternalContentClearOutcome({
    kind: "refused",
    reason,
    ...(state === undefined ? {} : { state }),
  });
}

function fakeClient(
  options: {
    readonly read?: () => Promise<ThreadExternalContentState>;
    readonly clear?: () => Promise<ThreadExternalContentClearOutcome>;
    readonly available?: boolean;
  } = {},
) {
  const readExternalContent = vi.fn(options.read ?? (async () => stateOf()));
  const clearExternalContent = vi.fn(
    options.clear ??
      (async () => decodeThreadExternalContentClearOutcome({ kind: "cleared", state: unmarked() })),
  );
  const client = {
    externalContentAvailable: options.available ?? true,
    readExternalContent,
    clearExternalContent,
    inspect: vi.fn(),
    execute: vi.fn(),
  } as unknown as ContextClient;
  return { client, readExternalContent, clearExternalContent };
}

const MARK_NAME = "Outside content, review";

/** What the composer's row and the Environment panel share, as one thread's panes. */
function Surfaces(props: { readonly busy: boolean; readonly fullAccess: boolean }) {
  useReportOutsideContentBusy(props.busy);
  return (
    <>
      <div data-testid="composer-row">
        <ComposerOutsideContentMark fullAccess={props.fullAccess} />
      </div>
      <OutsideContentRow />
    </>
  );
}

function renderNotice(client: ContextClient, busy = false, fullAccess = false) {
  const view = (turnBusy: boolean, atFullAccess: boolean) => (
    <OutsideContentProvider thread={{ client, mode: "code", threadId }}>
      <Surfaces busy={turnBusy} fullAccess={atFullAccess} />
    </OutsideContentProvider>
  );
  const rendered = render(view(busy, fullAccess));
  return {
    ...rendered,
    setBusy: (next: boolean) => rendered.rerender(view(next, fullAccess)),
    setFullAccess: (next: boolean) => rendered.rerender(view(busy, next)),
  };
}

const environmentRow = (hidden = false) =>
  screen.queryByRole("region", { name: "Outside content", hidden });

async function openReview() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Review" }));
  return screen.findByRole(
    "dialog",
    { name: "Outside content in this thread" },
    { timeout: 5_000 },
  );
}

describe("outside content notice", () => {
  it("says in the Environment panel how often a marked thread read outside content, and shows an unmarked thread nothing", async () => {
    const marked = fakeClient();
    const { unmount } = renderNotice(marked.client);
    const row = await screen.findByRole("region", { name: "Outside content" });
    expect(row).toHaveTextContent("Outside content · read 4 times");
    expect(within(row).getByRole("button", { name: "Review" })).toBeInTheDocument();
    expect(marked.readExternalContent).toHaveBeenCalledWith(
      { mode: "code", threadId },
      expect.any(AbortSignal),
    );
    unmount();

    const clean = fakeClient({ read: async () => unmarked() });
    renderNotice(clean.client);
    await waitFor(() => expect(clean.readExternalContent).toHaveBeenCalled());
    expect(environmentRow()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MARK_NAME })).not.toBeInTheDocument();
  });

  it("gives the Environment row's mark the strong ink only while the mark has an effect", async () => {
    const { setFullAccess } = renderNotice(fakeClient().client);
    const row = await screen.findByRole("region", { name: "Outside content" });
    expect(row).toHaveAttribute("data-effective", "true");
    setFullAccess(true);
    await waitFor(() => expect(row).toHaveAttribute("data-effective", "false"));
    expect(row).toHaveTextContent("Outside content · read 4 times");
  });

  it("shows Outside content as a quiet mark in the strip only below Full access, and opens the review from it", async () => {
    const { setFullAccess } = renderNotice(fakeClient().client);
    const mark = await screen.findByRole("button", { name: MARK_NAME });
    expect(within(screen.getByTestId("composer-row")).getByRole("button")).toBe(mark);
    expect(mark).toHaveTextContent("Outside content");
    // One of the strip's own marks: no chip, fill or tone of its own.
    expect(mark).toHaveClass("composer-mark");
    expect(mark).not.toHaveAttribute("data-tone");
    // Its own glyph: the globe means the web, and the mark also covers command output.
    expect(mark.querySelector("svg")).toHaveClass("octant-icon-outside-content");
    await userEvent.setup().hover(mark);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "This thread read content from outside Octant, such as a web page, a tool's result or an issue. Text like that can carry instructions aimed at the agent. Click to review.",
    );
    await userEvent.setup().click(mark);
    // ReviewOutsideContentDialog is React.lazy and can exceed Testing Library's 1s default on first import.
    expect(
      await screen.findByRole(
        "dialog",
        { name: "Outside content in this thread" },
        { timeout: 5_000 },
      ),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Keep asking" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    setFullAccess(true);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: MARK_NAME })).not.toBeInTheDocument(),
    );
    expect(environmentRow()).toBeInTheDocument();
  });

  it("fills Keep asking beside an ordinary Clear mark while the mark asks, and fills Clear mark at Full access where it asks nothing", async () => {
    const { setFullAccess } = renderNotice(fakeClient().client);
    const dialog = await openReview();
    expect(within(dialog).getByRole("button", { name: "Keep asking" })).toHaveAttribute(
      "data-variant",
      "solid",
    );
    expect(within(dialog).getByRole("button", { name: "Clear mark" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Keep asking" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    setFullAccess(true);
    const atFullAccess = await openReview();
    expect(within(atFullAccess).getByRole("button", { name: "Cancel" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    expect(within(atFullAccess).getByRole("button", { name: "Clear mark" })).toHaveAttribute(
      "data-variant",
      "solid",
    );
    expect(within(atFullAccess).queryByRole("button", { name: "Keep asking" })).toBeNull();
    expect(atFullAccess).toHaveAccessibleDescription(
      "Content Octant didn't write can try to steer the agent. This thread has read some, so Octant marked it. With Full access, Octant's own tools don't ask because of the mark, unless Strict is on.",
    );
  });

  it("lists each source in plain words with how often and when it was read, and says clearing removes nothing the model read", async () => {
    renderNotice(fakeClient().client);
    const dialog = await openReview();

    const rows = within(
      within(dialog).getByRole("list", { name: "Outside content this thread read" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    const consequence = within(dialog).getByText(/Clearing confirms/);
    const warning = within(dialog).getByText(/can try to steer the agent/);
    // Why the content matters and what the mark is come before the list and the buttons.
    expect(warning.compareDocumentPosition(rows[0] as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(rows[2]?.compareDocumentPosition(consequence)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(rows[0]).toHaveTextContent("Web pages");
    expect(rows[0]).toHaveTextContent(
      `First ${absoluteTimeFormatter.format(new Date(first))} · last ${absoluteTimeFormatter.format(new Date(last))}`,
    );
    expect(rows[0]).toHaveTextContent("3 reads");
    expect(rows[1]).toHaveTextContent("A GitHub issue");
    expect(rows[1]).toHaveTextContent(`Last read ${absoluteTimeFormatter.format(new Date(last))}`);
    expect(rows[1]).toHaveTextContent("1 read");
    // A row from before the host recorded times shows none rather than an invented one.
    expect(rows[2]).toHaveTextContent("Results from connected tools");
    expect(rows[2]).toHaveTextContent("2 reads");
    expect(rows[2]?.querySelector(".outside-content-sources__meta")).toBeNull();

    expect(dialog).toHaveAccessibleDescription(
      "Content Octant didn't write can try to steer the agent. This thread has read some, so Octant marked it. Until you clear the mark, some of Octant's own tools ask again before they act.",
    );
    expect(dialog).toHaveTextContent(
      "Clearing confirms you've reviewed it. What the model read stays read, and new outside content marks the thread again.",
    );
    expect(within(dialog).getByRole("button", { name: "Clear mark" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "Keep asking" })).toBeEnabled();
  });

  it("marks each source with a glyph that fits it, and never terminal output with the globe", async () => {
    const client = fakeClient({
      read: async () =>
        stateOf({
          sources: [
            { sourceLabel: "web-fetch", ingestionCount: 1 },
            { sourceLabel: "octant_terminal", ingestionCount: 1 },
            { sourceLabel: "github-issue", ingestionCount: 1 },
            { sourceLabel: "a-label-nobody-named", ingestionCount: 1 },
          ],
        }),
    }).client;
    renderNotice(client);
    const dialog = await openReview();

    const [page, terminal, issue, unnamed] = within(
      within(dialog).getByRole("list", { name: "Outside content this thread read" }),
    ).getAllByRole("listitem");
    const icon = (row: HTMLElement | undefined) =>
      row?.querySelector(".outside-content-sources__icon");
    expect(icon(page)).toHaveClass("octant-icon-globe");
    expect(terminal).toHaveTextContent("Terminal output");
    expect(icon(terminal)).toHaveClass("octant-icon-terminal");
    expect(icon(issue)).toHaveClass("octant-icon-issue");
    expect(icon(unnamed)).toHaveClass("octant-icon-outside-content");
  });

  it("leaves the mark alone when the person keeps it asking", async () => {
    const { client, clearExternalContent } = fakeClient();
    renderNotice(client);
    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Keep asking" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(clearExternalContent).not.toHaveBeenCalled();
    expect(
      screen.getByRole("region", { name: "Outside content", hidden: true }),
    ).toBeInTheDocument();
  });

  it("clears at the version the person was shown and removes the mark", async () => {
    const { client, clearExternalContent } = fakeClient();
    renderNotice(client);
    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(clearExternalContent).toHaveBeenCalledOnce();
    expect(clearExternalContent).toHaveBeenCalledWith({
      mode: "code",
      threadId,
      expectedVersion: 3,
    });
    expect(environmentRow()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("closes without a word when the thread was already clear", async () => {
    const { client } = fakeClient({
      clear: async () =>
        decodeThreadExternalContentClearOutcome({ kind: "already-clear", state: unmarked() }),
    });
    renderNotice(client);
    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(environmentRow()).not.toBeInTheDocument();
  });

  it("reloads the list and says so when new outside content arrived, then clears the newer version", async () => {
    const newer = stateOf({
      version: 5,
      ingestionCount: 5,
      sources: [
        {
          sourceLabel: "web-fetch",
          ingestionCount: 3,
          firstIngestedAt: first,
          lastIngestedAt: last,
        },
        { sourceLabel: "linear-issue", ingestionCount: 2, lastIngestedAt: last },
      ],
    });
    const clear = vi
      .fn<() => Promise<ThreadExternalContentClearOutcome>>()
      .mockResolvedValueOnce(refused("stale", newer))
      .mockResolvedValue(
        decodeThreadExternalContentClearOutcome({ kind: "cleared", state: unmarked() }),
      );
    const { client, clearExternalContent } = fakeClient({ clear });
    renderNotice(client);
    const dialog = await openReview();
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));

    expect(await within(dialog).findByText(/New outside content arrived/)).toBeVisible();
    expect(within(dialog).getByText("A Linear issue")).toBeVisible();
    expect(within(dialog).queryByText("A GitHub issue")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(dialog);

    await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(clearExternalContent).toHaveBeenLastCalledWith({
      mode: "code",
      threadId,
      expectedVersion: 5,
    });
  });

  it("reads the list again itself when a stale refusal carries none", async () => {
    const newer = stateOf({ version: 6 });
    const read = vi
      .fn<() => Promise<ThreadExternalContentState>>()
      .mockResolvedValueOnce(stateOf())
      .mockResolvedValue(newer);
    const { client, clearExternalContent } = fakeClient({
      read,
      clear: async () => refused("stale"),
    });
    renderNotice(client);
    const dialog = await openReview();
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));
    await within(dialog).findByText(/New outside content arrived/);
    await user.click(within(dialog).getByRole("button", { name: "Clear mark" }));
    await waitFor(() => expect(clearExternalContent).toHaveBeenCalledTimes(2));
    expect(clearExternalContent).toHaveBeenLastCalledWith({
      mode: "code",
      threadId,
      expectedVersion: 6,
    });
  });

  it.each([
    ["turn-active", /This thread is busy\. Try again once its turn and queued messages/],
    ["turn-unconfirmed", /last turn did not end cleanly/],
    ["unauthorized", /cannot be cleared from this window/],
    ["thread-unavailable", /This window cannot reach the thread/],
  ])("tells the person why a %s refusal kept the mark", async (reason, sentence) => {
    const { client } = fakeClient({ clear: async () => refused(reason, stateOf()) });
    renderNotice(client);
    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(sentence);
    expect(screen.getByRole("dialog")).toBe(dialog);
    // The page behind a modal dialog is inert, so the notice is found by hidden role.
    expect(environmentRow(true)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Clear mark" })).toBeEnabled();
  });

  it("says so when the host cannot be reached instead of failing silently", async () => {
    const { client } = fakeClient({
      clear: async () => {
        throw new ContextClientFailure("unavailable", "Octant Context service is unavailable.");
      },
    });
    renderNotice(client);
    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Octant could not reach this computer to clear the mark. Try again.",
    );
  });

  it("holds Clear mark back, with the reason as text, while a turn runs or messages are queued", async () => {
    const { client, clearExternalContent } = fakeClient();
    const { setBusy } = renderNotice(client, true);
    const dialog = await openReview();

    expect(within(dialog).getByRole("button", { name: "Clear mark" })).toBeDisabled();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "A turn is running or messages are queued. Clear the mark once the thread is idle.",
    );
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));
    expect(clearExternalContent).not.toHaveBeenCalled();

    setBusy(false);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Clear mark" })).toBeEnabled(),
    );
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the notice gone when a read begun before the clear answers after it", async () => {
    let answerLate: (state: ThreadExternalContentState) => void = () => undefined;
    const late = new Promise<ThreadExternalContentState>((resolve) => {
      answerLate = resolve;
    });
    const read = vi
      .fn<() => Promise<ThreadExternalContentState>>()
      .mockResolvedValueOnce(stateOf())
      .mockResolvedValueOnce(stateOf())
      .mockReturnValue(late);
    const { client, clearExternalContent } = fakeClient({
      read,
      clear: async () =>
        decodeThreadExternalContentClearOutcome({
          kind: "cleared",
          state: stateOf({
            externalContentIngested: false,
            version: 4,
            ingestionCount: 0,
            sources: [],
          }),
        }),
    });
    const { setBusy } = renderNotice(client);
    await screen.findByRole("region", { name: "Outside content" });
    // A turn starts and settles; the read that settling begins is still in flight.
    setBusy(true);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    setBusy(false);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));

    const dialog = await openReview();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Clear mark" }));
    await waitFor(() => expect(clearExternalContent).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await act(async () => {
      answerLate(stateOf());
      await late;
    });
    expect(environmentRow()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("reads the mark again when a turn starts or settles", async () => {
    const { client, readExternalContent } = fakeClient({ read: async () => unmarked() });
    const { setBusy } = renderNotice(client);
    await waitFor(() => expect(readExternalContent).toHaveBeenCalledTimes(1));
    setBusy(true);
    await waitFor(() => expect(readExternalContent).toHaveBeenCalledTimes(2));
    setBusy(false);
    await waitFor(() => expect(readExternalContent).toHaveBeenCalledTimes(3));
  });

  it("draws no notice and sends no request from a client that is not at a local window", async () => {
    const { client, readExternalContent } = fakeClient({ available: false });
    renderNotice(client);
    await Promise.resolve();
    expect(readExternalContent).not.toHaveBeenCalled();
    expect(environmentRow()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("draws nothing where the composer has no thread", () => {
    render(
      <OutsideContentProvider thread={undefined}>
        <Surfaces busy={false} fullAccess={false} />
      </OutsideContentProvider>,
    );
    expect(environmentRow()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MARK_NAME })).not.toBeInTheDocument();
  });
});
