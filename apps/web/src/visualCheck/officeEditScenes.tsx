import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeContentSha256 } from "@octant/contracts/previews";
import { useEffect, useRef, useState } from "react";
import DocumentModule from "../dockModules/DocumentModule";
import {
  DocumentComposerProvider,
  DocumentPaneActive,
  useDocumentComposer,
} from "../preview/documentComposer";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { drawn } from "./surfaceScenes";

/**
 * A paragraph of a Word file on this computer, edited from the Document tool
 * beside its Work thread and refused at Save because the file changed: the
 * words as they were, as they are now, the proposal and the notice over it.
 */

const PARAGRAPHS = [
  "Sales grew 12% in the third quarter, led by the new storefront and two reorders from the wholesale list.",
  "Notes for the board",
  "The next review is on 14 October, with every owner and date in the launch checklist.",
];
const CHANGED = "Sales grew 14% in the third quarter, led by the new storefront.";
const PROPOSAL = "Sales grew 15% in the third quarter.";

const MANIFEST = buildManifest({
  kind: "document",
  displayName: "Quarterly review.docx",
  bounds: { blocks: PARAGRAPHS.length },
});
const SUBJECT = {
  mode: "work",
  projectId: MANIFEST.target.projectId,
  threadId: "10000000-0000-4000-8000-000000000001",
} as const;

/** A file another app saves between the first read and Save. */
function changedFileClient(): PreviewClient {
  let changed = false;
  /** The version the preview reads: the newer one once the file has changed. */
  const outcome = () => {
    const sourceVersion = changed
      ? { ...MANIFEST.sourceVersion, contentSha256: decodeContentSha256("9".repeat(64)) }
      : MANIFEST.sourceVersion;
    return { kind: "limited-fidelity", manifest: { ...MANIFEST, sourceVersion } } as const;
  };
  const file = (first: string, fileKey: string) => ({
    kind: "ready" as const,
    text: [first, ...PARAGRAPHS.slice(1)].join("\n"),
    revision: "1".repeat(64),
    fileKey,
  });
  return {
    open: async () => outcome(),
    readChunks: async () => ({
      kind: "chunks",
      chunks: PARAGRAPHS.map((text, at) => ({
        ...buildChunk({
          kind: "document",
          sequence: at,
          descriptor: { kind: "document", blockIndex: at },
          payload: { kind: "document", text: changed && at === 0 ? CHANGED : text },
          isFinal: at === PARAGRAPHS.length - 1,
        }),
        sourceVersion: outcome().manifest.sourceVersion,
      })),
    }),
    refresh: async () => outcome(),
    cancel: async () => ({ kind: "cancelled" }),
    handoff: async () => ({ kind: "unauthorized", targetId: MANIFEST.target.targetId }),
    text: async ({ change }) => {
      if (change !== undefined) {
        changed = true;
        return { kind: "conflict" };
      }
      return changed
        ? file(CHANGED, "9".repeat(64))
        : file(PARAGRAPHS[0] ?? "", MANIFEST.sourceVersion.contentSha256);
    },
  };
}

/** The thread's composer, which is what lets its Document tool edit a file. */
function Composer() {
  const input = useRef<HTMLTextAreaElement>(null);
  useDocumentComposer({
    ...SUBJECT,
    enabled: true,
    checkoutId: undefined,
    reconnecting: false,
    input,
    typedScope: SUBJECT.threadId,
    setDraft: () => undefined,
  });
  return null;
}

/**
 * Edits the first paragraph and presses Save, as a person would, and then
 * Reload file, where the scene is of what that leaves.
 */
function useRefusedSave(reload: boolean): void {
  useEffect(() => {
    let typed = false;
    let saved = false;
    let frame = requestAnimationFrame(function step() {
      const field = document.querySelector<HTMLTextAreaElement>(".octant-form-dialog textarea");
      const named = (name: string) =>
        [...document.querySelectorAll("button")].find((button) => button.textContent === name);
      if (field === null) {
        if (document.querySelector(".octant-form-dialog") === null)
          named("Edit paragraph 1")?.click();
      } else if (!typed) {
        typed = true;
        // React reads a typed value off the element's own setter.
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          field,
          PROPOSAL,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        const next = named(saved ? "Reload file" : "Save");
        if (next instanceof HTMLButtonElement && !next.disabled) {
          next.click();
          if (saved || !reload) return;
          saved = true;
        }
      }
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [reload]);
}

/** The same file at rest: its name and actions on one row over its paragraphs. */
function OfficePreviewScene() {
  const [client] = useState(changedFileClient);
  return <OfficeDocument client={client} />;
}

function OfficeEditConflictScene(props: { readonly reload?: boolean }) {
  const [client] = useState(changedFileClient);
  useRefusedSave(props.reload === true);
  return <OfficeDocument client={client} />;
}

function OfficeDocument(props: { readonly client: PreviewClient }) {
  return (
    <DocumentComposerProvider scope="primary">
      <DocumentPaneActive value>
        <Composer />
      </DocumentPaneActive>
      <section aria-label="Document" className="visual-check__document">
        <div className="right-utility-dock__tool">
          <DocumentModule
            localDocuments={[{ target: MANIFEST.target, origin: "Reports" }]}
            onOpenFile={() => undefined}
            previewClient={props.client}
            subject={SUBJECT}
          />
        </div>
      </section>
    </DocumentComposerProvider>
  );
}

export const OFFICE_EDIT_RENDERERS = [
  {
    id: "office-preview",
    render: () => <OfficePreviewScene />,
    settled: drawn('.preview-document [data-selected="true"]'),
  },
  {
    id: "office-edit-conflict",
    render: () => <OfficeEditConflictScene />,
    settled: drawn(".octant-form-dialog .callout"),
  },
  {
    id: "office-edit-reloaded",
    render: () => <OfficeEditConflictScene reload />,
    settled: drawn('.octant-form-dialog .callout[data-tone="neutral"]'),
  },
];
