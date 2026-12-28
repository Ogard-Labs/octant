import { describe, expect, it } from "vitest";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import {
  heldFromWaiting,
  heldToWait,
  newThreadToWait,
  waitingStartTitle,
  type NewThreadDraftToWait,
} from "./waitingNewThread";

const nothing = {
  terminal: false,
  coordinator: false,
  check: false,
  branch: false,
  todo: false,
  issue: false,
  unanswered: false,
};
const draft = (fields: Partial<NewThreadDraftToWait> = {}): NewThreadDraftToWait => ({
  mode: THREAD_ROUTE.checkout,
  ownFolder: false,
  project: { projectId: "p1", name: "Octant" },
  model: { providerInstanceId: "prov", modelId: "m1" },
  modelOptionValues: { effort: "high" },
  workspace: "managed-worktree",
  needsComputer: nothing,
  ...fields,
});
const ids = () => {
  let count = 0;
  return () => `id-${(count += 1)}`;
};

describe("a new thread that waits", () => {
  it("holds the mode, Project and settings the draft held, under an id of its own", () => {
    expect(newThreadToWait(draft(), ids())).toEqual({
      status: "ready",
      mode: THREAD_ROUTE.checkout,
      threadId: "id-1",
      start: {
        providerInstanceId: "prov",
        modelId: "m1",
        modelOptionValues: { effort: "high" },
        projectId: "p1",
        projectName: "Octant",
        workspace: "managed-worktree",
      },
    });
    expect(newThreadToWait(draft({ mode: THREAD_ROUTE.folder }), ids())).not.toHaveProperty(
      "start.workspace",
    );
    expect(
      newThreadToWait(
        draft({
          mode: THREAD_ROUTE.text,
          project: undefined,
          model: undefined,
          modelOptionValues: {},
        }),
        ids(),
      ),
    ).toEqual({ status: "ready", mode: THREAD_ROUTE.text, threadId: "id-1", start: {} });
    // The folder's id is fixed too, so a second try finds the first one's folder.
    expect(
      newThreadToWait(
        draft({ mode: THREAD_ROUTE.folder, ownFolder: true, project: undefined }),
        ids(),
      ),
    ).toMatchObject({
      mode: THREAD_ROUTE.checkout,
      threadId: "id-1",
      start: { projectId: "id-2", ownFolder: true },
    });
  });

  it.each(Object.keys(nothing) as Array<keyof typeof nothing>)(
    "does not wait with a part only the computer can answer: %s",
    (need) => {
      expect(
        newThreadToWait(draft({ needsComputer: { ...nothing, [need]: true } }), ids()),
      ).toEqual({ status: "refused", why: WAITING_FILES_COPY.notWhileAway[need] });
    },
  );

  it.each([THREAD_ROUTE.folder, THREAD_ROUTE.checkout])(
    "requires an available Project before keeping a %s draft for delivery",
    (mode) => {
      expect(newThreadToWait(draft({ mode, project: undefined }), ids())).toEqual({
        status: "refused",
        why: "Choose an available Project on this computer first.",
      });
    },
  );

  it("takes the page's files along and brings them back", () => {
    const held = [
      { id: "a", displayName: "a.pdf", mediaType: "application/pdf", uri: "file:///a" },
      { id: "b", displayName: "b.png", mediaType: "image/png", bytes: new Uint8Array([1]) },
    ];
    expect(heldFromWaiting(heldToWait(held))).toEqual(held);
  });

  it("names a pending thread by its Project when available", () => {
    expect(waitingStartTitle({ mode: THREAD_ROUTE.text, start: {} })).toBe("New thread");
    expect(waitingStartTitle({ mode: THREAD_ROUTE.folder, start: {} })).toBe("New thread");
    expect(waitingStartTitle({ mode: THREAD_ROUTE.checkout, start: { ownFolder: true } })).toBe(
      "New thread",
    );
    expect(
      waitingStartTitle({ mode: THREAD_ROUTE.checkout, start: { projectName: "Octant" } }),
    ).toBe("New thread in Octant");
  });
});
