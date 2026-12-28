import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasCreateReceipt,
  CanvasHtmlImportRequest,
  CanvasHtmlImportResult,
  CanvasThreadReferenceCard,
} from "@octant/contracts/canvas-cards";
import type { CanvasDocumentImportRequest } from "@octant/contracts/canvas-document-import";
import type { CanvasLibraryTemplateSummary } from "@octant/contracts/canvas-library";
import { Suspense, lazy, useRef, useState } from "react";
import {
  CreateCanvasDraft,
  type CanvasCreationContext,
  type CanvasRecipeFillRequest,
} from "./CreateCanvasDraft";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { CanvasHtmlImport } from "./CanvasHtmlImport";
import { useCanvasStartSources } from "./CanvasStartChooser";
import { useCanvasGenerator } from "./canvasGeneratorContext";

// Loaded when the person asks to import a document, not with the panel.
const CanvasDocumentImport = lazy(() =>
  import("./CanvasDocumentImport").then((module) => ({ default: module.CanvasDocumentImport })),
);

export interface CanvasCreatePanelProps {
  readonly client: CanvasClient;
  readonly context: CanvasCreationContext;
  readonly onCreated?: (receipt: CanvasCreateReceipt, card: CanvasThreadReferenceCard) => void;
  /** Present when a thread is attached whose agent can fill a recipe's skeleton. */
  readonly onAskAgentToFill?: (request: CanvasRecipeFillRequest) => Promise<boolean>;
  /**
   * After an HTML page became a new Canvas. The panel stays open on the import
   * summary, so the person can read what was taken out of the page.
   */
  readonly onImported?: (
    result: Extract<CanvasHtmlImportResult, { readonly kind: "imported" }>,
  ) => void;
  /**
   * After a Word document, Markdown file, or PowerPoint file became a new
   * Canvas. The panel stays open on what the import left out.
   */
  readonly onDocumentImported?: (card: CanvasThreadReferenceCard) => void;
  /** Present when the panel stands in a dialog: closes it without creating. */
  readonly onCancel?: () => void;
}

export function CanvasCreatePanel(props: CanvasCreatePanelProps) {
  const [denial, setDenial] = useState<string | null>(null);
  const { sources, setLibraryTemplates } = useCanvasStartSources(props.client);
  // Import HTML… is a quiet button at the start of the create form's footer;
  // pressed, the import form takes the create form's place until it is
  // cancelled, so the dialog holds one form at a time.
  const [importing, setImporting] = useState(false);
  const [importingDocument, setImportingDocument] = useState(false);
  const createdCard = useRef<CanvasThreadReferenceCard | null>(null);
  const generator = useCanvasGenerator();
  const client = props.client;
  const create = client.create;
  // A host without the import route offers no import, rather than a form
  // whose every submission fails.
  const importHtml =
    client.importHtml === undefined
      ? undefined
      : (request: CanvasHtmlImportRequest) =>
          client.importHtml?.(request) ?? Promise.reject(new Error("Import is unavailable."));
  const importDocument =
    client.importDocument === undefined
      ? undefined
      : (request: CanvasDocumentImportRequest) =>
          client.importDocument?.(request) ?? Promise.reject(new Error("Import is unavailable."));

  const changeLibrary = client.changeLibrary;
  const removeLibraryTemplate =
    changeLibrary === undefined
      ? undefined
      : async (template: CanvasLibraryTemplateSummary) => {
          setDenial(null);
          const result = await changeLibrary({
            kind: "remove-template",
            templateId: template.templateId,
          }).catch(() => undefined);
          if (result?.kind === "canvas-library") setLibraryTemplates(result.library.templates);
          else setDenial(result?.message ?? "The template could not be removed. Try again.");
        };

  if (create === undefined && importHtml === undefined) return null;

  return (
    <section
      aria-label="Create artifact"
      className="canvas-create-panel"
      data-testid="canvas-create-panel"
    >
      {/* Offer the create draft only where the client carries plain create,
          rather than a form every submit of which the host would refuse. */}
      {create === undefined || importing || importingDocument ? null : (
        <CreateCanvasDraft
          context={props.context}
          sources={sources}
          {...(removeLibraryTemplate === undefined
            ? {}
            : { onRemoveLibraryTemplate: removeLibraryTemplate })}
          {...(props.onAskAgentToFill === undefined
            ? {}
            : { onAskAgentToFill: props.onAskAgentToFill })}
          {...(props.onCancel === undefined ? {} : { onCancel: props.onCancel })}
          {...(importHtml === undefined && importDocument === undefined && generator === undefined
            ? {}
            : {
                leadingAction: (
                  <>
                    {importHtml === undefined ? null : (
                      <OctantButton
                        data-testid="canvas-import-html-open"
                        onClick={() => setImporting(true)}
                        type="button"
                        variant="ghost"
                      >
                        Import HTML…
                      </OctantButton>
                    )}
                    {importDocument === undefined ? null : (
                      <OctantButton
                        data-testid="canvas-import-document-open"
                        onClick={() => setImportingDocument(true)}
                        type="button"
                        variant="ghost"
                      >
                        Import document…
                      </OctantButton>
                    )}
                    {generator === undefined ? null : (
                      <OctantButton
                        onClick={() => {
                          // The generator starts a thread of its own, so this
                          // dialog steps aside for it.
                          props.onCancel?.();
                          generator.open("deck");
                        }}
                        type="button"
                        variant="ghost"
                      >
                        New template…
                      </OctantButton>
                    )}
                  </>
                ),
              })}
          onCreate={async (request) => {
            setDenial(null);
            const result = await create(request);
            if (result.kind === "denied") {
              setDenial(result.message);
              return null;
            }
            createdCard.current = result.card;
            return result.receipt;
          }}
          // Reported after any fill-in ask, because a caller may close this
          // panel on creation and the ask must not depend on it staying open.
          onSettled={(receipt) => {
            const card = createdCard.current;
            if (card !== null) props.onCreated?.(receipt, card);
          }}
        />
      )}
      {denial ? (
        <OctantAlert testId="canvas-create-panel-denial" tone="warning">
          {denial}
        </OctantAlert>
      ) : null}
      {importHtml === undefined || (create !== undefined && !importing) ? null : (
        <CanvasHtmlImport
          context={props.context}
          onImport={importHtml}
          {...(create === undefined ? {} : { startOpen: true, onClose: () => setImporting(false) })}
          {...(props.onImported === undefined ? {} : { onImported: props.onImported })}
        />
      )}
      {importDocument === undefined || !importingDocument ? null : (
        <Suspense fallback={null}>
          <CanvasDocumentImport
            context={props.context}
            onClose={() => setImportingDocument(false)}
            onImport={importDocument}
            onImported={(result) => props.onDocumentImported?.(result.card)}
          />
        </Suspense>
      )}
    </section>
  );
}
