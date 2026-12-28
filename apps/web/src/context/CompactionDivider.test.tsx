import type { ContextClient } from "@octant/client-runtime/context-client";
import {
  decodeContextCompactionReceipt,
  decodeContextCompactionRecord,
  decodeContextSubjectRef,
  type ContextCompactionCause,
  type ContextSubjectRef,
} from "@octant/contracts/context";
import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import { placeCompactions } from "./CompactionDivider";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "./composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "./contextFixtures";
import { compactionResultLine } from "./sessionCompactionPresentation";
import type { SessionCompactionController } from "./useSessionCompaction";

const subject = contextFixture().subject;
const NAMES = { provider: () => "Codex", model: () => undefined };

function receipt(options: {
  readonly id: string;
  readonly trigger: "requested" | "automatic";
  readonly completedAt: string;
  readonly cause?: ContextCompactionCause;
  readonly requestedAt?: string;
  readonly background?: true;
}) {
  return decodeContextCompactionReceipt({
    compactionId: options.id,
    subject,
    executor: {
      kind: "runtime",
      driverKind: "codex",
      providerInstanceId: contextFixture().modelLimits.providerInstanceId,
    },
    trigger: options.trigger,
    ...(options.requestedAt === undefined ? {} : { requestedAt: options.requestedAt }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
    ...(options.background === undefined ? {} : { background: options.background }),
    tokensBefore: { kind: "known", tokens: 52_000, accuracy: "provider-reported" },
    tokensAfter: { kind: "known", tokens: 10_800, accuracy: "provider-reported" },
    tokensFreed: { kind: "measured", tokens: 41_200, accuracy: "provider-reported" },
    summary: { visibility: "runtime-only" },
    usage: { kind: "unreported" },
    completedAt: options.completedAt,
  });
}

const manual = receipt({
  id: "60000000-0000-4000-8000-000000000001",
  trigger: "requested",
  completedAt: "2026-07-18T10:30:00.000Z",
});
const automatic = receipt({
  id: "60000000-0000-4000-8000-000000000002",
  trigger: "automatic",
  completedAt: "2026-07-18T11:30:00.000Z",
});

interface Row {
  readonly id: string;
  readonly at?: string;
}

const rows: ReadonlyArray<Row> = [
  { id: "a", at: "2026-07-18T10:00:00.000Z" },
  { id: "b", at: "2026-07-18T11:00:00.000Z" },
  { id: "c", at: "2026-07-18T12:00:00.000Z" },
];

function rowAt(row: Row): string | undefined {
  return row.at;
}

describe("placeCompactions", () => {
  it("puts each compaction before the first row that ended after it", () => {
    const placed = placeCompactions(rows, [manual, automatic], rowAt);
    expect([...placed.before.keys()]).toEqual([1, 2]);
    expect(placed.trailing).toEqual([]);
  });

  it("leaves out a compaction that predates the loaded rows and trails one after them", () => {
    const early = receipt({
      id: "60000000-0000-4000-8000-000000000003",
      trigger: "requested",
      completedAt: "2026-07-18T09:00:00.000Z",
    });
    const late = receipt({
      id: "60000000-0000-4000-8000-000000000004",
      trigger: "requested",
      completedAt: "2026-07-18T13:00:00.000Z",
    });
    const placed = placeCompactions(rows, [early, late], rowAt);
    expect(placed.before.size).toBe(0);
    expect(placed.trailing).toEqual([late]);
  });

  it("gives a row without a time the time of the row before it", () => {
    const placed = placeCompactions(
      [
        { id: "a", at: "2026-07-18T10:00:00.000Z" },
        { id: "reply" },
        { id: "c", at: "2026-07-18T12:00:00.000Z" },
      ],
      [automatic],
      rowAt,
    );
    expect([...placed.before.keys()]).toEqual([2]);
  });
});

describe("compaction divider in a transcript", () => {
  const otherSubject = decodeContextSubjectRef({
    aggregateType: "thread.checkout",
    aggregateId: "70000000-0000-4000-8000-000000000009",
  });
  const otherReceipt = decodeContextCompactionReceipt({
    ...manual,
    compactionId: "60000000-0000-4000-8000-000000000009",
    subject: otherSubject,
    trigger: "automatic",
  });

  function clientFor(byThread: ReadonlyMap<string, ReturnType<typeof receipt>[]>): ContextClient {
    return {
      readCompaction: vi.fn(async (asked: ContextSubjectRef) =>
        compactionStateFixture(asked, {
          completedCompactions: byThread.get(String(asked.aggregateId)) ?? [],
        }),
      ),
    } as unknown as ContextClient;
  }

  function pane(thread: ContextSubjectRef, label: string) {
    return (
      <section aria-label={label}>
        <TranscriptWindow
          compactionSubject={thread}
          itemAt={rowAt}
          itemKey={(row) => row.id}
          items={rows}
          listLabel={label}
          renderItem={(row) => <p>{`Row ${row.id}`}</p>}
          restoreKey={label}
        />
      </section>
    );
  }

  function renderPanes(client: ContextClient, activeEnabled = true) {
    // The shell's controller answers for the active pane's thread only.
    const controller: SessionCompactionController = {
      state: compactionStateFixture(subject, { completedCompactions: [manual] }),
      starting: false,
      stateUnknown: false,
      compact: vi.fn(async () => undefined),
      compactFirst: vi.fn(async () => "started" as const),
    };
    return render(
      <ComposerContextMeterProvider
        compaction={{
          controller,
          client,
          names: { provider: () => "Codex", model: () => undefined },
        }}
        status="not-planned"
      >
        <ComposerContextMeterGate enabled={activeEnabled}>
          {pane(subject, "Active pane")}
        </ComposerContextMeterGate>
        <ComposerContextMeterGate enabled={false}>
          {pane(otherSubject, "Background pane")}
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
  }

  it("marks a requested and an automatic compaction where they happened", async () => {
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [manual, automatic]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted · 41.2K freed · summary by Codex",
      "Compacted automatically by Codex · 41.2K freed",
    ]);
    const [first] = dividers;
    if (first === undefined) throw new Error("The requested compaction has a divider");
    // The divider sits above row b, the first row that ended after it.
    expect(first.compareDocumentPosition(pane.getByText("Row b"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("says which rule compacted the thread and how full the window was", async () => {
    const ruled = receipt({
      id: "60000000-0000-4000-8000-000000000003",
      trigger: "requested",
      completedAt: "2026-07-18T11:30:00.000Z",
      cause: { kind: "window-fill", filledPercent: 91, thresholdPercent: 85 },
    });
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [ruled]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted automatically · window 91% full · 41.2K freed · summary by Codex",
    ]);
  });

  it("says a compaction ran in the background when nothing waited for it", async () => {
    const background = receipt({
      id: "60000000-0000-4000-8000-000000000005",
      trigger: "requested",
      completedAt: "2026-07-18T11:30:00.000Z",
      cause: { kind: "window-fill", filledPercent: 91, thresholdPercent: 85 },
      background: true,
    });
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [background]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted in the background · window 91% full · 41.2K freed · summary by Codex",
    ]);
  });

  it("says how long the thread was quiet when the idle rule compacted it", async () => {
    const quiet = receipt({
      id: "60000000-0000-4000-8000-000000000004",
      trigger: "requested",
      completedAt: "2026-07-18T11:30:00.000Z",
      cause: { kind: "idle", idleMinutes: 31, thresholdMinutes: 30 },
    });
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [quiet]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted automatically · idle 31 min · 41.2K freed · summary by Codex",
    ]);
  });

  it("says the person compacted on return, and how long ago the cache expired", async () => {
    const returned = receipt({
      id: "60000000-0000-4000-8000-000000000005",
      trigger: "requested",
      completedAt: "2026-07-18T11:30:00.000Z",
      cause: { kind: "returned", cacheExpiredMinutes: 125 },
    });
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [returned]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted when you returned · cache expired 2 h ago · 41.2K freed",
    ]);
  });

  it("says how long a compaction held the thread", async () => {
    const held = receipt({
      id: "60000000-0000-4000-8000-000000000005",
      trigger: "requested",
      requestedAt: "2026-07-18T11:29:48.000Z",
      completedAt: "2026-07-18T11:30:00.000Z",
      cause: { kind: "window-fill", filledPercent: 91, thresholdPercent: 85 },
    });
    renderPanes(clientFor(new Map([[String(subject.aggregateId), [held]]])));

    const pane = within(screen.getByRole("region", { name: "Active pane" }));
    const dividers = await pane.findAllByRole("separator");
    expect(dividers.map((divider) => divider.textContent)).toEqual([
      "Compacted automatically · window 91% full · 41.2K freed · summary by Codex · held 12 s",
    ]);
  });

  it.each([
    [400, "held 0.4 s"],
    [59_900, "held 59 s"],
    [65_000, "held 1 min 5 s"],
    [3_720_000, "held 1 h 2 min"],
  ])("words a hold of %i ms as %s", (milliseconds, words) => {
    const completedAt = "2026-07-18T12:00:00.000Z";
    const line = compactionResultLine(
      {
        status: "completed",
        receipt: receipt({
          id: "60000000-0000-4000-8000-000000000006",
          trigger: "requested",
          requestedAt: new Date(Date.parse(completedAt) - milliseconds).toISOString(),
          completedAt,
        }),
      },
      NAMES,
    );
    expect(line.endsWith(` · ${words}`)).toBe(true);
  });

  it("leaves the hold out when the start is unknown or later than the end", () => {
    const backwards = receipt({
      id: "60000000-0000-4000-8000-000000000007",
      trigger: "requested",
      requestedAt: "2026-07-18T12:00:01.000Z",
      completedAt: "2026-07-18T12:00:00.000Z",
    });
    for (const shown of [manual, backwards]) {
      expect(compactionResultLine({ status: "completed", receipt: shown }, NAMES)).not.toContain(
        "held",
      );
    }
  });

  it("says how long a failed compaction held the thread, unless a restart ended it", () => {
    const failed = (reason: "timed-out" | "interrupted") =>
      compactionResultLine(
        decodeContextCompactionRecord({
          status: "failed",
          compactionId: "60000000-0000-4000-8000-000000000008",
          executor: manual.executor,
          reason,
          sessionMayHaveChanged: false,
          requestedAt: "2026-07-18T11:58:00.000Z",
          failedAt: "2026-07-18T12:00:00.000Z",
        }),
        NAMES,
      );
    expect(failed("timed-out")).toBe("Couldn't compact: it took too long · held 2 min 0 s.");
    // The host was closed for part of that span, so it is not time the thread waited.
    expect(failed("interrupted")).toBe("Couldn't compact: Octant restarted while it ran.");
  });

  it("shows each pane the compactions of its own thread, active or not", async () => {
    renderPanes(
      clientFor(
        new Map([
          [String(subject.aggregateId), [manual]],
          [String(otherSubject.aggregateId), [otherReceipt]],
        ]),
      ),
    );

    const active = within(screen.getByRole("region", { name: "Active pane" }));
    const background = within(screen.getByRole("region", { name: "Background pane" }));
    expect((await active.findAllByRole("separator")).map((d) => d.textContent)).toEqual([
      "Compacted · 41.2K freed · summary by Codex",
    ]);
    expect((await background.findAllByRole("separator")).map((d) => d.textContent)).toEqual([
      "Compacted automatically by Codex · 41.2K freed",
    ]);
  });

  it("shows a pane no divider when only another thread was compacted", async () => {
    const client = clientFor(new Map([[String(subject.aggregateId), [manual]]]));
    renderPanes(client);

    const active = within(screen.getByRole("region", { name: "Active pane" }));
    await active.findAllByRole("separator");
    const background = within(screen.getByRole("region", { name: "Background pane" }));
    expect(background.queryAllByRole("separator")).toEqual([]);
  });

  it("shows a compaction journaled in a turn that was already listed", async () => {
    const byThread = new Map<string, ReturnType<typeof receipt>[]>();
    const client = clientFor(byThread);
    const view = (items: ReadonlyArray<Row>) => (
      <ComposerContextMeterProvider
        compaction={{
          controller: {
            starting: false,
            stateUnknown: false,
            compact: vi.fn(async () => undefined),
            compactFirst: vi.fn(async () => "started" as const),
          },
          client,
          names: { provider: () => "Codex", model: () => undefined },
        }}
        status="not-planned"
      >
        <TranscriptWindow
          compactionSubject={otherSubject}
          itemAt={rowAt}
          itemKey={(row) => row.id}
          items={items}
          listLabel="Background"
          renderItem={(row) => <p>{`Row ${row.id}`}</p>}
          restoreKey="background"
        />
      </ComposerContextMeterProvider>
    );
    const view1 = render(view(rows));
    await waitFor(() => expect(client.readCompaction).toHaveBeenCalledTimes(1));
    expect(screen.queryAllByRole("separator")).toEqual([]);

    // The turn keeps its place and its count; only its time moves on.
    byThread.set(String(otherSubject.aggregateId), [otherReceipt]);
    view1.rerender(
      view(rows.map((row) => (row.id === "c" ? { ...row, at: "2026-07-18T12:45:00.000Z" } : row))),
    );

    expect(await screen.findAllByRole("separator")).toHaveLength(1);
  });

  it("shows no divider for a thread that was never compacted", async () => {
    const client = clientFor(new Map());
    renderPanes(client);
    await waitFor(() => expect(client.readCompaction).toHaveBeenCalledTimes(2));
    expect(screen.queryAllByRole("separator")).toEqual([]);
  });
});
