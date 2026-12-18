import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasCreateReceipt,
  CanvasHtmlImportRequest,
  CanvasHtmlImportResult,
  CanvasThreadReferenceCard,
} from "@octant/contracts/canvas-cards";
import type { CanvasDocumentRecipe } from "@octant/contracts/canvas-skill";
import { useEffect, useRef, useState } from "react";
import {
  CreateCanvasDraft,
  type CanvasCreationContext,
  type CanvasRecipeFillRequest,
} from "./CreateCanvasDraft";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { CanvasHtmlImport } from "./CanvasHtmlImport";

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
  /** Present when the panel stands in a dialog: closes it without creating. */
  readonly onCancel?: () => void;
}

export function CanvasCreatePanel(props: CanvasCreatePanelProps) {
  const [denial, setDenial] = useState<string | null>(null);
  const [recipes, setRecipes] = useState<ReadonlyArray<CanvasDocumentRecipe>>([]);
  // Import HTML… is a quiet button at the start of the create form's footer;
  // pressed, the import form takes the create form's place until it is
  // cancelled, so the dialog holds one form at a time.
  const [importing, setImporting] = useState(false);
  const createdCard = useRef<CanvasThreadReferenceCard | null>(null);
  const client = props.client;
  const create = client.create;
  // A host without the import route offers no import, rather than a form
  // whose every submission fails.
  const importHtml =
    client.importHtml === undefined
      ? undefined
      : (request: CanvasHtmlImportRequest) =>
          client.importHtml?.(request) ?? Promise.reject(new Error("Import is unavailable."));

  // A host without the recipe route, or one whose list fails to load, still
  // offers a blank Canvas; the chooser simply does not appear.
  useEffect(() => {
    if (client.recipes === undefined) return;
    let current = true;
    client.recipes().then(
      (catalog) => {
        if (current) setRecipes(catalog.recipes);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);

  if (create === undefined && importHtml === undefined) return null;

  return (
    <section
      aria-label="Create Canvas"
      className="canvas-create-panel"
      data-testid="canvas-create-panel"
    >
      {/* Offer the create draft only where the client carries plain create,
          rather than a form every submit of which the host would refuse. */}
      {create === undefined || importing ? null : (
        <CreateCanvasDraft
          context={props.context}
          recipes={recipes}
          {...(props.onAskAgentToFill === undefined
            ? {}
            : { onAskAgentToFill: props.onAskAgentToFill })}
          {...(props.onCancel === undefined ? {} : { onCancel: props.onCancel })}
          {...(importHtml === undefined
            ? {}
            : {
                leadingAction: (
                  <OctantButton
                    data-testid="canvas-import-html-open"
                    onClick={() => setImporting(true)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Import HTML…
                  </OctantButton>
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
    </section>
  );
}
