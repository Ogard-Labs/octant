import "../styles/canvas-forms.css";
import type {
  CanvasCreateRequest,
  CanvasCreateReceipt,
  CanvasOriginThreadId,
  CanvasWorkspaceScope,
} from "@octant/contracts/canvas-cards";
import type { CanvasSourceManifest } from "@octant/contracts/canvas";
import type { CanvasDocumentRecipe } from "@octant/contracts/canvas-skill";
import type {
  CanvasContributedTemplateSummary,
  CanvasLibraryTemplateSummary,
} from "@octant/contracts/canvas-library";
import type { AgentRunAuthority } from "@octant/contracts/agent-run";
import type { HostId } from "@octant/contracts/host";
import type { OctantMode } from "@octant/contracts/modes";
import { canvasQuickStart } from "@octant/domain/canvas-quick-starts";
import { useCallback, useId, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { libraryStartValue } from "./canvasRecipeGroups";
import {
  blockCount,
  CanvasStartChooser,
  DEFAULT_CANVAS_START,
  type CanvasStartSources,
} from "./CanvasStartChooser";

export interface CanvasCreationContext {
  readonly hostId: HostId;
  readonly mode: OctantMode;
  readonly workspace: CanvasWorkspaceScope;
  readonly originThreadId: CanvasOriginThreadId;
  readonly requestedAuthority: AgentRunAuthority;
  readonly sourceManifest: CanvasSourceManifest;
}

/** What the attached thread's agent is asked to fill, once the Canvas exists. */
export interface CanvasRecipeFillRequest {
  readonly receipt: CanvasCreateReceipt;
  readonly recipe: CanvasDocumentRecipe;
  /** What the person said the Canvas should cover; empty when they said nothing. */
  readonly notes: string;
}

export interface CreateCanvasDraftProps {
  readonly context: CanvasCreationContext;
  readonly onCreate: (request: CanvasCreateRequest) => Promise<CanvasCreateReceipt | null>;
  /** After a create succeeds and any fill-in ask has been made. */
  readonly onSettled?: (receipt: CanvasCreateReceipt) => void;
  /** What the host offers beside its quick starts. */
  readonly sources: CanvasStartSources;
  /** Takes one of the person's templates out of their library. */
  readonly onRemoveLibraryTemplate?: (template: CanvasLibraryTemplateSummary) => Promise<void>;
  /**
   * Present only when a thread is attached whose agent can be asked. The ask
   * is an ordinary message on that thread, so the agent fills the Canvas with
   * the thread's own authority and nothing more.
   */
  readonly onAskAgentToFill?: (request: CanvasRecipeFillRequest) => Promise<boolean>;
  /** Present when the draft stands in a dialog: its quiet answer, before Create. */
  readonly onCancel?: () => void;
  /** A quiet action at the start of the footer, such as Import HTML…. */
  readonly leadingAction?: ReactNode;
}

export function CreateCanvasDraft({
  context,
  onCreate,
  onSettled,
  sources,
  onRemoveLibraryTemplate,
  onAskAgentToFill,
  onCancel,
  leadingAction,
}: CreateCanvasDraftProps) {
  const { recipes, libraryTemplates, skillTemplates } = sources;
  const fieldId = useId();
  const [title, setTitle] = useState("");
  const [startFrom, setStartFrom] = useState<string>(DEFAULT_CANVAS_START);
  const [askAgent, setAskAgent] = useState(true);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [denial, setDenial] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CanvasCreateReceipt | null>(null);
  const [fillOutcome, setFillOutcome] = useState<"asked" | "not-asked" | null>(null);
  // A quick start's id is the host's own, so it wins over a recipe that
  // happens to share it, as it does on the host.
  const quickStart = canvasQuickStart(startFrom);
  const recipe =
    quickStart === undefined
      ? recipes.find((candidate) => String(candidate.id) === startFrom)
      : undefined;
  const libraryTemplate = libraryTemplates.find(
    (candidate) => libraryStartValue(String(candidate.templateId)) === startFrom,
  );
  const skillTemplate =
    libraryTemplate === undefined
      ? skillTemplates.find(
          (candidate) => libraryStartValue(String(candidate.templateId)) === startFrom,
        )
      : undefined;
  // Either kind starts the same way: the host reads it by id, never from the window.
  const keptTemplate = libraryTemplate ?? skillTemplate;
  const willAskAgent = recipe !== undefined && onAskAgentToFill !== undefined && askAgent;

  const handleSubmit = useCallback(async () => {
    setDenial(null);
    setReceipt(null);
    setFillOutcome(null);
    setBusy(true);
    try {
      const request: Record<string, unknown> = {
        schemaVersion: 1,
        kind: "canvas-create",
        requestId: crypto.randomUUID(),
        // A Canvas from one of the person's templates, or one a skill
        // offers, starts blank and takes the template's blocks and look; the
        // host reads them from its library or from the skill.
        intent: keptTemplate === undefined ? "template" : "blank",
        hostId: context.hostId,
        mode: context.mode,
        workspace: context.workspace,
        originThreadId: context.originThreadId,
        title:
          title.trim() ||
          recipe?.title ||
          quickStart?.untitled ||
          keptTemplate?.title ||
          "Untitled",
        sourceManifest: context.sourceManifest,
        requestedAuthority: context.requestedAuthority,
      };
      if (recipe !== undefined) request.templateId = String(recipe.id);
      else if (quickStart !== undefined) request.templateId = quickStart.templateId;
      else if (keptTemplate !== undefined) {
        request.libraryTemplateId = String(keptTemplate.templateId);
      }
      const result = await onCreate(request as CanvasCreateRequest);
      if (!result) {
        setDenial("This computer refused to create it.");
        return;
      }
      // The agent is asked only once the Canvas exists, so the message names
      // a Canvas it can read and revise rather than one that might not appear.
      if (willAskAgent) {
        let asked = false;
        try {
          asked = await onAskAgentToFill({ receipt: result, recipe, notes: notes.trim() });
        } catch {
          asked = false;
        }
        setFillOutcome(asked ? "asked" : "not-asked");
      }
      setReceipt(result);
      onSettled?.(result);
    } finally {
      setBusy(false);
    }
  }, [
    context,
    title,
    recipe,
    quickStart,
    keptTemplate,
    notes,
    willAskAgent,
    onAskAgentToFill,
    onCreate,
    onSettled,
  ]);

  if (receipt) {
    return (
      <div data-testid="canvas-create-success">
        <div data-testid="receipt-canvas-id">{String(receipt.canvasId)}</div>
        <div data-testid="receipt-status">{receipt.outcome}</div>
        {fillOutcome === null ? null : (
          <p className="canvas-start-from__note" role="status">
            {fillOutcome === "asked"
              ? "Asked this thread's agent to fill it in."
              : "The Canvas is ready, but the agent could not be asked. Ask in the thread."}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="canvas-revise-form"
      data-testid="canvas-create-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void handleSubmit();
      }}
    >
      <CanvasStartChooser onChange={setStartFrom} sources={sources} value={startFrom} />
      <label className="canvas-create__label" htmlFor={`${fieldId}-title`}>
        Title
      </label>
      <OctantInput
        data-testid="title-input"
        id={`${fieldId}-title`}
        placeholder={recipe?.title ?? quickStart?.untitled ?? keptTemplate?.title ?? "Untitled"}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      {/* What follows Title changes with the choice; the dialog holds room for
          the tallest, so choosing a template does not resize it. */}
      <div className="canvas-create__details">
        {quickStart !== undefined ? (
          <p className="canvas-start-from__note">
            Opens at once, ready to edit by hand or to hand to the thread's agent.
          </p>
        ) : skillTemplate !== undefined ? (
          <p className="canvas-start-from__note">{skillTemplateNote(skillTemplate)}</p>
        ) : libraryTemplate !== undefined ? (
          <>
            <p className="canvas-start-from__note">{libraryTemplateNote(libraryTemplate)}</p>
            {onRemoveLibraryTemplate === undefined ? null : (
              <span>
                <OctantButton
                  disabled={busy}
                  onClick={() => {
                    setStartFrom(DEFAULT_CANVAS_START);
                    void onRemoveLibraryTemplate(libraryTemplate);
                  }}
                  type="button"
                  variant="ghost"
                >
                  Remove from your templates
                </OctantButton>
              </span>
            )}
          </>
        ) : onAskAgentToFill === undefined ? (
          <p className="canvas-start-from__note">
            Opens with the recipe's sections, each marked with what belongs there.
          </p>
        ) : (
          <>
            <label className="canvas-start-from__ask">
              <OctantCheckbox
                checked={askAgent}
                onChange={(event) => setAskAgent(event.target.checked)}
              />
              <span>Ask this thread's agent to fill it in</span>
            </label>
            {askAgent ? (
              <OctantTextarea
                aria-label="What should it cover?"
                data-testid="fill-notes-input"
                placeholder="What should it cover? Optional"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            ) : (
              <p className="canvas-start-from__note">
                Opens with the recipe's sections, each marked with what belongs there.
              </p>
            )}
          </>
        )}
      </div>
      {denial ? (
        <div className="field-error" data-testid="denial-message">
          {denial}
        </div>
      ) : null}
      <OctantDialogFooter
        className="canvas-create__actions"
        {...(leadingAction === undefined ? {} : { leading: leadingAction })}
      >
        {onCancel === undefined ? null : (
          <OctantButton onClick={onCancel} type="button" variant="outline">
            Cancel
          </OctantButton>
        )}
        <OctantButton data-testid="create-button" disabled={busy} type="submit">
          {willAskAgent ? "Create and ask agent" : "Create"}
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}

/** What a Canvas from a template a skill offers opens with. */
function skillTemplateNote(template: CanvasContributedTemplateSummary): string {
  const look = template.lookName === undefined ? "" : `, in ${template.lookName}`;
  const leftOut =
    template.omitted.length === 0
      ? ""
      : " A note marks each picture, file, or source it could not bring.";
  return `Opens with the ${template.skill} skill's ${blockCount(template.blockCount)}${look}.${leftOut}`;
}

/** What a Canvas from one of the person's templates opens with. */
function libraryTemplateNote(template: CanvasLibraryTemplateSummary): string {
  const look = template.lookName === undefined ? "" : `, in ${template.lookName}`;
  const leftOut =
    template.omitted.length === 0
      ? ""
      : " A note marks each picture, file, or source it left behind with the Canvas it came from.";
  const outside =
    template.outsideContent === true
      ? " Like that Canvas, it is marked as holding outside content."
      : "";
  return `Opens with the template's ${blockCount(template.blockCount)}${look}.${leftOut}${outside}`;
}
