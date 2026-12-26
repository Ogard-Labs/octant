import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import {
  decodeImportedTerminalSession,
  MAX_IMPORTED_TERMINAL_ENTRY_LENGTH,
  MAX_TERMINAL_SESSION_TITLE_LENGTH,
} from "@octant/contracts";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { ImportedTerminalHistory } from "./ImportedTerminalHistory";

function client(imported: Awaited<ReturnType<TerminalSessionClient["history"]>>) {
  return { list: async () => [], history: async () => imported } as TerminalSessionClient;
}

describe("ImportedTerminalHistory", () => {
  it("protects the folded conversation and restores both speakers' original text while open", async () => {
    const user = userEvent.setup();
    const imported = decodeImportedTerminalSession({
      provider: "codex",
      sessionId: "imported-session",
      title: "Audit Demo   Person on build.internal with ghp_abcdef**ghijkl**mnopqrst",
      workingDirectory: "/home/private-login/app",
      updatedAt: "2026-10-30T09:00:00.000Z",
      importedAt: "2026-10-31T09:00:00.000Z",
      entries: [
        { role: "user", text: "Ask ops@bu**ild**er about $12.50." },
        {
          role: "assistant",
          text: "Keep this\n-----BEGIN PRIVATE KEY-----\nprivate material\n-----END PRIVATE KEY-----\nDone",
        },
      ],
      truncated: true,
    });
    const original = JSON.stringify(imported);
    const source = client(imported);
    const history = vi.spyOn(source, "history");
    const view = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled, identities: ["Demo Person"] }}>
        <ImportedTerminalHistory client={source} threadId="00000000-0000-4000-8000-000000000020" />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(view(true));
    const summary = await screen.findByText(
      "Started from a Codex session: Audit •••• on •••• with ••••",
    );
    const hidden =
      /Demo|Person|build\.internal|private-login|ops@|\*\*ild|12\.50|PRIVATE KEY|private material|ghp_|mnopqr/;
    expect(container.innerHTML).not.toMatch(hidden);
    expect(screen.getByText("Ask •••• about ••••.")).not.toBeVisible();
    await user.click(summary);
    const list = screen.getByRole("list", { name: "Imported Codex conversation" });
    expect(list).toHaveTextContent("Keep this •••• Done");
    expect(screen.getByText("Original folder: /home/••••/app")).toBeVisible();
    expect(screen.getByText(/2 messages · last active/)).toBeVisible();
    rerender(view(false));
    expect(summary.textContent).toContain(imported.title);
    expect(screen.getByText("Original folder: /home/private-login/app")).toBeVisible();
    for (const entry of imported.entries) expect(list.textContent).toContain(entry.text);
    rerender(view(true));
    expect(list).toBeVisible();
    expect(container.innerHTML).not.toMatch(hidden);
    expect(history).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(imported)).toBe(original);
  });

  it("withholds text clipped by the reader in the middle of a credential", async () => {
    const clipped = (limit: number) => " ghp_abcdef…".padStart(limit, "x");
    const imported = decodeImportedTerminalSession({
      provider: "codex",
      sessionId: "clipped-session",
      title: clipped(MAX_TERMINAL_SESSION_TITLE_LENGTH),
      updatedAt: "2026-10-30T09:00:00.000Z",
      importedAt: "2026-10-31T09:00:00.000Z",
      entries: [{ role: "user", text: clipped(MAX_IMPORTED_TERMINAL_ENTRY_LENGTH) }],
      truncated: true,
    });
    const source = client(imported);
    const pane = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled }}>
        <ImportedTerminalHistory client={source} threadId="00000000-0000-4000-8000-000000000020" />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(pane(true));
    await screen.findByText("Started from a Codex session: ••••");
    expect(container.innerHTML).not.toContain("ghp_");
    rerender(pane(false));
    expect(container.textContent).toContain(imported.entries[0]?.text);
  });

  it("shows the session a thread started from, folded and marked as outside content", async () => {
    const user = userEvent.setup();
    render(
      <ImportedTerminalHistory
        client={client({
          provider: "claude",
          sessionId: "0b4c1f2e-1111-4111-8111-111111111111" as never,
          title: "Upload test flake",
          workingDirectory: "/Project/packages/app",
          continuity: {
            kind: "text-handoff",
            native: "unavailable",
            reason: "account-binding-unavailable",
          },
          updatedAt: "2026-10-30T09:00:00.000Z" as never,
          importedAt: "2026-10-31T09:00:00.000Z" as never,
          entries: [
            { role: "user", text: "Fix the flaky upload test" },
            { role: "assistant", text: "The retry races the timer." },
          ],
          truncated: true,
        })}
        threadId="00000000-0000-4000-8000-000000000020"
      />,
    );

    const summary = await screen.findByText(
      "Started from a Claude Code session: Upload test flake",
    );
    expect(screen.getByText("Fix the flaky upload test")).not.toBeVisible();
    await user.click(summary);
    expect(screen.getByText("Fix the flaky upload test")).toBeVisible();
    expect(screen.getByText(/Outside content, read from this Mac/)).toHaveTextContent(
      "Older messages were left out.",
    );
    expect(screen.getByText("Original folder: /Project/packages/app")).toBeVisible();
    expect(screen.getByText(/Text handoff into a new session/)).toHaveTextContent(
      "Native session, original inputs, tool activity and hidden reasoning were not transferred.",
    );
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows nothing on a thread that did not start from a session", async () => {
    const { container } = render(
      <ImportedTerminalHistory
        client={client(undefined)}
        threadId="00000000-0000-4000-8000-000000000020"
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
