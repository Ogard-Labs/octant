import { decodeUtcTimestamp } from "@octant/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import { AssistantMessageBody } from "./AssistantMessageBody";
import { SentMessageText } from "./SentMessageText";
import { TurnActivityRows } from "./TurnActivityRows";
import { TranscriptDisplayMaskContext } from "./displayMask";
import type { TurnActivity } from "./turnActivity";

describe("opt-in transcript display masking", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps matching local even with a connected tracker and references in the text", async () => {
    vi.useFakeTimers();
    const network = vi.fn(() => {
      throw new Error("Unexpected network access");
    });
    vi.stubGlobal("fetch", network);
    vi.stubGlobal("XMLHttpRequest", network);
    vi.stubGlobal("WebSocket", network);
    const getIssue = vi.fn(async () => ({ kind: "not-found" as const }));
    const message = "Ask ops@builder about #DEMO-42";
    const messages = (enabled: boolean) => (
      <TrackerReferenceProvider ports={{ linear: { available: true, getIssue } }}>
        <TranscriptDisplayMaskContext value={{ enabled }}>
          <SentMessageText text={message} />
          <AssistantMessageBody body="The estimate for #DEMO-42 is $0.25/hr." />
        </TranscriptDisplayMaskContext>
      </TrackerReferenceProvider>
    );
    const { container, rerender } = render(messages(true));
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(screen.getByText("Ask •••• about #DEMO-42")).toBeVisible();
    expect(screen.getByText("The estimate for #DEMO-42 is ••••/hr.")).toBeVisible();
    expect(container.querySelector("a, img, iframe")).toBeNull();
    expect(network).not.toHaveBeenCalled();
    expect(getIssue).not.toHaveBeenCalled();

    // The same fixture normally resolves the reference through this port.
    rerender(messages(false));
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(getIssue).toHaveBeenCalledWith("DEMO-42");
  });

  it("uses the same masked tool name for visible text and the disclosure's accessible name", () => {
    const body = "```tool name=ci.internal status=completed\nResult from [2001:db8::5]\n```";
    const { container } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <AssistantMessageBody body={body} />
      </TranscriptDisplayMaskContext>,
    );
    const name = screen.getByText("Tool · ••••");
    expect(name.closest("summary")).toHaveAccessibleName("Tool · •••• · done");
    fireEvent.click(name);
    expect(screen.getByText("Result from [••••]")).toBeVisible();
    expect(container.innerHTML).not.toMatch(/ci\.internal|2001:db8/);
  });

  it("withholds an unfinished reply and projects its closed and open disclosures", () => {
    const partial = "<think>Read /home/synthetic/report</think>Contact ali";
    const reply = (body: string, streaming: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <AssistantMessageBody body={body} streaming={streaming} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(reply(partial, true));
    expect(container).toBeEmptyDOMElement();
    rerender(reply(`${partial}ce@example.test`, false));
    expect(screen.getByText("Contact ••••")).toBeVisible();
    expect(screen.getByText("Read /home/••••/report")).not.toBeVisible();
    expect(container.innerHTML).not.toContain("synthetic");
    fireEvent.click(screen.getByText("Thinking"));
    expect(screen.getByText("Read /home/••••/report")).toBeVisible();
    expect(container.innerHTML).not.toContain("synthetic");
  });

  it("keeps the group and tool kinds when a name matches a local identity", () => {
    const activity: TurnActivity = {
      reasoning: "",
      rows: ["one.ts", "two.ts"].map((path) => ({
        kind: "tool",
        id: path,
        toolName: "Read",
        state: "completed",
        argument: path,
      })),
    };
    render(
      <TranscriptDisplayMaskContext value={{ enabled: true, identities: ["Read"] }}>
        <TurnActivityRows activity={activity} running={false} />
      </TranscriptDisplayMaskContext>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Read 2 files, done" }));
    expect(screen.getAllByRole("button", { name: "••••, done" })).toHaveLength(2);
    expect(screen.getByTitle("one.ts")).toHaveAttribute("data-tool-kind", "read");
  });

  it("masks tool previews, folded summaries and lazily read input and output without a second read", async () => {
    const activity: TurnActivity = {
      reasoning: "",
      rows: [
        {
          kind: "tool",
          id: "call-1",
          toolName: "Bash",
          state: "completed",
          argument: String.raw`{"command":"echo worker\u0040build"}`,
          summary: "Connected to 192.0.2.10",
        },
      ],
    };
    const records = [
      {
        toolCallId: "call-1",
        toolName: "Bash",
        input: { text: "cat /Users/tester/.env", truncated: false },
        output: { text: "APP_TOKEN=fixture-value\nPORT=8080", truncated: true },
        recordedAt: decodeUtcTimestamp("2026-11-12T12:00:00.000Z"),
      },
    ];
    const read = vi.fn(async () => records);
    const original = JSON.stringify({ activity, records });
    const rows = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled }}>
        <TurnActivityRows activity={activity} running={false} toolCallRecords={read} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(rows(true));
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByTitle("echo ••••")).toHaveAttribute("data-preview", "echo ••••");
    expect(screen.getByText("Connected to ••••")).not.toBeVisible();
    expect(container.innerHTML).not.toMatch(/worker@build|192\.0\.2\.10/);
    fireEvent.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(await screen.findByText("cat /Users/••••/.env")).toBeVisible();
    expect(screen.getByText("APP_•••• PORT=8080")).toBeVisible();
    expect(screen.getByText("Output (cut to what is kept)")).toBeVisible();
    expect(container.innerHTML).not.toMatch(/tester|fixture-value/);

    rerender(rows(false));
    expect(screen.getByTitle("echo worker@build")).toHaveAttribute(
      "data-preview",
      "echo worker@build",
    );
    expect(screen.getByText("Connected to 192.0.2.10")).toBeVisible();
    expect(screen.getByText("cat /Users/tester/.env")).toBeVisible();
    expect(screen.getByText("APP_TOKEN=fixture-value PORT=8080")).toBeVisible();
    rerender(rows(true));
    expect(container.innerHTML).not.toMatch(/worker@build|192\.0\.2\.10|tester|fixture-value/);
    expect(read).toHaveBeenCalledOnce();
    expect(JSON.stringify({ activity, records })).toBe(original);
  });
});
