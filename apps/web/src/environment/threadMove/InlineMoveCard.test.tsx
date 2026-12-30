import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeComputerLinkCommand } from "@octant/contracts";
import { readThreadMovePrompt } from "@octant/domain/thread-move-prompt";
import { chooseSelectFieldOption } from "../../test/chooseSelectFieldOption.test-support";
import { ThreadMovePromptScope, useThreadMovePrompt } from "./ThreadMovePromptScope";
import { ThreadMoveRequestCards } from "./ThreadMoveRequestCards";
import { usePersonalMove } from "./usePersonalMove";

const thread = { threadId: "77777777-7777-4777-8777-777777777777", mode: THREAD_ROUTE.checkout };
const source = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Desk",
  origin: "https://192.168.0.1:13774",
  pin: "a".repeat(64),
  fingerprint: "b".repeat(64),
};
const target = {
  id: "88888888-8888-4888-8888-888888888888",
  name: "Office-Mac",
  origin: "https://192.168.0.2:13774",
  pin: "c".repeat(64),
  fingerprint: "d".repeat(64),
};
const paired = [{ hostId: target.id, displayName: target.name, kind: "remote", state: "ready" }];
const remote = vi.fn();
const stack = {
  lifecycle: { list: () => paired, subscribe: () => () => {} },
  transports: { remoteTransportFor: (hostId: string) => ({ hostId, authenticatedFetch: remote }) },
};
vi.mock("../../host/useHostFederationLifecycle", () => ({ useHostFederationStack: () => stack }));
const environment = vi.fn();
const client = {
  read: async () => ({ status: "read" as const }),
  answer: async () => "unavailable" as const,
};
function Request() {
  const move = useThreadMovePrompt(thread.threadId);
  return (
    <>
      <button
        disabled={!move?.transfer?.openInline || move.transfer.busy}
        onClick={() => {
          const request = readThreadMovePrompt(
            "Can you move this thread and work to @Office-Mac and continue there?",
            move?.computers,
          );
          if (request) move?.review(request);
        }}
      >
        Ask to move
      </button>
      <ThreadMoveRequestCards
        thread={thread}
        serverUrl=""
        client={client}
        onReviewMove={environment}
      />
    </>
  );
}
function Pane() {
  const transfer = usePersonalMove(thread.threadId, "http://127.0.0.1:1234", "window");
  return (
    <ThreadMovePromptScope
      threadId={thread.threadId}
      active
      environment={{ hostName: "Desk", isThisComputer: true, onReviewMove: environment, transfer }}
    >
      <Request />
    </ThreadMovePromptScope>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("requires a choice when only one of two computers with the same name already allows moves", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).kind);
    return Response.json({
      status: "available",
      computers: [{ memberId: thread.threadId, name: "OFFICE-MAC" }],
    });
  });
  const user = userEvent.setup();
  render(<Pane />);
  const ask = screen.getByRole("button", { name: "Ask to move" });
  await waitFor(() => expect(ask).toBeEnabled());
  await user.click(ask);
  const computer = await screen.findByRole(
    "combobox",
    { name: "Destination computer" },
    { timeout: 5000 },
  );
  expect(computer).toHaveTextContent("Choose a computer");
  expect(calls).toEqual(["inspect", "inspect"]);
});

it.each(["allow", "refuse", "changed identity", "leave", "projects"] as const)(
  "reviews a paired computer before moving (%s)",
  async (outcome) => {
    const approvals: unknown[] = [];
    const moves: Record<string, unknown>[] = [];
    let linked = false;
    const saved = Promise.withResolvers<void>();
    vi.stubGlobal("octantHost", {
      setProviderCredential: vi.fn(),
      providerCredentialStatus: vi.fn(),
      clearProviderCredential: vi.fn(),
      listProviderApiKeys: vi.fn(),
      addProviderApiKey: vi.fn(),
      hubAdministrationRequest: async (_operation: string, body: unknown) => {
        const command = decodeComputerLinkCommand(body);
        if (command.kind === "inspect")
          return { status: 200, body: { endpoint: source, links: [], projects: [] } };
        approvals.push(command);
        return { status: 200, body: { status: "saved", version: 1 } };
      },
    });
    remote.mockImplementation(async ({ body }: { body: string }) => {
      const command = decodeComputerLinkCommand(JSON.parse(body));
      if (command.kind === "inspect")
        return Response.json({
          endpoint: outcome === "changed identity" ? source : target,
          links: [],
          projects: [],
        });
      approvals.push(command);
      if (outcome === "refuse")
        return Response.json({ message: "Permission changed." }, { status: 409 });
      if (outcome === "leave") await saved.promise;
      linked = true;
      return Response.json({ status: "saved", version: 1 });
    });
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      moves.push(request);
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: linked ? [{ memberId: target.id, name: target.name }] : [],
        });
      if (outcome === "projects" && request.kind === "preview" && !request.projectChoice)
        return Response.json({
          status: "projects",
          destination: target.id,
          name: target.name,
          projects: [
            { name: "Writing", projectId: thread.threadId, bindingRevisionId: target.id },
            { name: "Books", projectId: source.id, bindingRevisionId: target.id },
          ],
        });
      if (request.kind === "preview")
        return Response.json({
          status: "preview",
          destination: target.id,
          name: target.name,
          provider: source.id,
          providerName: "Local provider",
          model: "Sample model",
          turns: 3,
          bytes: 400,
          review: (request.selectedUntracked ? "e" : "a").repeat(64),
          canContinueCode: true,
          untracked: ["notes.md"],
          selectedUntracked: request.selectedUntracked ?? [],
          code: {
            checkout: {
              repository: "a".repeat(64),
              head: "b".repeat(40),
              branch: "notes",
              plan: false,
            },
            project: {
              projectId: request.projectChoice?.projectId ?? thread.threadId,
              bindingRevisionId: target.id,
              name: request.projectChoice?.projectId === source.id ? "Books" : "Writing",
              versions: { project: 1, provider: 1 },
            },
          },
          ...(request.projectChoice ? { projectChoice: request.projectChoice } : {}),
        });
      return Response.json({
        status: "pending",
        destination: target.id,
        name: target.name,
        canCancel: true,
      });
    });
    const user = userEvent.setup();
    const pane = render(<Pane />);
    const ask = screen.getByRole("button", { name: "Ask to move" });
    await waitFor(() => expect(ask).toBeEnabled());
    await user.click(ask);
    if (outcome === "changed identity") {
      expect(await screen.findByText(/Computer changed/)).toBeVisible();
      expect(approvals).toEqual([]);
      expect(screen.getByRole("button", { name: "Link and move" })).toBeDisabled();
      return;
    }
    const access = await screen.findByRole(
      "combobox",
      { name: "Access from Desk to Office-Mac" },
      { timeout: 5000 },
    );
    expect(access).toHaveTextContent("Thread reads and actions off");
    const link = screen.getByRole("button", { name: "Link and move" });
    link.focus();
    await user.keyboard("{Enter}");
    expect(approvals).toEqual([]);
    expect(moves.every((call) => call.kind === "inspect")).toBe(true);
    if (outcome === "allow") await chooseSelectFieldOption(user, access, "Work with approval");
    await user.click(link);
    await waitFor(() => expect(approvals).toHaveLength(2));
    expect(approvals[0]).toMatchObject({
      kind: "approve",
      peer: { id: target.id },
      access: { sendMoves: true, receiveMoves: false, incoming: "off" },
    });
    expect(approvals[1]).toMatchObject({
      kind: "approve",
      peer: { id: source.id },
      access: {
        sendMoves: false,
        receiveMoves: true,
        incoming: outcome === "allow" ? "ask" : "off",
      },
    });
    if (outcome === "leave") {
      pane.unmount();
      saved.resolve();
      await waitFor(() => expect(linked).toBe(true));
      expect(moves.map((request) => request.kind)).toEqual(["inspect", "inspect"]);
      return;
    }
    if (outcome === "projects") {
      const project = () => screen.getByRole("combobox", { name: "Project on Office-Mac" });
      await screen.findByText("Choose a Project on Office-Mac.");
      await chooseSelectFieldOption(user, project(), "Writing · 77777777");
      expect(await screen.findByText(/Writing · notes/)).toBeVisible();
      expect(project()).toHaveTextContent("Writing");
      await chooseSelectFieldOption(user, project(), "Books · 11111111");
      expect(await screen.findByText(/Books · notes/)).toBeVisible();
      expect(project()).toHaveTextContent("Books");
      expect(moves.at(-1)).toMatchObject({
        kind: "preview",
        projectChoice: { projectId: source.id },
      });
      expect(screen.getByRole("button", { name: "Move and continue" })).toBeEnabled();
      return;
    }
    if (outcome === "refuse") {
      expect(await screen.findByText(/Permission changed/)).toBeVisible();
      expect(moves.every((call) => call.kind === "inspect")).toBe(true);
      expect(screen.queryByRole("button", { name: "Move and continue" })).toBeNull();
      return;
    }
    expect(await screen.findByText("Move to Office-Mac?")).toBeVisible();
    expect(screen.getAllByRole("group", { name: "Move a thread" })).toHaveLength(1);
    expect(moves.at(-1)).toMatchObject({ kind: "preview", destination: target.id });
    expect(screen.getByText(/Writing · notes/)).toHaveTextContent("Strict on and Ask first");
    const next = screen.getByRole("textbox", { name: "Next message" });
    expect(next).toHaveValue("Continue from where you left off.");
    await user.clear(next);
    await user.type(next, "Check the notes");
    await user.click(screen.getByText(/New files · 0 of 1 selected/));
    await user.click(screen.getByRole("checkbox", { name: "notes.md" }));
    expect(await screen.findByText(/New files · 1 of 1 selected/)).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "notes.md" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Next message" })).toHaveValue("Check the notes");
    expect(moves.some((call) => call.kind === "confirm")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Move and continue" }));
    await waitFor(() =>
      expect(moves.at(-1)).toMatchObject({
        kind: "confirm",
        destination: target.id,
        selectedUntracked: ["notes.md"],
        review: "e".repeat(64),
      }),
    );
    expect(environment).not.toHaveBeenCalled();
  },
);
