import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { HostControlStatus } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { BackupRestoreOutcome, BackupRestoreState } from "../shell/hostBridge";
import { RestoreBackupRow } from "./RestoreBackupRow";

const lastBackup = {
  at: "2026-12-29T20:15:00.000Z",
  byteLength: 4096,
} as HostControlStatus["lastBackup"];
const idle: BackupRestoreState = {
  status: "available",
  activeAgentCount: 0,
  activityUnconfirmed: false,
};

function bridge(
  states: ReadonlyArray<BackupRestoreState>,
  outcome: BackupRestoreOutcome = { kind: "restored" },
) {
  const queue = [...states];
  const readBackupRestore = vi.fn(async () => (queue.length > 1 ? queue.shift()! : queue[0]!));
  const restoreBackup = vi.fn(async () => outcome);
  return { readBackupRestore, restoreBackup };
}
const row = () => screen.getByRole("group", { name: "Restore setting" });

describe("RestoreBackupRow", () => {
  it("offers nothing where no desktop app can stop the computer's Octant", async () => {
    const { rerender } = render(<RestoreBackupRow bridge={undefined} lastBackup={lastBackup} />);
    expect(row()).toHaveTextContent(
      "The desktop app on the Mac or Linux computer that runs Octant",
    );
    rerender(<RestoreBackupRow bridge={bridge([{ status: "managed" }])} lastBackup={lastBackup} />);
    await waitFor(() =>
      expect(row()).toHaveTextContent("Turn off Keep Octant running in the background"),
    );
    rerender(<RestoreBackupRow bridge={bridge([idle])} lastBackup={undefined} />);
    await waitFor(() => expect(row()).toHaveTextContent("There is no backup to put back yet."));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks first, says what is lost and stopped, and changes nothing on Cancel", async () => {
    const user = userEvent.setup();
    const desktop = bridge([idle, { ...idle, activeAgentCount: 2 }]);
    render(<RestoreBackupRow bridge={desktop} lastBackup={lastBackup} />);
    await user.click(await screen.findByRole("button", { name: "Restart and restore…" }));
    const dialog = await screen.findByRole("dialog", { name: /^Go back to the backup from/ });
    expect(dialog).toHaveTextContent("Everything Octant has recorded since then is lost");
    expect(dialog).toHaveTextContent("2 agents are working and will be stopped.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(desktop.restoreBackup).not.toHaveBeenCalled();
  });

  it("keeps the dialog up while the windows reload with the restored data", async () => {
    const user = userEvent.setup();
    const desktop = bridge([idle]);
    render(<RestoreBackupRow bridge={desktop} lastBackup={lastBackup} />);
    await user.click(await screen.findByRole("button", { name: "Restart and restore…" }));
    await user.click(await screen.findByRole("button", { name: "Restart and restore" }));
    expect(desktop.restoreBackup).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Restoring…" })).toBeDisabled();
  });

  it.each([
    [
      { kind: "refused", message: "The Octant backup could not be verified." } as const,
      "The Octant backup could not be verified.",
    ],
    [
      { kind: "failed", stage: "start-host-unchanged" } as const,
      "Nothing was changed, but Octant did not start again.",
    ],
  ])("says in the row why the backup was not put back", async (outcome, words) => {
    const user = userEvent.setup();
    render(<RestoreBackupRow bridge={bridge([idle], outcome)} lastBackup={lastBackup} />);
    await user.click(await screen.findByRole("button", { name: "Restart and restore…" }));
    await user.click(await screen.findByRole("button", { name: "Restart and restore" }));
    await waitFor(() => expect(row()).toHaveTextContent(words));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
