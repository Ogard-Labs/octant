// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenBesideContext, type OpenBeside } from "../inbox/openBeside";
import { createThreadDrafts, type ThreadDrafts } from "../inbox/threadDrafts";
import { sideChatSourceRow } from "./sideChatRow";
import { useSideChatEntry, useSideChatReturn, type SideChatEntry } from "./useSideChat";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("../ui/haptics", () => ({ hapticFailure: () => {}, hapticSuccess: () => {} }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sidecarThreadId = "00000000-0000-4000-8000-000000000802";
const turnId = "00000000-0000-4000-8000-000000000803";
const attemptId = "00000000-0000-4000-8000-000000000804";
let sourceCount = 0;
const newSource = (): MobileInboxRow => ({
  hostId: "studio",
  mode: "work",
  threadId: `00000000-0000-4000-8000-0000000008${10 + ++sourceCount}`,
  title: "Checklist",
  status: "active",
  freshness: "2026-12-26T09:00:00.000Z",
});

function host(source: MobileInboxRow, status = 200): MobileRemoteTransport {
  return {
    hostId: "studio",
    authenticatedFetch: async ({ body }) => {
      if (status !== 200) return Response.json({ error: "no" }, { status });
      const { kind, requestId } = JSON.parse(String(body)) as Record<string, string>;
      return Response.json(
        kind === "open-side-chat"
          ? {
              kind: "side-chat-opened",
              requestId,
              sidecar: {
                sourceThreadId: source.threadId,
                sourceMode: "work",
                sidecarThreadId,
                title: "Checklist",
                createdAt: "2026-12-26T10:00:00.000Z",
              },
              created: true,
            }
          : {
              kind: "side-chat-draft-prepared",
              requestId,
              reference: {
                sidecarThreadId,
                sourceThreadId: source.threadId,
                sourceMode: "work",
                turnId,
                attemptId,
                answerDigest: "a".repeat(64),
              },
              destination: {
                threadId: source.threadId,
                mode: "work",
                title: "Checklist",
                version: 2,
              },
              text: "Theirs",
              omissions: [],
            },
      );
    },
  };
}

let root: Root;
let entry: SideChatEntry | undefined;
let returned: ReturnType<typeof useSideChatReturn>;
let opened: MobileInboxRow[];
let errors: Array<string | undefined>;
let drafts: ThreadDrafts;

function Harness(props: {
  readonly transport: MobileRemoteTransport;
  readonly row: MobileInboxRow;
  readonly enabled?: boolean;
}) {
  const enabled = props.enabled !== false;
  entry = useSideChatEntry({
    transport: props.transport,
    row: props.row,
    enabled,
    hostLabel: "Studio",
    onOpen: (row) => opened.push(row),
    setError: (message) => errors.push(message),
  });
  returned = useSideChatReturn({
    transport: props.transport,
    row: props.row,
    hostKeyFingerprint: "key",
    enabled,
    drafts,
  });
  return null;
}
const render = (props: Parameters<typeof Harness>[0], beside?: OpenBeside) =>
  act(async () =>
    root.render(
      createElement(OpenBesideContext.Provider, { value: beside }, createElement(Harness, props)),
    ),
  );

beforeEach(() => {
  opened = [];
  errors = [];
  drafts = createThreadDrafts();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

describe("a thread's Side Chat on the phone", () => {
  it("opens as a conversation that names its thread and leads back to it", async () => {
    const source = newSource();
    const transport = host(source);
    await render({ transport, row: source });
    expect(entry?.label).toBe("Side Chat");
    await act(async () => entry?.open());
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ mode: "chat", threadId: sidecarThreadId });
    expect(sideChatSourceRow(opened[0]!)).toMatchObject({
      mode: "work",
      threadId: source.threadId,
      title: "Checklist",
    });
    await render({ transport, row: source });
    expect(entry?.label).toBe("Reopen Side Chat");
    // A Side Chat has none of its own.
    await render({ transport, row: opened[0]! });
    expect(entry).toBeUndefined();
  });

  it("opens beside the thread where the stage has room for two", async () => {
    const source = newSource();
    const besideRows: MobileInboxRow[] = [];
    await render(
      { transport: host(source), row: source },
      { mainKey: `studio:work:${source.threadId}`, open: (row) => besideRows.push(row) },
    );
    await act(async () => entry?.open());
    expect(opened).toEqual([]);
    expect(besideRows[0]?.threadId).toBe(sidecarThreadId);
  });

  it("is not offered to a phone that may not open one, and says when the computer is too old", async () => {
    const source = newSource();
    await render({ transport: host(source), row: source, enabled: false });
    expect(entry).toBeUndefined();
    await render({ transport: host(source, 404), row: source });
    await act(async () => entry?.open());
    expect(opened).toEqual([]);
    expect(errors.at(-1)).toBe("Update Octant on Studio to open a Side Chat here.");
  });

  it("puts a finished reply after the source's own words once, and sends nothing", async () => {
    const source = newSource();
    const key = `key:studio:work:${source.threadId}`;
    drafts.keep(key, "Mine");
    const row: MobileInboxRow = {
      ...source,
      mode: "chat",
      threadId: sidecarThreadId,
      sideChat: { mode: "work", threadId: source.threadId, title: "Checklist" },
    };
    await render({ transport: host(source), row });
    expect(returned.actionsFor({ removedTurns: 0 })).toEqual([]);
    const [use] = returned.actionsFor({ removedTurns: 0, reply: { turnId, attemptId } });
    expect(use?.label).toBe("Use in source draft");
    await act(async () => use?.onPress());
    expect(drafts.read(key)).toBe("Mine\n\nTheirs");
    expect(drafts.readSideChatReturns(key)).toHaveLength(1);
    expect(returned.notice).toContain("Nothing was sent or queued.");
    await act(async () => use?.onPress());
    expect(drafts.read(key)).toBe("Mine\n\nTheirs");
    expect(returned.notice).toContain("already in the source draft");
  });
});
