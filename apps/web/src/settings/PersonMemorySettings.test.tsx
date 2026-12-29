import {
  decodePersonMemoryView,
  type PersonMemoryResult,
  type PersonMemoryView,
} from "@octant/contracts/person-memory";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  PERSON_MEMORY_FACT,
  PERSON_MEMORY_PROVIDER_NOTE,
  PersonMemorySettings,
} from "./PersonMemorySettings";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const ENTRY = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";

function view(overrides: Readonly<Record<string, unknown>> = {}): PersonMemoryView {
  return decodePersonMemoryView({
    kind: "person-memory",
    settings: { enabled: true, pastThreadSearch: true, excludedProjectIds: [] },
    version: 1,
    entries: [
      {
        id: ENTRY,
        kind: "preference",
        content: "Prefers CSV over spreadsheets.",
        sources: [
          {
            mode: "work",
            threadId: "bbbbbbbb-0000-4000-8000-000000000001",
            title: "Invoices",
            projectId: PROJECT,
            providerInstanceId: "33333333-3333-4333-8333-333333333333",
            endedAt: "2026-11-01T10:00:00.000Z",
          },
        ],
        createdAt: "2026-11-01T10:00:00.000Z",
        updatedAt: "2026-11-01T10:00:00.000Z",
      },
    ],
    rememberedThreads: 1,
    untracedThreads: [],
    ...overrides,
  });
}

function fakeClient(initial: PersonMemoryView) {
  const change = vi.fn(async (): Promise<PersonMemoryResult> => view({ entries: [] }));
  return { change, client: { read: vi.fn(async () => initial), change } };
}

const projectNames = new Map([[PROJECT, "Shop"]]);

describe("PersonMemorySettings", () => {
  it("shows each memory with where it came from and says it crosses providers", async () => {
    const { client } = fakeClient(view());
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    expect(await screen.findByText("Prefers CSV over spreadsheets.")).toBeVisible();
    expect(screen.getByText(/From “Invoices” \(Folder thread, Shop, 2026-11-01\)/)).toBeVisible();
    // What it is and how much of it there is are one line under the heading.
    expect(screen.getByText(`${PERSON_MEMORY_FACT} 1 entry from 1 thread.`)).toBeVisible();
    expect(screen.getByText(PERSON_MEMORY_PROVIDER_NOTE)).toBeVisible();
  });

  it("leaves what a switch decides to that switch, so the section's note holds with memory off", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(
      view({ settings: { enabled: false, pastThreadSearch: true, excludedProjectIds: [] } }),
    );
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    expect(await screen.findByText(`${PERSON_MEMORY_FACT} 1 entry from 1 thread.`)).toBeVisible();
    expect(PERSON_MEMORY_FACT).not.toMatch(/new threads|by default/i);
    await user.click(screen.getByLabelText("More about Remember across threads"));
    expect(await screen.findByText(/Turning this off keeps the notes you have/)).toBeVisible();
  });

  it("leads with the memories and leaves erasing them all to the last group", async () => {
    const { client } = fakeClient(view());
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    await screen.findByText("Prefers CSV over spreadsheets.");
    const headings = screen.getAllByRole("heading").map((heading) => heading.textContent);
    expect(headings[0]).toBe("What Octant remembers");
    expect(headings.at(-1)).toBe("Erase memory");
    const forget = screen.getByRole("button", { name: "Forget everything" });
    expect(forget).toHaveAttribute("data-variant", "destructive");
    expect(forget.closest("section")).toHaveAttribute("data-tone", "danger");
  });

  it("offers no erasing while there is nothing to erase", async () => {
    const { client } = fakeClient(view({ entries: [], rememberedThreads: 0 }));
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    expect(await screen.findByText("Nothing is remembered yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Forget everything" })).toBeDisabled();
  });

  it("deletes one memory by its id", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    const row = (await screen.findByText("Prefers CSV over spreadsheets.")).closest(
      "[data-setting-id]",
    );
    if (!(row instanceof HTMLElement)) throw new Error("expected the memory's row");
    await user.click(within(row).getByRole("button", { name: "Delete" }));
    expect(change).toHaveBeenCalledWith({ kind: "delete-person-memory-entry", entryId: ENTRY });
  });

  it("asks before forgetting everything", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "Forget everything" }));
    expect(change).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Forget everything" }),
    );
    expect(change).toHaveBeenCalledWith({ kind: "forget-person-memory", confirmed: true });
  });

  it("turns memory off with the version it read", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);
    await user.click(await screen.findByRole("switch", { name: "Remember across threads" }));
    expect(change).toHaveBeenCalledWith({
      kind: "change-person-memory-settings",
      expectedVersion: 1,
      settings: { enabled: false, pastThreadSearch: true, excludedProjectIds: [] },
    });
  });

  it("keeps the local draft and shows the newer shared entry after a conflict", async () => {
    const user = userEvent.setup();
    const computer = { id: "cc000000-0000-4000-8000-000000000004", name: "Desktop" };
    const sharedView = (content: string, revision: number) =>
      view({
        sync: {
          role: "replica",
          availableComputers: [computer],
          enrolledComputers: [computer],
          entries: [
            {
              id: ENTRY,
              kind: "preference",
              content,
              updatedAt: "2026-11-01T10:00:00.000Z",
              revision,
              computers: ["Desktop"],
            },
          ],
          revision,
          pending: false,
          pendingErasure: false,
          lastErasureRevision: 0,
          atCapacity: false,
          pendingComputers: [],
          unconfirmedComputers: [],
        },
      });
    const read = vi.fn(async () => sharedView("Prefers CSV.", 4));
    read
      .mockResolvedValueOnce(sharedView("Prefers CSV.", 4))
      .mockResolvedValue(sharedView("Prefers parquet.", 5));
    const change = vi.fn(async (): Promise<PersonMemoryResult> => ({
      kind: "person-memory-refused",
      reason: "stale-version",
      message: "Memory changed.",
    }));
    render(<PersonMemorySettings client={{ read, change }} projectNames={projectNames} />);
    expect(await screen.findByText("Preference. Learned on Desktop.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const input = screen.getByRole("textbox", { name: "Memory text" });
    await user.clear(input);
    await user.type(input, "Prefers plain text.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(change).toHaveBeenCalledWith({
      kind: "edit-person-memory-entry",
      entryId: ENTRY,
      content: "Prefers plain text.",
      syncRevision: 4,
    });
    expect(await screen.findByText("The shared entry now says “Prefers parquet.”")).toBeVisible();
    expect(input).toHaveValue("Prefers plain text.");
    await user.click(screen.getByRole("button", { name: "Save over current" }));
    expect(change).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncRevision: 5, content: "Prefers plain text." }),
    );
  });

  it("focuses the enrollment picker and enrolled computers from their Settings links", async () => {
    const laptop = { id: "cc000000-0000-4000-8000-000000000004", name: "Laptop" };
    const studio = { id: "cc000000-0000-4000-8000-000000000005", name: "Studio" };
    const desktop = { id: "cc000000-0000-4000-8000-000000000006", name: "Desktop" };
    const { client } = fakeClient(
      view({
        sync: {
          role: "primary",
          availableComputers: [laptop, studio, desktop],
          enrolledComputers: [laptop, studio],
          entries: [],
          revision: 1,
          pending: false,
          pendingErasure: false,
          lastErasureRevision: 0,
          atCapacity: false,
          pendingComputers: [],
          unconfirmedComputers: [],
        },
      }),
    );
    const page = render(
      <PersonMemorySettings
        client={client}
        focusedSetting="person-memory-sync-enroll"
        projectNames={projectNames}
      />,
    );
    const combobox = await screen.findByRole("combobox", { name: "Computer to allow" });
    await waitFor(() => {
      expect(combobox).toHaveFocus();
    });

    page.rerender(
      <PersonMemorySettings
        client={client}
        focusedSetting="person-memory-sync-computer"
        projectNames={projectNames}
      />,
    );
    const row = screen.getByRole("group", { name: "Laptop setting" });
    await waitFor(() => {
      expect(within(row).getByRole("button", { name: "Remove" })).toHaveFocus();
    });
  });

  it("says memory lives on the host where no client reaches it", () => {
    render(<PersonMemorySettings client={undefined} projectNames={projectNames} />);
    expect(screen.getByText("Memory is shown on the computer running Octant only.")).toBeVisible();
    // The notes are on that computer, not on the one this page is read on.
    expect(screen.queryByText(/this computer/)).toBeNull();
  });

  it("explains direct enrollment when no computer is linked for memory", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(
      view({
        sync: {
          role: "off",
          availableComputers: [],
          enrolledComputers: [],
          entries: [],
          revision: 0,
          pending: false,
          pendingErasure: false,
          lastErasureRevision: 0,
          atCapacity: false,
          pendingComputers: [],
          unconfirmedComputers: [],
        },
      }),
    );
    render(<PersonMemorySettings client={client} projectNames={projectNames} />);

    await user.click(await screen.findByLabelText("More about Shared memory"));
    expect(await screen.findByText(/Allow memory sync.*Settings › Memory/i)).toBeVisible();
    expect(screen.queryByText(/join.*hub/i)).not.toBeInTheDocument();
  });

  describe("while sync is off", () => {
    const studio = { id: "cc000000-0000-4000-8000-000000000005", name: "Studio" };
    const shared = (sync: Readonly<Record<string, unknown>> = {}) =>
      view({
        sync: {
          role: "off",
          availableComputers: [studio],
          enrolledComputers: [],
          entries: [],
          revision: 0,
          pending: false,
          pendingErasure: false,
          lastErasureRevision: 0,
          atCapacity: false,
          pendingComputers: [],
          unconfirmedComputers: [],
          ...sync,
        },
      });

    it("says so and turns it on in one row, then leaves focus on turning it off", async () => {
      const user = userEvent.setup();
      const { client, change } = fakeClient(shared());
      change.mockResolvedValue(shared({ role: "replica", enrolledComputers: [studio] }));
      render(
        <PersonMemorySettings
          client={client}
          focusedSetting="person-memory-sync-enroll"
          projectNames={projectNames}
        />,
      );
      const row = await screen.findByRole("group", { name: "Shared memory setting" });
      expect(screen.queryByText("Choose where shared memory is kept")).toBeNull();
      expect(row).toHaveAccessibleDescription(
        expect.stringContaining(
          "Off here; choose one of your computers to keep the redacted notes they share.",
        ),
      );
      const choice = within(row).getByRole("combobox", {
        name: "Computer that keeps shared memory",
      });
      // The link to choosing computers lands here.
      await waitFor(() => expect(row).toContainElement(document.activeElement as HTMLElement));
      await user.click(choice);
      await user.click(await screen.findByRole("option", { name: "Studio" }));
      await user.click(within(row).getByRole("button", { name: "Enable sync" }));
      expect(change).toHaveBeenCalledWith({
        kind: "configure-person-memory-sync",
        role: "replica",
        computers: [studio.id],
      });
      const off = await within(row).findByRole("button", { name: "Turn off sync" });
      expect(off).toHaveFocus();
    });

    it("names the computer a waiting erasure is for", async () => {
      const { client } = fakeClient(
        shared({ pendingErasure: true, unconfirmedComputers: ["Studio"] }),
      );
      render(<PersonMemorySettings client={client} projectNames={projectNames} />);
      expect(
        await screen.findByText("Off here; reconnect to Studio to deliver a pending erasure."),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Enable sync" })).toBeVisible();
    });

    it("says where to turn it on in a window that may not", async () => {
      const { client } = fakeClient(shared({ canConfigure: false }));
      render(<PersonMemorySettings client={client} projectNames={projectNames} />);
      const row = await screen.findByRole("group", { name: "Shared memory setting" });
      expect(
        within(row).getByText("Off here; turn it on in a window on the computer itself."),
      ).toBeVisible();
      expect(within(row).queryByRole("button")).toBeNull();
    });

    it("keeps where the notes go behind the details mark", async () => {
      const user = userEvent.setup();
      const { client } = fakeClient(shared());
      render(<PersonMemorySettings client={client} projectNames={projectNames} />);
      await user.click(await screen.findByLabelText("More about Shared memory"));
      expect(
        screen.getByText(
          "Only your own computers take part, and the notes go between them over a direct private connection.",
        ),
      ).toBeVisible();
    });
  });
});
