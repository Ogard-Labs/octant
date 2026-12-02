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
    expect(screen.getByText(/From “Invoices” \(Work, Shop, 2026-11-01\)/)).toBeVisible();
    expect(screen.getByText(PERSON_MEMORY_FACT)).toBeVisible();
    expect(screen.getByText(PERSON_MEMORY_PROVIDER_NOTE)).toBeVisible();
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
    const change = vi.fn(
      async (): Promise<PersonMemoryResult> => ({
        kind: "person-memory-refused",
        reason: "stale-version",
        message: "Memory changed.",
      }),
    );
    render(<PersonMemorySettings client={{ read, change }} projectNames={projectNames} />);
    expect(await screen.findByText("Learned on Desktop.")).toBeVisible();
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
  });

  it("directs enrollment to Settings › Remote access and Hub when no other Hub computers are available", async () => {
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

    await user.click(await screen.findByLabelText("More about Choose where shared memory is kept"));
    expect(
      await screen.findByText(/Join another computer to your Hub in Settings › Remote access/),
    ).toBeVisible();
    expect(screen.queryByText(/Pair another computer through Computers/)).not.toBeInTheDocument();
  });
});
