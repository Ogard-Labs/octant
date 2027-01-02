import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BrowserToolApproval } from "@octant/contracts/browser-automation-rpc";
import { describe, expect, it, vi } from "vitest";
import { ThreadPane } from "../shell/threadNotices.test-support";
import { TerminalBrowserApprovalPrompt } from "./TerminalBrowserApprovalPrompt";

const threadId = "11111111-1111-4111-8111-111111111111";

function approval(overrides: Partial<Record<keyof BrowserToolApproval, string>> = {}) {
  return {
    approvalId: "22222222-2222-4222-8222-222222222222",
    threadId,
    mode: "code",
    origin: "https://example.com",
    requestedAt: "2026-10-14T09:00:00.000Z",
    ...overrides,
  } as unknown as BrowserToolApproval;
}

function client(listed: ReadonlyArray<BrowserToolApproval>, settled = true) {
  return {
    listApprovals: vi.fn(async () => listed),
    decideApproval: vi.fn(async () => settled),
  };
}

describe("TerminalBrowserApprovalPrompt", () => {
  it("shows the Code agent's sign-in request as its own question, with Continue and no remembering", async () => {
    const browser = client([
      {
        ...approval(),
        profile: { kind: "account", profileId: "abcdef00-0000-4000-8000-000000000001" },
        profileLabel: "Sales",
        signIn: { reason: "Open this site in a separate Browser page." },
      } as BrowserToolApproval,
    ]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Fix the login page"
      />,
    );

    const card = await screen.findByRole("group", { name: "Browser sign-in" });
    // The head names a sign-in, not a permission: the person signs in themselves.
    expect(within(card).getByText("Sign-in")).toBeVisible();
    expect(card).toHaveTextContent("The agent asks you to sign in on https://example.com");
    expect(card).toHaveTextContent("Sales (abcdef00)");
    expect(card).toHaveTextContent("Open this site in a separate Browser page.");
    expect(card).not.toHaveTextContent("Sign in on the Browser page");
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Continue"]);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
      }),
    );
  });

  it("asks about the Code agent's upload as the agent's own, and remembers Always allow for the site", async () => {
    const browser = client([
      {
        ...approval(),
        upload: { files: [{ name: "report.pdf", sizeBytes: 12_288 }] },
      } as BrowserToolApproval,
    ]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Fix the login page"
      />,
    );

    const card = await screen.findByRole("group", { name: "Browser upload approval" });
    expect(card).toHaveTextContent("Let the agent upload report.pdf");
    expect(card).not.toHaveTextContent("terminal");
    expect(screen.getByRole("button", { name: "Upload once" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Allow all sites in this profile" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Always allow" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
        remember: true,
      }),
    );
  });

  it("asks about the Code agent's download save with Save once, Always allow and Deny", async () => {
    const browser = client([
      {
        ...approval(),
        download: { name: "report.pdf", sizeBytes: 1_258_291, mediaType: "application/pdf" },
      } as BrowserToolApproval,
    ]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Fix the login page"
      />,
    );

    const card = await screen.findByRole("group", { name: "Browser download approval" });
    expect(card).toHaveTextContent("Let the agent save report.pdf");
    expect(screen.getByRole("button", { name: "Always allow" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Deny" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save once" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
      }),
    );
  });

  it("shows the exact script and account authority with only a one-use answer", async () => {
    const browser = client([
      {
        ...approval(),
        profile: { kind: "project", projectId: "40000000-0000-4000-8000-000000000002" as never },
        profileLabel: "Work account",
        script: { source: "document.title" },
      },
    ]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Check the page"
      />,
    );
    const card = await screen.findByRole("group", { name: "Browser script permission" });
    expect(within(card).getByText("Permission")).toBeVisible();
    expect(
      within(card).getByRole("group", { name: "The script it asks to run" }),
    ).toHaveTextContent("document.title");
    expect(card).toHaveTextContent("Work account (40000000)");
    expect(card).toHaveTextContent("signed-in account authority");
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run once" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: approval().approvalId,
        decision: "approved",
      }),
    );
  });

  it("asks about one call of a tool the page declares, naming it and its arguments, with only a one-use answer", async () => {
    const browser = client([
      { ...approval(), pageTool: { name: "search_flights", arguments: '{"from":"OSL"}' } },
    ]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Check the page"
      />,
    );
    const card = await screen.findByRole("group", { name: "Browser page tool" });
    expect(card).toHaveTextContent("search_flights");
    expect(card).toHaveTextContent('{"from":"OSL"}');
    expect(card).toHaveTextContent("https://example.com");
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call once" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: approval().approvalId,
        decision: "approved",
      }),
    );
  });

  it("names the thread and the site, and says the terminal asked rather than the thread's agent", async () => {
    const browser = client([approval()]);
    render(
      <TerminalBrowserApprovalPrompt
        client={browser}
        threadId={threadId}
        threadTitle="Fix the login page"
      />,
    );

    const card = await screen.findByRole("group", { name: "Browser request from a terminal" });
    expect(card).toHaveTextContent("Let the terminal open https://example.com in the Browser?");
    expect(card).toHaveTextContent(
      "Asked by a program in a terminal of “Fix the login page”, not by this thread's agent",
    );

    fireEvent.click(screen.getByRole("button", { name: "Approve once" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Browser request from a terminal" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("offers to allow all sites in the profile on the agent's signed-in site approval, and never on a Private one", async () => {
    const browser = client([
      { ...approval(), profile: { kind: "personal" } } as unknown as BrowserToolApproval,
    ]);
    const { unmount } = render(
      <TerminalBrowserApprovalPrompt client={browser} threadId={threadId} threadTitle="Thread" />,
    );

    const card = await screen.findByRole("group", { name: "Browser origin approval" });
    expect(card).toHaveTextContent(
      "Let the agent use https://example.com in the Personal profile?",
    );
    // A dialog's order: the way out first, the standing answers in the
    // quiet fill, approving once last in the accent.
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("data-variant")]),
    ).toEqual([
      ["Deny", "secondary"],
      ["Always allow", "secondary"],
      ["Allow all sites in this profile", "secondary"],
      ["Approve once", "ask"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Allow all sites in this profile" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
        rememberProfile: true,
      }),
    );
    unmount();

    render(
      <TerminalBrowserApprovalPrompt
        client={client([approval()])}
        threadId={threadId}
        threadTitle="Thread"
      />,
    );
    await screen.findByRole("group", { name: "Browser request from a terminal" });
    expect(screen.queryByRole("button", { name: "Allow all sites in this profile" })).toBeNull();
  });

  it("shows only this checkout thread's requests, not another thread's or a folder thread's", async () => {
    const browser = client([
      approval({ threadId: "33333333-3333-4333-8333-333333333333" }),
      approval({ mode: "work" }),
    ]);
    render(
      <TerminalBrowserApprovalPrompt client={browser} threadId={threadId} threadTitle="Thread" />,
    );

    await waitFor(() => expect(browser.listApprovals).toHaveBeenCalled());
    expect(
      screen.queryByRole("group", { name: "Browser request from a terminal" }),
    ).not.toBeInTheDocument();
  });

  it("says so in the thread's pill when the request had already ended by the time the person answered", async () => {
    const browser = client([approval()], false);
    render(
      <ThreadPane threadId={threadId}>
        <TerminalBrowserApprovalPrompt client={browser} threadId={threadId} threadTitle="Thread" />
      </ThreadPane>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(browser.decideApproval).toHaveBeenCalledWith({
        approvalId: "22222222-2222-4222-8222-222222222222",
        decision: "denied",
      }),
    );
    expect(
      await screen.findByText(
        /The terminal's request to open https:\/\/example\.com had already ended/,
      ),
    ).toBeVisible();
  });
});
