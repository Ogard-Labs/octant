import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { StrictMode, useRef, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitAttachmentImage } from "../../composer/attachmentImageFit";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
} from "../../composer/useNewTaskPrompt";
import { useFolderComposerImages } from "./useFolderComposerImages";

vi.mock("../../composer/attachmentImageFit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../composer/attachmentImageFit")>()),
  fitAttachmentImage: vi.fn(async (file: File) => file),
}));

const MIB = 1_048_576;

/** Files compare equal by value whatever they hold, so this asks for the same objects. */
function expectSameFiles(actual: ReadonlyArray<File>, expected: ReadonlyArray<File>): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, file] of expected.entries()) expect(actual[index]).toBe(file);
}

/** A file that reports `bytes` without holding them. */
function sized(name: string, bytes: number): File {
  const file = new File([new Uint8Array([1])], name, { type: "image/png" });
  Object.defineProperty(file, "size", { value: bytes });
  return file;
}

function Harness() {
  const images = useFolderComposerImages();
  const detached = useRef<ReadonlyArray<File>>([]);
  return (
    <div>
      <button
        onClick={() =>
          images.attach([new File([new Uint8Array([1])], "captured.png", { type: "image/png" })])
        }
        type="button"
      >
        attach
      </button>
      <button
        onClick={() => {
          detached.current = images.takeForSend();
        }}
        type="button"
      >
        detach
      </button>
      <button onClick={() => images.restore(detached.current)} type="button">
        restore
      </button>
      <button
        onClick={() =>
          images.attach([new File([new Uint8Array([2])], "later.png", { type: "image/png" })])
        }
        type="button"
      >
        attach later
      </button>
      {images.staged.map((image) => (
        <button key={image.id} onClick={() => images.remove(image.id)} type="button">
          {`remove ${image.displayName}`}
        </button>
      ))}
      <output aria-label="images">
        {images.staged.map((image) => image.displayName).join(",")}
      </output>
    </div>
  );
}

describe("useFolderComposerImages", () => {
  afterEach(() => {
    vi.mocked(fitAttachmentImage).mockImplementation(async (file) => file);
  });

  it("keeps large screenshots that each scale small, whichever finishes scaling first, and sends the scaled files", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation(
      (file) => new Promise((resolve) => finish.set(file.name, resolve)),
    );
    const { result } = renderHook(() => useFolderComposerImages());
    // Together the originals pass the message's total; scaled, they fit.
    act(() => {
      result.current.attach([sized("a.png", 25 * MIB), sized("b.png", 25 * MIB)]);
      result.current.attach([sized("c.png", 25 * MIB)]);
    });
    const scaled = { a: sized("a.png", MIB), b: sized("b.png", MIB), c: sized("c.png", MIB) };
    const scaling = result.current.whenScaled();
    expect(scaling).toBeDefined();
    await act(async () => {
      finish.get("b.png")?.(scaled.b);
      finish.get("a.png")?.(scaled.a);
      finish.get("c.png")?.(scaled.c);
      await scaling;
    });

    expect(result.current.message).toBeUndefined();
    expectSameFiles(result.current.filesForSend(), [scaled.a, scaled.b, scaled.c]);
    expect(result.current.whenScaled()).toBeUndefined();
  });

  it("still refuses the screenshot that takes the scaled message past its total", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation(
      (file) => new Promise((resolve) => finish.set(file.name, resolve)),
    );
    const { result } = renderHook(() => useFolderComposerImages());
    act(() => {
      result.current.attach([sized("a.png", 30 * MIB), sized("b.png", 30 * MIB)]);
    });
    await act(async () => {
      finish.get("b.png")?.(sized("b.png", 9 * MIB));
      finish.get("a.png")?.(sized("a.png", 9 * MIB));
      await result.current.whenScaled();
    });
    expect(result.current.staged.map((image) => image.displayName)).toEqual(["a.png", "b.png"]);

    act(() => {
      for (let index = 0; index < 4; index += 1) {
        result.current.attach([sized(`more-${String(index)}.png`, 9 * MIB)]);
      }
    });
    await act(async () => {
      for (const [name, resolve] of finish)
        if (name.startsWith("more-")) resolve(sized(name, 9 * MIB));
      await result.current.whenScaled();
    });

    // 2 + 3 pictures of 9 MiB fit in 50 MiB; the sixth does not.
    expect(result.current.staged).toHaveLength(5);
    expect(result.current.message).toMatch(/^more-3\.png would take this message past 50 MB/);
  });

  it("detaches a steered image without taking a later image with it", () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "attach" }));
    fireEvent.click(screen.getByRole("button", { name: "detach" }));
    fireEvent.click(screen.getByRole("button", { name: "attach later" }));

    expect(screen.getByLabelText("images")).toHaveTextContent("later.png");
  });

  it("restores a detached image when its send is refused", () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "attach" }));
    fireEvent.click(screen.getByRole("button", { name: "detach" }));
    fireEvent.click(screen.getByRole("button", { name: "restore" }));

    expect(screen.getByLabelText("images")).toHaveTextContent("captured.png");
  });

  it("keeps staged images when the composer remounts under the same draft scope", () => {
    const drafts = createNewTaskDrafts();
    function view() {
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value="thread.folder:overview:test">
            <Harness />
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      );
    }

    const rendered = render(view());
    fireEvent.click(screen.getByRole("button", { name: "attach" }));
    expect(screen.getByLabelText("images")).toHaveTextContent("captured.png");
    rendered.unmount();
    render(view());

    expect(screen.getByLabelText("images")).toHaveTextContent("captured.png");
  });

  it("removes a remounted attachment on the first click under StrictMode", () => {
    const drafts = createNewTaskDrafts();
    drafts.writeImages("thread.folder:overview:test", [
      new File([new Uint8Array([1])], "captured.png", { type: "image/png" }),
    ]);

    render(
      <StrictMode>
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value="thread.folder:overview:test">
            <Harness />
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      </StrictMode>,
    );

    expect(screen.getByLabelText("images")).toHaveTextContent("captured.png");
    fireEvent.click(screen.getByRole("button", { name: "remove captured.png" }));
    expect(screen.getByLabelText("images")).toHaveTextContent("");
  });

  it("shows an attachment added on another pane that shares the draft scope", () => {
    const drafts = createNewTaskDrafts();
    render(
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value="thread.folder:overview:shared">
          <div>
            <section aria-label="pane a">
              <Harness />
            </section>
            <section aria-label="pane b">
              <Harness />
            </section>
          </div>
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>,
    );

    const paneA = screen.getByRole("region", { name: "pane a" });
    const paneB = screen.getByRole("region", { name: "pane b" });
    fireEvent.click(within(paneA).getByRole("button", { name: "attach" }));
    expect(within(paneA).getByLabelText("images")).toHaveTextContent("captured.png");
    expect(within(paneB).getByLabelText("images")).toHaveTextContent("captured.png");
  });

  it("keeps each draft's own pictures when the composer moves to another draft while one is scaled", async () => {
    let finish: (file: File) => void = () => {};
    vi.mocked(fitAttachmentImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const drafts = createNewTaskDrafts();
    const beta = new File([new Uint8Array([2])], "beta.png", { type: "image/png" });
    drafts.writeImages("thread.folder:overview:b", [beta]);
    let scope = "thread.folder:overview:a";
    const { result, rerender } = renderHook(() => useFolderComposerImages(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value={scope}>
            {children}
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      ),
    });
    const screenshot = sized("screenshot.png", 25 * MIB);
    act(() => {
      result.current.attach([screenshot]);
    });
    scope = "thread.folder:overview:b";
    rerender();

    const scaled = sized("screenshot.png", MIB);
    await act(async () => {
      finish(scaled);
      await result.current.whenScaled();
    });

    expectSameFiles(drafts.readImages("thread.folder:overview:a"), [scaled]);
    expectSameFiles(drafts.readImages("thread.folder:overview:b"), [beta]);
    expectSameFiles(
      result.current.staged.map((image) => image.file),
      [beta],
    );
  });

  it("takes a picture still too large off the draft it was attached to, though another draft is shown", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation(
      (file) => new Promise((resolve) => finish.set(file.name, resolve)),
    );
    const drafts = createNewTaskDrafts();
    let scope = "thread.folder:overview:a";
    const { result, rerender } = renderHook(() => useFolderComposerImages(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value={scope}>
            {children}
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      ),
    });
    const kept = sized("kept.png", MIB);
    const huge = sized("huge.png", 30 * MIB);
    act(() => {
      result.current.attach([kept, huge]);
    });
    scope = "thread.folder:overview:b";
    rerender();

    await act(async () => {
      finish.get("kept.png")?.(kept);
      // The browser could not scale it: it comes back as it was.
      finish.get("huge.png")?.(huge);
      await result.current.whenScaled();
    });

    expectSameFiles(drafts.readImages("thread.folder:overview:a"), [kept]);
  });

  it("holds a draft left mid-scale to its total, counting its settled files", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation(
      (file) => new Promise((resolve) => finish.set(file.name, resolve)),
    );
    const drafts = createNewTaskDrafts();
    let scope = "thread.folder:overview:a";
    const { result, rerender } = renderHook(() => useFolderComposerImages(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value={scope}>
            {children}
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      ),
    });
    const settled = Array.from({ length: 5 }, (_, index) =>
      sized(`settled-${String(index)}.png`, 10 * MIB),
    );
    act(() => {
      result.current.attach(settled);
    });
    await act(async () => {
      for (const file of settled) finish.get(file.name)?.(file);
      await result.current.whenScaled();
    });
    act(() => {
      result.current.attach([sized("screenshot.png", 25 * MIB)]);
    });
    scope = "thread.folder:overview:b";
    rerender();

    await act(async () => {
      finish.get("screenshot.png")?.(sized("screenshot.png", MIB));
      await result.current.whenScaled();
    });

    // 50 MiB settled leaves no room for one more.
    expectSameFiles(drafts.readImages("thread.folder:overview:a"), settled);
  });

  it("leaves a draft as another composer changed it when the one that attached a picture closed mid-scale", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation((file) =>
      file.name === "screenshot.png"
        ? new Promise((resolve) => finish.set(file.name, resolve))
        : Promise.resolve(file),
    );
    const drafts = createNewTaskDrafts();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value="thread.folder:overview:a">
          {children}
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const first = renderHook(() => useFolderComposerImages(), { wrapper });
    act(() => {
      first.result.current.attach([sized("screenshot.png", 25 * MIB)]);
    });
    first.unmount();

    const second = renderHook(() => useFolderComposerImages(), { wrapper });
    const notes = sized("notes.png", MIB);
    act(() => {
      const [restored] = second.result.current.staged;
      if (restored !== undefined) second.result.current.remove(restored.id);
      second.result.current.attach([notes]);
    });
    await act(async () => {
      finish.get("screenshot.png")?.(sized("screenshot.png", MIB));
      await Promise.resolve();
    });

    expectSameFiles(drafts.readImages("thread.folder:overview:a"), [notes]);
  });

  it("makes a composer that reopened a draft wait for a picture still being scaled, and send what it became", async () => {
    const finish = new Map<string, (file: File) => void>();
    vi.mocked(fitAttachmentImage).mockImplementation(
      (file) => new Promise((resolve) => finish.set(file.name, resolve)),
    );
    const drafts = createNewTaskDrafts();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value="thread.folder:overview:a">
          {children}
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const first = renderHook(() => useFolderComposerImages(), { wrapper });
    act(() => {
      first.result.current.attach([
        sized("fits.png", 25 * MIB),
        sized("still-too-large.png", 30 * MIB),
      ]);
    });
    first.unmount();

    const second = renderHook(() => useFolderComposerImages(), { wrapper });
    const scaling = second.result.current.whenScaled();
    expect(scaling).toBeDefined();
    const scaled = sized("fits.png", MIB);
    await act(async () => {
      finish.get("fits.png")?.(scaled);
      finish.get("still-too-large.png")?.(sized("still-too-large.png", 12 * MIB));
      await scaling;
    });

    expectSameFiles(second.result.current.filesForSend(), [scaled]);
  });

  it("does not keep attachments after the draft scope changes", () => {
    const drafts = createNewTaskDrafts();
    drafts.writeImages("thread.folder:overview:a", [
      new File([new Uint8Array([1])], "alpha.png", { type: "image/png" }),
    ]);
    function view(scope: string) {
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value={scope}>
            <Harness />
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      );
    }

    const rendered = render(view("thread.folder:overview:a"));
    expect(screen.getByLabelText("images")).toHaveTextContent("alpha.png");
    rendered.rerender(view("thread.folder:overview:b"));
    expect(screen.getByLabelText("images")).toHaveTextContent("");
  });
});
