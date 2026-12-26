import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  decodeCodeNativeSessionId,
  decodeCodeThreadId,
  type CodeNativeSessions,
} from "@octant/contracts";
import { CodeNativeSession } from "./CodeNativeSession";
import type { CodeSessionClient } from "./codeSessionClient";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";

const threadId = decodeCodeThreadId("22222222-2222-4222-8222-222222222224");
const sessionId = decodeCodeNativeSessionId("6f1c1a2e-0b5d-4c1e-9a43-5d9e0c7f1b20");
const clippedTitle = "🚀 ghp_abcdef".padStart(200, "x");
const clippedBranch = "/ghp_abcdef".padStart(256, "x");

function client(initial: CodeNativeSessions) {
  let listed = initial;
  const adoptNativeSession = vi.fn<NonNullable<CodeSessionClient["adoptNativeSession"]>>(
    async () => {
      listed = { threadId, sessions: [], adopted: { nativeSessionId: sessionId } };
      return { kind: "code-native-session-adopted", threadId, nativeSessionId: sessionId };
    },
  );
  const value: CodeSessionClient = {
    liveTasks: async () => ({ threadId, tasks: [], turnRunning: false }),
    stopLiveTasks: async () => ({ kind: "code-live-tasks-stopped", stopped: false }),
    nativeSessions: async () => listed,
    adoptNativeSession,
  };
  return { value, adoptNativeSession };
}

describe("Code native session", () => {
  it("keeps private session metadata out of the choices and history while adopting the original id", async () => {
    const user = userEvent.setup();
    const id = decodeCodeNativeSessionId("session.internal");
    const { value, adoptNativeSession } = client({
      threadId,
      sessions: [],
      adopted: {
        nativeSessionId: id,
        history: {
          status: "imported",
          messages: [
            { role: "person", text: "Check /Users/private-login/notes" },
            { role: "agent", text: "Found token=private-value", tools: ["Grep", "tool.internal"] },
            { role: "person", text: "Credentials: ghp_abcdef", clipped: true },
          ],
        },
      },
    });
    vi.spyOn(value, "nativeSessions").mockResolvedValueOnce({
      threadId,
      sessions: [
        {
          nativeSessionId: sessionId,
          title: clippedTitle,
          gitBranch: clippedBranch,
          lastModified: 0,
        },
        {
          nativeSessionId: id,
          title: "Check ops@builder",
          gitBranch: "fix/build.internal",
          lastModified: 1,
        },
      ],
    });
    adoptNativeSession.mockResolvedValueOnce({
      kind: "code-native-session-adopted",
      threadId,
      nativeSessionId: id,
    });
    const view = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled }}>
        <CodeNativeSession threadId={threadId} threadHasTurns={false} client={value} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(view(true));
    await user.click(await screen.findByRole("button", { name: "Continue one" }));
    const clipped = screen.getByRole("radio", { name: /••••\s*•••• ·/ });
    const radio = screen.getByRole("radio", { name: /Check ••••.*fix\/••••/ });
    await user.click(radio);
    expect(container.innerHTML).not.toMatch(/internal|ops@builder|ghp_/);
    rerender(view(false));
    expect(clipped).toHaveTextContent(clippedTitle);
    expect(clipped).toHaveTextContent(clippedBranch);
    expect(radio).toBeChecked();
    expect(radio).toHaveTextContent("Check ops@builder");
    rerender(view(true));
    await user.click(screen.getByRole("button", { name: "Continue in this thread" }));
    expect(adoptNativeSession).toHaveBeenCalledWith(threadId, id);
    await user.click(await screen.findByRole("button", { name: "Show" }));
    expect(screen.getByTitle("••••")).toHaveTextContent("••••");
    const list = screen.getByRole("list", { name: "Imported earlier conversation" });
    expect(list).toHaveTextContent("Check /Users/••••/notes");
    expect(list).toHaveTextContent("Used Grep, ••••");
    expect(container.innerHTML).not.toMatch(/internal|private-login|private-value|ghp_/);
    expect(list).toHaveTextContent("•••• … (cut short)");
    rerender(view(false));
    expect(screen.getByTitle(id)).toHaveTextContent(id);
    expect(list).toHaveTextContent("Found token=private-value");
    expect(list).toHaveTextContent("Credentials: ghp_abcdef");
    expect(list).toHaveTextContent("Used Grep, tool.internal");
  });

  it("withholds tool names that may have been clipped at the UTF-8 byte limit", async () => {
    const user = userEvent.setup();
    // A four-byte character that did not fit can leave three unused bytes.
    const atLimit = "å".repeat(122) + "/ghp_abcdef";
    const nearLimit = "å".repeat(120) + "//ghp_abcdef";
    const shorter = "x".repeat(251);
    const { value } = client({
      threadId,
      sessions: [],
      adopted: {
        nativeSessionId: sessionId,
        history: {
          status: "imported",
          messages: [{ role: "agent", text: "", tools: [shorter, atLimit, nearLimit] }],
        },
      },
    });
    const view = (enabled: boolean) => (
      <TranscriptDisplayMaskContext value={{ enabled }}>
        <CodeNativeSession threadId={threadId} threadHasTurns client={value} />
      </TranscriptDisplayMaskContext>
    );
    const { container, rerender } = render(view(true));
    await user.click(await screen.findByRole("button", { name: "Show" }));
    const list = screen.getByRole("list", { name: "Imported earlier conversation" });
    expect(list).toHaveTextContent(`Used ${shorter}, ••••, ••••`);
    expect(container.innerHTML).not.toContain("ghp_");
    rerender(view(false));
    expect(list).toHaveTextContent(`Used ${shorter}, ${atLimit}, ${nearLimit}`);
  });

  it("starts an empty thread from a session begun outside Octant and then shows its id", async () => {
    const user = userEvent.setup();
    const { value, adoptNativeSession } = client({
      threadId,
      sessions: [
        {
          nativeSessionId: sessionId,
          title: "Fix the flaky login test",
          gitBranch: "fix/login",
          lastModified: Date.UTC(2026, 10, 14, 12),
        },
      ],
    });
    render(<CodeNativeSession threadId={threadId} threadHasTurns={false} client={value} />);

    await user.click(await screen.findByRole("button", { name: "Continue one" }));
    await user.click(screen.getByRole("radio", { name: /Fix the flaky login test/ }));
    await user.click(screen.getByRole("button", { name: "Continue in this thread" }));

    expect(adoptNativeSession).toHaveBeenCalledWith(threadId, sessionId);
    expect(await screen.findByText(String(sessionId))).toBeTruthy();
    expect(screen.getByLabelText("Thread details")).toBeTruthy();
  });

  it("shows the adopted session's earlier conversation marked as imported, and says when earlier messages were left out", async () => {
    const user = userEvent.setup();
    const { value } = client({
      threadId,
      sessions: [],
      adopted: {
        nativeSessionId: sessionId,
        history: {
          status: "imported",
          omittedMessages: 3,
          messages: [
            { role: "person", text: "Why is login flaky?" },
            { role: "agent", text: "A race in the session cookie.", tools: ["Grep"] },
          ],
        },
      },
    });
    render(<CodeNativeSession threadId={threadId} threadHasTurns client={value} />);

    await user.click(await screen.findByRole("button", { name: "Show" }));

    expect(screen.getByText(/Imported from the provider's session · 2 messages/)).toBeVisible();
    const list = screen.getByRole("list", { name: "Imported earlier conversation" });
    expect(list).toHaveTextContent("3 earlier messages were not imported.");
    expect(list).toHaveTextContent("Why is login flaky?");
    expect(list).toHaveTextContent("Used Grep");
  });

  it("says why nothing was imported from a session whose provider keeps no readable history", async () => {
    const { value } = client({
      threadId,
      sessions: [],
      adopted: { nativeSessionId: sessionId, history: { status: "none", reason: "unsupported" } },
    });
    render(<CodeNativeSession threadId={threadId} threadHasTurns client={value} />);

    expect(
      await screen.findByText(
        "This provider does not let Octant read the session's earlier messages.",
      ),
    ).toBeVisible();
  });

  it("offers nothing once the thread has messages of its own", async () => {
    const { value } = client({
      threadId,
      sessions: [{ nativeSessionId: sessionId, lastModified: 0 }],
    });
    const listed = vi.spyOn(value, "nativeSessions");
    const { container } = render(
      <CodeNativeSession threadId={threadId} threadHasTurns client={value} />,
    );
    await waitFor(() => expect(listed).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  describe("bulk import", () => {
    const outside = (index: number) => ({
      nativeSessionId: decodeCodeNativeSessionId(`outside-${String(index).padStart(3, "0")}`),
      title: `Session ${String(index)}`,
      lastModified: 10_000 - index,
    });

    /** A host holding `count` sessions, offered 50 a page, newest first. */
    function host(count: number, answer: (id: string) => "imported" | "skipped" | string) {
      const all = Array.from({ length: count }, (_, index) => outside(index));
      const held = new Set<string>();
      const nativeSessions = vi.fn<NonNullable<CodeSessionClient["nativeSessions"]>>(
        async (_thread, before) => {
          const offered = all.filter(
            (session) =>
              !held.has(session.nativeSessionId) &&
              (before === undefined || session.lastModified < before.lastModified),
          );
          return { threadId, sessions: offered.slice(0, 50), more: offered.length > 50 };
        },
      );
      const importNativeSession = vi.fn<NonNullable<CodeSessionClient["importNativeSession"]>>(
        async (_thread, nativeSessionId) => {
          const outcome = answer(nativeSessionId);
          if (outcome === "imported") {
            held.add(nativeSessionId);
            return { kind: "code-native-session-imported", threadId, nativeSessionId };
          }
          if (outcome === "skipped")
            return { kind: "code-native-session-skipped", nativeSessionId };
          return { kind: "code-native-session-refused", message: outcome };
        },
      );
      const value: CodeSessionClient = {
        liveTasks: async () => ({ threadId, tasks: [], turnRunning: false }),
        stopLiveTasks: async () => ({ kind: "code-live-tasks-stopped", stopped: false }),
        nativeSessions,
        adoptNativeSession: vi.fn(),
        importNativeSession,
      };
      return { value, importNativeSession, nativeSessions };
    }

    it.each([
      {
        kind: "complete",
        title: "Audit ops@builder",
        worktreeBranch: "fix/branch.internal",
        shownTitle: "Audit ••••",
        shownBranch: "fix/••••",
      },
      {
        kind: "possibly clipped",
        title: clippedTitle,
        worktreeBranch: clippedBranch,
        shownTitle: "••••",
        shownBranch: "••••",
      },
    ])(
      "masks $kind worktree labels in choices, progress and refusals without changing import requests",
      async ({ title, worktreeBranch, shownTitle, shownBranch }) => {
        const user = userEvent.setup();
        const { value, importNativeSession, nativeSessions } = host(1, () => "imported");
        const session = { ...outside(0), title, worktreeBranch };
        const hidden = /ops@builder|branch\.internal|private-login|ghp_/;
        nativeSessions.mockResolvedValue({ threadId, sessions: [session] });
        const pending = Promise.withResolvers<Awaited<ReturnType<typeof importNativeSession>>>();
        importNativeSession.mockReturnValue(pending.promise);
        const view = (enabled: boolean) => (
          <TranscriptDisplayMaskContext value={{ enabled }}>
            <CodeNativeSession
              threadId={threadId}
              threadHasTurns={false}
              client={value}
              onProjectFolder
            />
          </TranscriptDisplayMaskContext>
        );
        const { container, rerender } = render(view(true));
        await user.click(await screen.findByRole("button", { name: "Choose sessions…" }));
        expect(
          screen.getByRole("checkbox", { name: `${shownTitle} ${shownBranch}` }),
        ).toBeChecked();
        expect(screen.getByTitle(shownBranch)).toBeVisible();
        expect(container.innerHTML).not.toMatch(hidden);
        await user.click(screen.getByRole("button", { name: "Import 1 as a thread" }));
        expect(importNativeSession).toHaveBeenCalledWith(
          threadId,
          session.nativeSessionId,
          undefined,
        );
        expect(screen.getByRole("status")).toHaveTextContent(
          `Importing session 1 (${shownBranch})`,
        );
        expect(container.innerHTML).not.toMatch(hidden);
        rerender(view(false));
        expect(screen.getByRole("status")).toHaveTextContent(
          `Importing session 1 (${worktreeBranch})`,
        );
        pending.resolve({
          kind: "code-native-session-refused",
          message: "Cannot read /home/private-login/notes",
        });
        const refusals = await screen.findByRole("list", { name: "Sessions not imported" });
        expect(refusals).toHaveTextContent(
          `${title} (${worktreeBranch}): Cannot read /home/private-login/notes`,
        );
        rerender(view(true));
        expect(refusals).toHaveTextContent(
          `${shownTitle} (${shownBranch}): Cannot read /home/••••/notes`,
        );
        expect(container.innerHTML).not.toMatch(hidden);
      },
    );

    it("imports every session of the Project with Import all, across pages, and reports the skipped and refused ones", async () => {
      const user = userEvent.setup();
      const { value, importNativeSession } = host(120, (id) =>
        id === "outside-007"
          ? "skipped"
          : id === "outside-101"
            ? "This session's folder is unavailable."
            : "imported",
      );
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );
      expect(
        await screen.findByText("50+ sessions in this folder were started outside Octant"),
      ).toBeTruthy();

      await user.click(await screen.findByRole("button", { name: "Import all" }));

      expect(await screen.findByText("118 imported, 1 skipped, 1 refused")).toBeTruthy();
      expect(importNativeSession).toHaveBeenCalledTimes(120);
      // One request at a time, newest first.
      expect(importNativeSession.mock.calls.map(([, id]) => id)).toEqual(
        Array.from({ length: 120 }, (_, index) => outside(index).nativeSessionId),
      );
      // Each names the session listed just before it, so the host reads one page.
      expect(importNativeSession.mock.calls[0]?.[2]).toBeUndefined();
      expect(importNativeSession.mock.calls[60]?.[2]).toEqual({
        lastModified: outside(59).lastModified,
        nativeSessionId: outside(59).nativeSessionId,
      });
      expect(screen.getByRole("list", { name: "Sessions not imported" }).textContent).toContain(
        "Session 101: This session's folder is unavailable.",
      );
    });

    it("ticks every session by default when choosing sessions", async () => {
      const user = userEvent.setup();
      const { value, importNativeSession } = host(60, () => "imported");
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Choose sessions…" }));
      const boxes = screen.getAllByRole("checkbox");
      expect(boxes).toHaveLength(50);
      expect(boxes.every((box) => (box as HTMLInputElement).checked)).toBe(true);

      await user.click(screen.getByRole("button", { name: "Load more" }));
      await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(60));
      expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
      await user.click(screen.getByRole("checkbox", { name: "Session 3" }));
      await user.click(screen.getByRole("button", { name: "Import 59 as threads" }));

      expect(await screen.findByText("59 imported, 0 skipped, 0 refused")).toBeTruthy();
      expect(importNativeSession.mock.calls.map(([, id]) => id)).not.toContain("outside-003");
    });

    it("offers no bulk import on a thread in a worktree or working folder", async () => {
      const { value } = host(5, () => "imported");
      render(<CodeNativeSession threadId={threadId} threadHasTurns={false} client={value} />);
      expect(await screen.findByRole("button", { name: "Continue one" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Import all" })).toBeNull();
    });

    it("ends Import all and says why when the host cannot list the next page", async () => {
      const user = userEvent.setup();
      const { value, importNativeSession, nativeSessions } = host(60, () => "imported");
      nativeSessions.mockImplementation(async (_thread, before) =>
        before === undefined
          ? {
              threadId,
              sessions: Array.from({ length: 50 }, (_, index) => outside(index)),
              more: true,
            }
          : { threadId, sessions: [], unavailable: "Codex's sessions could not be read." },
      );
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Import all" }));
      expect(await screen.findByText("50 imported, 0 skipped, 1 refused")).toBeTruthy();
      expect(importNativeSession).toHaveBeenCalledTimes(50);
      expect(screen.getByRole("list", { name: "Sessions not imported" }).textContent).toContain(
        "More sessions: Codex's sessions could not be read.",
      );
    });

    it("says why Load more found nothing when the host cannot list the next page", async () => {
      const user = userEvent.setup();
      const { value, nativeSessions } = host(60, () => "imported");
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Choose sessions…" }));
      nativeSessions.mockResolvedValueOnce({
        threadId,
        sessions: [],
        unavailable: "Codex's sessions could not be read.",
      });
      await user.click(screen.getByRole("button", { name: "Load more" }));
      expect(
        await screen.findByText(
          "This computer could not list more sessions: Codex's sessions could not be read.",
        ),
      ).toBeTruthy();
      expect(screen.getAllByRole("checkbox")).toHaveLength(50);
    });

    it("offers no bulk import where the client cannot import, as in Work", async () => {
      const { value } = host(5, () => "imported");
      const { importNativeSession: _left, ...work } = value;
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={work}
          onProjectFolder
        />,
      );
      expect(await screen.findByRole("button", { name: "Continue one" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Import all" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Choose sessions…" })).toBeNull();
    });

    it("shows the linked worktree branch on sessions discovered outside the Project's main folder", async () => {
      const user = userEvent.setup();
      const mainSession = decodeCodeNativeSessionId("main-session-1");
      const linkedSession = decodeCodeNativeSessionId("linked-session-1");
      const sessions = [
        {
          nativeSessionId: linkedSession,
          title: "Worktree fix",
          worktreeBranch: "feat/linked-fix",
          lastModified: 20_000,
        },
        {
          nativeSessionId: mainSession,
          title: "Main repo task",
          lastModified: 10_000,
        },
      ];
      const importNativeSession = vi.fn<NonNullable<CodeSessionClient["importNativeSession"]>>(
        async (_thread, nativeSessionId) =>
          nativeSessionId === linkedSession
            ? { kind: "code-native-session-refused", message: "The linked worktree was removed." }
            : { kind: "code-native-session-imported", threadId, nativeSessionId },
      );
      const value: CodeSessionClient = {
        liveTasks: async () => ({ threadId, tasks: [], turnRunning: false }),
        stopLiveTasks: async () => ({ kind: "code-live-tasks-stopped", stopped: false }),
        nativeSessions: async () => ({ threadId, sessions, more: false }),
        adoptNativeSession: vi.fn(),
        importNativeSession,
      };
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );

      expect(
        await screen.findByText(
          "2 sessions in this folder and its linked worktrees were started outside Octant",
        ),
      ).toBeTruthy();

      // Choose sessions… shows worktreeBranch on linked-worktree rows and omits it on main rows.
      await user.click(screen.getByRole("button", { name: "Choose sessions…" }));
      expect(screen.getByText("feat/linked-fix")).toBeVisible();
      expect(screen.getByRole("checkbox", { name: "Main repo task" })).toBeTruthy();
      expect(screen.getByRole("checkbox", { name: "Worktree fix feat/linked-fix" })).toBeTruthy();

      // Continue one only offers sessions from this thread's own folder.
      await user.click(screen.getByRole("button", { name: "Continue one" }));
      expect(screen.getByRole("radio", { name: /Main repo task/ })).toBeTruthy();
      expect(screen.queryByRole("radio", { name: /Worktree fix/ })).toBeNull();

      // Import all displays worktreeBranch in refusal rows for linked-worktree sessions.
      await user.click(screen.getByRole("button", { name: "Import all" }));
      expect(await screen.findByText("1 imported, 0 skipped, 1 refused")).toBeTruthy();
      expect(screen.getByRole("list", { name: "Sessions not imported" }).textContent).toContain(
        "Worktree fix (feat/linked-fix): The linked worktree was removed.",
      );
    });

    it("offers import actions even when only a single linked-worktree session is discovered", async () => {
      const linkedSession = decodeCodeNativeSessionId("linked-only-1");
      const value: CodeSessionClient = {
        liveTasks: async () => ({ threadId, tasks: [], turnRunning: false }),
        stopLiveTasks: async () => ({ kind: "code-live-tasks-stopped", stopped: false }),
        nativeSessions: async () => ({
          threadId,
          sessions: [
            {
              nativeSessionId: linkedSession,
              title: "Solo worktree session",
              worktreeBranch: "feat/solo",
              lastModified: 30_000,
            },
          ],
          more: false,
        }),
        adoptNativeSession: vi.fn(),
        importNativeSession: vi.fn(),
      };
      render(
        <CodeNativeSession
          threadId={threadId}
          threadHasTurns={false}
          client={value}
          onProjectFolder
        />,
      );

      expect(await screen.findByRole("button", { name: "Import all" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Choose sessions…" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Continue one" })).toBeNull();
    });
  });
});
