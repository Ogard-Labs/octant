import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodePreviewSourceVersion } from "@octant/contracts/previews";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { createRoot } from "react-dom/client";
import DocumentModule from "../dockModules/DocumentModule";
import { PreviewWorkspaceTab } from "../preview/PreviewWorkspaceTab";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { bytesToBase64 } from "../preview/renderedFileKind";
import { IconDefaults } from "../ui/IconDefaults";
import { pdfFixture } from "./composerScenes";

const base = buildManifest({ kind: "pdf", displayName: "Editor spec.pdf", bounds: { pages: 3 } });
async function version(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const sourceVersion = decodePreviewSourceVersion({
    ...base.sourceVersion,
    contentSha256: Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
    byteSize: bytes.length,
  });
  return { sourceVersion, sourceBase64: bytesToBase64(bytes) };
}
const bytes = pdfFixture();
const original = await version(bytes);
// A trailing newline changes the digest without changing the selected passage.
const revised = await version(new Uint8Array([...bytes, 10]));
const threadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
const host = document.createElement("div");
host.className = "visual-check";
host.dataset.pdfProbe = "";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);

declare global {
  interface Window {
    showPdf: (mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout) => void;
  }
}

// The real reader and PDF.js worker, using an in-memory answer from the
// same three-page document as the attachment check. No host is needed.
window.showPdf = (mode) => {
  const target = {
    ...base.target,
    ...(mode === THREAD_ROUTE.checkout ? { checkoutThreadId: threadId } : {}),
  };
  let current = original;
  let opened = false;
  const manifest = () => ({
    ...base,
    target,
    sourceVersion: current.sourceVersion,
    byteSize: current.sourceVersion.byteSize,
    capabilities: { ...base.capabilities, canZoom: true },
  });
  const client: PreviewClient = {
    open: async () => {
      if (opened) current = revised;
      opened = true;
      return { kind: "limited-fidelity", manifest: manifest() };
    },
    readChunks: async (_target, _version, _after, _signal, includePdfSource) => ({
      kind: "chunks",
      chunks: [
        "Page one: the editor spec",
        "Page two: focus and selection",
        "Page three: open questions",
      ].map((pageText, sequence) => ({
        ...buildChunk({
          kind: "pdf",
          sequence,
          isFinal: sequence === 2,
          descriptor: { kind: "pdf", page: sequence + 1 },
          payload: {
            kind: "pdf",
            pageText,
            ...(includePdfSource && !sequence
              ? { sourceBase64: current.sourceBase64, pageObjectNumbers: [4, 6, 8] }
              : {}),
          },
        }),
        sourceVersion: current.sourceVersion,
      })),
    }),
    refresh: async () => ({ kind: "limited-fidelity", manifest: manifest() }),
    cancel: async () => ({ kind: "cancelled" }),
    handoff: async () => ({ kind: "unauthorized", targetId: target.targetId }),
  };
  root.render(
    <IconDefaults>
      {mode === THREAD_ROUTE.folder ? (
        <DocumentModule
          subject={{ mode, threadId, projectId: target.projectId }}
          previewClient={client}
          localDocuments={[{ target, origin: "Reports" }]}
          onOpenFile={() => undefined}
          onOpenPreview={() => undefined}
        />
      ) : (
        <PreviewWorkspaceTab
          tab={{
            ...target,
            kind: "preview",
            mode,
            targetKind: target.kind,
            title: target.displayName,
            id: decodeWorkspaceTabId("20000000-0000-4000-8000-000000000004"),
          }}
          client={client}
        />
      )}
    </IconDefaults>,
  );
};
