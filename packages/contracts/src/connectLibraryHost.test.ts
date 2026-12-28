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
const answerWith = (more: object) => () =>
  decodeConnectLibraryHostAnswer({ status: "ok", library: status, ...more });

describe("what a window asks of the library on its computer", () => {
  it("deletes one artifact by its id, and nothing without one", () => {
    const command = { kind: "delete-artifact", canvasId };
    expect(decodeConnectLibraryHostCommand(command)).toEqual(command);
    for (const canvas of [undefined, "", "all", "10000000"]) {
      expect(() =>
        decodeConnectLibraryHostCommand({ kind: "delete-artifact", canvasId: canvas }),
      ).toThrow();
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
        { canvasId, title: "Launch review", versions: 3, bytes: 12_288 },
        { canvasId, isPurged: true, versions: 0, bytes: 4_096 },
      ],
      others: { artifacts: 2, bytes: 8_192 },
    };
    expect(answerWith({ room: listed })()).toMatchObject({ room: listed });
    expect(
      answerWith({ room: { ...room, artifacts: [{ canvasId, versions: 1, bytes: 0 }] } }),
    ).toThrow();
    expect(answerWith({ room: { ...room, others: { artifacts: 0, bytes: 0 } } })).toThrow();
  });

  it("lists no more than it says", () => {
    const one = { canvasId, versions: 1, bytes: 4_096 };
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
