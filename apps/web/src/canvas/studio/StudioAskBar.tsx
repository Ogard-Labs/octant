import type { DesignLayerSummary } from "@octant/domain";
import { useId, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Circle,
  MessageSquare,
  Pencil,
  Target,
  X,
  type IconComponent,
} from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import type { DesignStudioAgentOutcome } from "./designStudioHost";
import { studioLayerRole, studioLayerWords } from "./studioLayerRole";
import type { StudioMark, StudioMarkKind, StudioPick, StudioTool } from "./studioTypes";

const MARK_TOOLS: ReadonlyArray<{
  readonly kind: StudioMarkKind;
  readonly label: string;
  readonly icon: IconComponent<16>;
}> = [
  { kind: "arrow", label: "Draw an arrow", icon: ArrowUpRight },
  { kind: "circle", label: "Circle something", icon: Circle },
  { kind: "scribble", label: "Scribble", icon: Pencil },
  { kind: "note", label: "Pin a note", icon: MessageSquare },
];

/** The most characters an ask carries; a longer request belongs in the thread. */
export const STUDIO_ASK_MAX_CHARS = 2_000;

/**
 * Quick actions on what the person picked, each a short request sent at once;
 * Translate starts the prompt instead, for the language.
 */
const PICK_ACTIONS: ReadonlyArray<
  | { readonly id: string; readonly label: string; readonly request: string }
  | { readonly id: string; readonly label: string; readonly draft: string }
> = [
  {
    id: "rewrite",
    label: "Rewrite",
    request: "Rewrite the text in what I picked, keeping what it says.",
  },
  {
    id: "shorten",
    label: "Shorten",
    request: "Shorten the text in what I picked, keeping what it says.",
  },
  { id: "expand", label: "Expand", request: "Expand the text in what I picked with more detail." },
  { id: "translate", label: "Translate…", draft: "Translate the text in what I picked into " },
];

/** Finds a layer of any frame in the design; nothing when an edit has removed it. */
export type StudioLayerLookup = (
  frameId: string,
  layerId: string,
) => DesignLayerSummary | undefined;

/**
 * What a picked part is called on its chip, in the words of its row under
 * Layers. The agent is sent the layer's id instead (`studioPickLine`); a person
 * has never seen that.
 */
export function studioPickLabel(
  pick: StudioPick,
  frameTitle: (frameId: string) => string,
  layerOf: StudioLayerLookup,
): string {
  switch (pick.kind) {
    case "frame":
      return frameTitle(pick.frameId);
    case "layer": {
      const layer = layerOf(pick.frameId, pick.layerId);
      if (layer === undefined) return "Deleted layer";
      const kind = studioLayerRole(layer).name;
      const words = studioLayerWords(layer);
      return words === undefined ? kind : `${kind} · ${words}`;
    }
    case "region": {
      const [first, ...further] = pick.layerIds;
      if (first === undefined) return "Region";
      if (further.length > 0) return `Region · ${String(pick.layerIds.length)} layers`;
      const layer = layerOf(pick.frameId, first);
      if (layer === undefined) return "Region";
      return `Region · ${studioLayerWords(layer) ?? studioLayerRole(layer).name}`;
    }
  }
}

/**
 * What every chip is called. Two that would read the same say which frame they
 * are on when those differ, and otherwise count in the order they were picked,
 * so each Remove says which one it drops.
 */
export function studioPickLabels(
  picks: ReadonlyArray<StudioPick>,
  frameTitle: (frameId: string) => string,
  layerOf: StudioLayerLookup,
): ReadonlyArray<string> {
  const plain = picks.map((pick) => studioPickLabel(pick, frameTitle, layerOf));
  const named = picks.map((pick, index) => {
    const label = plain[index] ?? "";
    const elsewhere = picks.some(
      (other, at) => plain[at] === label && other.frameId !== pick.frameId,
    );
    return elsewhere && pick.kind !== "frame" ? `${label} · ${frameTitle(pick.frameId)}` : label;
  });
  return named.map((label, index) => {
    const nth = named.slice(0, index + 1).filter((other) => other === label).length;
    return nth === 1 ? label : `${label} (${String(nth)})`;
  });
}

/**
 * The composer where the person points at parts of the design and asks the agent
 * to change them. Shift-click adds layers and frames, the lasso adds a region,
 * and marks are drawn over a frame; all of it travels with the prompt to the
 * Canvas's owning thread and none of it is saved into the design.
 */
export function StudioAskBar({
  picks,
  marks,
  tool,
  markKind,
  frameTitle,
  layerOf,
  onSetTool,
  onSetMarkKind,
  onRemovePick,
  onClearMarks,
  onSend,
  onClose,
}: {
  readonly picks: ReadonlyArray<StudioPick>;
  readonly marks: ReadonlyArray<StudioMark>;
  readonly tool: StudioTool;
  readonly markKind: StudioMarkKind;
  readonly frameTitle: (frameId: string) => string;
  readonly layerOf: StudioLayerLookup;
  readonly onSetTool: (tool: StudioTool) => void;
  readonly onSetMarkKind: (kind: StudioMarkKind) => void;
  readonly onRemovePick: (index: number) => void;
  readonly onClearMarks: () => void;
  readonly onSend: (prompt: string) => Promise<DesignStudioAgentOutcome>;
  readonly onClose: () => void;
}) {
  const promptId = useId();
  const statusId = useId();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const empty = prompt.trim() === "";
  const labels = studioPickLabels(picks, frameTitle, layerOf);
  const send = async (request = prompt.trim()) => {
    if (busy || request === "") return;
    setBusy(true);
    setStatus(undefined);
    const outcome = await onSend(request).catch((): DesignStudioAgentOutcome => ({
      status: "refused",
      message: "The thread did not take the message. Try again.",
    }));
    setBusy(false);
    if (outcome.status === "sent") {
      setPrompt("");
      setStatus("Sent to the thread. The agent revises this design there.");
    } else {
      setStatus(outcome.message);
    }
  };
  return (
    <section
      aria-label="Ask the agent about this design"
      className="design-studio__ask"
      data-testid="design-studio-ask"
    >
      <div className="design-studio__ask-row">
        <ul aria-label="Picked" className="design-studio__ask-picks">
          {picks.map((pick, index) => {
            const label = labels[index] ?? "";
            return (
              <li className="design-studio__ask-chip" key={`${pick.kind}:${String(index)}`}>
                <span>{label}</span>
                <OctantButton
                  aria-label={`Remove ${label}`}
                  onClick={() => onRemovePick(index)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <X aria-hidden="true" size={12} />
                </OctantButton>
              </li>
            );
          })}
          {marks.length === 0 ? null : (
            <li className="design-studio__ask-chip">
              <span>{marks.length === 1 ? "1 mark" : `${String(marks.length)} marks`}</span>
              <OctantButton
                aria-label="Clear marks"
                onClick={onClearMarks}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" size={12} />
              </OctantButton>
            </li>
          )}
          {picks.length === 0 && marks.length === 0 ? (
            <li className="design-studio__ask-hint">
              Shift-click layers or frames, draw a region, or mark the design.
            </li>
          ) : null}
        </ul>
        <OctantButton
          aria-label="Close Ask"
          onClick={onClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <form
        className="design-studio__ask-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor={promptId}>
          What should change
        </label>
        <OctantTextarea
          aria-describedby={status === undefined ? undefined : statusId}
          data-testid="design-studio-ask-input"
          id={promptId}
          maxLength={STUDIO_ASK_MAX_CHARS}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder="What should change?"
          rows={1}
          value={prompt}
        />
        <div className="design-studio__ask-foot">
          <div aria-label="Point at the design" className="design-studio__ask-tools" role="group">
            <OctantTooltip label="Select a region (L)" side="top">
              <OctantButton
                aria-label="Lasso"
                aria-pressed={tool === "lasso"}
                data-testid="design-studio-tool-lasso"
                onClick={() => onSetTool(tool === "lasso" ? "select" : "lasso")}
                size="icon-sm"
                type="button"
                variant={tool === "lasso" ? "secondary" : "ghost"}
              >
                <Target aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
            {MARK_TOOLS.map((entry) => {
              const active = tool === "mark" && markKind === entry.kind;
              const Icon = entry.icon;
              return (
                <OctantTooltip key={entry.kind} label={entry.label} side="top">
                  <OctantButton
                    aria-label={entry.label}
                    aria-pressed={active}
                    data-testid={`design-studio-mark-${entry.kind}`}
                    onClick={() => {
                      if (active) {
                        onSetTool("select");
                        return;
                      }
                      onSetMarkKind(entry.kind);
                      onSetTool("mark");
                    }}
                    size="icon-sm"
                    type="button"
                    variant={active ? "secondary" : "ghost"}
                  >
                    <Icon aria-hidden="true" size={16} />
                  </OctantButton>
                </OctantTooltip>
              );
            })}
          </div>
          {picks.length === 0 ? null : (
            <div
              aria-label="Ask about what you picked"
              className="design-studio__ask-actions"
              role="toolbar"
            >
              {PICK_ACTIONS.map((action) => (
                <OctantButton
                  disabled={busy}
                  key={action.id}
                  onClick={() => {
                    if ("request" in action) {
                      void send(action.request);
                      return;
                    }
                    setPrompt(action.draft);
                    queueMicrotask(() => {
                      const input = document.getElementById(promptId);
                      if (!(input instanceof HTMLTextAreaElement)) return;
                      input.focus();
                      input.setSelectionRange(action.draft.length, action.draft.length);
                    });
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {action.label}
                </OctantButton>
              ))}
            </div>
          )}
          <OctantButton
            aria-label={busy ? "Sending…" : "Send"}
            data-testid="design-studio-ask-send"
            disabled={busy || empty}
            size="icon"
            type="submit"
            variant="default"
          >
            <ArrowUp aria-hidden="true" size={16} />
          </OctantButton>
        </div>
      </form>
      {status === undefined ? null : (
        <p className="design-studio__ask-status" id={statusId} role="status">
          {status}
        </p>
      )}
    </section>
  );
}
