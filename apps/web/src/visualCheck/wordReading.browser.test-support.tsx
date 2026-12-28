import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { createRoot } from "react-dom/client";
import DocumentModule from "../dockModules/DocumentModule";
import { DocumentComposerContext } from "../preview/documentComposer";
import { PreviewWorkspaceTab } from "../preview/PreviewWorkspaceTab";
import { wordListPreview } from "../preview/previewViewTestModel";
import { IconDefaults } from "../ui/IconDefaults";

const host = document.createElement("div");
host.className = "visual-check";
host.dataset.wordProbe = "";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);

declare global {
  interface Window {
    showWordLists: (mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout) => void;
  }
}

window.showWordLists = (mode) => {
  const { manifest, chunks } = wordListPreview();
  const threadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
  const target = {
    ...manifest.target,
    ...(mode === THREAD_ROUTE.checkout ? { checkoutThreadId: threadId } : {}),
  };
  const outcome = { kind: "limited-fidelity", manifest: { ...manifest, target } } as const;
  const client: PreviewClient = {
    open: async () => outcome,
    refresh: async () => outcome,
    readChunks: async (_target, _version, offset) => ({
      kind: "chunks",
      chunks: chunks.slice(offset, offset + 2),
    }),
    cancel: async () => ({ kind: "cancelled" }),
    handoff: async () => ({ kind: "unauthorized", targetId: target.targetId }),
  };
  root.render(
    <IconDefaults>
      {mode === THREAD_ROUTE.folder ? (
        <DocumentComposerContext
          value={{
            mode,
            threadId,
            projectId: target.projectId,
            checkoutId: undefined,
            canEditOffice: false,
            append: () => false,
          }}
        >
          <DocumentModule
            subject={{ mode, threadId, projectId: target.projectId }}
            previewClient={client}
            localDocuments={[{ target, origin: "Reports" }]}
            onOpenFile={() => undefined}
            onOpenPreview={() => undefined}
          />
        </DocumentComposerContext>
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
