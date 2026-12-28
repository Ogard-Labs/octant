import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CloudDocumentEdit } from "@octant/contracts/cloud-documents";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeProjectId } from "@octant/contracts/projects";
import { createRoot } from "react-dom/client";
import type { CloudDocuments } from "../cloudDocuments/cloudDocuments";
import DocumentModule from "../dockModules/DocumentModule";
import { IconDefaults } from "../ui/IconDefaults";

const host = document.createElement("div");
host.className = "visual-check";
host.dataset.cloudProbe = "";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);

declare global {
  interface Window {
    showCloudDocument: (
      mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout,
      title: string,
      content: CloudDocumentEdit,
      conflict?: "source" | "name",
    ) => void;
  }
}

// Only a second open of the exact selection returns the long paragraph or shape.
window.showCloudDocument = (mode, title, content, conflict) => {
  const bytes = content.kind === "bytes";
  const refused = async () => ({ outcome: "refused" }) as const;
  const documents: CloudDocuments = {
    scopeKey: title,
    roots: [
      {
        opaqueRef: "files",
        label: bytes ? "OneDrive" : "Drive",
        route: bytes ? "Microsoft" : "Personal",
        account: "Lea",
        service: "files",
        access: conflict ? "read-write" : "read-only",
      },
    ],
    destinations: conflict
      ? [{ opaqueRef: "reports", label: "Reports", account: "Lea", formats: ["xlsx"] }]
      : [],
    client: {
      browse: async ({ opaqueRef }) =>
        opaqueRef === "files"
          ? { outcome: "listed", items: [{ kind: "document", title, opaqueRef: "report" }] }
          : refused(),
      open: async ({ opaqueRef, anchor }) => {
        if (
          opaqueRef !== "report" ||
          (anchor !== undefined && (bytes || anchor !== content.anchor))
        )
          return refused();
        return {
          outcome: "opened",
          revision: "30000000-0000-4000-8000-000000000003",
          content:
            bytes || anchor !== undefined
              ? content
              : {
                  kind: content.kind,
                  anchor: content.kind === "paragraph" ? "1" : "title",
                  text: "Overview",
                },
          canSave: false,
          canCopy: !!conflict,
          ...(conflict &&
            bytes && {
              copyFormat: "xlsx" as const,
              draft: {
                outcome: "conflict" as const,
                sourceChanged: conflict === "source",
                revision: "40000000-0000-4000-8000-000000000004",
                operationId: "50000000-0000-4000-8000-000000000005",
                edit:
                  conflict === "name"
                    ? content
                    : { kind: "bytes" as const, base64: "UEsDBBQAAAAI" },
              },
            }),
        };
      },
      save: refused,
      saveCopy: refused,
      reconcile: refused,
    },
  };
  root.render(
    <IconDefaults>
      <DocumentModule
        subject={{
          mode,
          projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
          threadId: decodeThreadId("20000000-0000-4000-8000-000000000002"),
          ...(mode === THREAD_ROUTE.checkout
            ? { checkoutId: decodeCodeCheckoutId("20000000-0000-4000-8000-000000000004") }
            : {}),
        }}
        cloudDocuments={documents}
        onOpenFile={() => undefined}
      />
    </IconDefaults>,
  );
};
