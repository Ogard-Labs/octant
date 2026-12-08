import {
  decodeProductFeedbackNote,
  decodeWindowId,
  type ProductFeedbackNote,
} from "@octant/contracts";
import { formatBrowserElementSnapshot } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import {
  ProductFeedbackError,
  ProductFeedbackService,
  type ProductFeedbackServiceOptions,
} from "./productFeedbackService";

const ids = {
  note: "11111111-1111-4111-8111-111111111111",
  thread: "22222222-2222-4222-8222-222222222222",
  context: "33333333-3333-4333-8333-333333333333",
  content: "44444444-4444-4444-8444-444444444444",
  actor: "55555555-5555-4555-8555-555555555555",
  window: "66666666-6666-4666-8666-666666666666",
  operation: "77777777-7777-4777-8777-777777777777",
};

const now = "2026-08-18T09:00:00.000Z";
const windowId = ids.window as never;
const crop = `data:image/jpeg;base64,${"A".repeat(32)}=`;

const described = {
  status: "described" as const,
  element: {
    selector: "main > button:nth-of-type(2)",
    role: "button",
    accessibleName: "Save changes",
    text: "Save changes",
    bounds: { x: 0.25, y: 0.5, width: 0.1, height: 0.05 },
  },
  cropDataUrl: crop,
  url: "https://localhost:5173/settings",
  title: "Settings",
};

const capture = {
  kind: "capture-product-feedback",
  threadId: ids.thread,
  mode: "code",
  contextId: ids.context,
  point: { x: 0.3, y: 0.52 },
  comment: "This button is off by a few pixels.",
} as const;

function storedNote(overrides: Record<string, unknown> = {}): ProductFeedbackNote {
  return decodeProductFeedbackNote({
    id: ids.note,
    threadId: ids.thread,
    mode: "code",
    comment: "This button is off by a few pixels.",
    element: {
      kind: "browser-element",
      selector: "main > button:nth-of-type(2)",
      bounds: { x: 0.25, y: 0.5, width: 0.1, height: 0.05 },
    },
    provenance: {
      comment: { origin: "user", sourceLabel: "product-feedback-comment" },
      element: { origin: "external-content", sourceLabel: "browser-page" },
    },
    lifecycle: "pending",
    capturedAt: now,
    version: 1,
    updatedAt: now,
    ...overrides,
  });
}

function harness(
  options: {
    readonly notes?: ReadonlyArray<ProductFeedbackNote>;
    readonly observation?: Awaited<
      ReturnType<ProductFeedbackServiceOptions["browser"]["describePoint"]>
    >;
    readonly canAccess?: boolean;
    readonly cropThrows?: boolean;
    readonly recordExternalContentIngestion?: ProductFeedbackServiceOptions["recordExternalContentIngestion"];
    readonly current?: () => boolean;
    readonly mode?: "work" | "code";
  } = {},
) {
  const stored = new Map<string, ProductFeedbackNote>(
    (options.notes ?? []).map((note) => [String(note.id), note]),
  );
  const journal = { append: vi.fn() };
  const describePoint = vi.fn(
    async (_input: Parameters<ProductFeedbackServiceOptions["browser"]["describePoint"]>[0]) =>
      options.observation ?? described,
  );
  const service = new ProductFeedbackService({
    journal,
    transaction: (body) => body(),
    browser: { describePoint },
    crops: {
      put: vi.fn(() => {
        if (options.cropThrows === true) throw new Error("no room");
        return { contentId: ids.content, digest: "a".repeat(64), byteLength: 64 };
      }),
      read: () => crop,
    },
    readNote: (noteId) => stored.get(String(noteId)),
    readNotes: (threadId) =>
      [...stored.values()].filter((note) => String(note.threadId) === String(threadId)),
    canAccessThread: async () => options.canAccess ?? true,
    resolveThread: async () => ({
      mode: options.mode ?? "code",
      current: options.current ?? (() => true),
    }),
    recordExternalContentIngestion:
      options.recordExternalContentIngestion ??
      (() => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
      })),
    uuid: () => ids.note,
    clock: () => now,
    actor: { kind: "local-user", actorId: ids.actor as never },
  });
  return { service, journal, describePoint, stored };
}

describe("pointing at the running product", () => {
  it("previews host evidence without persistence, then commits the immutable capture to the host-resolved Work task", async () => {
    const fixture = harness({ mode: "work" });
    const original = {
      kind: "prepare-product-feedback",
      threadId: ids.thread,
      contextId: ids.context,
      selectionId: ids.operation,
      point: capture.point,
    };
    const execution = { admissionCurrent: () => true };
    const prepared = await fixture.service.execute(windowId, original, execution);
    expect(prepared.kind).toBe("feedback-prepared");
    if (prepared.kind !== "feedback-prepared") throw Error("Preview unavailable");
    expect(prepared.preview).toMatchObject({
      mode: "work",
      cropDataUrl: crop,
      element: { selector: described.element.selector },
    });
    expect(fixture.journal.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.execute(
        windowId,
        {
          kind: "commit-product-feedback",
          threadId: ids.thread,
          previewId: prepared.preview.id,
          comment: "Forged evidence",
          element: { selector: "forged client element" },
        },
        execution,
      ),
    ).rejects.toThrow(ProductFeedbackError);
    const foreign = await fixture.service.execute(
      decodeWindowId(ids.actor),
      {
        kind: "commit-product-feedback",
        threadId: ids.thread,
        previewId: prepared.preview.id,
        comment: "Wrong target",
      },
      execution,
    );
    expect(foreign.kind).toBe("feedback-refused");
    const committed = await fixture.service.execute(
      windowId,
      {
        kind: "commit-product-feedback",
        threadId: ids.thread,
        previewId: prepared.preview.id,
        comment: "Align this button",
      },
      execution,
    );
    expect(committed).toMatchObject({
      kind: "feedback-captured",
      note: {
        mode: "work",
        comment: "Align this button",
        element: { selector: described.element.selector },
        provenance: { element: { origin: "external-content" } },
      },
    });
    expect(fixture.describePoint).toHaveBeenCalledTimes(1);
    expect(fixture.journal.append).toHaveBeenCalledTimes(1);
    expect(
      await fixture.service.execute(
        windowId,
        {
          kind: "commit-product-feedback",
          threadId: ids.thread,
          previewId: prepared.preview.id,
          comment: "Do not duplicate",
        },
        execution,
      ),
    ).toEqual({ kind: "feedback-refused", reason: "preview-expired" });
  });
  it("resolves the element on the host and never takes one from the caller", async () => {
    const { service, describePoint } = harness();

    const result = await service.execute(windowId, capture);

    expect(describePoint).toHaveBeenCalledWith({
      windowId,
      threadId: ids.thread,
      contextId: ids.context,
      point: { x: 0.3, y: 0.52 },
      current: expect.any(Function),
    });
    expect(result).toMatchObject({
      kind: "feedback-captured",
      note: {
        element: { kind: "browser-element", selector: "main > button:nth-of-type(2)" },
        crop: { contentId: ids.content },
      },
    });
  });

  it("credits the comment to the user and the element to the page", async () => {
    const { service } = harness();

    const result = await service.execute(windowId, capture);

    expect(result).toMatchObject({
      note: {
        provenance: {
          comment: { origin: "user" },
          element: { origin: "external-content", sourceLabel: "browser-page" },
        },
      },
    });
  });

  it("records the pointed-at page as thread-lifetime external content once", async () => {
    const recordExternalContentIngestion = vi.fn(() => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
    }));
    const { service } = harness({ recordExternalContentIngestion });

    await service.execute(windowId, capture);

    expect(recordExternalContentIngestion).toHaveBeenCalledTimes(1);
    expect(recordExternalContentIngestion).toHaveBeenCalledWith({
      threadId: ids.thread,
      provenance: { origin: "external-content", sourceLabel: "browser-page" },
      contentReference: ids.note,
      correlationId: ids.note,
      authorized: true,
    });
  });

  it("refuses, and journals nothing, when the host will not show this thread", async () => {
    const { service, journal, describePoint } = harness({ canAccess: false });

    expect(await service.execute(windowId, capture)).toEqual({
      kind: "feedback-refused",
      reason: "thread-unavailable",
    });
    // The authority check runs before the capture, so a refused caller never
    // causes the host to read its own page.
    expect(describePoint).not.toHaveBeenCalled();
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("refuses when the surface cannot be read at all", async () => {
    const { service } = harness({ observation: { status: "unavailable" } });

    expect(await service.execute(windowId, capture)).toEqual({
      kind: "feedback-refused",
      reason: "surface-unavailable",
    });
  });

  it("refuses when the tap landed on nothing", async () => {
    const { service } = harness({ observation: { status: "no-element" } });

    expect(await service.execute(windowId, capture)).toEqual({
      kind: "feedback-refused",
      reason: "element-unavailable",
    });
  });

  it("keeps the note when its picture could not be stored", async () => {
    const { service } = harness({ cropThrows: true });

    const result = await service.execute(windowId, capture);

    expect(result.kind).toBe("feedback-captured");
    expect(result.kind === "feedback-captured" && result.note.crop).toBeUndefined();
  });

  it("stops taking notes once the thread's queue is full", async () => {
    const notes = Array.from({ length: 8 }, (_entry, index) =>
      storedNote({ id: `1111111${String(index)}-1111-4111-8111-111111111111` }),
    );
    const { service, journal } = harness({ notes });

    expect(await service.execute(windowId, capture)).toEqual({
      kind: "feedback-refused",
      reason: "note-limit-reached",
    });
    expect(journal.append).not.toHaveBeenCalled();
  });
});

describe("picking a Browser element for the composer", () => {
  it("answers with a bounded snapshot marked as outside content, its cut markup marked truncated, and keeps nothing", async () => {
    const recordExternalContentIngestion = vi.fn(() => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
    }));
    const { service, journal, describePoint } = harness({
      recordExternalContentIngestion,
      observation: {
        ...described,
        element: {
          ...described.element,
          context: {
            captureId: "b".repeat(64),
            viewport: { width: 1280, height: 720 },
            tag: "button",
            ancestors: ["main"],
            children: [],
            styles: [
              { property: "display", value: "inline-block" },
              { property: "padding", value: "4px" },
              { property: "color", value: "rgb(10, 20, 30)" },
            ],
            omissions: ["form-values-excluded"],
          },
        },
        markup: { html: `<button class="save">${"x".repeat(4_000)}`, truncated: true },
      },
    });

    const result = await service.execute(
      windowId,
      {
        kind: "pick-browser-element",
        threadId: ids.thread,
        contextId: ids.context,
        selectionId: ids.operation,
        point: capture.point,
      },
      { admissionCurrent: () => true },
    );

    if (result.kind !== "browser-element-picked") throw Error(`Not picked: ${result.kind}`);
    expect(result.snapshot).toMatchObject({
      selector: described.element.selector,
      tag: "button",
      url: described.url,
      markup: { truncated: true },
      // Only the reported subset: box size, colours, font, display and position.
      styles: [
        { property: "display", value: "inline-block" },
        { property: "color", value: "rgb(10, 20, 30)" },
      ],
      provenance: { origin: "external-content", sourceLabel: "browser-page" },
    });
    expect(result.snapshot.markup?.html.length).toBeLessThanOrEqual(4_096);
    // Only the picker's read asks the host for markup.
    expect(describePoint).toHaveBeenCalledWith(expect.objectContaining({ withMarkup: true }));
    expect(recordExternalContentIngestion).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: ids.thread,
        provenance: { origin: "external-content", sourceLabel: "browser-page" },
        authorized: true,
      }),
    );
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("withholds the snapshot when the thread cannot be marked as holding outside content", async () => {
    const { service } = harness({
      recordExternalContentIngestion: () => ({ kind: "refused", reason: "contended" }),
    });

    expect(
      await service.execute(
        windowId,
        {
          kind: "pick-browser-element",
          threadId: ids.thread,
          contextId: ids.context,
          selectionId: ids.operation,
          point: capture.point,
        },
        { admissionCurrent: () => true },
      ),
    ).toEqual({ kind: "feedback-refused", reason: "capture-unavailable" });
  });
  it("says the frame cannot be read and adds nothing", async () => {
    const recordExternalContentIngestion = vi.fn(() => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
    }));
    const pickAt = (observation: {
      status: "unavailable";
      reason: "child-frame-unavailable" | "frame-unavailable";
    }) => {
      const { service } = harness({ recordExternalContentIngestion, observation });
      return service.execute(
        windowId,
        {
          kind: "pick-browser-element",
          threadId: ids.thread,
          contextId: ids.context,
          selectionId: ids.operation,
          point: capture.point,
        },
        { admissionCurrent: () => true },
      );
    };
    expect(await pickAt({ status: "unavailable", reason: "child-frame-unavailable" })).toEqual({
      kind: "feedback-refused",
      reason: "frame-unavailable",
    });
    // A top page that cannot be read keeps its own refusal.
    expect(await pickAt({ status: "unavailable", reason: "frame-unavailable" })).toEqual({
      kind: "feedback-refused",
      reason: "surface-unavailable",
    });
    expect(recordExternalContentIngestion).not.toHaveBeenCalled();
  });

  it("names the child frame a picked element came from", async () => {
    const { service } = harness({
      recordExternalContentIngestion: () => ({
        kind: "recorded" as const,
        taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
      }),
      observation: { ...described, frameUrl: "https://widgets.example.net/panel" },
    });
    const picked = await service.execute(
      windowId,
      {
        kind: "pick-browser-element",
        threadId: ids.thread,
        contextId: ids.context,
        selectionId: ids.operation,
        point: capture.point,
      },
      { admissionCurrent: () => true },
    );
    if (picked.kind !== "browser-element-picked") throw Error(`Not picked: ${picked.kind}`);
    expect(picked.snapshot.frameUrl).toBe("https://widgets.example.net/panel");
    expect(formatBrowserElementSnapshot(picked.snapshot)).toContain(
      "Inside frame: https://widgets.example.net/panel\nSelector:",
    );
  });

  it("a picked element carries the component the host read, and a note never does", async () => {
    const component = {
      framework: "vue" as const,
      name: "SaveButton",
      source: { file: "src/components/SaveButton.vue", line: 12, column: 3 },
    };
    const { service } = harness({
      recordExternalContentIngestion: () => ({
        kind: "recorded" as const,
        taint: { externalContentIngested: true, ingestedSources: ["browser-page"] },
      }),
      observation: { ...described, component },
    });

    const picked = await service.execute(
      windowId,
      {
        kind: "pick-browser-element",
        threadId: ids.thread,
        contextId: ids.context,
        selectionId: ids.operation,
        point: capture.point,
      },
      { admissionCurrent: () => true },
    );
    if (picked.kind !== "browser-element-picked") throw Error(`Not picked: ${picked.kind}`);
    expect(picked.snapshot.component).toEqual(component);

    const noted = await service.execute(windowId, capture);
    if (noted.kind !== "feedback-captured") throw Error(`Not captured: ${noted.kind}`);
    expect(JSON.stringify(noted.note)).not.toContain("SaveButton");
  });
});

describe("handing a thread's notes to the turn about to run", () => {
  it("keeps feedback pending when continuation inputs leave no room for its captured picture", () => {
    const note = storedNote({
      crop: { contentId: ids.content, digest: "a".repeat(64), byteLength: 64 },
    });
    const { service, journal } = harness({ notes: [note] });
    expect(
      service.deliver({ threadId: ids.thread, operationId: ids.operation, maxImages: 0 }),
    ).toEqual([]);
    expect(journal.append).not.toHaveBeenCalled();
    expect(
      service.deliver({ threadId: ids.thread, operationId: ids.operation, maxImages: 1 }),
    ).toHaveLength(1);
  });

  it("marks each note delivered against the turn that took it", async () => {
    const { service, journal } = harness({ notes: [storedNote()] });

    const delivered = service.deliver({ threadId: ids.thread, operationId: ids.operation });

    expect(delivered.map((note) => note.lifecycle)).toEqual(["delivered"]);
    const append = journal.append.mock.calls[0]?.[0] as {
      events: ReadonlyArray<{ eventName: string; payload: { operationId: string } }>;
    };
    expect(append.events[0]?.eventName).toBe("feedback.note-delivered@1");
    expect(append.events[0]?.payload.operationId).toBe(ids.operation);
  });

  it("takes nothing that was already carried or thrown away", async () => {
    const { service } = harness({
      notes: [
        storedNote({ id: ids.note, lifecycle: "delivered", deliveredAt: now, version: 2 }),
        storedNote({
          id: "88888888-8888-4888-8888-888888888888",
          lifecycle: "discarded",
          version: 2,
        }),
      ],
    });

    expect(service.deliver({ threadId: ids.thread, operationId: ids.operation })).toEqual([]);
  });

  it("carries no note the journal would not take", async () => {
    const { service, journal } = harness({ notes: [storedNote()] });
    journal.append.mockImplementation(() => {
      throw new Error("conflict");
    });

    expect(service.deliver({ threadId: ids.thread, operationId: ids.operation })).toEqual([]);
  });
});

describe("throwing a note away", () => {
  it("refuses a discard computed against a stale view", async () => {
    const { service } = harness({ notes: [storedNote()] });

    await expect(
      service.execute(windowId, {
        kind: "discard-product-feedback",
        noteId: ids.note,
        expectedVersion: 5,
      }),
    ).rejects.toBeInstanceOf(ProductFeedbackError);
  });

  it("keeps the note readable as discarded", async () => {
    const { service } = harness({ notes: [storedNote()] });

    const result = await service.execute(windowId, {
      kind: "discard-product-feedback",
      noteId: ids.note,
      expectedVersion: 1,
    });

    expect(result).toMatchObject({ kind: "feedback-discarded", note: { lifecycle: "discarded" } });
  });
});
