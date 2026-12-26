import { decodeUtcTimestamp } from "@octant/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import { AssistantMessageBody } from "./AssistantMessageBody";
import { SentMessageText } from "./SentMessageText";
import { TurnActivityRows } from "./TurnActivityRows";
import { TranscriptDisplayMaskContext } from "./displayMask";
import { ReplyDetailContext } from "./replyDetail";
import type { TurnActivity } from "./turnActivity";

describe("opt-in transcript display masking", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("masks complete values across inline formatting before any partial source match is replaced", () => {
    const body = [
      "🚀 **Keep** ops@bu**ild**er and /Users/ali`ce`/project.",
      "",
      "Try ghp_Ab09Ab09**Ab09Ab09**Ab09Ab09 for $**12**.50/hr.",
      "",
      "| Host | Owner |",
      "| --- | --- |",
      "| 192.0.~~2~~.7 | De*mo*   **Person** |",
    ].join("\n");
    const reply = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled, identities: ["Demo Person"] }}>
        <AssistantMessageBody body={body} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(reply(false));
    const original = container.innerHTML;
    expect(container.textContent).toContain("ops@builder");
    expect(container.textContent).toContain("ghp_" + "Ab09".repeat(6));
    rerender(reply(true));
    expect(screen.getByText("Keep").tagName).toBe("STRONG");
    expect(container.textContent).toContain("🚀 Keep •••• and /Users/••••/project.");
    expect(container.textContent).toContain("Try •••• for ••••/hr.");
    expect(screen.getAllByRole("cell", { name: "••••" })).toHaveLength(2);
    expect(container.innerHTML).not.toMatch(/ops@|ild|ali|Ab09|192\.0|Person/);
    rerender(reply(false));
    expect(container.innerHTML).toBe(original);
  });

  it("keeps raw-only matches and joins a formatted key header across paragraphs", () => {
    const body = [
      "Keep x**Ada**y and note[^private-name].",
      "-----BE**GIN** PRIVATE KEY-----",
      "hidden material",
      "-----END PRIVATE KEY-----",
      "After",
      "[^private-name]: More information.",
    ].join("\n\n");
    const { container } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true, identities: ["Ada"] }}>
        <AssistantMessageBody body={body} />
      </TranscriptDisplayMaskContext>,
    );
    expect(container.textContent).toContain("Keep x••••y");
    expect(container.textContent).toContain("After");
    expect(container.innerHTML).not.toMatch(/Ada|private-name|hidden material|PRIVATE KEY/);
    expect(container.querySelector("a, [href]")).toBeNull();
  });

  it("hides a sensitive list start and keeps a consumed image label empty", () => {
    const body = [
      "123456789. Public item",
      "Contact a![l](https://hidden.test)t@example.com",
      "42. Another item",
    ].join("\n\n");
    const { container } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true, identities: ["123456789"] }}>
        <AssistantMessageBody body={body} />
      </TranscriptDisplayMaskContext>,
    );
    expect(container.innerHTML).not.toMatch(/123456789|hidden\.test|@example|Image/);
    expect(container.querySelector("p")?.textContent).toBe("Contact ••••");
    expect(container.querySelector("ol")?.start).toBe(1);
    expect(container.querySelector("ol[start='42']")).toHaveTextContent("Another item");
  });

  it("keeps ordinary prompt syntax and masks split values in literal prompts and tool previews", () => {
    const text = "Keep **this** for ops@bu**ild**er";
    const activity: TurnActivity = {
      reasoning: "",
      rows: [{ kind: "tool", id: "call", toolName: "Bash", state: "completed", argument: text }],
    };
    const { container } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <SentMessageText text={text} />
        <TurnActivityRows activity={activity} running={false} />
      </TranscriptDisplayMaskContext>,
    );
    expect(screen.getByText("Keep **this** for ••••")).toBeVisible();
    expect(screen.getByTitle("Keep **this** for ••••")).toHaveAttribute(
      "data-preview",
      "Keep **this** for ••••",
    );
    expect(container.innerHTML).not.toMatch(/ops@|\*\*ild/);
  });

  it("matches decoded text and labels without exposing targets, metadata or a second parse", () => {
    const body = [
      'Contact al[ic](https://hidden.test/private-path "private-title")e&#64;host.',
      "Use [the **guide**][ref] and ![b**ob**@host](https://hidden.test/image).",
      "",
      "[ref]: https://hidden.test/private-ref",
      "",
      "```ci&#46;internal",
      "keep `literal` and 192.0.2.1",
      "```",
    ].join("\n");
    const { container } = render(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <AssistantMessageBody body={body} />
      </TranscriptDisplayMaskContext>,
    );
    expect(container.textContent).toContain("Contact ••••.");
    expect(container.textContent).toContain("Use the guide and ••••.");
    expect(container.querySelector("pre code")).toHaveTextContent("keep `literal` and ••••");
    expect(container.innerHTML).not.toMatch(/private-|hidden\.test|ci\.internal|bob|@host/);
    expect(container.querySelector("a, img, [href], [src], button")).toBeNull();
  });

  it("projects the whole reasoning before a closed preview, Find or an open disclosure can read it", () => {
    const text = "Contact a[lex](https://hidden.test/target)@work.";
    const rows = (running: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <ReplyDetailContext value="medium">
          <TurnActivityRows
            activity={{ rows: [], reasoning: running ? "Contact a[lex" : text }}
            running={running}
          />
          <AssistantMessageBody body={`<think>${text}</think>Done`} streaming={running} />
        </ReplyDetailContext>
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(rows(true));
    expect(container.innerHTML).not.toContain("lex");
    rerender(rows(false));
    expect(screen.getAllByText("Contact ••••.")).toHaveLength(4);
    expect(container.innerHTML).not.toMatch(/lex|@work|hidden\.test|target/);
    for (const summary of container.querySelectorAll("summary")) fireEvent.click(summary);
    expect(screen.getAllByText("Contact ••••.").every((el) => el.closest("details")?.open)).toBe(
      true,
    );
    expect(container.innerHTML).not.toMatch(/lex|@work|hidden\.test|target/);
  });

  it("withholds the whole value when parsing or matching would exceed the display budget", () => {
    const wideTable = [
      "| H ".repeat(100),
      "| - ".repeat(100),
      ...Array<string>(100).fill("| x |"),
    ].join("\n");
    for (const body of [
      "> ".repeat(5000) + "tail",
      "- ".repeat(5000) + "tail",
      "> ".repeat(70) + "tail",
      wideTable,
      "**start** " + "x".repeat(131072) + " tail",
    ]) {
      const { container, unmount } = render(
        <TranscriptDisplayMaskContext value={{ enabled: true }}>
          <AssistantMessageBody body={body} />
        </TranscriptDisplayMaskContext>,
      );
      expect(container.textContent).toBe("••••");
      unmount();
    }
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
