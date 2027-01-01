import type {
  StorageCommand,
  StorageLink,
  StorageProfile,
  StorageResult,
} from "@octant/contracts/storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { StoragePicker } from "./StoragePicker";
import { StorageFiles } from "./StorageFiles";
import { StorageHostContext, type StorageHost } from "./storageHost";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import { CheckoutComposerAdapter } from "../checkout/composer/CheckoutComposerAdapter";
import { FolderComposerAdapter } from "../folder/composer/FolderComposerAdapter";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts/providers";
import {
  writeHideAccountIdentities,
  readHideAccountIdentities,
} from "../privacy/hideAccountIdentities";
import { StorageSetup } from "./StorageSetup";
import { StorageFileTools, LinkedAttachment, StorageThreadProvider } from "./StorageThread";
import {
  bindStorageFiles,
  cancelStorageFile,
  hasStorageOriginal,
  stageStorageFile,
  storageDraftRefusal,
} from "./storageDraft";

const recipient = { provider: crypto.randomUUID(), model: "example" };
const threadId = crypto.randomUUID();
const choiceId = crypto.randomUUID();
const profile: StorageProfile = {
  id: crypto.randomUUID(),
  provider: "local",
  name: "Reports",
  writable: true,
  online: false,
};
const link: StorageLink = {
  threadId,
  linkId: crypto.randomUUID(),
  profile: profile.name,
  provider: profile.provider,
  name: "Summary.md",
  remembered: false,
  canRemember: true,
  status: "linked",
  proposal: { proposalId: crypto.randomUUID(), before: "Before", after: "Revised" },
};
const entry = {
  id: crypto.randomUUID(),
  createdAt: Date.now(),
  expiresAt: Date.now() + 60000,
  size: 13,
  actor: "agent" as const,
};
const restoreId = crypto.randomUUID();
const fileRef = crypto.randomUUID();

function fixture(
  override?: (command: StorageCommand) => StorageResult | Promise<StorageResult> | undefined,
) {
  const request = vi.fn(async (command: StorageCommand): Promise<StorageResult> => {
    const result = await override?.(command);
    if (result) return result;
    switch (command.kind) {
      case "profiles":
        return { outcome: "profiles", profiles: [profile] };
      case "list":
        return {
          outcome: "list",
          items: [{ ref: fileRef, name: link.name, folder: false, canEdit: true }],
        };
      case "preview":
        return {
          outcome: "preview",
          name: link.name,
          canEdit: true,
          choiceId,
          choiceExpiresAt: Date.now() + 120_000,
          base64: btoa("Before"),
          text: "Before",
        };
      case "state":
        return { outcome: "state", links: [link], historyEnabled: true };
      case "history":
        return { outcome: "history", entries: [entry] };
      case "compare":
        return { outcome: "compare", before: "Prior text", after: "Today", restoreId };
      case "save":
      case "restore":
        return { outcome: "saved-locally" };
      default:
        return { outcome: "ok" };
    }
  });
  const host: StorageHost = {
    request,
    serverUrl: "http://localhost",
    windowCapability: "fixture",
    browse: { browse: vi.fn() },
    openExternal: vi.fn(async () => {}),
    recents: new Map(),
    pins: new Map(),
    changes: new EventTarget(),
  };
  return { host, request };
}

const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
describe("Storage", () => {
  it("opens and reviews a file before attaching a frozen copy with no live access", async () => {
    const { host, request } = fixture();
    const attach = vi.fn();
    render(
      <StorageHostContext value={host}>
        <StoragePicker {...recipient} onClose={vi.fn()} onAttach={attach} />
      </StorageHostContext>,
    );
    await press(/Reports/);
    await press(/Summary.md/);
    expect(await screen.findByText("Before")).toBeVisible();
    expect(attach).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([c]) => c)).toContainEqual({
      kind: "preview",
      profileId: profile.id,
      ref: fileRef,
      target: recipient,
    });
    await press("Attach a copy");
    const file = attach.mock.calls[0]?.[0] as File;
    expect(file.name).toBe(link.name);
    expect(file.size).toBe(6);
    await bindStorageFiles([file], threadId, [crypto.randomUUID()]);
    expect(request.mock.calls.some(([c]) => c.kind === "link")).toBe(false);
  });
  it("holds a draft choice until a single thread is admitted and drops it on removal", async () => {
    const { host, request } = fixture();
    const attach = vi.fn();
    render(
      <StorageHostContext value={host}>
        <StoragePicker {...recipient} onClose={vi.fn()} onAttach={attach} />
      </StorageHostContext>,
    );
    await press(/Reports/);
    await press(/Summary.md/);
    await press("Work on original");
    expect(request.mock.calls.some(([c]) => c.kind === "link")).toBe(false);
    const file = attach.mock.calls[0]?.[0] as File;
    cancelStorageFile(file);
    expect(request.mock.calls.some(([c]) => c.kind === "cancel-choice")).toBe(true);
    await expect(bindStorageFiles([file], threadId, [crypto.randomUUID()])).rejects.toThrow();
    expect(request.mock.calls.some(([c]) => c.kind === "link")).toBe(false);
  });
  it("defaults to one save of the exact proposal and offers a separate remembered grant", async () => {
    const { host, request } = fixture();
    render(
      <StorageHostContext value={host}>
        <StorageFiles threadId={threadId} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    expect(await screen.findByText("Revised")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: /Allow edits to this file/ })).not.toBeChecked();
    await press("Save once");
    expect(request.mock.calls.map(([c]) => c)).toContainEqual({
      kind: "save",
      threadId,
      linkId: link.linkId,
      proposalId: link.proposal?.proposalId,
      remember: false,
    });
  });
  it("does not offer a restore when the current file already matches", async () => {
    const { host, request } = fixture((command) =>
      command.kind === "compare"
        ? { outcome: "compare", before: "Same", after: "Same" }
        : undefined,
    );
    render(
      <StorageHostContext value={host}>
        <StorageFiles threadId={threadId} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    await press("Version history");
    await press("Compare");
    expect(await screen.findByText(/already matches the current file/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
    expect(request.mock.calls.some(([c]) => c.kind === "restore")).toBe(false);
  });
  it("compares versions and waits for a separate confirmation even with remembered edits", async () => {
    const user = userEvent.setup();
    const { host, request } = fixture((c) =>
      c.kind === "state"
        ? { outcome: "state", links: [{ ...link, remembered: true }], historyEnabled: true }
        : undefined,
    );
    render(
      <StorageHostContext value={host}>
        <StorageFiles threadId={threadId} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    await press("Version history");
    await press("Compare");
    expect(await screen.findByText("Prior text")).toBeVisible();
    await press("Restore this version");
    expect(request.mock.calls.some(([c]) => c.kind === "restore")).toBe(false);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Restore version" })).toBeNull(),
    );
    await press("Restore this version");
    await press("Restore version");
    expect(request.mock.calls.map(([c]) => c)).toContainEqual({
      kind: "restore",
      threadId,
      linkId: link.linkId,
      restoreId,
    });
  });
});

describe("Storage authority", () => {
  it("keeps copying available when a preview expires before attaching", async () => {
    const { host } = fixture((command) =>
      command.kind === "preview"
        ? {
            outcome: "preview",
            name: link.name,
            canEdit: true,
            choiceId,
            choiceExpiresAt: Date.now() - 1,
            text: "Before",
            base64: btoa("Before"),
          }
        : undefined,
    );
    render(
      <StorageHostContext value={host}>
        <StoragePicker {...recipient} onClose={vi.fn()} onAttach={vi.fn()} />
      </StorageHostContext>,
    );
    await press(/Reports/);
    await press(/Summary.md/);
    expect(await screen.findByText(/selection expired/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Work on original" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach a copy" })).toBeEnabled();
  });
  it("shows expiry on a staged chip and refuses a stale first send before linking", async () => {
    vi.useFakeTimers();
    try {
      const { host, request } = fixture();
      const pending = new File(["Before"], link.name);
      stageStorageFile(pending, {
        ...recipient,
        choiceId,
        host,
        choiceExpiresAt: Date.now() + 3000,
      });
      const view = render(
        <AttachmentStrip
          attachments={[{ id: "pending", name: pending.name, stagedFile: pending }]}
          placement="composer"
          label="Attachments"
        />,
      );
      expect(screen.getByText("Original pending")).toBeVisible();
      expect(storageDraftRefusal([pending], recipient)).toBeUndefined();
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(screen.getByText("Expired · Choose again")).toBeVisible();
      expect(storageDraftRefusal([pending], recipient)).toMatch(/expired/);
      await expect(bindStorageFiles([pending], threadId, [crypto.randomUUID()])).rejects.toThrow(
        /expired/,
      );
      expect(request).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    { mode: "Work", selected: false },
    { mode: "Work", selected: true },
    { mode: "Code", selected: false },
    { mode: "Code", selected: true },
  ])(
    "requires an existing Project for a $mode draft original (selected = $selected)",
    async ({ mode, selected }) => {
      const user = userEvent.setup();
      const { host, request } = fixture();
      const projectId = decodeProjectId(crypto.randomUUID());
      const onCreateThread = vi.fn();
      const composer = {
        allowNoProject: true,
        ...(selected ? { projectId } : {}),
        providerGroups: [],
        selectedProviderInstanceId: decodeProviderInstanceId(recipient.provider),
        selectedModelId: decodeProviderModelId(recipient.model),
        onSelectProvider: vi.fn(),
        onCancel: vi.fn(),
        onCreateThread,
      };
      render(
        <StorageHostContext value={host}>
          {mode === "Work" ? (
            <FolderComposerAdapter {...composer} />
          ) : (
            <CheckoutComposerAdapter
              {...composer}
              defaultPermissionMode="ask-first"
              defaultPermissionPersistence="current-session"
            />
          )}
        </StorageHostContext>,
      );
      await user.click(screen.getByRole("button", { name: /Add attachment/ }));
      await user.click(await screen.findByRole("menuitem", { name: "Attach from storage" }));
      await press(/Reports/);
      await press(/Summary.md/);
      const original = await screen.findByRole("button", { name: "Work on original" });
      expect(request.mock.calls.map(([c]) => c)).toContainEqual({
        kind: "preview",
        profileId: profile.id,
        ref: fileRef,
        ...(selected ? { target: { ...recipient, projectId } } : {}),
      });
      if (selected) {
        expect(original).toBeEnabled();
      } else {
        expect(original).toBeDisabled();
        expect(
          screen.getByText(/choose a Project before attaching it, or start the thread/),
        ).toBeVisible();
        await press("Attach a copy");
        expect(await screen.findByText("Summary.md")).toBeVisible();
        expect(request.mock.calls.some(([c]) => c.kind === "link")).toBe(false);
      }
      expect(onCreateThread).not.toHaveBeenCalled();
    },
  );
  it("retires a pending original carried to a draft that will create a scratch Project", () => {
    const { host, request } = fixture();
    const pending = new File(["Before"], link.name);
    stageStorageFile(pending, {
      ...recipient,
      choiceId,
      host,
      choiceExpiresAt: Date.now() + 120_000,
    });
    expect(storageDraftRefusal([pending], { ...recipient, createsScratchProject: true })).toMatch(
      /destination changed/,
    );
    expect(request.mock.calls.map(([c]) => c)).toEqual([{ kind: "cancel-choice", choiceId }]);
  });
  it("uses only the native receipt and starts without write or Project access", async () => {
    const { host, request } = fixture();
    const receiptId = crypto.randomUUID();
    const selected = vi.fn(async () => ({
      kind: "selected" as const,
      displayName: "Sync",
      receiptId,
    }));
    render(
      <StorageHostContext value={{ ...host, selectStorageFolder: selected }}>
        <StorageSetup onConnected={vi.fn()} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    expect(selected).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    await press("Choose a folder");
    expect(await screen.findByText(/no Project or agent access/)).toBeVisible();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    await press("Add folder");
    expect(request.mock.calls.map(([c]) => c)).toEqual([
      { kind: "add-picked-folder", receiptId, label: "Sync", writable: false },
    ]);
  });
  it("keeps the online token private and offers session-only access by default", async () => {
    const { host, request } = fixture();
    render(
      <StorageHostContext value={host}>
        <StorageSetup onConnected={vi.fn()} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    await press("Connect account");
    const token = await screen.findByLabelText("One-time token");
    expect(token).toHaveAttribute("type", "password");
    await press("Get a one-time token from Jottacloud");
    expect(host.openExternal).toHaveBeenCalledWith("https://www.jottacloud.com/web/secure");
    expect(screen.getByRole("checkbox", { name: "Remember this account" })).not.toBeChecked();
    fireEvent.change(token, { target: { value: "fixture-token" } });
    await press("Connect");
    expect(request.mock.calls.map(([c]) => c)).toEqual([
      {
        kind: "connect",
        remember: false,
        setup: { provider: "jottacloud", mount: "Sync", root: "", token: "fixture-token" },
      },
    ]);
  });
  it("masks account names in the list until the person reveals them", async () => {
    const { host } = fixture();
    const wasHidden = readHideAccountIdentities();
    writeHideAccountIdentities(true);
    try {
      const view = render(
        <StorageHostContext value={host}>
          <StoragePicker onClose={vi.fn()} />
        </StorageHostContext>,
      );
      expect(await screen.findByRole("button", { name: /Local folder/ })).toBeVisible();
      expect(document.body.innerHTML).not.toContain(profile.name);
      view.unmount();
    } finally {
      act(() => writeHideAccountIdentities(wasHidden));
    }
  });
  it("ignores a late answer after the account changed and retires its preview", async () => {
    const late = Promise.withResolvers<StorageResult>();
    const other = { ...profile, id: crypto.randomUUID(), name: "Other" };
    const { host, request } = fixture((c) => {
      if (c.kind === "profiles") return { outcome: "profiles", profiles: [profile, other] };
      if (c.kind === "preview") return late.promise;
      if (c.kind === "list" && c.profileId === other.id) return { outcome: "list", items: [] };
      return;
    });
    render(
      <StorageHostContext value={host}>
        <StoragePicker onClose={vi.fn()} />
      </StorageHostContext>,
    );
    await press(/Reports/);
    await press(/Summary.md/);
    await press("Locations");
    await press(/Other/);
    expect(await screen.findByText("This folder is empty.")).toBeVisible();
    await act(async () =>
      late.resolve({
        outcome: "preview",
        choiceId,
        name: link.name,
        text: "Private preview",
        base64: "",
        canEdit: true,
      }),
    );
    expect(screen.queryByText("Private preview")).toBeNull();
    expect(request.mock.calls.map(([c]) => c)).toContainEqual({ kind: "cancel-choice", choiceId });
  });
  it("retires only this send's attachment link on refusal and refuses replay or fan-out", async () => {
    const attachmentId = crypto.randomUUID();
    const { host, request } = fixture((c) =>
      c.kind === "state"
        ? {
            outcome: "state",
            historyEnabled: false,
            links: [
              { ...link, linkId: crypto.randomUUID(), attachmentId: crypto.randomUUID() },
              { ...link, attachmentId },
            ],
          }
        : undefined,
    );
    const pending = new File(["Before"], link.name);
    stageStorageFile(pending, {
      ...recipient,
      choiceId,
      host,
      choiceExpiresAt: Date.now() + 120_000,
    });
    expect(hasStorageOriginal([pending])).toBe(true);
    expect(storageDraftRefusal([pending], recipient, true)).toMatch(/one model/);
    const destination = { modelId: recipient.model, providerInstanceId: recipient.provider };
    const retire = await bindStorageFiles(
      [new File(["Other"], link.name), pending],
      threadId,
      [crypto.randomUUID(), attachmentId],
      destination,
    );
    expect(request.mock.calls.map(([c]) => c)).toEqual([
      { kind: "link", choiceId, threadId, attachmentId },
    ]);
    await retire?.();
    expect(request.mock.calls.map(([c]) => c).filter((c) => c.kind === "unlink")).toEqual([
      { kind: "unlink", threadId, linkId: link.linkId },
    ]);
    await expect(
      bindStorageFiles([pending], threadId, [attachmentId], destination),
    ).rejects.toThrow();
  });
  it("cancels on target changes without transferring rights to a matching name", async () => {
    const { host, request } = fixture();
    const pending = new File(["Before"], link.name);
    stageStorageFile(pending, {
      ...recipient,
      choiceId,
      host,
      choiceExpiresAt: Date.now() + 120_000,
    });
    expect(
      storageDraftRefusal([pending], { ...recipient, projectId: crypto.randomUUID() }),
    ).toMatch(/destination changed/);
    expect(request.mock.calls.map(([c]) => c)).toEqual([{ kind: "cancel-choice", choiceId }]);
    expect(hasStorageOriginal([new File(["Before"], link.name)])).toBe(false);
    expect(storageDraftRefusal([pending], recipient)).toMatch(/destination changed/);
  });
  it("shows a new proposal without refocusing and removes it on leaving the active thread", async () => {
    vi.useFakeTimers();
    try {
      const attachmentId = crypto.randomUUID();
      const { proposal, ...plain } = link;
      let changed = false;
      const { host, request } = fixture((c) =>
        c.kind === "state"
          ? {
              outcome: "state",
              links: [{ ...plain, attachmentId, ...(changed ? { proposal } : {}) }],
              historyEnabled: false,
            }
          : undefined,
      );
      function controls(active?: string) {
        return (
          <StorageHostContext value={host}>
            <StorageThreadProvider threadId={active} onTurn={vi.fn()}>
              <ComposerAttachButton storage={{ threadId, ...recipient }} onFileSelected={vi.fn()} />
              <LinkedAttachment threadId={threadId} attachmentId={attachmentId} />
              <LinkedAttachment threadId={threadId} attachmentId="other" />
              <StorageFileTools threadId="other" />
            </StorageThreadProvider>
          </StorageHostContext>
        );
      }
      const view = render(controls(threadId));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("button", { name: "Linked original" })).toBeVisible();
      expect(screen.queryByText("Open from storage")).toBeNull();
      changed = true;
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getAllByRole("button", { name: "Review change" })).toHaveLength(2);
      view.rerender(controls());
      expect(screen.queryByText("Review change")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(request).toHaveBeenCalledTimes(2);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("blocks repeat writes while unconfirmed and offers read-only reconciliation", async () => {
    const { host, request } = fixture((c) =>
      c.kind === "state"
        ? { outcome: "state", historyEnabled: false, links: [{ ...link, status: "unconfirmed" }] }
        : undefined,
    );
    render(
      <StorageHostContext value={host}>
        <StorageFiles threadId={threadId} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    expect(await screen.findByRole("button", { name: "Save once" })).toBeDisabled();
    expect(screen.getByRole("switch")).not.toBeChecked();
    await press("Check result");
    expect(request.mock.calls.map(([c]) => c).filter((c) => c.kind !== "state")).toEqual([
      { kind: "check", threadId, linkId: link.linkId },
    ]);
  });
  it.each(["local", "dropbox"])(
    "keeps a %s replacement open through its own conflict notice but closes it on unlink",
    async (provider) => {
      let replaced = false;
      let removed = false;
      const { host } = fixture((command) => {
        if (command.kind === "state")
          return {
            outcome: "state",
            historyEnabled: false,
            links: removed
              ? []
              : [
                  {
                    ...link,
                    provider,
                    revision: "old",
                    status: replaced ? "conflict" : "linked",
                    needsReview: replaced && provider !== "local",
                  },
                ],
          };
        if (command.kind === "open") {
          replaced = true;
          return {
            outcome: "preview",
            name: link.name,
            canEdit: true,
            text: "Replacement",
            base64: "",
            revision: "new",
          };
        }
        return;
      });
      render(
        <StorageHostContext value={host}>
          <StorageThreadProvider threadId={threadId} onTurn={vi.fn()}>
            <StorageFileTools threadId={threadId} />
          </StorageThreadProvider>
        </StorageHostContext>,
      );
      await press("Changed in this thread");
      await press("Open original");
      expect(await screen.findByText("Replacement")).toBeVisible();
      await act(async () => {
        host.changes.dispatchEvent(new Event(threadId));
      });
      expect(screen.getByRole("button", { name: "Use current version" })).toBeVisible();
      removed = true;
      await act(async () => {
        host.changes.dispatchEvent(new Event(threadId));
      });
      await waitFor(() => expect(screen.queryByText("Replacement")).toBeNull());
    },
  );
  it("offers the exact proposed file for a separate destination after a conflict", async () => {
    const { host, request } = fixture((command) => {
      if (command.kind === "state")
        return {
          outcome: "state",
          historyEnabled: false,
          links: [{ ...link, status: "conflict" }],
        };
      if (command.kind === "proposal-copy")
        return { outcome: "preview", name: link.name, base64: btoa("Revised"), canEdit: false };
      return;
    });
    render(
      <StorageHostContext value={host}>
        <StorageFiles threadId={threadId} onClose={vi.fn()} />
      </StorageHostContext>,
    );
    await press("Save proposed change as a copy");
    expect(await screen.findByRole("dialog", { name: "Save a copy" })).toBeVisible();
    expect(request.mock.calls.map(([c]) => c)).toContainEqual({
      kind: "proposal-copy",
      threadId,
      linkId: link.linkId,
      proposalId: link.proposal?.proposalId,
    });
    expect(request.mock.calls.some(([c]) => c.kind === "save" || c.kind === "save-copy")).toBe(
      false,
    );
  });
  it.each([true, false])(
    "requires proof of a superseding revision to move on from an unverified save (proof = %s)",
    async (superseded) => {
      const recoveryId = crypto.randomUUID();
      const { host, request } = fixture((command) => {
        if (command.kind === "state")
          return {
            outcome: "state",
            historyEnabled: true,
            links: [{ ...link, status: "unconfirmed", needsReview: true }],
          };
        if (command.kind === "open")
          return {
            outcome: "preview",
            name: link.name,
            text: "Reviewed file",
            base64: "",
            canEdit: true,
            revision: "reviewed",
            ...(superseded ? { recoveryId } : {}),
          };
        return;
      });
      render(
        <StorageHostContext value={host}>
          <StorageFiles threadId={threadId} onClose={vi.fn()} />
        </StorageHostContext>,
      );
      await press("Open original");
      expect(await screen.findByText("Reviewed file")).toBeVisible();
      expect(request.mock.calls.some(([c]) => c.kind === "refresh")).toBe(false);
      if (superseded) {
        expect(screen.getByText(/earlier save unverified/)).toBeVisible();
        await press("Use current version");
        expect(request.mock.calls.map(([c]) => c)).toContainEqual({
          kind: "refresh",
          threadId,
          linkId: link.linkId,
          expectedRevision: "reviewed",
          recoveryId,
        });
      } else {
        expect(screen.getByText(/still cannot verify the earlier save/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Use current version" })).toBeNull();
      }
      expect(request.mock.calls.some(([c]) => c.kind === "save")).toBe(false);
    },
  );
  it.each([
    { status: "conflict" as const, revision: "fresh", needsReview: false },
    { status: "linked" as const, revision: "fresh", needsReview: true },
    { status: "linked" as const, revision: "stale", needsReview: false },
  ])(
    "refreshes only the revision the person saw ($status, $revision, review=$needsReview)",
    async (current) => {
      const { host, request } = fixture((c) => {
        if (c.kind === "state")
          return { outcome: "state", historyEnabled: true, links: [{ ...link, ...current }] };
        if (c.kind === "open")
          return {
            outcome: "preview",
            name: link.name,
            text: "Outside edit",
            base64: "",
            canEdit: true,
            revision: "fresh",
          };
        return;
      });
      render(
        <StorageHostContext value={host}>
          <StorageFiles threadId={threadId} onClose={vi.fn()} />
        </StorageHostContext>,
      );
      await press("Open original");
      expect(await screen.findByText("Outside edit")).toBeVisible();
      expect(screen.getByText(/dismisses the pending change/)).toBeVisible();
      expect(request.mock.calls.some(([c]) => c.kind === "refresh")).toBe(false);
      await press("Use current version");
      expect(request.mock.calls.map(([c]) => c)).toContainEqual({
        kind: "refresh",
        threadId,
        linkId: link.linkId,
        expectedRevision: "fresh",
      });
    },
  );
});
