import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import {
  decodeReplicaJoinReadResult,
  decodeReplicaMembershipResult,
  decodeReplicaMembershipView,
  decodeReplicaRestoreResult,
  decodeReplicaSyncStatusView,
  type ReplicaMembershipView,
} from "@octant/contracts/replica-entry";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  SYNC_RESTORE_STOPPED,
  SYNC_STORE_NOT_READY,
  SyncMembershipSections,
} from "./SyncMembershipSections";
import { SyncSettingsSection } from "./SyncSettingsSection";

const studio = "11111111-1111-4111-8111-111111111111";
const laptop = "22222222-2222-4222-8222-222222222222";
const phone = "33333333-3333-4333-8333-333333333333";
const key = `${"A".repeat(59)}=`;
const status = {
  lastPublish: { kind: "not-available" },
  lastPull: { kind: "not-available" },
  queued: { kind: "not-available" },
};

function view(overrides: Record<string, unknown> = {}): ReplicaMembershipView {
  return decodeReplicaMembershipView({
    kind: "replica-membership-view",
    computerName: "Studio Mac",
    thisComputer: { kind: "none" },
    members: [],
    joinRequests: [],
    status,
    ...overrides,
  });
}

const founderMembers = [
  {
    instanceId: studio,
    displayName: "Studio Mac",
    role: { kind: "founder" },
    revoked: false,
    left: false,
    thisComputer: true,
    revocable: false,
  },
  {
    instanceId: laptop,
    displayName: "Laptop",
    role: { kind: "approved", approver: studio, approverName: "Studio Mac" },
    revoked: false,
    left: false,
    thisComputer: false,
    revocable: true,
  },
];

function client(
  initial: ReplicaMembershipView,
  answer: (command: { readonly kind: string }) => unknown = () => ({
    kind: "pulled",
    applied: 0,
    refused: [],
    artifacts: [],
    joinRequests: [],
  }),
) {
  let current = initial;
  const execute = vi.fn(async (command: { readonly kind: string }) =>
    decodeReplicaMembershipResult(answer(command)),
  );
  const restore = vi.fn(async (command: { readonly kind: string }) =>
    decodeReplicaRestoreResult(answer(command)),
  );
  const stopJoinRead = vi.fn(async () =>
    decodeReplicaJoinReadResult(answer({ kind: "stop-join-read" })),
  );
  const fake: ReplicaMembershipClient = {
    read: vi.fn(async () => current),
    execute: execute as unknown as ReplicaMembershipClient["execute"],
    restore: restore as unknown as ReplicaMembershipClient["restore"],
    stopJoinRead,
  };
  return {
    fake,
    execute,
    restore,
    stopJoinRead,
    setView: (next: ReplicaMembershipView) => {
      current = next;
    },
  };
}

function renderSections(fake: ReplicaMembershipClient, storeReady = true) {
  const onMembershipChange = vi.fn();
  render(
    <SyncMembershipSections
      client={fake}
      onMembershipChange={onMembershipChange}
      storeReady={storeReady}
    />,
  );
  return { onMembershipChange };
}

describe("SyncMembershipSections", () => {
  it("keeps Set up sync and Ask to join off until the store is ready, and says why", async () => {
    const { fake, execute } = client(view());
    renderSections(fake, false);
    const create = await screen.findByRole("button", { name: "Set up sync" });
    expect(create).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask to join" })).toBeDisabled();
    expect(screen.getAllByText(SYNC_STORE_NOT_READY).length).toBeGreaterThan(0);
    expect(execute).not.toHaveBeenCalled();
  });

  it("creates a replica under the name the person gave this computer", async () => {
    const created = view({
      thisComputer: { kind: "founder", instanceId: studio, displayName: "Desk" },
      members: [{ ...founderMembers[0], displayName: "Desk" }],
    });
    const { fake, execute, setView } = client(view(), (command) => {
      setView(created);
      return command.kind === "create-replica"
        ? {
            kind: "replica-created",
            instanceId: studio,
            entry: {
              format: "octant.replica-entry/2",
              kind: "replica-founded",
              origin: { instanceId: studio, displayName: "Desk", sequence: 1, publicKey: key },
            },
          }
        : {};
    });
    const { onMembershipChange } = renderSections(fake);
    const user = userEvent.setup();
    const name = await screen.findByRole("textbox", { name: "Computer name" });
    expect(name).toHaveValue("Studio Mac");
    await user.clear(name);
    await user.type(name, "Desk");
    await user.click(screen.getByRole("button", { name: "Set up sync" }));

    expect(execute).toHaveBeenCalledWith({ kind: "create-replica", displayName: "Desk" });
    expect(
      await screen.findByText("This computer set up a sync group in the store."),
    ).toBeVisible();
    expect(onMembershipChange).toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Join requests" })).toBeVisible();
  });

  it("shows the joining computer each approver's code and confirms only an approved join", async () => {
    const joining = (approved: boolean) =>
      view({
        thisComputer: {
          kind: "joining",
          instanceId: laptop,
          displayName: "Laptop",
          fresh: true,
          approvers: [
            {
              instanceId: studio,
              displayName: "Studio Mac",
              matchingCode: "482913",
              approvedThisComputer: approved,
            },
          ],
        },
      });
    const { fake, execute, setView } = client(joining(false), (command) => {
      if (command.kind === "pull") {
        setView(joining(true));
        return { kind: "pulled", applied: 1, refused: [], artifacts: [], joinRequests: [] };
      }
      return { kind: "join-confirmed", approver: studio, founder: studio };
    });
    renderSections(fake);
    const user = userEvent.setup();

    expect(await screen.findByText("482 913")).toBeVisible();
    expect(screen.getByText("Shows this code when it approves this computer.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm join" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Check the store" }));
    expect(execute).toHaveBeenCalledWith({ kind: "pull" });
    await user.click(await screen.findByRole("button", { name: "Confirm join" }));
    expect(execute).toHaveBeenLastCalledWith({
      kind: "confirm-join",
      approver: studio,
      confirmationCode: "482913",
    });
    expect(
      await screen.findByText("This computer joined. Studio Mac brought it in."),
    ).toBeVisible();
  });

  it("follows a join confirmation's read of the store, and stops it when asked", async () => {
    const joining = (joinRead?: unknown) =>
      view({
        thisComputer: {
          kind: "joining",
          instanceId: laptop,
          displayName: "Laptop",
          fresh: true,
          approvers: [
            {
              instanceId: studio,
              displayName: "Studio Mac",
              matchingCode: "482913",
              approvedThisComputer: true,
            },
          ],
        },
        status: joinRead === undefined ? status : { ...status, joinRead },
      });
    let answerConfirm: (() => void) | undefined;
    const confirmed = new Promise<void>((resolve) => {
      answerConfirm = resolve;
    });
    const { fake, stopJoinRead, setView } = client(joining(), (command) =>
      command.kind === "stop-join-read"
        ? { kind: "join-read", joinRead: { state: "stopped", done: 25, total: 62 } }
        : {
            kind: "refused",
            reason: "join-stopped",
            message:
              "Stopped after reading 25 of 62 entries. Confirm again to carry on where it stopped.",
          },
    );
    const execute = fake.execute;
    fake.execute = vi.fn(async (command) => {
      await confirmed;
      return execute(command);
    });
    renderSections(fake);
    const user = userEvent.setup();

    setView(joining({ state: "running", done: 25, total: 62 }));
    await user.click(await screen.findByRole("button", { name: "Confirm join" }));
    expect(
      await screen.findByText(
        "Reading the store before joining: 25 of 62 entries read.",
        {},
        { timeout: 4_000 },
      ),
    ).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Reading the store" })).toHaveAttribute(
      "value",
      "25",
    );
    expect(screen.getByRole("button", { name: "Confirm join" })).toBeDisabled();

    setView(joining({ state: "stopped", done: 25, total: 62 }));
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(stopJoinRead).toHaveBeenCalledTimes(1);
    answerConfirm?.();
    expect(
      await screen.findByText(
        "Stopped: 25 of 62 entries read. Confirm join again to carry on where it stopped.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm join" })).toBeEnabled());
    expect(screen.queryByText(/Confirm again to carry on/)).not.toBeInTheDocument();
  });

  it("keeps Confirm join off while a read another window started is still confirming", async () => {
    const { fake } = client(
      view({
        thisComputer: {
          kind: "joining",
          instanceId: laptop,
          displayName: "Laptop",
          fresh: true,
          approvers: [
            {
              instanceId: studio,
              displayName: "Studio Mac",
              matchingCode: "482913",
              approvedThisComputer: true,
            },
          ],
        },
        status: { ...status, joinRead: { state: "running", done: 50, total: 62 } },
      }),
    );
    renderSections(fake);
    expect(await screen.findByRole("button", { name: "Confirm join" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("says it is listing the store, with no count yet, before a join read can count", async () => {
    const { fake } = client(
      view({
        thisComputer: {
          kind: "joining",
          instanceId: laptop,
          displayName: "Laptop",
          fresh: true,
          approvers: [],
        },
        status: { ...status, joinRead: { state: "running", done: 0, total: 0 } },
      }),
    );
    renderSections(fake);
    expect(
      await screen.findByText("Reading the store before joining: listing its entries."),
    ).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Reading the store" })).not.toHaveAttribute(
      "value",
    );
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("keeps Check the store, Approve, and Revoke off while the restore is stopped, and says why", async () => {
    const request = {
      format: "octant.replica-entry/2",
      kind: "join-request",
      origin: { instanceId: phone, displayName: "Travel Mac", sequence: 1, publicKey: key },
      requestedAt: Date.parse("2026-10-09T08:00:00.000Z"),
    };
    const { fake, execute } = client(
      view({
        thisComputer: { kind: "member", instanceId: studio, displayName: "Studio Mac" },
        members: founderMembers,
        joinRequests: [{ request, matchingCode: "120034", approvedByThisComputer: false }],
        status: { ...status, restore: { state: "stopped", done: 25, total: 60 } },
      }),
    );
    renderSections(fake);
    const check = await screen.findByRole("button", { name: "Check the store" });
    expect(check).toBeDisabled();
    expect(check).toHaveAttribute("title", SYNC_RESTORE_STOPPED);
    expect(screen.getByText(SYNC_RESTORE_STOPPED)).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revoke Laptop" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("approves a join request only from the dialog where the person confirms the codes match", async () => {
    const request = {
      format: "octant.replica-entry/2",
      kind: "join-request",
      origin: { instanceId: phone, displayName: "Travel Mac", sequence: 1, publicKey: key },
      requestedAt: Date.parse("2026-10-09T08:00:00.000Z"),
    };
    const { fake, execute } = client(
      view({
        thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
        members: [founderMembers[0]],
        joinRequests: [{ request, matchingCode: "120034", approvedByThisComputer: false }],
      }),
      () => ({
        kind: "join-approved",
        subject: phone,
        entry: {
          format: "octant.replica-entry/2",
          kind: "join-approved",
          origin: { instanceId: studio, displayName: "Studio Mac", sequence: 2, publicKey: key },
          subject: phone,
          subjectKey: key,
          subjectName: "Travel Mac",
        },
      }),
    );
    renderSections(fake);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Approve…" }));
    let dialog = await screen.findByRole("dialog", { name: "Approve Travel Mac?" });
    expect(within(dialog).getByText("120 034")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(execute).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Approve…" }));
    dialog = await screen.findByRole("dialog", { name: "Approve Travel Mac?" });
    await user.click(within(dialog).getByRole("button", { name: "Approve matching codes" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "approve-join",
      joinRequest: request,
      confirmationCode: "120034",
    });
    expect(await screen.findByText("Approved Travel Mac. Confirm on that computer.")).toBeVisible();
  });

  it("previews a revoke, offers the computers it brought in and an earlier cut, then revokes", async () => {
    const commands: unknown[] = [];
    const { fake } = client(
      view({
        thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
        members: founderMembers,
      }),
      (command) => {
        commands.push(command);
        if (command.kind === "revoke-preview") {
          return {
            kind: "revoke-preview",
            subject: laptop,
            cut: 6,
            broughtIn: [
              {
                instanceId: phone,
                displayName: "Travel Mac",
                parent: laptop,
                approvalSequence: 3,
              },
            ],
            subjectRevocations: [{ sequence: 5, subject: studio, cut: 0 }],
            readStore: true,
          };
        }
        return {
          kind: "revoked",
          subject: laptop,
          entry: {
            format: "octant.replica-entry/2",
            kind: "revocation",
            origin: { instanceId: studio, displayName: "Studio Mac", sequence: 3, publicKey: key },
            subject: laptop,
            cut: 4,
          },
          alsoRevoked: [
            {
              format: "octant.replica-entry/2",
              kind: "revocation",
              origin: {
                instanceId: studio,
                displayName: "Studio Mac",
                sequence: 4,
                publicKey: key,
              },
              subject: phone,
              cut: 1,
            },
          ],
          readStore: true,
        };
      },
    );
    renderSections(fake);
    const user = userEvent.setup();

    // This computer is listed without a Revoke control; only Laptop has one.
    await user.click(await screen.findByRole("button", { name: "Revoke Laptop" }));
    expect(screen.getAllByRole("button", { name: /^Revoke / })).toHaveLength(1);
    const dialog = await screen.findByRole("dialog", { name: "Revoke Laptop?" });
    expect(commands).toEqual([{ kind: "revoke-preview", subject: laptop }]);
    expect(within(dialog).getByText(/entries up to its entry 6 keep counting/)).toBeVisible();
    expect(within(dialog).getByText("It revoked Studio Mac at its entry 5.")).toBeVisible();

    await user.click(within(dialog).getByRole("checkbox", { name: "Also revoke Travel Mac" }));
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Stop counting before its first revocation/ }),
    );
    expect(within(dialog).getByText(/entries up to its entry 4 keep counting/)).toBeVisible();
    // The safe action has focus; the destructive one is the dialog's own.
    const confirm = within(dialog).getByRole("button", { name: "Revoke Laptop" });
    await user.click(confirm);

    expect(commands.at(-1)).toEqual({
      kind: "revoke",
      subject: laptop,
      cut: 4,
      alsoRevoke: [phone],
    });
    expect(await screen.findByText("Revoked Laptop and Travel Mac.")).toBeVisible();
  });

  it("does not offer to approve a request this computer already approved", async () => {
    const { fake } = client(
      view({
        thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
        members: [founderMembers[0]],
        joinRequests: [
          {
            request: {
              format: "octant.replica-entry/2",
              kind: "join-request",
              origin: { instanceId: phone, displayName: "Travel Mac", sequence: 1, publicKey: key },
              requestedAt: 0,
            },
            matchingCode: "120034",
            approvedByThisComputer: true,
          },
        ],
      }),
    );
    renderSections(fake);
    expect(await screen.findByText("Waiting for it to confirm")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve…" })).not.toBeInTheDocument();
  });

  it("says a strict-ancestor refusal in plain words and opens no dialog", async () => {
    const { fake } = client(
      view({
        thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
        members: founderMembers,
      }),
      () => ({
        kind: "refused",
        reason: "not-a-descendant",
        message:
          "Only a computer this one brought in can be revoked from here; revoke it from the computer that approved it.",
      }),
    );
    renderSections(fake);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Revoke Laptop" }));
    expect(
      await screen.findByText(
        "Only a computer this one brought in can be revoked from here; revoke it from the computer that approved it.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves only after a confirmation that says what happens, then says sync is off", async () => {
    const founder = view({
      thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
      members: founderMembers,
    });
    const { fake, execute, setView } = client(founder, () => {
      setView(view());
      return { kind: "left", instanceId: studio, toldStore: true, keyRemoved: true };
    });
    const { onMembershipChange } = renderSections(fake);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Leave…" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave the sync group?" });
    expect(
      within(dialog).getByText(/writes a signed record into the store saying it left/),
    ).toBeVisible();
    expect(
      within(dialog).getByText(/Your artifacts and their history stay on this computer/),
    ).toBeVisible();
    expect(within(dialog).getByText(/no computer can revoke them after it leaves/)).toBeVisible();
    expect(execute).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Leave sync group" }));
    expect(execute).toHaveBeenCalledWith({ kind: "leave" });
    expect(
      await screen.findByText(
        "Left the sync group. Sync is off; your other computers show it as left.",
      ),
    ).toBeVisible();
    expect(onMembershipChange).toHaveBeenCalled();
    // This computer has no replica now, so it can set up or join again.
    expect(screen.getByRole("button", { name: "Set up sync" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Leave…" })).not.toBeInTheDocument();
  });

  it("offers leaving without telling the other computers only after the store did not take the record", async () => {
    const member = view({
      thisComputer: { kind: "member", instanceId: laptop, displayName: "Laptop" },
      members: founderMembers.map((entry) => ({
        ...entry,
        thisComputer: entry.instanceId === laptop,
        revocable: false,
      })),
    });
    const { fake, execute, setView } = client(member, (command) => {
      if (!("withoutStore" in command)) {
        return { kind: "store-failed", message: "The replica store did not take the entry." };
      }
      setView(view());
      return { kind: "left", instanceId: laptop, toldStore: false, keyRemoved: true };
    });
    renderSections(fake);
    const user = userEvent.setup();
    expect(screen.queryByRole("button", { name: "Leave without telling them…" })).toBeNull();

    await user.click(await screen.findByRole("button", { name: "Leave…" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Leave the sync group?" })).getByRole(
        "button",
        {
          name: "Leave sync group",
        },
      ),
    );
    const section = screen.getByRole("region", { name: "Leave sync group" });
    expect(
      await within(section).findByText("The replica store did not take the entry."),
    ).toBeVisible();

    await user.click(within(section).getByRole("button", { name: "Leave without telling them…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Leave the sync group without telling the others?",
    });
    expect(
      within(dialog).getByText(/keep listing this one as a member until one of them revokes it/),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Leave sync group" }));
    expect(execute).toHaveBeenLastCalledWith({ kind: "leave", withoutStore: true });
    expect(await screen.findByText("Left the sync group. Sync is off.")).toBeVisible();
  });

  it("does not promise a revoke for the computer that set up sync when it leaves without the store", async () => {
    const founder = view({
      thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
      members: founderMembers,
    });
    const { fake } = client(founder, () => ({
      kind: "store-failed",
      message: "The replica store did not take the entry.",
    }));
    renderSections(fake);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Leave…" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Leave the sync group?" })).getByRole(
        "button",
        { name: "Leave sync group" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "Leave without telling them…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Leave the sync group without telling the others?",
    });
    expect(within(dialog).getByText(/none of them can revoke it/)).toBeVisible();
    expect(within(dialog).queryByText(/until one of them revokes it/)).toBeNull();
  });

  it("lists a computer that left as left, not revoked", async () => {
    const { fake } = client(
      view({
        thisComputer: { kind: "founder", instanceId: studio, displayName: "Studio Mac" },
        members: [founderMembers[0], { ...founderMembers[1], left: true, revocable: false }],
      }),
    );
    renderSections(fake);
    const computers = await screen.findByRole("region", { name: "Synced computers" });
    expect(within(computers).getByText("Left")).toBeVisible();
    expect(within(computers).queryByText("Revoked")).toBeNull();
  });

  it("says which status lines are not available yet and states the last store error", async () => {
    const { fake } = client(
      view({
        status: {
          ...status,
          lastError: { at: "2026-10-09T08:30:00.000Z", phase: "list", reason: "not-connected" },
        },
      }),
    );
    renderSections(fake);
    const section = await screen.findByRole("region", { name: "Sync status" });
    // Nothing stands here for what the host does not report.
    expect(within(section).queryByText(/Not available/)).toBeNull();
    expect(within(section).queryByText("Queued")).toBeNull();
    expect(within(section).getByText(/The store could not be reached\.$/)).toBeVisible();
  });
});

describe("restoring the library", () => {
  const member = {
    thisComputer: { kind: "member", instanceId: laptop, displayName: "Laptop" },
    members: founderMembers,
  };

  it("shows a running restore's progress and stops it, then offers to resume where it stopped", async () => {
    const running = view({
      ...member,
      status: { ...status, restore: { state: "running", done: 25, total: 60 } },
    });
    const stopped = view({
      ...member,
      status: { ...status, restore: { state: "stopped", done: 25, total: 60 } },
    });
    const { fake, restore, setView } = client(running, (command) =>
      command.kind === "stop-restore"
        ? { kind: "restore", restore: { state: "stopped", done: 25, total: 60 } }
        : { kind: "restore", restore: { state: "running", done: 25, total: 60 } },
    );
    renderSections(fake);
    const section = await screen.findByRole("region", { name: "Restore library" });
    expect(within(section).getByText("Restoring: 25 of 60 entries read.")).toBeVisible();
    expect(within(section).getByRole("progressbar", { name: "Progress" })).toHaveAttribute(
      "value",
      "25",
    );

    setView(stopped);
    await userEvent.click(within(section).getByRole("button", { name: "Stop" }));
    expect(restore).toHaveBeenCalledWith({ kind: "stop-restore" });
    expect(
      await within(section).findByText(
        "Stopped: 25 of 60 entries read. Nothing reads the store until you resume, not even Check the store.",
      ),
    ).toBeVisible();

    setView(running);
    await userEvent.click(within(section).getByRole("button", { name: "Resume" }));
    expect(restore).toHaveBeenLastCalledWith({ kind: "resume-restore" });
    expect(await within(section).findByRole("button", { name: "Stop" })).toBeVisible();
  });

  it("offers neither Stop nor Resume once the library is restored", async () => {
    const { fake } = client(
      view({
        ...member,
        status: { ...status, restore: { state: "finished", done: 60, total: 60 } },
      }),
    );
    renderSections(fake);
    const section = await screen.findByRole("region", { name: "Restore library" });
    expect(within(section).getByText("Restored: 60 of 60 entries read.")).toBeVisible();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Settings › Computers & devices › Sync off the host", () => {
  it("says how it goes through Octant Connect, and leaves out the rest", async () => {
    const statusClient: ReplicaSyncStatusClient = {
      read: async () => ({
        status: "ready" as const,
        view: decodeReplicaSyncStatusView({
          kind: "replica-sync-status",
          thisComputer: "none",
          members: [],
          status,
          connect: {
            standing: "sending",
            waiting: 3,
            space: { bytes: 82 * 1024 ** 2, mostBytes: 100 * 1024 ** 2 },
          },
        }),
      }),
    };
    render(
      <SyncSettingsSection client={undefined} folderBrowse={undefined} status={statusClient} />,
    );
    expect(await screen.findByText("Octant Connect")).toBeVisible();
    expect(screen.getByText("Sending")).toBeVisible();
    expect(screen.getByText(/^Sending 3 changes\. Change this in the Octant app/)).toBeVisible();
    expect(screen.getByText("82.0 MB of 100.0 MB")).toBeVisible();
    expect(screen.queryByText("Last publish")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows status and the computers read-only, with nothing to set up, approve, or revoke", async () => {
    const statusClient: ReplicaSyncStatusClient = {
      read: vi.fn(async () => ({
        status: "ready" as const,
        view: decodeReplicaSyncStatusView({
          kind: "replica-sync-status",
          thisComputer: "founder",
          members: [
            {
              displayName: "Studio Mac",
              role: { kind: "founder" },
              revoked: false,
              left: false,
              thisComputer: true,
            },
            {
              displayName: "Laptop",
              role: { kind: "approved", approverName: "Studio Mac" },
              revoked: true,
              left: false,
              thisComputer: false,
            },
          ],
          status,
        }),
      })),
    };
    render(
      <SyncSettingsSection client={undefined} folderBrowse={undefined} status={statusClient} />,
    );

    expect(
      await screen.findByText(
        "Set up sync, join, and revoke in the Octant app on the computer running Octant.",
      ),
    ).toBeVisible();
    const section = screen.getByRole("region", { name: "Sync status" });
    expect(within(section).getByText("Set up sync")).toBeVisible();
    expect(screen.getByText("Approved by Studio Mac · revoked")).toBeVisible();
    await waitFor(() => expect(statusClient.read).toHaveBeenCalled());
    for (const name of [/Set up sync/, /Ask to join/, /Approve/, /Revoke/, /Check the store/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});
