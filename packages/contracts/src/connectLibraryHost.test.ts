import { describe, expect, it } from "vitest";
import {
  CONNECT_LIBRARY_HOST_MOST_LISTED,
  decodeConnectLibraryHostAnswer,
  decodeConnectLibraryHostCommand,
  decodeConnectLibraryHostStatus,
} from "./connectLibraryHost";

const canvasId = "10000000-0000-4000-8000-000000000001";
const status = {
  standing: "in-step",
  waiting: 0,
  computers: [],
  code: { kind: "unread" },
  earlier: 0,
};
const room = { artifacts: [], ownBytes: 0, goingBytes: 0, shutBytes: 0 };
const one = { canvasId, versions: 1, mark: "m", bytes: 4_096 };
const answerWith = (more: object) => () =>
  decodeConnectLibraryHostAnswer({ status: "ok", library: status, ...more });

describe("what a window asks of the library on its computer", () => {
  it("deletes one artifact by its id, as it was listed, and nothing without that", () => {
    const command = { kind: "delete-artifact", canvasId, mark: "m" };
    expect(decodeConnectLibraryHostCommand(command)).toEqual(command);
    for (const wrong of [
      ...[undefined, "", "all", "10000000"].map((canvas) => ({ canvasId: canvas })),
      ...[undefined, "", "m".repeat(65)].map((mark) => ({ mark })),
    ]) {
      expect(() => decodeConnectLibraryHostCommand({ ...command, ...wrong })).toThrow();
    }
    expect(() => decodeConnectLibraryHostCommand({ kind: "delete-artifact" })).toThrow();
  });

  it("says that the person knows how little room is left", () => {
    for (const level of ["low", "full"]) {
      const command = { kind: "room-said", level };
      expect(decodeConnectLibraryHostCommand(command)).toEqual(command);
    }
    expect(() => decodeConnectLibraryHostCommand({ kind: "room-said", level: "some" })).toThrow();
    expect(() => decodeConnectLibraryHostCommand({ kind: "room-said" })).toThrow();
  });
});

describe("what a window is told about room", () => {
  it("is how much is used, and from when on that is worth a word", () => {
    const space = { bytes: 80, mostBytes: 100 };
    for (const each of [
      space,
      { ...space, level: "low" },
      { ...space, level: "full", isSaid: true },
    ]) {
      expect(decodeConnectLibraryHostStatus({ ...status, space: each }).space).toEqual(each);
    }
    expect(() =>
      decodeConnectLibraryHostStatus({ ...status, space: { ...space, isSaid: false } }),
    ).toThrow();
  });

  it("lists artifacts with what they take up, also where nothing here says what one is called", () => {
    const listed = {
      ...room,
      artifacts: [
        { ...one, title: "Launch review", versions: 3 },
        { ...one, isPurged: true, versions: 0 },
      ],
      others: { artifacts: 2, bytes: 8_192 },
      keptBytes: 4_096,
    };
    expect(answerWith({ room: listed })()).toMatchObject({ room: listed });
    for (const wrong of [{ bytes: 0 }, { mark: undefined }]) {
      expect(answerWith({ room: { ...room, artifacts: [{ ...one, ...wrong }] } })).toThrow();
    }
    expect(answerWith({ room: { ...room, others: { artifacts: 0, bytes: 0 } } })).toThrow();
    expect(answerWith({ room: { ...room, keptBytes: 0 } })).toThrow();
  });

  it("lists no more than it says", () => {
    const many = (count: number) =>
      answerWith({ room: { ...room, artifacts: Array.from({ length: count }, () => one) } });
    expect(many(CONNECT_LIBRARY_HOST_MOST_LISTED)).not.toThrow();
    expect(many(CONNECT_LIBRARY_HOST_MOST_LISTED + 1)).toThrow();
  });

  it("knows whether what was deleted is gone", () => {
    for (const deletion of ["done", "waits", "partly"]) {
      expect(answerWith({ deletion })()).toMatchObject({ deletion });
    }
    expect(answerWith({ deletion: "gone" })).toThrow();
  });
});
