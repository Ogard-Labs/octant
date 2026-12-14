import {
  decodeComputerLinkInventory,
  decodeComputerLinkCommand,
  decodeComputerPullRequestScope,
  type ComputerLinkAccess,
} from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { ComputerPullRequestSharing, SharedPullRequest } from "./ComputerPullRequestSharing";

const projectId = "20000000-0000-4000-8000-000000000010";
const scope = decodeComputerPullRequestScope({
  projectId,
  account: "fixture-user",
  repository: { host: "github.com", owner: "example", repository: "notes" },
});
const computer = decodeComputerLinkInventory({
  endpoint: {
    id: "10000000-0000-4000-8000-000000000011",
    name: "Studio",
    origin: "https://192.168.0.22",
    pin: "a".repeat(64),
    fingerprint: "b".repeat(64),
  },
  projects: [{ id: projectId, name: "Notes" }],
  links: [],
});
const access: ComputerLinkAccess = {
  incoming: "full",
  outgoing: false,
  projects: "all",
  sendMoves: false,
  receiveMoves: false,
};

it("keeps both ends off until each is enabled for the verified account and Project", async () => {
  const user = userEvent.setup();
  const lookup = vi.fn(async () => scope);
  const changed = vi.fn();
  function Pair() {
    const [pair, setPair] = useState<readonly [ComputerLinkAccess, ComputerLinkAccess]>([
      access,
      { ...access, incoming: "off", outgoing: true },
    ]);
    return (
      <ComputerPullRequestSharing
        offering={pair[0]}
        using={pair[1]}
        from="Laptop"
        to="Studio"
        projects={computer.projects}
        lookup={lookup}
        onChange={(provider, consumer) => {
          changed(provider, consumer);
          setPair([provider, consumer]);
        }}
      />
    );
  }
  render(<Pair />);
  expect(lookup).not.toHaveBeenCalled();
  await chooseSelectFieldOption(
    user,
    screen.getByRole("combobox", { name: "Pull requests from Studio" }),
    "Notes",
  );
  expect(await screen.findByText(/github.com\/example\/notes/)).toHaveTextContent("@fixture-user");
  expect(changed).not.toHaveBeenCalled();
  await chooseSelectFieldOption(
    user,
    screen.getByRole("combobox", { name: "Offer on Studio" }),
    "Read and act",
  );
  expect(changed.mock.lastCall?.[0].offerPullRequests).toEqual({ ...scope, level: "act" });
  expect(changed.mock.lastCall?.[1].usePullRequests).toBeUndefined();
  await chooseSelectFieldOption(
    user,
    screen.getByRole("combobox", { name: "Use on Laptop" }),
    "Read",
  );
  expect(changed.mock.lastCall?.[1].usePullRequests).toEqual({ ...scope, level: "read" });
});

it("names the acting computer and account, sends the exact revision and requires another read after uncertain delivery", async () => {
  const user = userEvent.setup();
  const peer = computer.endpoint;
  if (!peer) throw new Error("Missing computer.");
  const headSha = "a".repeat(40);
  const commands: unknown[] = [];
  render(
    <SharedPullRequest
      grant={{ ...scope, level: "act" }}
      peer={peer}
      version={4}
      hub={{
        hubAdministrationRequest: async (operation, body) => {
          expect(operation).toBe("computer-links");
          const command = decodeComputerLinkCommand(body);
          commands.push(command);
          if (command.kind !== "pull-request") throw new Error("Unexpected call.");
          return {
            status: 200,
            body:
              command.request.kind === "read"
                ? {
                    status: "read",
                    number: 15,
                    state: "open",
                    title: "Notes preview",
                    headSha,
                    providerVersion: 3,
                    canComment: true,
                  }
                : { status: "refused" },
          };
        },
      }}
    />,
  );
  await user.type(screen.getByRole("textbox", { name: "PR number on Studio" }), "15");
  await user.click(screen.getByRole("button", { name: "Read pull request" }));
  await user.type(await screen.findByRole("textbox", { name: "Review comment" }), "Looks good.");
  await user.click(screen.getByRole("button", { name: "Post as @fixture-user on Studio" }));
  expect(commands[1]).toEqual({
    kind: "pull-request",
    id: peer.id,
    expectedVersion: 4,
    request: {
      kind: "review-comment",
      number: 15,
      providerVersion: 3,
      headSha,
      body: "Looks good.",
    },
  });
  expect(await screen.findByText(/Check the pull request before retrying/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Post as @fixture-user on Studio" })).toBeNull();
});
