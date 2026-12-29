import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import { decodeProjectId, decodeTerminalSessionId, decodeUtcTimestamp } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import {
  CreateFromTerminalSessionPicker,
  loadTerminalSessions,
} from "./CreateFromTerminalSessionPicker";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000020");

describe("CreateFromTerminalSessionPicker", () => {
  it("masks cached rows and tooltips while keeping two identical display names selectable", async () => {
    const user = userEvent.setup();
    const first = {
      provider: "codex" as const,
      sessionId: decodeTerminalSessionId("original-session"),
      title: "Review Demo   Person at one.internal",
      workingDirectory: "/Users/private-login/app",
      updatedAt: decodeUtcTimestamp("2026-10-30T09:00:00.000Z"),
    };
    const second = {
      ...first,
      sessionId: decodeTerminalSessionId("other-session"),
      title: "Review Demo   Person at two.internal",
    };
    const sessions = [first, second];
    const original = JSON.stringify(sessions);
    const client: TerminalSessionClient = { list: vi.fn(async () => sessions), history: vi.fn() };
    const onSelect = vi.fn();
    await loadTerminalSessions(client, projectId);
    const picker = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled, identities: ["Demo Person"] }}>
        <CreateFromTerminalSessionPicker
          client={client}
          disabled={false}
          onSelect={onSelect}
          projectId={projectId}
          selected={{
            provider: first.provider,
            sessionId: first.sessionId,
            continuation: "text-handoff",
          }}
        />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(picker(true));
    const selected = screen.getByRole("button", { pressed: true });
    expect(selected).toHaveAccessibleName(/Review •••• at ••••\s*Codex · .* · app$/);
    expect(selected).toHaveAttribute("title", "Review •••• at ••••\n/Users/••••/app");
    expect(container.innerHTML).not.toMatch(
      /Demo|Person|internal|private-login|original-session|other-session/,
    );
    const other = screen.getByRole("button", { pressed: false });
    await user.click(other);
    expect(onSelect.mock.calls[0]?.[0]).toBe(second);
    rerender(picker(false));
    expect(selected).toHaveAttribute("title", `${first.title}\n${first.workingDirectory}`);
    expect(other).toHaveAttribute("title", `${second.title}\n${second.workingDirectory}`);
    expect(client.list).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sessions)).toBe(original);
  });

  it("projects a failed listing through the current scope without retrying it", async () => {
    const client: TerminalSessionClient = {
      list: vi.fn(async () => {
        throw new Error("Cannot read /home/private-login/notes on host.internal");
      }),
      history: vi.fn(),
    };
    const picker = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled }}>
        <CreateFromTerminalSessionPicker
          client={client}
          projectId={projectId}
          disabled={false}
          onSelect={vi.fn()}
        />
      </TranscriptDisplayMaskContext>
    );
    const { rerender } = render(picker(true));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cannot read /home/••••/notes on ••••");
    rerender(picker(false));
    expect(alert).toHaveTextContent("Cannot read /home/private-login/notes on host.internal");
    expect(client.list).toHaveBeenCalledTimes(1);
  });
});
