import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasCreateReceipt,
  CanvasHtmlImportRequest,
  CanvasHtmlImportResult,
  CanvasThreadReferenceCard,
} from "@octant/contracts/canvas-cards";
import type { CanvasDocumentRecipe } from "@octant/contracts/canvas-skill";
import type { CanvasDocumentImportRequest } from "@octant/contracts/canvas-document-import";
import type {
  CanvasContributedTemplateSummary,
  CanvasLibraryTemplateSummary,
} from "@octant/contracts/canvas-library";
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CreateCanvasDraft,
  type CanvasCreationContext,
  type CanvasRecipeFillRequest,
} from "./CreateCanvasDraft";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { CanvasHtmlImport } from "./CanvasHtmlImport";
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
  const [recipes, setRecipes] = useState<ReadonlyArray<CanvasDocumentRecipe>>([]);
  const [libraryTemplates, setLibraryTemplates] = useState<
    ReadonlyArray<CanvasLibraryTemplateSummary>
  >([]);
  const [skillTemplates, setSkillTemplates] = useState<
    ReadonlyArray<CanvasContributedTemplateSummary>
  >([]);
  // Import HTML… is a quiet button at the start of the create form's footer;
  // pressed, the import form takes the create form's place until it is
  // cancelled, so the dialog holds one form at a time.
  const [importing, setImporting] = useState(false);
  const [importingDocument, setImportingDocument] = useState(false);
  const createdCard = useRef<CanvasThreadReferenceCard | null>(null);
  const generator = useCanvasGenerator();
  const panelRef = useRef<HTMLElement>(null);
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

  // The person's own templates join the chooser when the host keeps a
  // library and lends it to this window, with those trusted, enabled skills
  // offer; otherwise none are offered.
  useEffect(() => {
    if (client.library === undefined) return;
    let current = true;
    client.library().then(
      (result) => {
        if (current && result.kind === "canvas-library") {
          setLibraryTemplates(result.library.templates);
          setSkillTemplates(result.library.contributed?.templates ?? []);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);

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

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel === null || importing || importingDocument) return;
    return fitTemplateFrame(panel);
  }, [recipes, libraryTemplates, skillTemplates, importing, importingDocument]);

  if (create === undefined && importHtml === undefined) return null;

  return (
    <section
      aria-label="Create Canvas"
      className="canvas-create-panel"
      data-testid="canvas-create-panel"
      ref={panelRef}
    >
      {/* Offer the create draft only where the client carries plain create,
          rather than a form every submit of which the host would refuse. */}
      {create === undefined || importing || importingDocument ? null : (
        <CreateCanvasDraft
          context={props.context}
          libraryTemplates={libraryTemplates}
          recipes={recipes}
          skillTemplates={skillTemplates}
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

/**
 * Holds the template chooser's frame to the shortest group's rows (or the
 * group list, if that is taller), so no group shows an empty band and the
 * longer ones scroll inside the frame under its fade; the frame, and with it
 * the dialog, keeps one height from group to group. Sized to the tallest
 * group, the frame stood about 140px empty under Documents' last row. Also
 * keeps the chosen template in view when its group opens.
 */
function fitTemplateFrame(panel: HTMLElement): (() => void) | undefined {
  const frame = panel.querySelector<HTMLElement>(".canvas-start-from__panes");
  const groups = frame?.querySelector<HTMLElement>(".canvas-start-from__groups") ?? null;
  const stack = frame?.querySelector<HTMLElement>(".canvas-start-from__stack") ?? null;
  if (frame === null || groups === null || stack === null) return undefined;
  const panes = Array.from(stack.querySelectorAll<HTMLElement>(".canvas-start-from__panel"));
  const lists = Array.from(stack.querySelectorAll<HTMLElement>(".canvas-start-from__options"));
  const tabs = Array.from(groups.querySelectorAll<HTMLElement>(".canvas-start-from__group"));
  const px = (value: string) => Number.parseFloat(value) || 0;
  const fit = () => {
    const first = panes[0];
    const lastTab = tabs[tabs.length - 1];
    if (first === undefined || lastTab === undefined || lists.length === 0) return;
    const paneStyle = getComputedStyle(first);
    const rows =
      Math.min(...lists.map((list) => list.offsetHeight)) +
      px(paneStyle.paddingTop) +
      px(paneStyle.paddingBottom);
    const frameStyle = getComputedStyle(frame);
    const frameBox = frame.getBoundingClientRect();
    const groupsBox = groups.getBoundingClientRect();
    const stackBox = stack.getBoundingClientRect();
    const groupRows =
      lastTab.getBoundingClientRect().bottom -
      groupsBox.top +
      groups.scrollTop +
      px(getComputedStyle(groups).paddingBottom);
    // In a narrow window the groups are a row above the list rather than a
    // column beside it.
    const height =
      stackBox.top >= groupsBox.bottom - 1
        ? stackBox.top - frameBox.top + rows + px(frameStyle.borderBottomWidth)
        : Math.max(rows, groupRows) +
          px(frameStyle.borderTopWidth) +
          px(frameStyle.borderBottomWidth);
    panel.style.setProperty("--canvas-start-frame", `${String(Math.ceil(height))}px`);
  };
  // The chosen row clears the fade at the list's edge, as the arrow keys'
  // scrolling does.
  const reveal = () => {
    const open = panes.find((pane) => pane.dataset.open === "true");
    const chosen = open?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (open === undefined || chosen === null || chosen === undefined) return;
    const edge = px(getComputedStyle(open).scrollPaddingTop);
    const openBox = open.getBoundingClientRect();
    const chosenBox = chosen.getBoundingClientRect();
    if (chosenBox.top < openBox.top + edge) {
      open.scrollTop -= openBox.top + edge - chosenBox.top;
    } else if (chosenBox.bottom > openBox.bottom - edge) {
      open.scrollTop += chosenBox.bottom - (openBox.bottom - edge);
    }
  };
  // The open list ends in the gap above a row whose name the frame's foot
  // would cut through, so no name shows as a sliver under the fade ("Audit
  // report" read as its top half); the frame keeps its height, and the few
  // pixels under the list stay empty.
  const snap = () => {
    for (const pane of panes) pane.style.removeProperty("max-height");
    const open = panes.find((pane) => pane.dataset.open === "true");
    if (open === undefined || open.scrollTop !== 0) return;
    const openBox = open.getBoundingClientRect();
    for (const row of Array.from(
      open.querySelectorAll<HTMLElement>(".canvas-start-from__option"),
    )) {
      const rowBox = row.getBoundingClientRect();
      const name = row.querySelector<HTMLElement>(".canvas-start-from__title");
      if (name === null || rowBox.top >= openBox.bottom) continue;
      if (name.getBoundingClientRect().bottom > openBox.bottom) {
        open.style.maxHeight = `${String(Math.floor(rowBox.top - openBox.top))}px`;
        return;
      }
    }
  };
  const settle = () => {
    fit();
    snap();
  };
  const opened = () => {
    snap();
    reveal();
  };
  settle();
  reveal();
  const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(settle);
  for (const element of [groups, ...lists]) resized?.observe(element);
  const changed =
    typeof MutationObserver === "undefined" ? undefined : new MutationObserver(opened);
  changed?.observe(stack, { attributeFilter: ["data-open"], subtree: true });
  return () => {
    resized?.disconnect();
    changed?.disconnect();
    panel.style.removeProperty("--canvas-start-frame");
    for (const pane of panes) pane.style.removeProperty("max-height");
  };
}
