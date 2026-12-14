import { decodeCodeThreadId, decodeProjectId, decodeProviderInstanceId } from "@octant/contracts";
import {
  decodePersonalMoveCommand,
  type PersonalMoveCommand,
} from "@octant/contracts/thread-move-requests";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PrepareShutdown } from "./PrepareShutdown";

const chat = "11111111-1111-4111-8111-111111111111";
const code = "22222222-2222-4222-8222-222222222222";
const destination = "33333333-3333-4333-8333-333333333333";
const review = (threadId: string) => (threadId === chat ? "a" : "b").repeat(64);
const target = { destination, name: "Devbox" };

function open(move: (command: PersonalMoveCommand) => Response | Promise<Response>) {
  const hold = { current: false };
  const onClose = vi.fn();
  const calls: Array<PersonalMoveCommand> = [];
  vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    const command = decodePersonalMoveCommand(JSON.parse(String(init?.body)));
    calls.push(command);
    if (command.kind === "inspect")
      return Response.json({
        status: "available",
        computers: [{ memberId: destination, name: "Devbox" }],
      });
    if (command.kind === "preview")
      return Response.json({
        status: "preview",
        ...target,
        review: review(command.threadId),
        providerName: "Example",
        provider: destination,
        model: "Local model",
        turns: 2,
        bytes: 80,
        ...(command.threadId === code
          ? {
              code: {
                project: { projectId: code, bindingRevisionId: chat, name: "Toolbox" },
                checkout: {
                  repository: "b".repeat(64),
                  branch: "feature/tool",
                  head: "c".repeat(40),
                  plan: false,
                },
              },
            }
          : {}),
      });
    return move(command);
  });
  render(
    <PrepareShutdown
      chat={[
        { threadId: chat, title: "Trip" },
        { threadId: destination, title: "Active", activity: "working" },
      ]}
      work={[
        { threadId: "44444444-4444-4444-8444-444444444444", title: "Outline" },
        {
          threadId: "55555555-5555-4555-8555-555555555555",
          title: "Live terminal",
          runningTerminalCount: 1,
        },
      ]}
      code={[
        {
          threadId: decodeCodeThreadId(code),
          title: "Fix",
          lifecycle: "active",
          executionPolicy: "plan",
          projectId: decodeProjectId(chat),
          providerInstanceId: decodeProviderInstanceId(destination),
        },
      ]}
      baseUrl="http://localhost:4545"
      windowCapability="window"
      hold={hold}
      onClose={onClose}
    />,
  );
  return { hold, calls, onClose, user: userEvent.setup() };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("reviews each idle conversation and retries only the pending move before allowing quit", async () => {
  const first = Promise.withResolvers<Response>();
  const { user, calls, hold, onClose } = open((command) => {
    if (command.threadId === chat) return first.promise;
    return command.kind === "confirm"
      ? Response.json({ status: "pending", ...target, canCancel: false })
      : Response.json({ status: "complete", ...target, destinationThreadId: command.threadId });
  });
  expect(screen.queryByRole("checkbox", { name: "Select Active" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select Outline" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "Select Live terminal" })).toBeNull();
  await user.click(await screen.findByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Fix" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  expect(await screen.findByText(/feature\/tool/)).toBeVisible();
  expect(calls.map(({ kind }) => kind)).toEqual(["inspect", "preview", "preview"]);
  await user.click(screen.getByRole("button", { name: "Move 2 threads" }));
  expect(hold.current).toBe(true);
  expect(calls.slice(3).map(({ threadId }) => threadId)).toEqual([chat]);
  first.resolve(Response.json({ status: "complete", ...target, destinationThreadId: chat }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(hold.current).toBe(true);
  expect(screen.queryByRole("button", { name: "Cancel move" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  await user.click(retry);
  expect(await screen.findByText(/2 of 2 moves confirmed/)).toBeVisible();
  expect(hold.current).toBe(false);
  expect(calls.slice(3)).toEqual([
    { kind: "confirm", threadId: chat, destination, review: review(chat) },
    { kind: "confirm", threadId: code, destination, review: review(code) },
    { kind: "retry", threadId: code },
  ]);
});

it("checks for a lost confirmation before offering a new review", async () => {
  const { user, calls, hold } = open(() => new Response(null, { status: 503 }));
  await user.click(await screen.findByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  const check = await screen.findByRole("button", { name: "Check move" });
  expect(hold.current).toBe(true);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await user.click(check);
  expect(await screen.findByRole("button", { name: "Review moves" })).toBeEnabled();
  expect(hold.current).toBe(false);
  expect(calls.map(({ kind }) => kind)).toEqual(["inspect", "preview", "confirm", "inspect"]);
});
