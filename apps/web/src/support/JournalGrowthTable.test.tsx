import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import { decodeJournalGrowth } from "@octant/contracts/diagnostics";
import { JournalGrowthTable } from "./JournalGrowthTable";

const days = Array.from(
  { length: 14 },
  (_, index) => `2026-10-${String(3 + index).padStart(2, "0")}`,
);

function clientReading(
  readJournalGrowth: DiagnosticsExportClient["readJournalGrowth"],
): DiagnosticsExportClient {
  return {
    exportEvidence: vi.fn(),
    readJournalGrowth,
    readSupportBundlePreview: vi.fn(),
    exportSupportBundle: vi.fn(),
  };
}

describe("JournalGrowthTable", () => {
  it("shows a row per kind with its 14-day total, plus the journal head and database size", async () => {
    const readJournalGrowth = vi.fn(async () =>
      decodeJournalGrowth({
        generatedAt: "2026-10-16T09:30:00.000Z",
        days,
        kinds: [
          { kind: "chat-thread", counts: [4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3], total: 9 },
          {
            kind: "automation",
            counts: Array.from({ length: 14 }, (_, index) => (index === 13 ? 1 : 0)),
            total: 1,
          },
        ],
        journalHead: 123_456,
        databaseBytes: 5 * 1_024 * 1_024,
      }),
    );
    render(<JournalGrowthTable client={clientReading(readJournalGrowth)} />);

    const summary = await screen.findByText(
      "10 events in 2 kinds · Journal head 123,456 · 5.0 MB database",
    );
    fireEvent.click(summary);
    const rows = screen.getAllByRole("row");
    expect(within(rows[1] as HTMLElement).getByText("Text conversation")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("9")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("Automation")).toBeInTheDocument();
    // The sparkline is decorative; each day's count is in the accessible tree.
    expect(
      within(rows[1] as HTMLElement).getByText(/2026-10-03: 4, 2026-10-04: 0/),
    ).toHaveTextContent(/2026-10-15: 2, 2026-10-16: 3$/);
    expect(screen.getByText(/2026-10-03 to 2026-10-16/)).toBeInTheDocument();
    expect(readJournalGrowth).toHaveBeenCalledOnce();
  });

  it("leaves out the 14-day lines when most kinds draw the same shape", async () => {
    const spike = Array.from({ length: 14 }, (_, index) => (index === 13 ? 1 : 0));
    render(
      <JournalGrowthTable
        client={clientReading(async () =>
          decodeJournalGrowth({
            generatedAt: "2026-10-16T09:30:00.000Z",
            days,
            kinds: [
              { kind: "code-thread", counts: spike.map((count) => count * 5), total: 5 },
              { kind: "artifact-mirror", counts: spike, total: 1 },
            ],
            journalHead: 6,
            databaseBytes: 1_024 * 1_024,
          }),
        )}
      />,
    );
    fireEvent.click(await screen.findByText(/6 events in 2 kinds/));
    expect(screen.queryByRole("columnheader", { name: "14 days" })).toBeNull();
    expect(screen.getByRole("rowheader", { name: /General thread/ })).toHaveTextContent(
      /2026-10-16: 5$/,
    );
  });

  it("distinguishes saved scopes without showing internal names or combining counts", async () => {
    const kinds = [
      "work-thread",
      "work-settings",
      "code-settings",
      "chat-settings",
      "code-checkout",
      "work-artifact",
    ];
    const read = vi.fn(async () =>
      decodeJournalGrowth({
        generatedAt: "2026-10-16T09:30:00.000Z",
        days,
        kinds: kinds.map((kind, index) => ({
          kind,
          counts: days.map((_, day) => (day === 0 ? index + 1 : 0)),
          total: index + 1,
        })),
        journalHead: 21,
        databaseBytes: 512,
      }),
    );
    render(<JournalGrowthTable client={clientReading(read)} focused />);
    const headings = await screen.findAllByRole("rowheader");
    const names = [
      "Folder thread",
      "Folder thread settings",
      "General thread settings",
      "Text conversation settings",
      "Checkout",
      "Artifact",
    ];
    expect(headings).toHaveLength(names.length);
    for (const [index, name] of names.entries()) {
      expect(headings[index]).toHaveTextContent(name);
      expect(headings[index]).not.toHaveTextContent(/^(Chat|Work|Code)\b/);
    }
  });

  it("says so when the host cannot read the journal", async () => {
    render(
      <JournalGrowthTable
        client={clientReading(async () => {
          throw new Error("unavailable");
        })}
      />,
    );
    expect(await screen.findByText("Journal growth could not be read.")).toBeInTheDocument();
  });
});
