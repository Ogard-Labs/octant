import { ArtifactField } from "./ArtifactParts";
import type { CanvasDefinition } from "@octant/contracts/canvas";
import { CANVAS_CARD_SCHEMA_VERSION } from "@octant/contracts/canvas-cards";
import type {
  CanvasRefreshCancelRequest,
  CanvasRefreshDenialCode,
  CanvasRefreshRecipe,
  CanvasRefreshRecipeId,
  CanvasRefreshRequest,
  CanvasRefreshRequestId,
  CanvasRefreshResult,
  CanvasRefreshSkillOption,
} from "@octant/contracts/canvas-refresh";
import { Ban, Check, RefreshCw, TriangleAlert } from "../ui/icons";
import { useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSpinner } from "../ui/base/OctantSpinner";

/**
 * Canvas refresh control (C2) and its skill provenance.
 *
 * The renderer forwards a recipe and the canvas's own provenance; the server
 * reauthorizes every field before any side effect, so holding them widens no
 * authority. Denials are rendered from mapped safe copy keyed on the denial
 * code, never the raw server message, and every state is conveyed with an icon
 * *and* words so it never depends on color alone.
 */

/** Everything a refresh request needs beyond its envelope and recipe. */
export type CanvasRefreshRequestBase = Omit<
  CanvasRefreshRequest,
  "schemaVersion" | "kind" | "requestId" | "recipe"
>;

/**
 * Derive the refresh recipe for a canvas.
 *
 * A `CanvasDefinition` carries no stored recipe, so the only refreshable thing
 * a canvas actually has is its canonical source manifest: the recipe is that
 * manifest plus the canvas's own host, mode, workspace, origin thread, provider
 * and model. Every one of those fields is re-checked against immutable canvas
 * provenance server-side, and a source that is not already a canonical canvas
 * source is refused there, so a derived recipe can only ever re-read what the
 * canvas already carries. A canvas with no sources has no recipe — refresh
 * requires at least one canonical source — and gets no control.
 */
export function deriveCanvasRefreshRecipe(
  definition: CanvasDefinition,
  base: CanvasRefreshRequestBase,
  newRecipeId?: () => CanvasRefreshRecipeId,
): CanvasRefreshRecipe | undefined {
  if (definition.sourceManifest.length === 0) return undefined;
  return {
    schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
    kind: "canvas-refresh-recipe",
    recipeId:
      newRecipeId === undefined ? (crypto.randomUUID() as CanvasRefreshRecipeId) : newRecipeId(),
    canvasId: base.canvasId,
    hostId: base.hostId,
    mode: base.mode,
    workspace: base.workspace,
    originThreadId: base.originThreadId,
    providerInstanceId: base.providerInstanceId,
    modelId: base.modelId,
    parameters: [],
    sourceManifest: definition.sourceManifest,
  };
}

const DENIAL_COPY: Record<CanvasRefreshDenialCode, string> = {
  "malformed-request": "This refresh request was not valid.",
  unavailable: "This artifact cannot be refreshed right now.",
  unauthorized: "Refreshing this artifact is not authorized here.",
  "scope-mismatch": "This artifact belongs to a different workspace.",
  "mode-mismatch": "This thread cannot refresh this artifact.",
  "origin-thread-mismatch": "This artifact belongs to a different thread.",
  "stale-version": "This artifact changed. Reopen it and refresh again.",
  revoked: "Access to this artifact's sources was withdrawn.",
  offline: "This artifact's sources are offline.",
  incompatible: "This artifact's sources cannot be refreshed.",
  cancelled: "The refresh was cancelled.",
};

/** Safe, metadata-free copy for a refresh denial; never the server message. */
export function safeCanvasRefreshDenialReason(code: CanvasRefreshDenialCode): string {
  return DENIAL_COPY[code];
}

const FAILURE_COPY = "The refresh could not be completed.";
const CANCEL_FAILURE_COPY =
  "The cancellation could not be confirmed. Reopen the artifact to see its current state.";

/** Terminal, user-visible state of the most recent refresh. */
type RefreshRun =
  | { readonly kind: "idle" }
  | { readonly kind: "running" }
  | { readonly kind: "refreshed" }
  | { readonly kind: "partial" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "denied"; readonly reason: string };

export interface CanvasRefreshPanelProps {
  /** The canvas's refresh recipe; the control exists only because it does. */
  readonly recipe: CanvasRefreshRecipe;
  readonly requestBase: CanvasRefreshRequestBase;
  /** Host-owned dispatch that reauthorizes and runs the refresh server-side. */
  readonly onRefresh: (request: CanvasRefreshRequest) => Promise<CanvasRefreshResult>;
  /** Optional cancellation; enables the Cancel control when the host supports it. */
  readonly onCancel?: (request: CanvasRefreshCancelRequest) => Promise<CanvasRefreshResult>;
  /**
   * Skills the host published as eligible to present this canvas. A derived
   * recipe names no skill of its own and a renderer cannot mint a digest-pinned
   * identity, so this list is the only way a refresh can carry one. Empty or
   * absent means refresh proceeds without a skill.
   */
  readonly skillOptions?: ReadonlyArray<CanvasRefreshSkillOption>;
  /** Closes the dialog the panel stands in. */
  readonly onClose?: () => void;
  /** Mint a request id; defaults to `crypto.randomUUID`. Injectable for tests. */
  readonly newRequestId?: () => CanvasRefreshRequestId;
}

export function CanvasRefreshPanel(props: CanvasRefreshPanelProps) {
  const [run, setRun] = useState<RefreshRun>({ kind: "idle" });
  const [selectedSkillId, setSelectedSkillId] = useState("");
  // A monotonic token lets a cancellation or a newer refresh supersede a stale
  // in-flight dispatch, so a late resolution can never clobber the UI.
  const token = useRef(0);
  const inFlightRequestId = useRef<CanvasRefreshRequestId | undefined>(undefined);
  const running = run.kind === "running";
  const sourceCount = props.recipe.sourceManifest.length;
  const skillOptions = props.skillOptions ?? [];
  const selectedSkill = skillOptions.find(
    (option) => String(option.skill.qualifiedId) === selectedSkillId,
  );

  async function refresh() {
    const current = (token.current += 1);
    const requestId =
      props.newRequestId === undefined
        ? (crypto.randomUUID() as CanvasRefreshRequestId)
        : props.newRequestId();
    inFlightRequestId.current = requestId;
    setRun({ kind: "running" });
    try {
      const result = await props.onRefresh({
        schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
        kind: "canvas-refresh",
        requestId,
        // The chosen skill rides on the recipe the server reauthorizes; the
        // recipe's identity is unchanged, so a cancellation still matches.
        recipe:
          selectedSkill === undefined
            ? props.recipe
            : { ...props.recipe, skill: selectedSkill.skill },
        ...props.requestBase,
      });
      if (token.current !== current) return;
      setRun(interpretResult(result));
    } catch {
      if (token.current !== current) return;
      setRun({ kind: "failed", reason: FAILURE_COPY });
    }
  }

  async function cancel() {
    const requestId = inFlightRequestId.current;
    if (props.onCancel === undefined || requestId === undefined) return;
    // Invalidate the in-flight refresh so its late resolution cannot clobber
    // the authoritative cancellation outcome rendered below.
    const current = (token.current += 1);
    try {
      const result = await props.onCancel({
        schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
        kind: "canvas-refresh-cancel",
        requestId,
        recipeId: props.recipe.recipeId,
        canvasId: props.requestBase.canvasId,
      });
      if (token.current !== current) return;
      // The server's cancel receipt is authoritative and can lose the race:
      // a `ready` receipt means the refresh completed and a new version was
      // saved, so the outcome is interpreted like any other refresh result
      // rather than blindly claiming a cancellation that never happened.
      setRun(interpretResult(result));
    } catch {
      if (token.current !== current) return;
      // Without a receipt the refresh outcome is unknown; say so instead of
      // claiming the previous canvas is unchanged.
      setRun({ kind: "failed", reason: CANCEL_FAILURE_COPY });
    }
  }

  return (
    <section
      aria-label="Artifact refresh"
      className="artifact-panel"
      data-dialog-body="true"
      data-run={run.kind}
    >
      <OctantDialogHeader
        description={`Re-reads ${
          sourceCount === 1 ? "this artifact's source" : `all ${sourceCount} artifact sources`
        } and saves a new version when every source is ready.`}
        descriptionId="canvas-refresh-description"
        title="Refresh"
        titleId="canvas-refresh-title"
      />
      {skillOptions.length === 0 ? null : (
        <div className="artifact-fields">
          <ArtifactField htmlFor="canvas-refresh-skill" label="Presentation skill">
            <OctantSelectField
              data-testid="canvas-refresh-skill"
              disabled={running}
              id="canvas-refresh-skill"
              onValueChange={(value) => setSelectedSkillId(value)}
              options={[
                { id: "", label: "No skill" },
                ...skillOptions.map((option) => ({
                  id: String(option.skill.qualifiedId),
                  label: option.displayName,
                })),
              ]}
              value={selectedSkillId}
            />
          </ArtifactField>
        </div>
      )}
      <RefreshStatus run={run} />
      <OctantDialogFooter>
        {running && props.onCancel !== undefined ? (
          <OctantButton
            type="button"
            variant="secondary"
            data-testid="canvas-refresh-cancel"
            onClick={() => void cancel()}
          >
            Cancel refresh
          </OctantButton>
        ) : props.onClose === undefined ? null : (
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            Close
          </OctantButton>
        )}
        <OctantButton
          type="button"
          aria-describedby="canvas-refresh-description"
          aria-disabled={running ? true : undefined}
          data-testid="canvas-refresh-submit"
          onClick={() => {
            if (running) return;
            void refresh();
          }}
        >
          {running ? <OctantSpinner size={16} /> : <RefreshCw aria-hidden="true" size={16} />}
          <span>Refresh artifact</span>
        </OctantButton>
      </OctantDialogFooter>
    </section>
  );
}

function RefreshStatus(props: { readonly run: RefreshRun }) {
  const { run } = props;
  if (run.kind === "idle") return null;
  const isError = run.kind === "denied" || run.kind === "failed";
  const text =
    run.kind === "running"
      ? "Refreshing…"
      : run.kind === "refreshed"
        ? "Artifact refreshed."
        : run.kind === "partial"
          ? "Some sources could not be refreshed. The previous artifact is unchanged."
          : run.kind === "cancelled"
            ? "Refresh cancelled."
            : run.reason;
  return (
    /* ui-boundary-exception: compact-status */
    <p
      className="artifact-panel__status"
      data-run={run.kind}
      data-testid="canvas-refresh-status"
      role={isError ? "alert" : "status"}
      aria-live="polite"
    >
      {run.kind === "refreshed" ? (
        <Check aria-hidden="true" size={16} />
      ) : isError ? (
        <Ban aria-hidden="true" size={16} />
      ) : run.kind === "partial" ? (
        <TriangleAlert aria-hidden="true" size={16} />
      ) : null}
      <span>{text}</span>
    </p>
  );
}

/** Reduce a server refresh result to a safe, terminal UI state. */
function interpretResult(result: CanvasRefreshResult): RefreshRun {
  if (result.kind === "denied") {
    return { kind: "denied", reason: safeCanvasRefreshDenialReason(result.denialCode) };
  }
  switch (result.receipt.outcome) {
    case "ready":
      return { kind: "refreshed" };
    case "limited":
    case "partial":
      return { kind: "partial" };
    case "cancelled":
      return { kind: "cancelled" };
    case "failed":
      return { kind: "failed", reason: FAILURE_COPY };
  }
}
