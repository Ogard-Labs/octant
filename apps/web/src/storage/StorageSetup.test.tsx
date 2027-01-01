import type { StorageCommand, StorageResult } from "@octant/contracts/storage";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { StorageSetup } from "./StorageSetup";
import { StorageHostContext, type StorageHost } from "./storageHost";

function setup(folder = false) {
  const receiptId = crypto.randomUUID();
  const selectStorageFolder = vi
    .fn<NonNullable<StorageHost["selectStorageFolder"]>>()
    .mockResolvedValue({
      kind: "selected",
      receiptId,
      displayName: "Reports",
    });
  const request = vi
    .fn<(_command: StorageCommand) => Promise<StorageResult>>()
    .mockResolvedValue({ outcome: "ok" });
  const host: StorageHost = {
    request,
    selectStorageFolder,
    serverUrl: "http://localhost",
    windowCapability: "fixture",
    browse: { browse: vi.fn() },
    openExternal: vi.fn(),
    recents: new Map(),
    pins: new Map(),
    changes: new EventTarget(),
  };
  const onConnected = vi.fn();
  render(
    <StorageHostContext value={host}>
      <StorageSetup folder={folder} onClose={vi.fn()} onConnected={onConnected} />
    </StorageHostContext>,
  );
  return { receiptId, request, selectStorageFolder, onConnected };
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("Storage setup", () => {
  it("explains the policy and access checks before connecting an S3 bucket", async () => {
    const user = userEvent.setup();
    const { request } = setup();
    press("Connect account");
    await user.click(await screen.findByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "S3-compatible archive" }));
    expect(await screen.findByText(/only Deny statements.*access only to the owner/)).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("discloses Google's Picker scope while keeping Octant read-only by default", async () => {
    const user = userEvent.setup();
    const { request, onConnected } = setup();
    press("Connect account");
    await user.click(await screen.findByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "Google Drive" }));
    expect(await screen.findByText(/Picker requests read and write access/)).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Allow supported writes" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Also read all of My Drive" })).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Desktop client ID"), { target: { value: "client" } });
    press("Connect");
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    expect(request.mock.calls.map(([command]) => command)).toEqual([
      {
        kind: "connect",
        remember: false,
        setup: { provider: "google-drive", clientId: "client", write: false, browse: false },
      },
    ]);
  });
  it.each([false, true])(
    "reviews the native choice before connecting with writes set to %s",
    async (writable) => {
      const { request, receiptId, selectStorageFolder, onConnected } = setup(writable);
      press("Choose a folder");
      const write = await screen.findByRole("checkbox", {
        name: "Allow reviewed edits and new files",
      });
      expect(selectStorageFolder).toHaveBeenCalledExactlyOnceWith();
      expect(request).not.toHaveBeenCalled();
      expect(write).toHaveProperty("checked", false);
      if (writable) fireEvent.click(write);
      press("Add folder");
      await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
      expect(request.mock.calls.map(([command]) => command)).toEqual([
        { kind: "add-picked-folder", receiptId, label: "Reports", writable },
      ]);
    },
  );

  it("starts a fresh review after the previous choice expires", async () => {
    const { request, selectStorageFolder, onConnected } = setup();
    request.mockResolvedValueOnce({ outcome: "expired" });
    press("Choose a folder");
    fireEvent.click(await screen.findByRole("checkbox"));
    press("Add folder");
    await screen.findByText(/Access expired/);
    expect(onConnected).not.toHaveBeenCalled();
    press("Choose again");
    const receiptId = crypto.randomUUID();
    selectStorageFolder.mockResolvedValueOnce({
      kind: "selected",
      receiptId,
      displayName: "Other",
    });
    press("Choose a folder");
    expect(await screen.findByRole("checkbox")).toHaveProperty("checked", false);
    press("Add folder");
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    expect(request.mock.calls.at(-1)?.[0]).toEqual({
      kind: "add-picked-folder",
      receiptId,
      label: "Other",
      writable: false,
    });
  });

  it("makes no storage request on cancellation and hides native error details", async () => {
    const { request, selectStorageFolder } = setup(true);
    expect(screen.queryByRole("button", { name: "Connect account" })).toBeNull();
    selectStorageFolder.mockResolvedValueOnce({ kind: "cancelled" });
    press("Choose a folder");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose a folder" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    selectStorageFolder.mockRejectedValueOnce(new Error("/private/name"));
    press("Choose a folder");
    await screen.findByText("Choose an accessible folder on this computer.");
    expect(screen.queryByText(/private\/name/)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
