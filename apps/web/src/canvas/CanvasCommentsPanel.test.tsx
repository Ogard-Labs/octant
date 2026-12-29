import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  CanvasCommentCommand,
  CanvasCommentCommandResult,
  CanvasCommentThread,
  CanvasCommentsOutcome,
} from "@octant/contracts/canvas-board";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { settingsScreenExample, stateStoreDecisionExample } from "@octant/domain";
import { CanvasCommentsPanel, canvasCommentAnchorChoices } from "./CanvasCommentsPanel";
import { canvasCommentAgentPrompt } from "./canvasCommentAgentTurn";
import { canvasFixture } from "./test-fixtures";

const canvasId = "11111111-1111-4111-8111-111111111111" as never;
const author = {
  kind: "local-user" as const,
  actorId: "88888888-8888-4888-8888-888888888888" as never,
};
const commentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never;

function ready(
  threads: ReadonlyArray<CanvasCommentThread> = [],
  sequence = threads.length,
): CanvasCommentsOutcome {
  return { kind: "ready", canvasId, sequence, threads };
}

const existing: CanvasCommentThread = {
  comment: {
    commentId,
    anchor: { kind: "node" as const, blockId: "diagram-1" as never, nodeId: "b" as never },
    author,
    origin: { kind: "remote-device" as const, deviceId: "phone-1" },
    body: "Should Report be a queue?",
    createdAt: "2026-08-01T21:00:00.000Z" as never,
  },
  replies: [],
};

describe("CanvasCommentsPanel", () => {
  it("shows each comment with what it is on and where it came from", async () => {
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing])}
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Should Report be a queue?")).toBeInTheDocument();
    expect(within(threads).getByText("Board · Report")).toBeInTheDocument();
    expect(within(threads).getByText("You · paired device")).toBeInTheDocument();
  });

  it("says when a comment and each reply were written", async () => {
    const written = (hoursAgo: number) =>
      new Date(Date.now() - hoursAgo * 3_600_000 - 60_000).toISOString() as never;
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () =>
          ready([
            {
              comment: { ...existing.comment, createdAt: written(5) },
              replies: [
                {
                  replyId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" as never,
                  commentId,
                  author,
                  body: "A queue it is.",
                  createdAt: written(2),
                },
              ],
            },
          ])
        }
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("5h ago")).toBeInTheDocument();
    const reply = within(threads).getByText("A queue it is.").parentElement as HTMLElement;
    expect(within(reply).getByText("2h ago")).toBeInTheDocument();
  });

  it("names a text by its opening words, without its marks", () => {
    const text = (blockId: string, words: string) => ({
      kind: "rich-text" as const,
      schemaVersion: canvasFixture.schemaVersion,
      blockId: blockId as never,
      text: words,
    });
    const choices = canvasCommentAnchorChoices({
      ...canvasFixture,
      blocks: [
        text("a", "- The launch moves to **14 October** so the [booking flow](#x) gets a week."),
        text("b", "```\n---\n```"),
        text("c", "![The map](maps/(old)/a_(1).png) from [the docs](https://x.test/Foo_(bar))."),
      ],
    });
    expect(choices.map((choice) => choice.label)).toEqual([
      "The launch moves to 14 October so the booking…",
      "Rich text",
      "The map from the docs.",
    ]);
  });

  it("names a comment on an area by the block the area is on", async () => {
    const onArea: CanvasCommentThread = {
      comment: {
        ...existing.comment,
        anchor: {
          kind: "region" as const,
          blockId: "heading-1" as never,
          regionId: "44444444-4444-4444-8444-444444444444" as never,
          x: 10,
          y: 20,
          width: 30,
          height: 40,
        },
      },
      replies: [],
    };
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([onArea])}
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Area · Q3 Overview")).toBeInTheDocument();
  });

  it("names a pen line and a pinned note by the block they are on", async () => {
    const drawn = (commentId: string, anchor: CanvasCommentThread["comment"]["anchor"]) => ({
      comment: { ...existing.comment, commentId: commentId as never, anchor },
      replies: [],
    });
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () =>
          ready([
            drawn("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", {
              kind: "stroke",
              blockId: "heading-1" as never,
              strokeId: "44444444-4444-4444-8444-444444444445" as never,
              points: [
                { x: 10, y: 10 },
                { x: 40, y: 30 },
              ],
            }),
            drawn("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", {
              kind: "region",
              blockId: "heading-1" as never,
              regionId: "44444444-4444-4444-8444-444444444446" as never,
              x: 10,
              y: 20,
              width: 0,
              height: 0,
            }),
          ])
        }
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Pen mark · Q3 Overview")).toBeInTheDocument();
    expect(within(threads).getByText("Note · Q3 Overview")).toBeInTheDocument();
  });

  it("narrows the list to the board node a person pointed at", async () => {
    const onOtherNode: CanvasCommentThread = {
      comment: {
        ...existing.comment,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never,
        anchor: { kind: "node" as const, blockId: "diagram-1" as never, nodeId: "a" as never },
        body: "Is Ingest batched?",
      },
      replies: [],
    };
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        focusedBlockId="diagram-1"
        focusedPart={{ kind: "node", id: "b" }}
        load={async () => ready([existing, onOtherNode])}
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Should Report be a queue?")).toBeInTheDocument();
    expect(within(threads).queryByText("Is Ingest batched?")).toBeNull();
    expect(screen.getByText("1 comment on another part")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Comment anchor" })).toHaveTextContent(
      "Board · Report",
    );
  });

  it("names the part once on its comment and once in the box, and offers nothing more when nothing is held back", async () => {
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        focusedBlockId="diagram-1"
        focusedPart={{ kind: "node", id: "b" }}
        load={async () => ready([existing])}
        onShowAllBlocks={vi.fn()}
        send={vi.fn()}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    expect(screen.getAllByText("Board · Report")).toHaveLength(2);
    expect(screen.queryByText(/^On Board/)).toBeNull();
    expect(screen.queryByText(/other part/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("says under a part without comments how many stand on other parts, and shows them all", async () => {
    const user = userEvent.setup();
    const onShowAllBlocks = vi.fn();
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        focusedBlockId="heading-1"
        load={async () => ready([existing])}
        onShowAllBlocks={onShowAllBlocks}
        send={vi.fn()}
      />,
    );
    const empty = await screen.findByText("No open comments on Q3 Overview.");
    const heldBack = screen.getByText("1 comment on another part");
    // After the list, before the box a new comment is written in.
    expect(empty.compareDocumentPosition(heldBack)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(heldBack.compareDocumentPosition(screen.getByLabelText("New comment"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(onShowAllBlocks).toHaveBeenCalledTimes(1);

    // What is held back is counted in the filter the person chose.
    await user.click(screen.getByRole("button", { name: "Resolved" }));
    expect(screen.getByText("No resolved comments on Q3 Overview.")).toBeInTheDocument();
    expect(screen.queryByText("1 comment on another part")).toBeNull();
    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("No comments yet on Q3 Overview.")).toBeInTheDocument();
    expect(screen.getByText("1 comment on another part")).toBeInTheDocument();
  });

  it.each([
    ["We ship on Friday.", "We ship on Friday."],
    ["What did we learn?", "What did we learn?"],
    [
      "The quarter closed with a strong result in every region we sell to.",
      "The quarter closed with a strong result in every…",
    ],
    ["Next steps", "Next steps."],
  ])(
    "ends the line of an empty list with the part's name, for a text that says %s",
    async (words, end) => {
      const user = userEvent.setup();
      render(
        <CanvasCommentsPanel
          author={author}
          canvasId={canvasId}
          definition={{
            ...canvasFixture,
            blocks: [
              {
                kind: "rich-text",
                schemaVersion: canvasFixture.schemaVersion,
                blockId: "text-1" as never,
                text: words,
              },
              ...canvasFixture.blocks,
            ],
          }}
          focusedBlockId="text-1"
          load={async () => ready([existing])}
          send={vi.fn()}
        />,
      );
      expect(await screen.findByText(`No open comments on ${end}`)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Resolved" }));
      expect(screen.getByText(`No resolved comments on ${end}`)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "All" }));
      expect(screen.getByText(`No comments yet on ${end}`)).toBeInTheDocument();
    },
  );

  it("tells parts that would read the same apart, wherever the drawer names one", async () => {
    const user = userEvent.setup();
    const table = (blockId: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "vendor", label: "Vendor", type: "text" }],
      rows: [["Acme"]],
    });
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      blocks: [table("first"), table("second"), table("third")],
    });
    const onSecond: CanvasCommentThread = {
      comment: { ...existing.comment, anchor: { kind: "block", blockId: "second" as never } },
      replies: [],
    };
    const onSendToAgent = vi.fn(async () => ({ status: "refused" as const, message: "Busy." }));
    const drawer = (focusedBlockId?: string) => (
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        {...(focusedBlockId === undefined ? {} : { focusedBlockId })}
        load={async () => ready([onSecond])}
        onSendToAgent={onSendToAgent}
        send={vi.fn()}
      />
    );
    const { rerender } = render(drawer("first"));
    expect(await screen.findByText("No open comments on Table.")).toBeInTheDocument();
    rerender(drawer("third"));
    expect(screen.getByText("No open comments on Table (3).")).toBeInTheDocument();
    const on = screen.getByRole("combobox", { name: "Comment anchor" });
    expect(on).toHaveTextContent("Table (3)");
    await user.click(screen.getByRole("combobox", { name: "Add a part" }));
    await user.click(await screen.findByRole("option", { name: "Table (2)" }));
    expect(screen.getByRole("button", { name: "Remove Table (2)" })).toBeInTheDocument();

    // The comment names the part it is on, and so does everything offered for it.
    rerender(drawer());
    const threads = screen.getByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Table (2)")).toBeInTheDocument();
    expect(
      within(threads).getByRole("textbox", { name: "Reply to comment on Table (2)" }),
    ).toBeInTheDocument();
    await user.click(
      within(threads).getByRole("button", { name: "Send comment on Table (2) to the agent" }),
    );
    expect(onSendToAgent).toHaveBeenCalledWith(onSecond, "Table (2)");
    // The agent is told the same name, and which block it is.
    const prompt = canvasCommentAgentPrompt({
      definition,
      canvasId,
      sequence: 1,
      thread: onSecond,
      anchorLabel: "Table (2)",
    });
    expect(prompt).toContain('Change only the table block "second".');
    expect(prompt).toContain("Comment on Table (2): Should Report be a queue?");
  });

  it("keeps saying which part its list is about when a comment goes to another", async () => {
    const user = userEvent.setup();
    let threads: ReadonlyArray<CanvasCommentThread> = [];
    const send = vi.fn(async (command: CanvasCommentCommand) => {
      if (command.kind !== "canvas-comment-add") throw new Error("Expected a new comment.");
      const { anchor, body, createdAt } = { ...existing.comment, ...command };
      threads = [{ comment: { commentId, anchor, author, body, createdAt }, replies: [] }];
      return { kind: "accepted" as const, canvasId, sequence: 1 };
    });
    const drawer = (definition: typeof canvasFixture) => (
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        focusedBlockId="diagram-1"
        focusedPart={{ kind: "node", id: "b" }}
        load={async () => ready(threads)}
        onShowAllBlocks={vi.fn()}
        send={send}
      />
    );
    const { rerender } = render(drawer(canvasFixture));
    await screen.findByText("No comments yet.");
    const on = screen.getByRole("combobox", { name: "Comment anchor" });
    await user.click(on);
    await user.click(await screen.findByRole("option", { name: "Q3 Overview" }));
    await user.type(screen.getByLabelText("New comment"), "Say which quarter");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(await screen.findByText("No open comments on Board · Report.")).toBeInTheDocument();
    expect(screen.getByText("1 comment on another part")).toBeInTheDocument();
    expect(on).toHaveTextContent("Q3 Overview");
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      anchor: { kind: "block", blockId: "heading-1" },
    });

    // The opened part leaves the artifact while the box stands on another.
    rerender(
      drawer({
        ...canvasFixture,
        blocks: canvasFixture.blocks.filter((block) => String(block.blockId) !== "diagram-1"),
      }),
    );
    expect(screen.getByText("No open comments on the part you opened.")).toBeInTheDocument();
    expect(
      screen.getByText("The part you opened is no longer on the artifact."),
    ).toBeInTheDocument();
    expect(on).toHaveTextContent("Q3 Overview");
  });

  it("names the computer a synced comment or reply was written on", async () => {
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () =>
          ready([
            {
              ...existing,
              comment: {
                ...existing.comment,
                origin: {
                  kind: "replica" as const,
                  instanceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                  computerName: "Studio Mac",
                },
              },
              replies: [
                {
                  replyId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as never,
                  commentId,
                  author,
                  origin: {
                    kind: "replica" as const,
                    instanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                    computerName: "MacBook Air",
                  },
                  body: "Yes, a queue.",
                  createdAt: "2026-08-01T21:05:00.000Z" as never,
                },
              ],
            },
          ])
        }
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("You · Studio Mac")).toBeInTheDocument();
    expect(within(threads).getByText("You · MacBook Air")).toBeInTheDocument();
  });

  it("anchors a comment to a comparison matrix's option column or criterion row", async () => {
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      blocks: [stateStoreDecisionExample],
    });
    const onMatrix = (nodeId: string, id: string): CanvasCommentThread => ({
      comment: {
        ...existing.comment,
        commentId: id as never,
        anchor: {
          kind: "node",
          blockId: stateStoreDecisionExample.blockId as never,
          nodeId: nodeId as never,
        },
        body: `About ${nodeId}`,
      },
      replies: [],
    });
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        load={async () =>
          ready([
            onMatrix("sqlite", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2"),
            onMatrix("operations", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"),
          ])
        }
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Option · SQLite")).toBeInTheDocument();
    expect(within(threads).getByText("Criterion · Operational cost")).toBeInTheDocument();
  });

  it("anchors a comment to a mockup's numbered callout", async () => {
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      blocks: [settingsScreenExample],
    });
    const onCallout: CanvasCommentThread = {
      comment: {
        ...existing.comment,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4" as never,
        anchor: {
          kind: "node",
          blockId: settingsScreenExample.blockId as never,
          nodeId: "save" as never,
        },
        body: "Should Save stay enabled?",
      },
      replies: [],
    };
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        load={async () => ready([onCallout])}
        send={vi.fn()}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Callout 2 · Save")).toBeInTheDocument();
  });

  it("names a row comment by its row, keeps one whose row is gone as outdated, and adds to the focused row", async () => {
    const user = userEvent.setup();
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      blocks: [
        {
          blockId: "vendors",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "table",
          columns: [
            { id: "vendor", label: "Vendor", type: "text" },
            { id: "price", label: "Price", type: "number" },
          ],
          rows: [
            { id: "acme", cells: ["Acme", 12] },
            { id: "globex", cells: ["Globex", 9] },
            ["Initech", 30],
          ],
        },
      ],
    });
    const onRow = (rowId: string, id: string, body: string): CanvasCommentThread => ({
      comment: {
        ...existing.comment,
        commentId: id as never,
        anchor: { kind: "row", blockId: "vendors" as never, rowId: rowId as never },
        body,
      },
      replies: [],
    });
    const load = vi.fn(async () =>
      ready([
        onRow("acme", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1", "Is this the list price?"),
        onRow("globex", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2", "Globex is cheaper"),
        onRow("hooli", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab3", "Hooli dropped out"),
      ]),
    );
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => ({ kind: "accepted", canvasId, sequence: 4 }),
    );
    const { rerender } = render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        load={load}
        send={send}
      />,
    );
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("Row · Acme")).toBeInTheDocument();
    const gone = within(threads).getByText("Hooli dropped out").closest("li");
    expect(gone).toHaveAttribute("data-outdated", "true");
    expect(within(gone as HTMLElement).getByText("No longer on the artifact")).toBeInTheDocument();
    // A row without an id is not offered as an anchor.
    expect(screen.queryByRole("option", { name: "Row · Initech" })).toBeNull();

    rerender(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        focusedBlockId="vendors"
        focusedRowId="globex"
        load={load}
        send={send}
      />,
    );
    expect(screen.getByText("2 comments on other parts")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Comment anchor" })).toHaveTextContent(
      "Row · Globex",
    );
    expect(screen.getByText("Globex is cheaper")).toBeInTheDocument();
    expect(screen.queryByText("Is this the list price?")).toBeNull();
    await user.type(screen.getByLabelText("New comment"), "Ask for a quote");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-comment-add",
      anchor: { kind: "row", blockId: "vendors", rowId: "globex" },
    });
  });

  it("withholds the composer when the focused row left the canvas instead of commenting elsewhere", async () => {
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      blocks: [
        {
          blockId: "vendors",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "table",
          columns: [{ id: "vendor", label: "Vendor", type: "text" }],
          rows: [{ id: "acme", cells: ["Acme"] }],
        },
      ],
    });
    const { rerender } = render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        focusedBlockId="vendors"
        focusedRowId="hooli"
        load={async () => ready()}
        onShowAllBlocks={vi.fn()}
        send={vi.fn()}
      />,
    );
    await screen.findByText("No comments yet.");
    expect(
      screen.getByText("The part you opened is no longer on the artifact."),
    ).toBeInTheDocument();
    // The box is held back, so this is the way back to writing.
    expect(screen.getByRole("button", { name: "Show all" })).toBeInTheDocument();
    expect(screen.queryByLabelText("New comment")).toBeNull();

    rerender(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={definition}
        load={async () => ready()}
        send={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("New comment")).toBeInTheDocument();
  });

  describe("when the part a new comment is on leaves the artifact", () => {
    const without = (blockId: string) => ({
      ...canvasFixture,
      blocks: canvasFixture.blocks.filter((block) => String(block.blockId) !== blockId),
    });

    function drawer(send = vi.fn()) {
      const accepted = send.mockResolvedValue({ kind: "accepted", canvasId, sequence: 1 });
      return (
        definition: typeof canvasFixture,
        on: {
          readonly block?: string;
          readonly part?: string;
          readonly openings?: number;
        } = {},
      ) => (
        <CanvasCommentsPanel
          author={author}
          canvasId={canvasId}
          definition={definition}
          {...(on.openings === undefined ? {} : { openings: on.openings })}
          {...(on.block === undefined ? {} : { focusedBlockId: on.block })}
          {...(on.part === undefined
            ? {}
            : { focusedPart: { kind: "node" as const, id: on.part } })}
          load={async () => ready()}
          onShowAllBlocks={vi.fn()}
          send={accepted}
        />
      );
    }
    const on = () => screen.getByRole("combobox", { name: "Comment anchor" });
    const comment = () => screen.getByRole("button", { name: "Comment" });

    it("asks for a part, keeps the words, and sends to the one chosen", async () => {
      const user = userEvent.setup();
      const send = vi.fn();
      const draw = drawer(send);
      const { rerender } = render(draw(canvasFixture));
      await screen.findByText("No comments yet.");
      await user.click(on());
      await user.click(await screen.findByRole("option", { name: "Board" }));
      await user.click(screen.getByRole("combobox", { name: "Add a part" }));
      await user.click(await screen.findByRole("option", { name: "Volume" }));
      await user.type(screen.getByLabelText("New comment"), "Draw the queue");
      expect(comment()).toBeEnabled();

      rerender(draw(without("diagram-1")));
      expect(on()).toHaveTextContent(/^Choose a part$/);
      expect(comment()).toBeDisabled();
      expect(screen.getByLabelText("New comment")).toHaveValue("Draw the queue");
      // The further part is still what it was: no comment is about it alone.
      expect(screen.getByRole("button", { name: "Remove Volume" })).toBeInTheDocument();
      fireEvent.submit(screen.getByLabelText("New comment").closest("form") as HTMLFormElement);
      expect(send).not.toHaveBeenCalled();

      await user.click(on());
      await user.click(await screen.findByRole("option", { name: "Q3 Overview" }));
      await user.click(comment());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send.mock.calls[0]?.[0]).toMatchObject({
        body: "Draw the queue",
        anchor: {
          kind: "parts",
          parts: [
            { kind: "block", blockId: "heading-1" },
            { kind: "block", blockId: "metric-1" },
          ],
        },
      });
    });

    it("asks also when it was the part offered first", async () => {
      const user = userEvent.setup();
      const draw = drawer();
      const { rerender } = render(draw(canvasFixture));
      await screen.findByText("No comments yet.");
      expect(on()).toHaveTextContent("Q3 Overview");
      await user.type(screen.getByLabelText("New comment"), "Say which quarter");
      rerender(draw(without("heading-1")));
      expect(on()).toHaveTextContent(/^Choose a part$/);
      expect(comment()).toBeDisabled();
      // Back on the artifact, as when an earlier version is shown again.
      rerender(draw(canvasFixture));
      expect(on()).toHaveTextContent("Q3 Overview");
      expect(comment()).toBeEnabled();
    });

    it("offers the artifact's first part anew while no comment is begun", async () => {
      const user = userEvent.setup();
      const send = vi.fn();
      const draw = drawer(send);
      const { rerender } = render(draw(canvasFixture));
      await screen.findByText("No comments yet.");
      expect(on()).toHaveTextContent("Q3 Overview");
      rerender(draw(without("heading-1")));
      expect(on()).not.toHaveTextContent("Choose a part");
      const offered = on().textContent;
      await user.type(screen.getByLabelText("New comment"), "Hello");
      expect(on()).toHaveTextContent(offered ?? "");
      await user.click(comment());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send.mock.calls[0]?.[0]).toMatchObject({ body: "Hello" });
    });

    it("lets go of the part it offered once the comment on it is sent", async () => {
      const user = userEvent.setup();
      const send = vi.fn();
      const draw = drawer(send);
      const { rerender } = render(draw(canvasFixture));
      await screen.findByText("No comments yet.");
      await user.type(screen.getByLabelText("New comment"), "Say which quarter");
      await user.click(comment());
      await waitFor(() => expect(screen.getByLabelText("New comment")).toHaveValue(""));
      rerender(draw(without("heading-1")));
      expect(on()).not.toHaveTextContent("Choose a part");
      await user.type(screen.getByLabelText("New comment"), "Next");
      expect(comment()).toBeEnabled();
    });

    it("offers the first part when it is opened on none, after it was opened on another", async () => {
      const user = userEvent.setup();
      const draw = drawer();
      const { rerender } = render(draw(canvasFixture, { block: "diagram-1", openings: 1 }));
      await screen.findByText(/^No comments yet/);
      expect(on()).toHaveTextContent("Board");
      rerender(draw(canvasFixture, { openings: 2 }));
      expect(on()).toHaveTextContent("Q3 Overview");
      // A comment already begun keeps its part, however the drawer is opened.
      rerender(draw(canvasFixture, { block: "diagram-1", openings: 3 }));
      await user.type(screen.getByLabelText("New comment"), "Draw the queue");
      rerender(draw(canvasFixture, { openings: 4 }));
      expect(on()).toHaveTextContent("Board");
    });

    it("goes back to the part it is opened on, though another was picked since", async () => {
      const user = userEvent.setup();
      const draw = drawer();
      const { rerender } = render(draw(canvasFixture, { block: "heading-1", openings: 1 }));
      await screen.findByText(/^No comments yet/);
      await user.click(on());
      await user.click(await screen.findByRole("option", { name: "Board" }));
      expect(on()).toHaveTextContent("Board");
      rerender(draw(canvasFixture, { block: "heading-1", openings: 2 }));
      expect(on()).toHaveTextContent("Q3 Overview");
    });

    it("asks after Show all when it was the part the drawer was opened on", async () => {
      const user = userEvent.setup();
      const draw = drawer();
      const opened = { block: "diagram-1", part: "b" };
      const { rerender } = render(draw(canvasFixture, opened));
      await screen.findByText("No comments yet.");
      await user.type(screen.getByLabelText("New comment"), "Should this be a queue?");
      rerender(draw(without("diagram-1"), opened));
      expect(screen.queryByLabelText("New comment")).toBeNull();
      rerender(draw(without("diagram-1")));
      expect(on()).toHaveTextContent(/^Choose a part$/);
      expect(comment()).toBeDisabled();
      expect(screen.getByLabelText("New comment")).toHaveValue("Should this be a queue?");
    });
  });

  it("adds a comment on the chosen anchor against the sequence it saw, then reloads", async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => ready());
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => ({ kind: "accepted", canvasId, sequence: 1 }),
    );
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={load}
        send={send}
      />,
    );
    await screen.findByText("No comments yet.");
    await user.type(screen.getByLabelText("New comment"), "Tighten the title");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-comment-add",
      canvasId,
      author,
      body: "Tighten the title",
      expectedSequence: 0,
      anchor: { kind: "block", blockId: canvasFixture.blocks[0]?.blockId },
    });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("New comment")).toHaveValue("");
  });

  it("adds one comment on several parts, the picked one first, then clears the extra parts", async () => {
    const user = userEvent.setup();
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => ({ kind: "accepted", canvasId, sequence: 1 }),
    );
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        focusedBlockId="diagram-1"
        focusedPart={{ kind: "node", id: "b" }}
        load={async () => ready()}
        send={send}
      />,
    );
    await screen.findByText("No comments yet.");
    const addPart = async (label: string) => {
      await user.click(screen.getByRole("combobox", { name: "Add a part" }));
      await user.click(await screen.findByRole("option", { name: label }));
    };
    const adding = screen.getByRole("combobox", { name: "Add a part" });
    expect(adding).toHaveTextContent(/^Add a part$/);
    await addPart("Q3 Overview");
    // Shorter beside a part, so the two names and it stand on one line.
    expect(adding).toHaveTextContent(/^Add$/);
    const also = screen.getByRole("list", { name: "Also on" });
    expect(within(also).getByText("Q3 Overview")).toBeInTheDocument();
    await user.click(within(also).getByRole("button", { name: "Remove Q3 Overview" }));
    expect(screen.queryByRole("list", { name: "Also on" })).toBeNull();
    await addPart("Q3 Overview");

    await user.type(screen.getByLabelText("New comment"), "Say the same total in both");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-comment-add",
      body: "Say the same total in both",
      anchor: {
        kind: "parts",
        blockId: "diagram-1",
        parts: [
          { kind: "node", blockId: "diagram-1", nodeId: "b" },
          { kind: "block", blockId: "heading-1" },
        ],
      },
    });
    await waitFor(() => expect(screen.queryByRole("list", { name: "Also on" })).toBeNull());
  });

  it("names every part a comment is on and lists it on each of them", async () => {
    const onParts: CanvasCommentThread = {
      comment: {
        ...existing.comment,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5" as never,
        anchor: {
          kind: "parts" as const,
          blockId: "heading-1" as never,
          parts: [
            { kind: "block" as const, blockId: "heading-1" as never },
            { kind: "node" as const, blockId: "diagram-1" as never, nodeId: "b" as never },
            { kind: "block" as const, blockId: "gone-block" as never },
          ],
        },
        body: "These two disagree.",
      },
      replies: [],
    };
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        focusedBlockId="diagram-1"
        focusedPart={{ kind: "node", id: "b" }}
        load={async () => ready([onParts])}
        send={vi.fn()}
      />,
    );
    // Opened on its second part, the comment is listed there too.
    const threads = await screen.findByRole("list", { name: "Comment threads" });
    expect(within(threads).getByText("These two disagree.")).toBeInTheDocument();
    expect(
      within(threads).getByText(
        "Q3 Overview, Board · Report, and a part no longer on the artifact",
      ),
    ).toBeInTheDocument();
  });

  it("offers Send to agent only when the Canvas's thread can be reached", async () => {
    const { rerender } = render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing])}
        send={vi.fn()}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    expect(screen.queryByRole("button", { name: /to the agent/ })).toBeNull();
    rerender(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing])}
        onSendToAgent={async () => ({ status: "sent", canvasSequence: 1 })}
        send={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: /to the agent/ })).toBeInTheDocument();
  });

  it("marks a comment sent to the agent only after the thread took the turn", async () => {
    const user = userEvent.setup();
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => ({ kind: "applied", sequence: 2 }) as never,
    );
    const onSendToAgent = vi.fn(async () => ({
      status: "refused" as const,
      message: "The thread cannot take a message right now.",
    }));
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing], 1)}
        onSendToAgent={onSendToAgent}
        send={send}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    await user.click(screen.getByRole("button", { name: /to the agent/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot take a message/);
    expect(send).not.toHaveBeenCalled();
  });

  it("asks the agent to address every open comment in one turn, then marks each sent in order", async () => {
    const user = userEvent.setup();
    const second: CanvasCommentThread = {
      comment: {
        ...existing.comment,
        commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never,
        body: "Name the queue.",
      },
      replies: [],
    };
    let sequence = 2;
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => {
        sequence += 1;
        return { kind: "accepted", canvasId, sequence };
      },
    );
    const onAddressComments = vi.fn(async () => ({
      status: "sent" as const,
      canvasSequence: 7,
    }));
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing, second], 2)}
        onAddressComments={onAddressComments}
        onSendToAgent={async () => ({ status: "sent", canvasSequence: 7 })}
        send={send}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    await user.click(screen.getByRole("button", { name: "Ask agent to address comments" }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(onAddressComments).toHaveBeenCalledWith([
      { thread: existing, anchorLabel: "Board · Report" },
      { thread: second, anchorLabel: "Board · Report" },
    ]);
    expect(send.mock.calls.map(([command]) => command)).toEqual([
      expect.objectContaining({
        kind: "canvas-comment-send-to-agent",
        commentId,
        canvasSequence: 7,
        expectedSequence: 2,
      }),
      expect.objectContaining({
        kind: "canvas-comment-send-to-agent",
        commentId: second.comment.commentId,
        canvasSequence: 7,
        expectedSequence: 3,
      }),
    ]);
  });

  it("marks the rest after a mark failed partway, without asking the agent again", async () => {
    const user = userEvent.setup();
    const another = (suffix: string, body: string): CanvasCommentThread => ({
      comment: {
        ...existing.comment,
        commentId: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${suffix}` as never,
        body,
      },
      replies: [],
    });
    const threads = [existing, another("b2", "Name the queue."), another("b3", "Add a legend.")];
    let sequence = 2;
    let refuseNext = false;
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async (command) => {
        if (refuseNext) {
          refuseNext = false;
          return { kind: "denied", denialCode: "stale-version", message: "Comments changed." };
        }
        sequence += 1;
        if (command.kind === "canvas-comment-send-to-agent") {
          const at = threads.findIndex((thread) => thread.comment.commentId === command.commentId);
          const thread = threads[at];
          if (thread !== undefined) {
            threads[at] = {
              ...thread,
              comment: {
                ...thread.comment,
                sentToAgent: { canvasSequence: command.canvasSequence, sentAt: command.issuedAt },
              },
            };
          }
          // The first mark lands; the host refuses the second.
          if (at === 0) refuseNext = true;
        }
        return { kind: "accepted", canvasId, sequence };
      },
    );
    const onAddressComments = vi.fn(async () => ({ status: "sent" as const, canvasSequence: 7 }));
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([...threads], sequence)}
        onAddressComments={onAddressComments}
        onSendToAgent={async () => ({ status: "sent", canvasSequence: 7 })}
        send={send}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    await user.click(screen.getByRole("button", { name: "Ask agent to address comments" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Comments changed.");

    await user.click(screen.getByRole("button", { name: "Ask agent to address comments" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(4));
    expect(onAddressComments).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.slice(2).map(([command]) => command)).toEqual([
      expect.objectContaining({ commentId: threads[1]?.comment.commentId, canvasSequence: 7 }),
      expect.objectContaining({ commentId: threads[2]?.comment.commentId, canvasSequence: 7 }),
    ]);
  });

  it("leaves one open comment to its own Send to agent", async () => {
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={async () => ready([existing], 1)}
        onAddressComments={vi.fn()}
        onSendToAgent={async () => ({ status: "sent", canvasSequence: 1 })}
        send={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: /to the agent/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask agent to address comments" })).toBeNull();
  });

  it("explains a comment that lost the race and reloads instead of pretending it landed", async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => ready([existing], 1));
    const send = vi.fn<(command: CanvasCommentCommand) => Promise<CanvasCommentCommandResult>>(
      async () => ({
        kind: "denied",
        denialCode: "stale-version",
        message: "Artifact comments changed on the host; reload and try again.",
      }),
    );
    render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={load}
        send={send}
      />,
    );
    await screen.findByRole("list", { name: "Comment threads" });
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/changed on this computer/);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      kind: "canvas-comment-resolve",
      commentId,
      expectedSequence: 1,
    });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("shows nothing at all to a workspace the host does not authorize", async () => {
    const load = vi.fn(async (): Promise<CanvasCommentsOutcome> => ({
      kind: "unauthorized",
      canvasId,
    }));
    const { container } = render(
      <CanvasCommentsPanel
        author={author}
        canvasId={canvasId}
        definition={canvasFixture}
        load={load}
        send={vi.fn()}
      />,
    );
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
