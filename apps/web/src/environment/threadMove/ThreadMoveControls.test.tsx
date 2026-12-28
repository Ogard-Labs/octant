import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { decodeProjectId } from "@octant/contracts/projects";
import {
  AddRepositoryToComputerContext,
  type OpenRepositoryBootstrap,
} from "../../projects/addRepositoryToComputerContext";
import { PersonalMoveHistory } from "./PersonalMoveHistory";
import { usePersonalMove } from "./usePersonalMove";
import type { MovedThreadReference } from "@octant/contracts";
import type { PersonalMoveCommand } from "@octant/contracts/thread-move-requests";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { offersThreadMove, ThreadMoveControls } from "./ThreadMoveControls";

const remote = vi.hoisted(() => ({
  hosts: [{ hostId: "88888888-8888-4888-8888-888888888888", kind: "remote", state: "ready" }],
  ready: false,
  origin: "https://devbox.example:8443",
  send: vi.fn(),
}));
vi.mock("../../host/useHostFederationLifecycle", () => ({
  useHostFederationStack: () => ({
    lifecycle: { list: () => (remote.ready ? remote.hosts : undefined), subscribe: () => () => {} },
    transports: {
      remoteTransportFor: (hostId: string) =>
        remote.ready ? { hostId, authenticatedFetch: remote.send } : undefined,
      get: (hostId: string) => ({ hostId, kind: "remote", origin: remote.origin }),
    },
  }),
}));

const THREAD: MovedThreadReference = {
  mode: "code",
  threadId: "77777777-7777-4777-8777-777777777777",
};

describe("Move and share in Environment", () => {
  it.each([true, false])(
    "shows a checkpoint notice and holds only the unchanged copy (unchanged %s)",
    async (unchanged) => {
      const reply = unchanged
        ? {
            status: "complete",
            name: "Desktop",
            continuedOn: "Desktop",
            destination: remote.hosts[0]?.hostId,
            destinationThreadId: THREAD.threadId,
          }
        : { status: "available", computers: [], alsoContinuesOn: "Desktop" };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json(reply)),
      );
      function Notice() {
        const transfer = usePersonalMove(
          THREAD.threadId,
          "http://127.0.0.1:1234",
          "local-capability",
        );
        return (
          <button disabled={!!transfer?.notice}>{transfer?.notice ?? transfer?.forkNotice}</button>
        );
      }
      try {
        render(<Notice />);
        const notice = await screen.findByRole("button", {
          name: unchanged
            ? "Continued on Desktop. This copy is read-only."
            : "Also continues on Desktop.",
        });
        if (unchanged) expect(notice).toBeDisabled();
        else expect(notice).toBeEnabled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("offers read-only Share with visitor for a thread on this computer", async () => {
    const hubRequest = vi.fn(async () => ({
      status: 200,
      body: { visitors: { spoke: { links: [], published: true } } },
    }));
    render(
      <ThreadMoveControls
        hostName="Mac Studio"
        hubRequest={hubRequest}
        isThisComputer
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    // The computer's own row names it; the controls do not say it again.
    expect(screen.queryByText("Mac Studio")).toBeNull();
    const shareButton = screen.getByRole("button", { name: "Share with visitor…" });
    await userEvent.click(shareButton);
    expect(await screen.findByRole("heading", { name: "Share with visitor" })).toBeTruthy();
  });

  it("offers neither moving nor sharing for a thread on another computer", () => {
    const hubRequest = vi.fn(async () => ({ status: 200, body: {} }));
    const place = { hostName: "Office iMac", hubRequest, isThisComputer: false };
    render(<ThreadMoveControls {...place} thread={THREAD} threadTitle="Fix the login page" />);

    expect(offersThreadMove(place, "code")).toBe(false);
    expect(
      within(screen.getByRole("group", { name: "Move and share" })).queryByRole("button"),
    ).toBeNull();
  });

  it("has nothing to offer until a paired computer can take the thread", () => {
    const place = (computers: ReadonlyArray<{ memberId: string; name: string }>) => ({
      hostName: "Laptop",
      isThisComputer: true,
      transfer: {
        busy: false,
        uncertain: false,
        notice: undefined,
        readAttachment: vi.fn(),
        run: vi.fn(),
        result: { status: "available" as const, computers },
      },
    });
    expect(offersThreadMove(place([]), "code")).toBe(false);
    expect(offersThreadMove(place([{ memberId: THREAD.threadId, name: "Devbox" }]), "code")).toBe(
      true,
    );
  });
});

it.each(["menu", "prompt"])("reviews Git handover from the %s", async (entry) => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const review = "e".repeat(64);
  const branch = "octant/handover/abc123";
  const note = "Finish the release notes";
  const calls: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body));
      calls.push(cmd);
      if (cmd.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
        });
      if (cmd.kind === "preview")
        return Response.json({ status: "refused", message: "The destination checkout is busy." });
      if (cmd.kind === "preview-handover")
        return Response.json({
          status: "handover-review",
          threadId: THREAD.threadId,
          destination,
          note,
          review,
          origin: "https://example.invalid/owner/project.git",
          branch,
          head: "a".repeat(40),
          paths: ["notes.md"],
          untracked: [],
          excluded: 1,
        });
      return Response.json({
        status: "handover-saved",
        branch,
        commit: "b".repeat(40),
        pushed: false,
        notified: false,
      });
    }),
  );
  function Computer() {
    const transfer = usePersonalMove(THREAD.threadId, "http://127.0.0.1:1234", "local-capability");
    return (
      <>
        <ThreadMoveControls
          hostName="Laptop"
          isThisComputer
          thread={THREAD}
          threadTitle="Notes"
          transfer={transfer}
        />
        <PersonalMoveHistory transfer={transfer} />
        <button
          type="button"
          onClick={() =>
            void transfer?.run({
              kind: "prompt",
              prompt: { target: { name: "devbox" }, continuing: true },
            })
          }
        >
          Ask to move
        </button>
      </>
    );
  }
  try {
    const user = userEvent.setup();
    render(<Computer />);
    const menu = await screen.findByRole("button", { name: "Move to Devbox…" });
    await user.click(entry === "menu" ? menu : screen.getByRole("button", { name: "Ask to move" }));
    await user.click(await screen.findByRole("button", { name: "Hand over with Git…" }));
    expect(screen.getByText("Git handover for Devbox")).toBeVisible();
    expect(calls.at(-1)).toMatchObject({ kind: "preview", destination });
    await user.type(await screen.findByRole("textbox", { name: "Handover note" }), note);
    await user.click(screen.getByRole("button", { name: "Review handover" }));
    expect(await screen.findByText(branch)).toBeVisible();
    expect(screen.getByText("notes.md")).toBeVisible();
    expect(screen.queryByText("Note for the agent")).toBeNull();
    expect(calls.at(-1)).toMatchObject({ kind: "preview-handover", note, destination });
    await user.click(screen.getByRole("button", { name: "Commit and push" }));
    expect(await screen.findByText(/push was not confirmed/i)).toBeVisible();
    expect(calls.at(-1)).toMatchObject({ kind: "publish-handover", review, note, destination });
    const first = calls.at(-1);
    await user.click(screen.getByRole("button", { name: "Retry push" }));
    expect(calls.slice(-2)).toEqual([first, first]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("offers only a fresh preview when the person picks one of two same-name Projects", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const projectChoice = {
    projectId: "11111111-1111-4111-8111-111111111111",
    bindingRevisionId: THREAD.threadId,
  };
  const review = "c".repeat(64);
  const calls: unknown[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const command = JSON.parse(String(init?.body));
    calls.push(command);
    if (command.kind === "inspect")
      return Response.json({
        status: "available",
        computers: [{ memberId: destination, name: "Devbox" }],
      });
    if (command.kind === "preview" && !command.projectChoice)
      return Response.json({
        status: "projects",
        destination,
        name: "Devbox",
        projects: [
          { name: "Design", projectId: THREAD.threadId, bindingRevisionId: destination },
          { name: "Design", ...projectChoice },
        ],
      });
    if (command.kind === "preview")
      return Response.json({
        status: "preview",
        destination,
        name: "Devbox",
        projectChoice,
        review,
        phoneRequired: true,
        ...(command.askPhone ? { phoneRequestId: destination } : {}),
        provider: destination,
        providerName: "My provider",
        model: "Example",
        turns: 1,
        bytes: 42,
        work: {
          source: { nameDigest: "a".repeat(64), bindingDigest: "b".repeat(64), plan: false },
          project: { ...projectChoice, name: "Design", version: 1, providerVersion: 1 },
        },
      });
    return Response.json({ status: "pending", destination, name: "Devbox", canCancel: false });
  });
  vi.stubGlobal("fetch", fetch);
  function Computer() {
    const transfer = usePersonalMove(THREAD.threadId, "http://127.0.0.1:1234", "local-capability");
    return (
      <ThreadMoveControls
        hostName="Laptop"
        isThisComputer
        thread={{ ...THREAD, mode: "work" }}
        threadTitle="Design"
        transfer={transfer}
      />
    );
  }
  try {
    const user = userEvent.setup();
    render(<Computer />);
    await user.click(await screen.findByRole("button", { name: "Move to Devbox…" }));
    const selection = await screen.findByRole("combobox", { name: "Project on Devbox" });
    expect(screen.queryByRole("button", { name: "Move conversation" })).toBeNull();
    await user.click(selection);
    await user.click(await screen.findByRole("option", { name: /Design.*11111111/ }));
    expect(await screen.findByText(/My provider/)).toBeVisible();
    expect(calls.at(-1)).toEqual({
      kind: "preview",
      threadId: THREAD.threadId,
      destination,
      projectChoice,
    });
    await user.click(screen.getByRole("button", { name: "Ask phone" }));
    expect(calls.at(-1)).toMatchObject({ kind: "preview", projectChoice, askPhone: review });
    expect(
      await screen.findByText(/Open Threads on the selected phone, or Overview on an iPad/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Move conversation" }));
    expect(calls.at(-1)).toEqual({
      kind: "confirm",
      threadId: THREAD.threadId,
      destination,
      projectChoice,
      phoneRequestId: destination,
      review,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("creates a No Project folder only on request and reviews the returned binding before moving", async () => {
  const destination = remote.hosts[0]?.hostId;
  const bindingRevisionId = "30000000-0000-4000-8000-000000000001";
  const time = "2026-08-05T20:00:00.000Z";
  const binding = { canonicalRoot: "/tmp/scratch" };
  let projectId = "";
  remote.ready = true;
  remote.send.mockReset().mockImplementation(async ({ body, path }) => {
    const command = JSON.parse(body);
    expect(path).toBe("/api/projects/commands");
    expect(command).toMatchObject({
      kind: "create-scratch-project",
      hostId: "local",
      expectedVersion: 0,
    });
    projectId = command.projectId;
    return Response.json({
      kind: "scratch-project-created",
      project: {
        id: projectId,
        name: command.title,
        version: 1,
        origin: "scratch",
        lifecycle: "active",
        type: "work",
        pinned: false,
        rank: "0/1",
        createdAt: time,
        updatedAt: time,
        binding,
        bindingHistory: [
          {
            revisionId: bindingRevisionId,
            revision: 1,
            currentBinding: binding,
            actor: { kind: "local-user", actorId: destination },
            changedAt: time,
          },
        ],
      },
    });
  });
  const run = vi.fn();
  try {
    render(
      <ThreadMoveControls
        hostName="Laptop"
        isThisComputer
        thread={{ ...THREAD, mode: "work" }}
        threadTitle="Private title"
        transfer={{
          busy: false,
          uncertain: false,
          notice: undefined,
          readAttachment: vi.fn(),
          run,
          result: { status: "scratch", destination: destination ?? "", name: "Devbox" },
        }}
      />,
    );
    expect(remote.send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Create folder on Devbox" }));
    await vi.waitFor(() =>
      expect(run).toHaveBeenCalledWith({
        kind: "preview",
        destination,
        projectChoice: { projectId, bindingRevisionId },
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(remote.send.mock.calls[0]?.[0]?.body).not.toContain("Private title");
  } finally {
    remote.ready = false;
    remote.send.mockReset();
  }
});

it("shows the note for the agent even without earlier messages", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ status: "available", computers: [], note: "Review the agenda" }),
    ),
  );
  function History() {
    const transfer = usePersonalMove(THREAD.threadId, "http://127.0.0.1:1234", "local-capability");
    return <PersonalMoveHistory transfer={transfer} />;
  }
  try {
    render(<History />);
    await userEvent.click(await screen.findByText(/Earlier conversation/));
    expect(screen.getByText("Note for the agent")).toBeVisible();
    expect(screen.getByText("Review the agenda")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows the note for the agent and reads a moved file only after opening its message attachment", async () => {
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    if (request.kind === "inspect")
      return Response.json({
        status: "available",
        computers: [],
        note: "Review the agenda",
        history: [
          {
            role: "user",
            text: "Check dates",
            attachments: [{ name: "agenda.txt", index: 0, mediaType: "text/plain", bytes: 6 }],
          },
        ],
      });
    expect(request).toEqual({ kind: "read-attachment", threadId: THREAD.threadId, index: 0 });
    return Response.json({
      status: "attachment",
      file: { name: "agenda.txt", mediaType: "text/plain", text: "Agenda" },
    });
  });
  vi.stubGlobal("fetch", fetch);
  function History() {
    const transfer = usePersonalMove(THREAD.threadId, "http://127.0.0.1:1234", "local-capability");
    return <PersonalMoveHistory transfer={transfer} />;
  }
  try {
    render(<History />);
    await userEvent.click(await screen.findByText(/Earlier conversation/));
    expect(screen.getByText("Note for the agent")).toBeVisible();
    expect(screen.getByText("Review the agenda")).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: /agenda.txt/i }));
    expect(await screen.findByText("Agenda", {}, { timeout: 10_000 })).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each(["chat", "code", "work"] as const)(
  "reviews the %s destination before moving and offers only retry after release",
  async (mode) => {
    const destination = "88888888-8888-4888-8888-888888888888";
    const threadId = THREAD.threadId;
    const review = "b".repeat(64);
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("local-capability");
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
          ...(mode === "code" ? { previousComputer: destination } : {}),
        });
      if (request.kind === "preview")
        return Response.json({
          status: "preview",
          destination,
          name: "Devbox",
          provider: destination,
          providerName: "My provider",
          model: "example-model",
          turns: 4,
          bytes: 1280,
          ...(mode === "chat"
            ? {}
            : {
                canSummarize: true,
                summaryProvider: "Source profile",
                summaryModel: "source-model",
              }),
          ...(mode === "chat"
            ? {
                attachmentReview: [
                  { turn: 1, name: "draft.txt", bytes: 140 },
                  { turn: 2, name: "photo.png", bytes: 68, image: true },
                  { turn: 3, name: "draft.txt", bytes: 380 },
                ],
                researchReview: { citations: 2, notes: 1 },
                canvasReview: [{ title: "Release plan", versions: 2 }],
              }
            : {}),
          ...(mode === "work"
            ? {
                work: {
                  source: {
                    nameDigest: "a".repeat(64),
                    bindingDigest: "b".repeat(64),
                    plan: false,
                  },
                  project: {
                    name: "Design",
                    projectId: threadId,
                    bindingRevisionId: destination,
                    version: 1,
                    providerVersion: 1,
                  },
                },
              }
            : {}),
          ...(mode === "code"
            ? {
                estimatedDestinationBytes: 227 * 1024 * 1024,
                sourceSchedules: { routines: 2, followUps: 1, inThread: 1, watching: 1 },
                sourceProjectTerminal: true,
                workingChanges: [
                  { path: "src/title.ts", staged: true, unstaged: true, deleted: false },
                  { path: "old names.txt", staged: true, unstaged: false, deleted: true },
                  { path: "notes/retired.md", staged: true, unstaged: true, deleted: true },
                ],
                code: {
                  checkout: {
                    repository: "a".repeat(64),
                    head: "d".repeat(40),
                    branch: "feature/demo",
                    plan: false,
                  },
                  project: { name: "Site", projectId: threadId, bindingRevisionId: destination },
                },
              }
            : {}),
          review,
        });
      if (request.kind === "confirm") {
        expect(request).toEqual({
          kind: "confirm",
          threadId,
          destination,
          review,
          ...(mode === "work" ? { summarize: true } : {}),
        });
        return Response.json({ status: "pending", destination, name: "Devbox", canCancel: false });
      }
      return Response.json({
        status: "complete",
        destination,
        name: "Devbox",
        destinationThreadId: destination,
      });
    });
    vi.stubGlobal("fetch", fetch);
    function Computer() {
      const transfer = usePersonalMove(threadId, "http://127.0.0.1:1234", "local-capability");
      return (
        <ThreadMoveControls
          hostName="Laptop"
          isThisComputer
          thread={{ ...THREAD, mode }}
          threadTitle="Release notes"
          transfer={transfer}
        />
      );
    }
    try {
      render(<Computer />);
      await userEvent.click(
        await screen.findByRole("button", {
          name: mode === "code" ? "Move back to Devbox…" : "Move to Devbox…",
        }),
      );
      expect(await screen.findByText(/My provider.*example-model/)).toBeVisible();
      const summary = screen.queryByRole("checkbox", { name: "Ask the agent to summarize" });
      if (mode === "chat") expect(summary).toBeNull();
      else {
        expect(summary).not.toBeChecked();
        expect(summary).toHaveAccessibleDescription(
          /no charge. If selected, Source profile · source-model will run one summary turn on this computer. This may incur charges./,
        );
        if (mode === "work" && summary) await userEvent.click(summary);
      }
      if (mode === "chat") {
        expect(screen.getByText(/copies.*attachments.*Devbox.*originals stay here/i)).toBeVisible();
        expect(screen.getByText(/2 citations.*1 research note/)).toBeVisible();
        expect(screen.getByRole("list", { name: "Artifacts to copy" })).toHaveTextContent(
          "Release plan · 2 versions",
        );
        const attachments = screen.getByRole("list", { name: "Attachments to copy" });
        expect(attachments).toHaveTextContent("Turn 1 · draft.txt · 140 B");
        expect(attachments).toHaveTextContent(/Turn 2 · photo.png · 68 B.*metadata/i);
        expect(attachments).toHaveTextContent("Turn 3 · draft.txt · 380 B");
        expect(screen.getByText(/1.*280 bytes total/)).toBeVisible();
      }
      if (mode === "work") expect(screen.getByText(/Design · Strict on · Ask first/)).toBeVisible();
      if (mode === "code") {
        expect(screen.getByText(/Site.*feature\/demo at dddddddd/)).toBeVisible();
        expect(screen.getByText(/1.*280 bytes total/)).toBeVisible();
        expect(screen.getByText(/Estimated space on Devbox.*227\.0 MB/)).toBeVisible();
        expect(screen.getByText(/2 routines.*1 follow-up.*stay here/i)).toBeVisible();
        expect(screen.getByText(/Project terminal.*stays here/i)).toBeVisible();
        expect(screen.getByText(/can’t post to the read-only original/i)).toBeVisible();
        expect(screen.getByText(/watching the original/i)).toBeVisible();
        const files = screen.getByRole("list", { name: "Tracked changes" });
        expect(files).toHaveTextContent("src/title.ts · Staged edit · Unstaged edit");
        expect(files).toHaveTextContent("old names.txt · Staged deletion");
        expect(files).toHaveTextContent("notes/retired.md · Staged edit · Unstaged deletion");
        expect(screen.getByText(/original checkout and ignored files stay here/i)).toBeVisible();
      }
      expect(fetch).toHaveBeenCalledTimes(2);
      await userEvent.click(screen.getByRole("button", { name: "Move conversation" }));
      expect(await screen.findByText(/waiting for Devbox/i)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Cancel move" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText(/moved to Devbox/i)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open there" })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("reviews every commit and its files before moving even when the working tree is clean", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const run = vi.fn();
  render(
    <ThreadMoveControls
      hostName="Laptop"
      isThisComputer
      thread={THREAD}
      threadTitle="Release notes"
      transfer={{
        readAttachment: vi.fn(),
        busy: false,
        uncertain: false,
        notice: undefined,
        run,
        result: {
          status: "preview",
          destination,
          name: "Devbox",
          review: "b".repeat(64),
          provider: destination,
          providerName: "My provider",
          model: "Example",
          turns: 2,
          bytes: 900,
          checkout: {
            checkout: {
              repository: "a".repeat(64),
              head: "d".repeat(40),
              branch: "notes",
              plan: true,
              commits: { base: "e".repeat(40), count: 2 },
            },
            project: { name: "Site", projectId: THREAD.threadId, bindingRevisionId: destination },
          },
          commitReview: [
            { subject: "Write notes", paths: ["draft.md", "notes.md"] },
            { subject: "Remove draft", paths: ["draft.md"] },
          ],
        },
      }}
    />,
  );
  expect(screen.queryByText(/Files stay here/)).toBeNull();
  expect(screen.getByText(/900 bytes total/)).toBeVisible();
  expect(screen.getByText(/author details.*messages.*changes.*Devbox/i)).toHaveTextContent(
    /nothing is pushed or overwritten/i,
  );
  await userEvent.click(screen.getByText(/2 commits.*eeeeeeee.*dddddddd/));
  const commits = await screen.findByRole("list", { name: "Commits to copy" });
  expect(commits).toHaveTextContent(/Write notes.*draft.md.*notes.md.*Remove draft.*draft.md/);
  expect(run).not.toHaveBeenCalled();
});

it("offers setup only on a direct pairing and asks for a fresh preview after adding the Project", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const projectId = "11111111-1111-4111-8111-111111111111";
  const open = vi.fn<OpenRepositoryBootstrap>();
  const run = vi.fn();
  const card = () => (
    <AddRepositoryToComputerContext.Provider value={open}>
      <ThreadMoveControls
        hostName="Laptop"
        isThisComputer
        thread={THREAD}
        threadTitle="Notes"
        transfer={{
          readAttachment: vi.fn(),
          busy: false,
          uncertain: false,
          notice: undefined,
          run,
          result: {
            status: "refused",
            message: "No matching Project.",
            setup: { destination, projectId, name: "Devbox" },
          },
        }}
      />
    </AddRepositoryToComputerContext.Provider>
  );
  const user = userEvent.setup();
  const { rerender } = render(card());
  expect(screen.queryByRole("button", { name: /Add Project/ })).toBeNull();
  try {
    remote.ready = true;
    rerender(card());
    await user.click(screen.getByRole("button", { name: "Add Project to Devbox…" }));
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ projectId, destinationHostId: destination }),
    );
    expect(run).not.toHaveBeenCalled();
    const target = open.mock.calls[0]?.[0];
    if (typeof target !== "object" || !target.onAdded) throw Error("Missing setup");
    target.onAdded(decodeProjectId(projectId));
    expect(run.mock.calls).toEqual([[{ kind: "preview", destination }]]);
  } finally {
    remote.ready = false;
  }
});

it.each(["reviewed", "terminal", "offline", "changed"] as const)(
  "only confirms a new file after reviewing that exact selection (%s)",
  async (outcome) => {
    const destination = "88888888-8888-4888-8888-888888888888";
    const projectChoice = { projectId: THREAD.threadId, bindingRevisionId: destination };
    const file = "drafts/Release notes.md";
    const selected = Promise.withResolvers<Response>();
    const preview = {
      status: "preview",
      destination,
      name: "Devbox",
      projectChoice,
      review: "a".repeat(64),
      provider: destination,
      providerName: "My provider",
      model: "Local",
      turns: 2,
      bytes: 240,
      code: {
        checkout: { repository: "c".repeat(64), head: "d".repeat(40), branch: "notes", plan: true },
        project: { ...projectChoice, name: "Site" },
      },
      untracked: [file, "other.md"],
      selectedUntracked: [],
      excludedUntracked: 1,
    };
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      requests.push(request);
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
        });
      if (request.kind === "preview")
        return request.selectedUntracked ? selected.promise : Response.json(preview);
      return Response.json({
        status: "pending",
        destination,
        name: "Devbox",
        canCancel: true,
        ...(outcome === "terminal" ? { projectTerminalChanged: true } : { schedulesChanged: true }),
      });
    });
    function Computer() {
      const transfer = usePersonalMove(
        THREAD.threadId,
        "http://127.0.0.1:1234",
        "local-capability",
      );
      return (
        <ThreadMoveControls
          hostName="Laptop"
          isThisComputer
          thread={THREAD}
          threadTitle="Notes"
          transfer={transfer}
        />
      );
    }
    try {
      const user = userEvent.setup();
      render(<Computer />);
      await user.click(await screen.findByRole("button", { name: "Move to Devbox…" }));
      const choice = await screen.findByRole("checkbox", { name: file });
      expect(choice).not.toBeChecked();
      expect(screen.getByText(/1 other new file stays here/)).toBeVisible();
      const move = screen.getByRole("button", { name: "Move conversation" });
      await user.click(choice);
      expect(move).toBeDisabled();
      const selection = {
        threadId: THREAD.threadId,
        destination,
        projectChoice,
        selectedUntracked: [file],
      };
      expect(requests.at(-1)).toEqual({ kind: "preview", ...selection });
      const review = "b".repeat(64);
      selected.resolve(
        outcome === "offline"
          ? new Response(null, { status: 503 })
          : Response.json({
              ...preview,
              selectedUntracked: outcome === "changed" ? ["other.md"] : [file],
              review,
              bytes: 460,
            }),
      );
      if (outcome !== "reviewed" && outcome !== "terminal") {
        expect(await screen.findByText(/review the move again/i)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Move conversation" })).toBeNull();
        expect(requests).toHaveLength(3);
        return;
      }
      expect(await screen.findByText(/460 bytes total/)).toBeVisible();
      expect(screen.getByRole("checkbox", { name: file })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "other.md" })).not.toBeChecked();
      expect(screen.queryByText(/Files stay here\. The next message/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "Move conversation" }));
      expect(requests.at(-1)).toEqual({ kind: "confirm", ...selection, review });
      expect(
        await screen.findByText(
          outcome === "terminal" ? /terminal activity changed/i : /schedules changed/i,
        ),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Cancel move" })).toBeEnabled();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("rechecks the computer before opening its authenticated Chat link and passes no credentials", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const open = vi.fn();
  vi.stubGlobal("open", open);
  remote.ready = true;
  try {
    render(
      <ThreadMoveControls
        hostName="Laptop"
        isThisComputer
        thread={{ ...THREAD, mode: "chat" }}
        threadTitle="Release notes"
        transfer={{
          readAttachment: vi.fn(),
          result: {
            status: "complete",
            name: "Devbox",
            destination,
            destinationThreadId: THREAD.threadId,
          },
          busy: false,
          uncertain: false,
          notice: "Moved to Devbox.",
          run: async () => {},
        }}
      />,
    );
    const button = screen.getByRole("button", { name: "Open there" });
    await userEvent.click(button);
    expect(open).toHaveBeenCalledExactlyOnceWith(
      remote.origin + "/?continueMode=chat&continueThread=" + THREAD.threadId,
      "_blank",
      "noopener,noreferrer",
    );
    remote.ready = false;
    await userEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    remote.ready = false;
    vi.unstubAllGlobals();
  }
});

it("keeps the latest requested destination when the first preview answers last", async () => {
  const a = { name: "Laptop", memberId: "88888888-8888-4888-8888-888888888888" };
  const b = { name: "Desktop", memberId: "99999999-9999-4999-8999-999999999999" };
  const first = Promise.withResolvers<Response>();
  const previews: string[] = [];
  vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    if (request.kind === "inspect")
      return Response.json({ status: "available", computers: [a, b] });
    previews.push(request.destination);
    if (request.destination === a.memberId) return first.promise;
    return Response.json({ status: "scratch", destination: b.memberId, name: b.name });
  });
  try {
    const { result } = renderHook(() =>
      usePersonalMove(THREAD.threadId, "http://127.0.0.1:1234", "cap"),
    );
    await waitFor(() => expect(result.current?.result?.status).toBe("available"));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current?.run({
        kind: "prompt",
        prompt: { target: { name: a.name }, continuing: false },
      });
    });
    await waitFor(() => expect(previews).toEqual([a.memberId]));
    await act(async () =>
      result.current?.run({
        kind: "prompt",
        prompt: { target: { name: b.name }, continuing: true },
      }),
    );
    await act(async () => {
      first.resolve(Response.json({ status: "scratch", destination: a.memberId, name: a.name }));
      await pending;
    });
    expect(previews).toEqual([a.memberId, b.memberId]);
    expect(result.current?.result).toMatchObject({ status: "scratch", destination: b.memberId });
    expect(result.current?.continueAt).toBe(b.memberId);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  ["chat", "files"],
  ["chat", "prompt-files"],
  ["chat", "prompt"],
  ["work", "prompt"],
  ["work", "prompt-back"],
  ["chat", "prompt-reopen"],
  ["work", "prompt-offline"],
  ["chat", "sent"],
  ["chat", "missing"],
  ["chat", "refused"],
  ["work", "sent"],
  ["work", "missing"],
  ["work", "refused"],
  ["work", "ambiguous"],
  ["work", "stale"],
] as const)(
  "continues %s only with fresh activation and explicit consent (%s)",
  async (mode, outcome) => {
    const destination = "88888888-8888-4888-8888-888888888888";
    const destinationThreadId = "99999999-9999-4999-8999-999999999999";
    const project = {
      name: "Design",
      projectId: THREAD.threadId,
      bindingRevisionId: destination,
      version: 2,
      providerVersion: 3,
    };
    const next = { submissionId: "77777777-7777-4777-8777-777777777777", expectedVersion: 5 };
    const review = "a".repeat(64);
    const commands: unknown[] = [];
    remote.ready = true;
    remote.send.mockReset().mockResolvedValue(
      Response.json(
        {
          kind: outcome === "ambiguous" ? "ambiguous" : "accepted",
          turn: {
            threadId: destinationThreadId,
            requestId: next.submissionId,
            turnId: next.submissionId,
          },
        },
        { status: outcome === "refused" ? 403 : outcome === "stale" ? 409 : 200 },
      ),
    );
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      commands.push(request);
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
        });
      if (request.kind === "preview")
        return Response.json({
          status: "preview",
          destination,
          name: "Devbox",
          provider: destination,
          providerName: "My provider",
          model: "example-model",
          turns: 3,
          bytes: 80,
          ...(outcome === "files" || outcome === "prompt-files"
            ? { attachmentReview: [{ turn: 1, name: "notes.txt", bytes: 14 }] }
            : {}),
          ...(mode === "work"
            ? {
                scratchDocuments: [{ path: "Notes/intro.txt", bytes: 5 }],
                work: {
                  source: {
                    scratch: true,
                    nameDigest: "a".repeat(64),
                    bindingDigest: "b".repeat(64),
                    plan: false,
                  },
                  project,
                },
              }
            : {}),
          review,
        });
      return Response.json({
        status: "complete",
        destination,
        destinationThreadId,
        name: "Devbox",
        ...(outcome === "missing" ? {} : mode === "work" ? { nextWork: next } : { nextChat: next }),
      });
    });
    function Computer({ hidden = false }: { readonly hidden?: boolean }) {
      const transfer = usePersonalMove(
        THREAD.threadId,
        "http://127.0.0.1:1234",
        "local-capability",
      );
      if (hidden) return null;
      return (
        <>
          <button
            onClick={() =>
              void transfer?.run({
                kind: "prompt",
                prompt: { target: { name: "Devbox" }, continuing: true },
              })
            }
          >
            Ask to continue
          </button>
          <ThreadMoveControls
            hostName="Laptop"
            isThisComputer
            thread={{ ...THREAD, mode }}
            threadTitle="Release notes"
            transfer={transfer}
          />
        </>
      );
    }
    try {
      const user = userEvent.setup();
      const { rerender } = render(<Computer />);
      const menu = await screen.findByRole("button", { name: "Move to Devbox…" });
      const prompted = outcome.startsWith("prompt");
      if (outcome === "prompt-offline") remote.ready = false;
      await user.click(prompted ? screen.getByRole("button", { name: "Ask to continue" }) : menu);
      if (outcome === "files" || outcome === "prompt-files") {
        expect(await screen.findByText(/checks.*model.*files/i)).toBeVisible();
        expect(screen.queryByRole("checkbox", { name: "Continue with one message" })).toBeNull();
        if (prompted) expect(screen.getByText(/Moves with attachments pause/)).toBeVisible();
        expect(
          screen.getByRole("button", { name: prompted ? "Move and pause" : "Move conversation" }),
        ).toBeEnabled();
        expect(remote.send).not.toHaveBeenCalled();
        return;
      }
      const toggle = await screen.findByRole("checkbox", { name: "Continue with one message" });
      if (prompted) {
        expect(toggle).toBeChecked();
        expect(screen.getByRole("textbox", { name: "Next message" })).toHaveValue(
          "Continue from where you left off.",
        );
        expect(commands).toEqual([
          { kind: "inspect", threadId: THREAD.threadId },
          { kind: "inspect", threadId: THREAD.threadId },
          { kind: "preview", destination, threadId: THREAD.threadId },
        ]);
        expect(remote.send).not.toHaveBeenCalled();
        if (outcome === "prompt-reopen") {
          const message = screen.getByRole("textbox", { name: "Next message" });
          await user.clear(message);
          await user.type(message, "Check the tests");
          await user.click(toggle);
          rerender(<Computer hidden />);
          rerender(<Computer />);
          expect(screen.getByRole("button", { name: "Move and pause" })).toBeEnabled();
          await user.click(screen.getByRole("checkbox", { name: "Continue with one message" }));
          expect(screen.getByRole("textbox", { name: "Next message" })).toHaveValue(
            "Check the tests",
          );
          expect(remote.send).not.toHaveBeenCalled();
          return;
        }
        if (outcome === "prompt-back") {
          await user.click(screen.getByRole("button", { name: "Back" }));
          await user.click(await screen.findByRole("button", { name: "Move to Devbox…" }));
          expect(await screen.findByRole("button", { name: "Move and pause" })).toBeEnabled();
          expect(screen.queryByRole("textbox", { name: "Next message" })).toBeNull();
          return;
        }
        if (outcome === "prompt-offline") {
          expect(screen.getByRole("button", { name: "Move and continue" })).toBeDisabled();
          expect(screen.getByText(/Connect directly to Devbox/)).toBeVisible();
          await user.click(toggle);
          expect(screen.getByRole("button", { name: "Move and pause" })).toBeEnabled();
          return;
        }
        await user.clear(screen.getByRole("textbox", { name: "Next message" }));
      } else {
        expect(screen.getByRole("button", { name: "Move and pause" })).toBeEnabled();
        await user.click(toggle);
      }
      if (mode === "work") expect(screen.getByText(/Notes\/intro.txt/)).toBeVisible();
      expect(screen.getByText(/may incur charges/i)).toBeVisible();
      const submit = screen.getByRole("button", { name: "Move and continue" });
      expect(submit).toBeDisabled();
      await user.type(screen.getByRole("textbox", { name: "Next message" }), "Review the draft");
      expect(remote.send).not.toHaveBeenCalled();
      await user.click(submit);
      expect(
        await screen.findByText(
          outcome === "sent" || outcome === "prompt"
            ? /next message was accepted/i
            : /check the conversation/i,
        ),
      ).toBeVisible();
      expect(commands.at(-1)).toEqual({
        kind: "confirm",
        threadId: THREAD.threadId,
        review,
        destination,
        ...(mode === "work" ? { continueWork: true } : { continueChat: true }),
      });
      expect(remote.send).toHaveBeenCalledTimes(outcome === "missing" ? 0 : 1);
      if (outcome !== "missing") {
        const request = remote.send.mock.calls[0]?.[0];
        expect(request.path).toBe(mode === "work" ? "/api/work/turns" : "/api/chat/commands");
        expect(JSON.parse(request.body)).toEqual(
          mode === "work"
            ? {
                kind: WIRE_THREAD_COMMAND.folder.startTurn,
                threadId: destinationThreadId,
                requestId: next.submissionId,
                turnId: next.submissionId,
                prompt: "Review the draft",
                expectedFirstTurn: {
                  threadVersion: next.expectedVersion,
                  projectVersion: project.version,
                  providerVersion: project.providerVersion,
                },
                authority: {
                  hostId: "local",
                  projectId: project.projectId,
                  bindingRevisionId: project.bindingRevisionId,
                  workingDirectory: ".",
                  confinementPosture: "project-root-confined",
                  providerInstanceId: destination,
                  modelId: "example-model",
                },
              }
            : {
                kind: WIRE_THREAD_COMMAND.text.sendTurn,
                threadId: destinationThreadId,
                ...next,
                prompt: "Review the draft",
              },
        );
      }
    } finally {
      remote.ready = false;
      vi.unstubAllGlobals();
    }
  },
);

it.each([
  "sent",
  "prompt",
  "missing",
  "mixed",
  "pending",
  "changed",
  "refused",
  "lost",
  "old",
] as const)(
  "submits one approved Code instruction only for a fresh matching checkout (%s)",
  async (scenario) => {
    const outcome = scenario === "prompt" ? "sent" : scenario;
    const destination = "88888888-8888-4888-8888-888888888888";
    const destinationThreadId = "99999999-9999-4999-8999-999999999999";
    const submissionId = "11111111-1111-4111-8111-111111111111";
    const checkoutId = "22222222-2222-4222-8222-222222222222";
    const next = { submissionId, expectedVersion: 2 };
    const review = "a".repeat(64);
    const commands: PersonalMoveCommand[] = [];
    const evidence = {
      contentId: "33333333-3333-4333-8333-333333333333",
      byteLength: 16,
      digest: "d7cbe9ec3adb889e8e961a5ac3acd69d6dcd91a6730f2b7283f2f33012c0d085",
    };
    remote.ready = true;
    remote.send
      .mockReset()
      .mockImplementationOnce(async () => {
        if (outcome === "changed") remote.ready = false;
        return Response.json(evidence);
      })
      .mockImplementationOnce(async () => {
        if (outcome === "lost") throw new Error("Lost after dispatch.");
        return Response.json(
          { kind: "provider-turn-state", operationId: submissionId, state: "running" },
          { status: outcome === "refused" ? 409 : 200 },
        );
      });
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      commands.push(request);
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
        });
      if (request.kind === "preview")
        return Response.json({
          status: "preview",
          destination,
          name: "Devbox",
          provider: destination,
          providerName: "Personal",
          model: "example-model",
          turns: 2,
          bytes: 420,
          review: request.selectedUntracked ? "d".repeat(64) : review,
          ...(outcome === "sent"
            ? {
                untracked: ["draft.md"],
                selectedUntracked: request.selectedUntracked ?? [],
                projectChoice: request.projectChoice,
              }
            : {}),
          ...(outcome === "old" ? {} : { canContinueCode: true }),
          code: {
            checkout: {
              repository: "a".repeat(64),
              head: "b".repeat(40),
              branch: "feature/notes",
              plan: false,
            },
            project: {
              name: "Notes",
              projectId: THREAD.threadId,
              bindingRevisionId: destination,
              versions: { project: 4, provider: 6 },
            },
          },
        });
      if (request.kind === "confirm" && outcome === "pending")
        return Response.json({ status: "pending", name: "Devbox", destination, canCancel: false });
      return Response.json({
        status: "complete",
        destination,
        destinationThreadId,
        name: "Devbox",
        ...(outcome === "missing" ? {} : { nextCode: { ...next, checkoutId } }),
        ...(outcome === "mixed" ? { nextWork: next } : {}),
      });
    });
    function Computer() {
      const transfer = usePersonalMove(
        THREAD.threadId,
        "http://127.0.0.1:1234",
        "local-capability",
      );
      return (
        <>
          <button
            onClick={() =>
              void transfer?.run({
                kind: "prompt",
                prompt: { target: { memberId: destination }, continuing: true },
              })
            }
          >
            Ask to continue
          </button>
          <ThreadMoveControls
            hostName="Laptop"
            isThisComputer
            thread={THREAD}
            threadTitle="Notes"
            transfer={transfer}
          />
        </>
      );
    }
    try {
      const user = userEvent.setup();
      render(<Computer />);
      const menu = await screen.findByRole("button", { name: "Move to Devbox…" });
      await user.click(
        scenario === "prompt" ? screen.getByRole("button", { name: "Ask to continue" }) : menu,
      );
      await screen.findByText(/Move to Devbox\?/);
      if (outcome === "old") {
        expect(screen.queryByRole("checkbox", { name: "Continue with one message" })).toBeNull();
        return;
      }
      if (scenario === "prompt") {
        const field = screen.getByRole("textbox", { name: "Next message" });
        expect(field).toHaveValue("Continue from where you left off.");
        await user.clear(field);
      } else {
        expect(screen.getByRole("button", { name: "Move and pause" })).toBeEnabled();
        await user.click(screen.getByRole("checkbox", { name: "Continue with one message" }));
      }
      expect(screen.getByText(/Devbox.*Personal.*example-model.*may incur charges/i)).toBeVisible();
      const submit = screen.getByRole("button", { name: "Move and continue" });
      expect(submit).toBeDisabled();
      await user.type(screen.getByRole("textbox", { name: "Next message" }), "Review the draft");
      if (outcome === "sent") {
        await user.click(screen.getByRole("checkbox", { name: "draft.md" }));
        await screen.findByText(/420 bytes total/);
        expect(screen.getByRole("textbox", { name: "Next message" })).toHaveValue(
          "Review the draft",
        );
      }
      expect(remote.send).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Move and continue" }));
      if (outcome === "pending")
        await user.click(await screen.findByRole("button", { name: "Retry" }));
      expect(
        await screen.findByText(
          outcome === "sent" ? /next message was accepted/i : /check the conversation/i,
        ),
      ).toBeVisible();
      expect(commands.filter((command) => command.kind === "confirm")).toEqual([
        {
          kind: "confirm",
          threadId: THREAD.threadId,
          destination,
          review: outcome === "sent" ? "d".repeat(64) : review,
          ...(outcome === "sent"
            ? {
                projectChoice: { projectId: THREAD.threadId, bindingRevisionId: destination },
                selectedUntracked: ["draft.md"],
              }
            : {}),
          continueCode: true,
        },
      ]);
      if (outcome === "missing" || outcome === "mixed" || outcome === "pending") {
        expect(remote.send).not.toHaveBeenCalled();
        return;
      }
      expect(remote.send.mock.calls[0]?.[0]).toMatchObject({
        method: "PUT",
        path: "/api/code/evidence",
        body: "Review the draft",
        headers: { "x-octant-code-thread-id": destinationThreadId },
      });
      expect(remote.send).toHaveBeenCalledTimes(outcome === "changed" ? 1 : 2);
      if (outcome === "changed") return;
      const launch = remote.send.mock.calls[1]?.[0];
      expect(launch).toMatchObject({ method: "POST", path: "/api/code/commands" });
      expect(JSON.parse(launch.body)).toEqual({
        kind: "start-provider-turn",
        threadId: destinationThreadId,
        checkoutId,
        operationId: submissionId,
        sessionId: submissionId,
        expectedFirstTurn: { threadVersion: next.expectedVersion },
        typedByPerson: true,
        prompt: evidence,
      });
    } finally {
      remote.ready = false;
      vi.unstubAllGlobals();
    }
  },
);
