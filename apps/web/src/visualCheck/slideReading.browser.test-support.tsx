import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId, decodeCodeRelativePath } from "@octant/contracts/checkout-threads";
import { createRoot } from "react-dom/client";
import DocumentModule from "../dockModules/DocumentModule";
import { DocumentComposerContext } from "../preview/documentComposer";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { IconDefaults } from "../ui/IconDefaults";

const host = document.createElement("div");
host.className = "visual-check";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);

declare global {
  interface Window {
    showSlideBoxes: (mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout) => void;
  }
}

window.showSlideBoxes = (mode) => {
  const base = buildManifest({ kind: "slides", displayName: "Review.pptx", bounds: { slides: 1 } });
  const threadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
  const checkoutId =
    mode === THREAD_ROUTE.checkout
      ? decodeCodeCheckoutId("30000000-0000-4000-8000-000000000003")
      : undefined;
  const target = { ...base.target, ...(checkoutId && { checkoutThreadId: threadId }) };
  const subject = {
    mode,
    threadId,
    projectId: target.projectId,
    ...(checkoutId && { checkoutId }),
  };
  const outcome = { kind: "limited-fidelity", manifest: { ...base, target } } as const;
  const client: PreviewClient = {
    open: async () => outcome,
    refresh: async () => outcome,
    readChunks: async () => ({
      kind: "chunks",
      chunks: [
        buildChunk({
          kind: "slides",
          sequence: 0,
          descriptor: { kind: "slides", slide: 1 },
          payload: {
            kind: "slides",
            slideText: "Budget\nDraft\nDraft\nDraft\nStage\nStatus\nQ1\nDraft",
            tables: [
              {
                headerRow: true,
                headerColumn: false,
                rows: [
                  [
                    { startOffset: 25, endOffset: 30 },
                    { startOffset: 31, endOffset: 37 },
                  ],
                  [
                    { startOffset: 38, endOffset: 40 },
                    { startOffset: 41, endOffset: 46 },
                  ],
                ],
              },
            ],
            speakerNotes: "Review on Friday",
          },
          isFinal: true,
        }),
      ],
    }),
    cancel: async () => ({ kind: "cancelled" }),
    handoff: async () => ({ kind: "unauthorized", targetId: target.targetId }),
    text: async ({ change }) =>
      change
        ? { kind: "unsupported" }
        : {
            kind: "ready",
            text: "# Budget\n@1.1/256.9 Draft\n- Draft\n@2.1/256.7 Draft\n|1.1.1/256.8 Stage\n|1.1.2/256.8 Status\n|1.2.1/256.8 Q1\n|1.2.2/256.8 Draft\n> Review on Friday",
            revision: "1".repeat(64),
            fileKey: base.sourceVersion.contentSha256,
          },
  };
  root.render(
    <IconDefaults>
      <DocumentComposerContext
        value={{ ...subject, checkoutId, canEditOffice: true, append: () => false }}
      >
        <DocumentModule
          subject={subject}
          previewClient={client}
          localDocuments={[
            {
              target,
              origin: "Reports",
              ...(checkoutId && { checkoutPath: decodeCodeRelativePath(target.displayName) }),
            },
          ]}
          onOpenFile={() => undefined}
        />
      </DocumentComposerContext>
    </IconDefaults>,
  );
};
