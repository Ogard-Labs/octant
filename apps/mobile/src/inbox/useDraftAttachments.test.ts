// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { keptDraftsText, restoreKeptDrafts } from "./keptDrafts";
import { acceptContinuationDraft, createThreadDrafts } from "./threadDrafts";
import { MissingDraftFiles } from "./MissingDraftFiles";
import { leaveUnattachedLabels, useDraftAttachments } from "./useDraftAttachments";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));

const host = { hostId: "host", hostKeyFingerprint: "fp", keyId: "key" };
it("keeps a file picked before the first word, and protects that draft from incoming text", () => {
  const key = "fp:host:chat:thread";
  const drafts = createThreadDrafts();
  drafts.keepAttachmentNames(key, ["first.pdf"]);
  const saved = keptDraftsText(drafts.entries(), [host], Date.now());
  const fresh = createThreadDrafts();
  fresh.restore(restoreKeptDrafts(saved ?? null, [host], Date.now()));
  expect(fresh.readAttachmentNames(key)).toEqual(["first.pdf"]);
  expect(acceptContinuationDraft(fresh, key, "from a link")).toBe(false);
  expect(fresh.read(key)).toBe("");
  fresh.keepAttachmentNames(key, []);
  expect(fresh.entries()).toEqual([]);
  expect(acceptContinuationDraft(fresh, key, "from a link")).toBe(true);
});

const files = [
  { id: "upload-a", displayName: "notes.pdf", uri: "file:///private/note" },
  { id: "upload-b", displayName: "screen.png", bytes: new Uint8Array([1, 2]) },
];

it("leaves only the still-missing labels when a live file-only draft moves to another computer", () => {
  const drafts = createThreadDrafts();
  drafts.keepAttachmentNames("a", ["notes.pdf", "screen.png", "notes.pdf"]);
  leaveUnattachedLabels(drafts, "a", files);
  expect(drafts.readAttachmentNames("a")).toEqual(["notes.pdf"]);
  leaveUnattachedLabels(drafts, "a", files);
  expect(drafts.readAttachmentNames("a")).toEqual([]);
});

it.each(["new", "work:thread"])(
  "holds a restored %s draft until both files are resolved",
  async (suffix) => {
    const key = "fp:host:" + suffix;
    const node = document.createElement("div");
    const root = createRoot(node);
    let drafts = createThreadDrafts();
    const pick = vi.fn();
    function Composer(props: { readonly files: typeof files }) {
      const held = useDraftAttachments(drafts, key, props.files);
      return createElement(MissingDraftFiles, {
        names: held.missing,
        onReattach: pick,
        onForget: held.forget,
      });
    }
    const render = async (present: typeof files) => {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(Composer, { files: present }),
          }),
        ),
      );
    };
    const click = async (id: string) => {
      const button = node.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      expect(button).not.toBeNull();
      await act(async () => button?.click());
    };
    try {
      drafts.keep(key, "Inspect these.");
      await render(files);
      const saved = keptDraftsText(drafts.entries(), [host], Date.now());
      expect(saved).not.toContain("upload-");
      expect(saved).not.toContain("private");
      expect(saved).not.toContain("bytes");
      await act(async () => root.render(null));
      drafts = createThreadDrafts();
      await render([]);
      await act(async () => drafts.restore(restoreKeptDrafts(saved ?? null, [host], Date.now())));
      expect(node.textContent).toContain("notes.pdf");
      expect(node.textContent).toContain("screen.png");
      await click("mobile-draft-reattach-1");
      expect(pick).toHaveBeenCalledTimes(1);
      // A canceled picker and an unrelated new file resolve neither original.
      await render([{ id: "unrelated", displayName: "extra.png", uri: "picked" }]);
      expect(node.textContent).toContain("notes.pdf");
      expect(node.textContent).toContain("screen.png");
      await render([
        { id: "unrelated", displayName: "extra.png", uri: "picked" },
        { id: "fresh", displayName: "screen.png", uri: "freshly-picked" },
      ]);
      expect(node.textContent).not.toContain("screen.png");
      expect(node.textContent).toContain("notes.pdf");
      // The other original is unavailable. Explicitly remove its placeholder.
      await click("mobile-draft-forget-0");
      expect(node.textContent).toBe("");
      expect(drafts.read(key)).toBe("Inspect these.");
      expect(drafts.readAttachmentNames(key)).toEqual(["extra.png", "screen.png"]);
      await act(async () => drafts.sent(key, "Inspect these."));
      expect(drafts.entries()).toEqual([]);
      expect(drafts.readAttachmentNames(key)).toEqual([]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
