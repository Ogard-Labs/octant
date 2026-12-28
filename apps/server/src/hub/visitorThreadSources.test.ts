import {
  type FolderlessAttemptOutcome,
  decodeFolderTurnRequestId,
  type MessageSender,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  folderlessVisitorState,
  codeVisitorState,
  visitorThreadSource,
  workVisitorState,
  type FolderVisitorThreads,
} from "./visitorThreadSources";

const ran = (outcome: FolderlessAttemptOutcome) => ({ outcome, usageLimitStop: false });
const limitStop = { outcome: "waiting", usageLimitStop: true } as const;

describe("a visitor's thread state follows the run, not the messages", () => {
  it("reads a Chat reply still streaming as working, and a turn stopped before it replied as idle", () => {
    expect(folderlessVisitorState([ran("queued")], false)).toBe("working");
    expect(folderlessVisitorState([ran("streaming")], false)).toBe("working");
    expect(folderlessVisitorState([ran("interrupted")], false)).toBe("idle");
    expect(folderlessVisitorState([ran("cancelled")], false)).toBe("idle");
    expect(folderlessVisitorState([ran("failed")], false)).toBe("idle");
    expect(folderlessVisitorState([ran("completed")], false)).toBe("idle");
    expect(folderlessVisitorState([ran("waiting")], false)).toBe("owner-deciding");
    expect(folderlessVisitorState([undefined], false)).toBe("idle");
    expect(folderlessVisitorState([], false)).toBe("idle");
  });

  it("reads a regenerated older Chat reply as working even when the last turn is done", () => {
    expect(folderlessVisitorState([ran("streaming"), ran("completed")], false)).toBe("working");
  });

  it("reads a question from a regenerated older reply as the owner deciding", () => {
    expect(folderlessVisitorState([ran("waiting"), ran("completed")], false)).toBe(
      "owner-deciding",
    );
  });

  it("reads a usage-limit stop as the owner deciding only while it is the last turn's and not released", () => {
    expect(folderlessVisitorState([ran("completed"), limitStop], false)).toBe("owner-deciding");
    expect(folderlessVisitorState([ran("completed"), limitStop], true)).toBe("idle");
    expect(folderlessVisitorState([limitStop, ran("completed")], false)).toBe("idle");
  });

  it("reads a checkout turn still executing as working, and one stopped before it replied as idle", () => {
    expect(codeVisitorState("active", { executing: true, awaitingInput: false })).toBe("working");
    expect(codeVisitorState("active", { executing: false, awaitingInput: false })).toBe("idle");
    expect(codeVisitorState("active", {})).toBe("idle");
    expect(codeVisitorState("active", { executing: false, awaitingInput: true })).toBe(
      "owner-deciding",
    );
    expect(codeVisitorState("waiting", { executing: false })).toBe("owner-deciding");
  });
});

describe("a folder thread as a visitor reads it", () => {
  const idle = { executing: false, awaitingInput: false };

  it("reads a folder turn still executing as working, a question or approval as the owner deciding, and a stopped turn as idle", () => {
    expect(workVisitorState({ executing: true, awaitingInput: false }, undefined, false)).toBe(
      "working",
    );
    expect(workVisitorState({ executing: false, awaitingInput: true }, undefined, false)).toBe(
      "owner-deciding",
    );
    expect(workVisitorState({ executing: true, awaitingInput: true }, undefined, false)).toBe(
      "owner-deciding",
    );
    expect(workVisitorState(idle, undefined, false)).toBe("idle");
  });

  it("reads a usage-limit stop as the owner deciding only while no move to another account released it", () => {
    const parked = { executing: false, awaitingInput: true, waitsOnTurnAlone: true } as const;
    expect(workVisitorState(parked, { usageLimitStop: true }, false)).toBe("owner-deciding");
    expect(workVisitorState(parked, { usageLimitStop: true }, true)).toBe("idle");
    // A released stop does not hide a request that is open beside it.
    expect(
      workVisitorState({ executing: false, awaitingInput: true }, { usageLimitStop: true }, true),
    ).toBe("owner-deciding");
  });

  const unusedConnection = () => {
    throw new Error("A Work read uses no database.");
  };

  function folderThreads(overrides: Partial<FolderVisitorThreads> = {}): FolderVisitorThreads {
    const turn = {
      requestId: decodeFolderTurnRequestId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
      turnId: "turn-1",
      status: "completed",
      transcript: [
        { role: "user", text: "Summarise the contract in /Users/ada/Contracts/acme.pdf" },
        { role: "assistant", text: "It runs for two years." },
      ],
      // Never part of what a visitor reads.
      toolSteps: [{ name: "read_file", state: "completed", message: "TOOL OUTPUT: clause 7" }],
      wroteFiles: { paths: ["/Users/ada/Contracts/summary.md"], truncated: false },
      response: "It runs for two years.",
    } as const;
    return {
      thread: () => ({ title: "Read the Acme contract", lifecycle: "active" }),
      turns: () => [turn],
      liveReplyText: () => undefined,
      activity: () => idle,
      ...overrides,
    };
  }

  it("shows a folder thread's messages and state, and never its tool output or files", () => {
    const source = visitorThreadSource(unusedConnection, () => ({}), folderThreads());
    const read = source.read("work", "11111111-1111-4111-8111-111111111111");
    expect(read).toEqual({
      status: "found",
      title: "Read the Acme contract",
      archived: false,
      state: "idle",
      messages: [
        { role: "person", text: "Summarise the contract in /Users/ada/Contracts/acme.pdf" },
        { role: "agent", text: "It runs for two years." },
      ],
    });
    expect(JSON.stringify(read)).not.toContain("TOOL OUTPUT");
    expect(JSON.stringify(read)).not.toContain("summary.md");
  });

  it("never shows another sender's message as the owner's, nor the frame that names its thread", () => {
    const words = "Use the totals from March.";
    const prompt = `Message from thread "Private budget" (aaaaaaaa-0000-4000-8000-000000000001):\n\n${words}`;
    const readFrom = (from: { readonly sender: MessageSender } | { readonly delivery: object }) =>
      visitorThreadSource(
        unusedConnection,
        () => ({}),
        folderThreads({
          turns: () => [
            {
              requestId: decodeFolderTurnRequestId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
              turnId: "turn-1",
              status: "completed",
              ...from,
              transcript: [
                { role: "user", text: prompt },
                { role: "assistant", text: "Done." },
              ],
            },
          ],
        }),
      ).read("work", "11111111-1111-4111-8111-111111111111");
    const start = prompt.indexOf(words);

    expect(
      readFrom({ sender: { kind: "thread", textAt: { start, end: start + words.length } } }),
    ).toMatchObject({
      messages: [
        { role: "agent", text: `Another thread:\n${words}` },
        { role: "agent", text: "Done." },
      ],
    });
    // A turn Octant started holds the host's own sentence, which can name a
    // thread or an account, whether or not a mailbox message's words are gone.
    // One that brings an agent's result is such a turn, and has no sender.
    for (const wake of [
      { sender: { kind: "wake", textNotKept: true } },
      { sender: { kind: "wake" } },
      { delivery: { kind: "agent-result" } },
    ] satisfies ReadonlyArray<Parameters<typeof readFrom>[0]>)
      expect(readFrom(wake)).toMatchObject({
        messages: [{ role: "agent", text: "Octant:\nCarried this thread on." }, { text: "Done." }],
      });
  });

  it("shows the reply a running folder turn has streamed so far", () => {
    const source = visitorThreadSource(
      unusedConnection,
      () => ({}),
      folderThreads({
        turns: () => [
          {
            requestId: decodeFolderTurnRequestId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            turnId: "turn-1",
            status: "running",
            transcript: [
              { role: "user", text: "Summarise it" },
              { role: "assistant", text: "" },
            ],
          },
        ],
        liveReplyText: () => "It runs for",
        activity: () => ({ executing: true, awaitingInput: false }),
      }),
    );
    expect(source.read("work", "11111111-1111-4111-8111-111111111111")).toMatchObject({
      state: "working",
      messages: [
        { role: "person", text: "Summarise it" },
        { role: "agent", text: "It runs " },
      ],
    });
  });

  it("holds back the word a running Work reply has not finished", () => {
    const readLive = (text: string) =>
      visitorThreadSource(
        unusedConnection,
        () => ({}),
        folderThreads({
          turns: () => [
            {
              requestId: decodeFolderTurnRequestId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
              turnId: "turn-1",
              status: "running",
              transcript: [{ role: "user", text: "Show the secret" }],
            },
          ],
          liveReplyText: () => text,
          activity: () => ({ executing: true, awaitingInput: false }),
        }),
      ).read("work", "11111111-1111-4111-8111-111111111111");

    const partial = readLive("The secret is\nwhsec_abc123");
    expect(partial).toMatchObject({
      messages: [
        { role: "person", text: "Show the secret" },
        { role: "agent", text: "The secret is\n" },
      ],
    });
    expect(JSON.stringify(partial)).not.toContain("whsec_");
    // A reply that is still one unfinished word shows nothing yet.
    expect(readLive("whsec_abc")).toMatchObject({
      messages: [{ role: "person", text: "Show the secret" }],
    });
  });

  it("finds no folder thread that is gone, being deleted, or not a folder thread id", () => {
    const gone = visitorThreadSource(
      unusedConnection,
      () => ({}),
      folderThreads({ thread: () => undefined }),
    );
    expect(gone.read("work", "11111111-1111-4111-8111-111111111111")).toEqual({
      status: "missing",
    });
    const deleting = visitorThreadSource(
      unusedConnection,
      () => ({}),
      folderThreads({ thread: () => ({ title: "Old", lifecycle: "deleting" }) }),
    );
    expect(deleting.read("work", "11111111-1111-4111-8111-111111111111")).toEqual({
      status: "missing",
    });
    expect(
      visitorThreadSource(unusedConnection, () => ({}), folderThreads()).read("work", "not an id"),
    ).toEqual({ status: "missing" });
    expect(
      visitorThreadSource(unusedConnection, () => ({})).read(
        "work",
        "11111111-1111-4111-8111-111111111111",
      ),
    ).toEqual({ status: "missing" });
  });
});
