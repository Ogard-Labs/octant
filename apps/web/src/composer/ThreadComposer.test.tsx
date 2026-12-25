import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import { decodeProviderUsageLimitsSnapshot } from "@octant/contracts";
import { decodeThreadExternalContentState } from "@octant/contracts/content-provenance";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OutsideContentProvider } from "./OutsideContentNotice";
import { PermissionModePicker } from "../code/PermissionModePicker";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { FrozenBarScope } from "./frozenBarScope";
import { ComposerStartTray } from "./ComposerStartTray";
import { ComposerAttachButton } from "./ComposerAttachButton";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { ThreadComposer } from "./ThreadComposer";
import { pendingTranscriptHandoff } from "../transcript/TranscriptHandoff";
import { ThreadInfo } from "./ThreadInfo";

function ChecklistOffer() {
  useRegisterComposerMenuAction("propose-plan", { label: "Propose plan", onSelect: vi.fn() });
  return null;
}

describe("ThreadComposer", () => {
  it("places the prompt on top and balanced leading/trailing controls in the bottom bar of the unified composer box", () => {
    const { container } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{
          attach: <button type="button">Attach</button>,
          leading: <span>Access</span>,
          trailing: <span>Model</span>,
          actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
        }}
      />,
    );
    const card = container.querySelector(".thread-composer__surface");
    const field = container.querySelector(".composer-field");
    const row = container.querySelector(".composer-row");
    const leading = container.querySelector(".composer-row__leading");
    const trailing = container.querySelector(".composer-actions");
    // Top row owns the full-width prompt; bottom bar inside the box anchors
    // attach + leading/model controls on the left and send on the right.
    expect(card).toContainElement(field as HTMLElement);
    expect(card).toContainElement(row as HTMLElement);
    expect(field).toContainElement(screen.getByRole("textbox", { name: "Message" }));
    expect(leading).toContainElement(screen.getByRole("button", { name: "Attach" }));
    expect(leading).toContainElement(screen.getByText("Access"));
    expect(leading).toContainElement(screen.getByText("Model"));
    expect(trailing).toContainElement(screen.getByRole("button", { name: "Send" }));
    expect(trailing).not.toContainElement(screen.getByText("Access"));
  });

  it("places model and approval controls on the left and send on the right inside a follow-up composer", () => {
    const { container } = render(
      <ThreadComposer
        presentation="follow-up"
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{
          attach: <button type="button">Attach</button>,
          trailing: <button type="button">Model name</button>,
          approval: <button type="button">Access: Ask first</button>,
          actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
        }}
      />,
    );
    const row = container.querySelector(".composer-row");
    const leading = container.querySelector(".composer-row__leading");
    const order = [
      screen.getByRole("button", { name: "Attach" }),
      screen.getByRole("button", { name: "Model name" }),
      screen.getByRole("button", { name: "Access: Ask first" }),
      screen.getByRole("button", { name: "Send" }),
    ];
    for (const element of order) expect(row).toContainElement(element);
    order.forEach((element, index) => {
      const next = order[index + 1];
      if (next === undefined) return;
      expect(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    });
    expect(leading).toContainElement(order[1] as HTMLElement);
    expect(leading).toContainElement(order[2] as HTMLElement);
    expect(container.querySelector(".composer-actions")).toContainElement(order[3] as HTMLElement);
  });

  it("offers the thread's info and a plan to propose from the + menu, not from the row under the box", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ThreadComposer
        info={
          <ThreadInfo>
            <p>Saved commands</p>
          </ThreadInfo>
        }
        input={<textarea aria-label="Message" className="composer-input" />}
        presentation="follow-up"
        row={{
          attach: <ComposerAttachButton onFileSelected={vi.fn()} onRefused={vi.fn()} />,
          leading: <ChecklistOffer />,
          actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
        }}
      />,
    );
    expect(
      within(container.querySelector(".composer-under") as HTMLElement).queryByRole("button", {
        name: "Thread info",
      }),
    ).toBeNull();
    expect(screen.getByText("Saved commands")).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Add attachment/ }));
    expect(await screen.findByRole("menuitem", { name: "Propose plan" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Thread info" }));

    expect(screen.getByRole("region", { name: "Thread info" })).toBeVisible();
    expect(screen.getByText("Saved commands")).toBeVisible();
  });

  it("keeps send disabled while there is nothing to send, and enabled once there is", () => {
    const { rerender } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true, onSend: vi.fn() } },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    rerender(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
      />,
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("renders plan usage pills below a start screen's box and places start context in the composer bar", async () => {
    const providerInstanceId = "10000000-0000-4000-8000-000000000001";
    const observedAt = "2026-10-20T12:00:00.000Z";
    const window = (id: string, utilization: number) => ({
      window: id,
      status: "allowed",
      utilization,
      observedAt,
    });
    const snapshot = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: observedAt,
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt,
          limits: {
            providerInstanceId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "observed-evidence",
            confidence: "high",
            updatedAt: observedAt,
            rateLimitWindows: [window("five_hour", 0.15), window("seven_day", 0.57)],
          },
        },
      ],
    });
    const client = { list: vi.fn(async () => snapshot) } as unknown as ProviderUsageLimitsClient;
    const { container } = render(
      <PlanUsageProvider client={client}>
        <ThreadComposer
          input={<textarea aria-label="Message" className="composer-input" />}
          planUsage={{ providerInstanceId }}
          row={{
            actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
          }}
          startContext={<div className="composer-tray composer-tray--start">Project</div>}
        />
      </PlanUsageProvider>,
    );

    const meters = await screen.findByRole("group", { name: "Plan usage left" });
    const usageStrip = container.querySelector(".composer-start");
    const surface = container.querySelector(".thread-composer__surface");
    expect(usageStrip).toContainElement(meters);
    expect(
      surface!.compareDocumentPosition(usageStrip!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      within(meters)
        .getAllByRole("img")
        .map((pill) => pill.textContent),
    ).toEqual(["5h · 85% left", "Week · 43% left"]);
    // Start context lives in the integrated top context strip inside the composer surface.
    const topContext = container.querySelector(".composer-top-context");
    expect(surface).toContainElement(topContext as HTMLElement);
    expect(topContext).toContainElement(container.querySelector(".composer-tray") as HTMLElement);
    expect(
      topContext!.compareDocumentPosition(screen.getByRole("textbox", { name: "Message" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("keeps the Project's cell and the attach cell when the thread kind has neither", () => {
    const row = {
      actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } },
    };
    const input = <textarea aria-label="Message" className="composer-input" />;
    const tray = (project?: React.ReactNode) => (
      <ComposerStartTray
        kind={<button type="button">Chat</button>}
        {...(project === undefined ? {} : { project })}
        createFrom={<button type="button">Create from…</button>}
      />
    );
    const { container, rerender } = render(
      <ThreadComposer input={input} row={row} startContext={tray()} />,
    );
    const slot = container.querySelector('[data-slot="project"]');
    expect(slot).toHaveAttribute("data-held", "true");
    expect(slot).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".composer-field__attach--held")).not.toBeNull();
    const leading = container.querySelector(".composer-tray__leading");
    expect([...(leading?.children ?? [])].map((child) => child.tagName)).toEqual(["BUTTON", "DIV"]);

    rerender(
      <ThreadComposer
        input={input}
        row={{ ...row, attach: <button type="button">Attach</button> }}
        startContext={tray(<button type="button">Choose a Project</button>)}
      />,
    );
    expect(container.querySelector('[data-slot="project"]')).toBe(slot);
    expect(slot).not.toHaveAttribute("data-held");
    expect(slot).toContainElement(screen.getByRole("button", { name: "Choose a Project" }));
    expect(container.querySelector(".composer-field__attach--held")).toBeNull();
    expect(container.querySelector(".composer-tray__trailing")).toContainElement(
      screen.getByRole("button", { name: "Create from…" }),
    );
  });

  it("says a notice in a card above the box and keeps the checkout context in the row under it", () => {
    const row = {
      actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } },
    };
    const input = (
      <textarea aria-label="Message" defaultValue="Keep my draft" className="composer-input" />
    );
    const context = <span>Project · branch</span>;
    const { container, rerender } = render(
      <ThreadComposer
        presentation="follow-up"
        context={context}
        input={input}
        row={row}
        notices={[{ key: "usage", tone: "warning", text: "Usage notice" }]}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Message" });
    const surface = container.querySelector(".thread-composer__surface");
    const cards = container.querySelector(".composer-notices");
    const under = container.querySelector(".composer-under");
    expect(surface).toContainElement(field);
    // The box holds the message and nothing said about it: the notice is a
    // card of its own, directly above the box.
    const card = within(cards as HTMLElement).getByText("Usage notice");
    expect(surface).not.toContainElement(card);
    expect(cards?.nextElementSibling).toBe(surface);
    expect(card.closest(".callout")).toHaveAttribute("data-tone", "warning");
    // The line under the box holds the checkout context.
    expect(surface?.nextElementSibling).toBe(under);
    expect(under).toContainElement(container.querySelector(".thread-composer__context"));
    // The context is beside the surface's row, not in it: the row restyles
    // every control inside it, and the checkout's actions keep their own.
    expect(container.querySelector(".composer-row")).not.toContainElement(
      container.querySelector(".thread-composer__context"),
    );
    rerender(<ThreadComposer presentation="follow-up" context={context} input={input} row={row} />);
    expect(container.querySelector(".composer-notices")).toBe(cards);
    expect(cards).toBeEmptyDOMElement();
    expect(screen.getByRole("textbox", { name: "Message" })).toBe(field);
    expect(field).toHaveValue("Keep my draft");
  });

  it("stacks several notices as separate cards, the most severe first, and announces a refusal as an alert", () => {
    const { container } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
        notices={[
          {
            key: "hint",
            tone: "neutral",
            text: "A hint",
            action: <button type="button">Do it</button>,
          },
          { key: "note", tone: "neutral", text: "A passing note", transient: true },
          { key: "warn", tone: "warning", text: "A warning" },
          { key: "fail", tone: "danger", role: "alert", text: "A refusal" },
        ]}
      />,
    );
    const cards = [...(container.querySelector(".composer-notices")?.children ?? [])];
    expect(cards.map((card) => card.getAttribute("data-tone"))).toEqual([
      "danger",
      "warning",
      "neutral",
    ]);
    // A refusal, a warning and an offer with an action are alerts, in this order.
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent?.replace("Do it", "")),
    ).toEqual(["A refusal", "A warning", "A hint"]);
    // Only a note marked as passing is the quiet line, never a card.
    expect(container.querySelector(".composer-progress__line")).toHaveTextContent("A passing note");
    expect(
      container.querySelector(".thread-composer__surface")?.querySelector(".callout"),
    ).toBeNull();
  });

  it("keeps a plain note that stays as a whole, wrapping card, never the truncated line", () => {
    const long =
      "This editable draft includes a selected Side Chat reply. Its source references will be checked when sent. Nothing has been sent or queued.";
    const { container } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
        notices={[
          { key: "one", tone: "neutral", text: long },
          { key: "two", tone: "neutral", text: "Reactivate this task before changing it." },
        ]}
      />,
    );
    // Both show, each as a card of its own with all of its words.
    const cards = [...(container.querySelector(".composer-notices")?.children ?? [])];
    expect(cards.map((card) => card.textContent)).toEqual([
      long,
      "Reactivate this task before changing it.",
    ]);
    // Nothing is cut to one line, and nothing is drawn as the line.
    expect(container.querySelector(".composer-progress__line")).toBeNull();
  });

  it("draws a note that stays beside a subagents tray, where the quiet line is not drawn", () => {
    const { container } = render(
      <div className="composer">
        <div className="composer-subagents">Tray</div>
        <ThreadComposer
          input={<textarea aria-label="Message" className="composer-input" />}
          row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
          notices={[{ key: "one", tone: "neutral", text: "Nothing has been sent or queued." }]}
        />
      </div>,
    );
    expect(container.querySelector(".composer-notices .callout")).toHaveTextContent(
      "Nothing has been sent or queued.",
    );
  });

  it("says a passing note as the line, takes no card, and keeps a non-string note a card", () => {
    const base = {
      input: <textarea aria-label="Message" className="composer-input" />,
      row: { actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } } },
    };
    const { container, rerender } = render(
      <ThreadComposer
        {...base}
        notices={[{ key: "t", tone: "neutral", text: "Starting the first turn…", transient: true }]}
      />,
    );
    expect(container.querySelector(".composer-progress__line")).toHaveTextContent(
      "Starting the first turn…",
    );
    expect(container.querySelector(".composer-notices")).toBeEmptyDOMElement();
    // A node cannot be drawn on one line, so it is a card however it is marked.
    rerender(
      <ThreadComposer
        {...base}
        notices={[{ key: "n", tone: "neutral", text: <b>Rich</b>, transient: true }]}
      />,
    );
    expect(container.querySelector(".composer-progress__line")).toBeNull();
    expect(container.querySelector(".composer-notices")).toHaveTextContent("Rich");
  });

  it("says passing progress in one quiet line that takes no room and never mounts a card", () => {
    const base = {
      input: <textarea aria-label="Message" className="composer-input" />,
      row: { actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } } },
    };
    const { container, rerender } = render(<ThreadComposer {...base} />);
    // The region is always mounted, so its first announcement is never lost.
    const region = container.querySelector(".composer-progress") as HTMLElement;
    expect(region).toHaveAttribute("role", "status");
    expect(region.querySelector(".composer-progress__line")).toBeNull();

    rerender(<ThreadComposer {...base} progress={{ text: "Sending message…" }} />);
    expect(container.querySelector(".composer-progress")).toBe(region);
    expect(region.querySelector(".composer-progress__line")).toHaveTextContent("Sending message…");
    // Progress is never a card: the notice group stays empty and the box is
    // the same element in the same place.
    expect(container.querySelector(".composer-notices")).toBeEmptyDOMElement();

    // A control that already says it leaves no visible line, only the region.
    rerender(
      <ThreadComposer {...base} progress={{ text: "Response is streaming.", quiet: true }} />,
    );
    expect(region.querySelector(".composer-progress__line")).toBeNull();
    expect(region).toHaveTextContent("Response is streaming.");
  });

  it("describes the prompt by the status region and by a pending refusal, and announces a refusal once", () => {
    const base = {
      input: <textarea aria-label="Message" className="composer-input" aria-describedby="own" />,
      row: { actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } } },
    };
    const refusal = { key: "refusal", tone: "danger" as const, text: "Nothing was sent." };
    const fact = {
      key: "fact",
      tone: "neutral" as const,
      text: "Files were restored.",
      transient: true as const,
    };
    const { container, rerender } = render(
      <ThreadComposer {...base} description="Enter a message first." notices={[refusal, fact]} />,
    );
    const prompt = screen.getByRole("textbox", { name: "Message" });
    const alert = screen.getByRole("alert");
    const region = container.querySelector(".composer-progress") as HTMLElement;
    expect(alert).toHaveTextContent("Nothing was sent.");
    // Its own description stays, then the region, then the refusal card.
    expect(prompt.getAttribute("aria-describedby")?.split(" ")).toEqual([
      "own",
      region.id,
      alert.id,
    ]);
    expect(prompt).toHaveAccessibleDescription(/Enter a message first\..*Nothing was sent\./);
    // A plain note is said in the region, where it is announced, and never in
    // a card.
    expect(region).toHaveTextContent("Files were restored.");
    expect(container.querySelector(".composer-notices")?.children).toHaveLength(1);
    // A re-render keeps the same alert element: it is announced once.
    rerender(
      <ThreadComposer {...base} description="Enter a message first." notices={[refusal, fact]} />,
    );
    expect(screen.getByRole("alert")).toBe(alert);
    // Once resolved, the refusal leaves the description.
    rerender(<ThreadComposer {...base} notices={[fact]} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(prompt.getAttribute("aria-describedby")?.split(" ")).toEqual(["own", region.id]);
  });

  it("says the boundary the next message will cross in a region of its own that was already there, and hides the drawn one from assistive technology", () => {
    const base = {
      input: <textarea aria-label="Message" className="composer-input" />,
      row: { actions: { kind: "send" as const, send: { ariaLabel: "Send", onSend: vi.fn() } } },
    };
    const group = (id: string, displayName: string, model: string) =>
      ({
        instance: { id, displayName, driverKind: "codex" },
        sections: [{ models: [{ model: { id: model, displayName: model } }] }],
      }) as never;
    const pendingHandoff = {
      entry: pendingTranscriptHandoff({
        kind: "context-handoff",
        from: { providerInstanceId: "a", modelId: "One" },
        to: { providerInstanceId: "b", modelId: "Two" },
      }),
      providerGroups: [group("a", "First", "One"), group("b", "Second", "Two")],
    };
    const sentence =
      "Context handoff from First — One to Second — Two. Your next message starts a new session.";

    const { container, rerender } = render(<ThreadComposer {...base} />);
    // A screen reader announces a change to a live region that is already in
    // the page; one mounted together with its text is not announced by all.
    const said = container.querySelector(".composer-handoff-said") as HTMLElement;
    const status = container.querySelector(".composer-progress") as HTMLElement;
    expect(said).toHaveAttribute("aria-live", "polite");
    expect(said).toHaveTextContent("");

    rerender(<ThreadComposer {...base} pendingHandoff={pendingHandoff} />);
    expect(container.querySelector(".composer-handoff-said")).toBe(said);
    expect(said).toHaveTextContent(sentence);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveAccessibleDescription(
      /Context handoff from First — One to Second — Two\. Your next message starts a new session\./,
    );
    // The drawn boundary repeats it for the eye only.
    const drawn = container.querySelector(".composer-handoff") as HTMLElement;
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn).toHaveTextContent("Your next message starts a new session.");

    // The prompt's own status is read whole on every change. The sentence is
    // not part of it, so typing ("Ready to send.") does not say it again.
    expect(status).toHaveTextContent("");
    rerender(
      <ThreadComposer {...base} description="Ready to send." pendingHandoff={pendingHandoff} />,
    );
    expect(status).toHaveTextContent("Ready to send.");
    expect(status).not.toHaveTextContent("Context handoff");
    expect(said).toHaveTextContent(sentence);
    expect(screen.getAllByRole("status")).toEqual([status]);

    // Once nothing is pending the prompt stops naming the region.
    rerender(<ThreadComposer {...base} description="Ready to send." />);
    expect(said).toHaveTextContent("");
    expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("aria-describedby")).toBe(
      status.id,
    );
  });

  it("draws a notice's action at the card's trailing edge, after its words, and keeps the box clear", async () => {
    const onUndo = vi.fn();
    const { container } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: onUndo } } }}
        notices={[
          {
            key: "restore",
            tone: "neutral",
            text: "Files were restored.",
            action: <button type="button">Undo restore</button>,
          },
        ]}
      />,
    );
    const card = container.querySelector(".composer-notices .callout");
    expect(card?.lastElementChild).toHaveClass("callout__actions");
    expect(card?.querySelector(".callout__body")).toHaveTextContent("Files were restored.");
    expect(card).toContainElement(screen.getByRole("button", { name: "Undo restore" }));
    expect(container.querySelector(".thread-composer__surface")).not.toContainElement(
      screen.getByRole("button", { name: "Undo restore" }),
    );
  });

  it("shows a marked thread's mark as the Outside content chip among the composer's trailing controls, only below Full access, and holds the clear while the thread is busy", async () => {
    const threadId = "40000000-0000-4000-8000-000000000001";
    const marked = decodeThreadExternalContentState({
      threadId,
      externalContentIngested: true,
      version: 1,
      ingestionCount: 1,
      sources: [{ sourceLabel: "web-fetch", ingestionCount: 1 }],
    });
    const client = {
      externalContentAvailable: true,
      readExternalContent: vi.fn(async () => marked),
      clearExternalContent: vi.fn(),
    } as unknown as ContextClient;
    const composerAt = (value: "ask-first" | "full-access") => (
      <OutsideContentProvider thread={{ client, mode: "work", threadId }}>
        <ThreadComposer
          presentation="follow-up"
          threadBusy
          input={<textarea aria-label="Message" className="composer-input" />}
          row={{
            leading: <button type="button">Attach files</button>,
            approval: (
              <PermissionModePicker autoSupported={false} onChange={vi.fn()} value={value} />
            ),
            actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
          }}
        />
      </OutsideContentProvider>
    );
    const { container, rerender } = render(composerAt("ask-first"));

    const mark = await screen.findByRole("button", {
      name: "Outside content, review",
    });
    // The Outside content chip sits in the trailing cluster of the unified composer
    // bar, never as a notice card above the box.
    expect(container.querySelector(".composer-actions")).toContainElement(mark);
    expect(mark).toHaveTextContent("Outside content");
    expect(container.querySelector(".composer-notices")).toBeEmptyDOMElement();
    const user = userEvent.setup();
    await user.click(mark);
    expect(await screen.findByRole("button", { name: "Clear mark" })).toBeDisabled();
    await waitFor(() => expect(client.readExternalContent).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Keep asking" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    rerender(composerAt("full-access"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Outside content, review" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("renders only the capabilities the surface passes in", () => {
    const { container } = render(
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
      />,
    );

    const frame = container.querySelector(".composer");
    expect(frame).not.toBeNull();
    // A surface that offers no chips, typeahead, label, or status gets none of
    // their markup — no empty rows or labels for capabilities it lacks.
    expect(container.querySelector("label")).toBeNull();
    expect(container.querySelector(".composer-field__attach")).toBeNull();
    // The composer is its frame alone, and the frame holds the notice cards
    // (none here, so the group is empty and takes no room), the box and the
    // line under it. A thread with no queue adds nothing above them.
    expect(frame?.children).toHaveLength(1);
    const inner = frame?.children[0];
    expect(inner).toHaveClass("composer-frame");
    // The always-mounted status region comes first, then the region a pending
    // handoff is said in; neither takes layout room.
    expect(inner?.children).toHaveLength(5);
    expect(inner?.children[0]).toBe(container.querySelector(".composer-progress"));
    expect(inner?.children[1]).toBe(container.querySelector(".composer-handoff-said"));
    expect(inner?.children[1]).toBeEmptyDOMElement();
    expect(inner?.children[2]).toBe(container.querySelector(".composer-notices"));
    expect(inner?.children[2]).toBeEmptyDOMElement();
    expect(inner?.children[3]).toBe(container.querySelector(".thread-composer__surface"));
    expect(inner?.children[3]).toContainElement(screen.getByRole("textbox", { name: "Message" }));
    expect(inner?.children[3]).toContainElement(
      container.querySelector(".composer-row") as HTMLElement,
    );
    expect(inner?.children[4]).toBe(container.querySelector(".composer-under"));
    expect(inner?.children[4]).toBeEmptyDOMElement();
  });

  it("keeps the thread's queued messages on the page above the box, never inside it", () => {
    const { container } = render(
      <ThreadComposer
        presentation="follow-up"
        input={<textarea aria-label="Message" className="composer-input" />}
        queue={<section aria-label="Message queue">2 queued</section>}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
      />,
    );
    const surface = container.querySelector(".thread-composer__surface");
    const queue = screen.getByRole("region", { name: "Message queue" });
    expect(surface).toContainElement(screen.getByRole("textbox", { name: "Message" }));
    expect(surface).not.toContainElement(queue);
    // The queue is a row of the frame itself, above the notice cards.
    expect(queue.parentElement).toHaveClass("composer-frame");
    expect(queue.nextElementSibling).toBe(container.querySelector(".composer-notices"));
    expect(
      queue.compareDocumentPosition(surface as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    // The unified composer always keeps its two-row box shape.
    expect(surface).toHaveAttribute("data-shape", "box");
  });

  it("keeps the message label a direct child of the prompt cell so the input stays full width", () => {
    const { container } = render(
      <ThreadComposer
        label={{
          className: "surface__message-field",
          text: "Message",
          textClassName: "surface__visually-hidden",
        }}
        input={<textarea className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
      />,
    );

    // `.composer-field__prompt > label { display: block }` is what gives the
    // content-sized textarea a full-width box; an inline label once
    // shrink-wrapped the input to the typed text. The rule only applies while
    // the label stays a direct child of the prompt cell, so that structure is
    // the contract.
    const label = container.querySelector("label.surface__message-field");
    expect(label).not.toBeNull();
    expect(label?.parentElement).toBe(container.querySelector(".composer-field__prompt"));
    expect(label?.querySelector("textarea.composer-input")).not.toBeNull();
  });

  it("refuses to send while a disabled reason stands and sends once it clears", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const { rerender } = render(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={{
          actions: {
            kind: "send",
            send: { ariaLabel: "Send", disabledReason: "Enter a message first.", onSend },
          },
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    rerender(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend } } }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("shows stop alongside send while a response streams, honors the stop disabled reason, and hides stop once idle", () => {
    const stop = { ariaLabel: "Stop response", onStop: vi.fn() };
    const send = { ariaLabel: "Send message", onSend: vi.fn() };
    const { rerender } = render(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={{
          actions: {
            kind: "send-or-stop",
            cellClassName: "surface__actions",
            sending: true,
            send,
            stop,
          },
        }}
      />,
    );

    // Send stays available while a response streams: a message written then is
    // sent, so the control that sends it must never go away.
    expect(screen.getByRole("button", { name: "Stop response" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();

    rerender(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={{
          actions: {
            kind: "send-or-stop",
            cellClassName: "surface__actions",
            sending: true,
            send,
            stop: { ...stop, disabledReason: "Stopping is unavailable for this response." },
          },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Stop response" })).toBeDisabled();

    rerender(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={{
          actions: {
            kind: "send-or-stop",
            cellClassName: "surface__actions",
            sending: false,
            send,
            stop,
          },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Stop response" })).not.toBeInTheDocument();
  });

  it("puts Stop in Send's place while a response streams and there is nothing to send", () => {
    const stop = { ariaLabel: "Stop response", onStop: vi.fn() };
    const send = { ariaLabel: "Send message", disabled: true, empty: true, onSend: vi.fn() };
    const row = (current: typeof send) => ({
      actions: {
        kind: "send-or-stop" as const,
        cellClassName: "surface__actions",
        sending: true,
        send: current,
        stop,
      },
    });
    const { rerender } = render(
      <ThreadComposer input={<textarea className="composer-input" />} row={row(send)} />,
    );
    expect(screen.getByRole("button", { name: "Stop response" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();

    // Something written comes back to Send, at the end, with Stop beside it.
    rerender(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={row({ ...send, disabled: false, empty: false })}
      />,
    );
    const buttons = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(buttons.slice(-2)).toEqual(["Stop response", "Send message"]);

    // A written message whose Send is held for another reason keeps Send.
    rerender(
      <ThreadComposer
        input={<textarea className="composer-input" />}
        row={row({ ...send, disabled: true, empty: false })}
      />,
    );
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("returns the focus to the prompt when the Send that held it gives way to Stop", () => {
    const stop = { ariaLabel: "Stop response", onStop: vi.fn() };
    const send = { ariaLabel: "Send message", disabled: false, empty: false, onSend: vi.fn() };
    const row = (current: typeof send) => ({
      actions: {
        kind: "send-or-stop" as const,
        cellClassName: "surface__actions",
        sending: true,
        send: current,
        stop,
      },
    });
    const input = <textarea aria-label="Message" className="composer-input" />;
    const { rerender } = render(<ThreadComposer input={input} row={row(send)} />);
    screen.getByRole("button", { name: "Send message" }).focus();

    // The message is sent: the prompt is empty and Send leaves the box.
    rerender(<ThreadComposer input={input} row={row({ ...send, disabled: true, empty: true })} />);
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("leaves the focus where it is when Send did not hold it", () => {
    const stop = { ariaLabel: "Stop response", onStop: vi.fn() };
    const send = { ariaLabel: "Send message", disabled: false, empty: false, onSend: vi.fn() };
    const row = (current: typeof send) => ({
      actions: {
        kind: "send-or-stop" as const,
        cellClassName: "surface__actions",
        sending: true,
        send: current,
        stop,
      },
    });
    const input = <textarea aria-label="Message" className="composer-input" />;
    const { rerender } = render(<ThreadComposer input={input} row={row(send)} />);
    rerender(<ThreadComposer input={input} row={row({ ...send, disabled: true, empty: true })} />);
    expect(screen.getByRole("textbox", { name: "Message" })).not.toHaveFocus();
  });

  it("stops the running turn on Mod+Period through the Stop button's own handler, and not in the code editor or while stopping is refused", () => {
    const stop = { ariaLabel: "Stop response", onStop: vi.fn() };
    const send = { ariaLabel: "Send message", onSend: vi.fn() };
    const rendered = (sending: boolean, disabledReason?: string) => (
      <ThreadComposer
        input={<textarea aria-label="Message" className="composer-input" />}
        row={{
          actions: {
            kind: "send-or-stop",
            cellClassName: "surface__actions",
            sending,
            send,
            stop: { ...stop, ...(disabledReason === undefined ? {} : { disabledReason }) },
          },
        }}
      />
    );
    const { rerender } = render(rendered(true));
    const message = screen.getByRole("textbox", { name: "Message" });
    message.focus();

    expect(fireEvent.keyDown(message, { key: ".", metaKey: true })).toBe(false);
    expect(stop.onStop).toHaveBeenCalledTimes(1);

    const editor = document.body.appendChild(document.createElement("div"));
    editor.className = "monaco-editor";
    const editorInput = editor.appendChild(document.createElement("textarea"));
    fireEvent.keyDown(editorInput, { key: ".", metaKey: true });
    editor.remove();
    expect(stop.onStop).toHaveBeenCalledTimes(1);

    rerender(rendered(true, "Stopping is unavailable for this response."));
    expect(fireEvent.keyDown(message, { key: ".", metaKey: true })).toBe(true);
    rerender(rendered(false));
    expect(fireEvent.keyDown(message, { key: ".", metaKey: true })).toBe(true);
    expect(stop.onStop).toHaveBeenCalledTimes(1);
  });

  it("submits the surrounding form when the surface owns submission", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form noValidate onSubmit={onSubmit}>
        <ThreadComposer
          input={<textarea className="composer-input" />}
          row={{ actions: { kind: "send", send: { ariaLabel: "Start thread" } } }}
        />
      </form>,
    );

    const send = screen.getByRole("button", { name: "Start thread" });
    expect(send).toHaveAttribute("type", "submit");
    await user.click(send);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps the thread's info reachable, and what a person typed into it, while a move holds the thread", async () => {
    const user = userEvent.setup();
    const composer = (
      <ThreadComposer
        info={<input aria-label="Cloud task" />}
        input={<textarea aria-label="Message" className="composer-input" />}
        presentation="follow-up"
        row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
      />
    );
    const { rerender } = render(
      <FrozenBarScope.Provider value={undefined}>{composer}</FrozenBarScope.Provider>,
    );
    await user.type(screen.getByRole("textbox", { name: "Cloud task" }), "Draft a report");

    rerender(
      <FrozenBarScope.Provider value={<p>Moving to another computer</p>}>
        {composer}
      </FrozenBarScope.Provider>,
    );

    expect(screen.getByText("Moving to another computer")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    // The same field, not a new one: a move that starts and is cancelled must
    // not discard a task the person was reviewing.
    expect(screen.getByRole("textbox", { name: "Cloud task" })).toHaveValue("Draft a report");

    rerender(<FrozenBarScope.Provider value={undefined}>{composer}</FrozenBarScope.Provider>);

    expect(screen.getByRole("textbox", { name: "Message" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Cloud task" })).toHaveValue("Draft a report");
  });
});
