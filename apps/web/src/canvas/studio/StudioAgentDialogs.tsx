import { useId, useMemo, useState, type RefObject } from "react";
import { generate } from "lean-qr";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import { OctantFieldGroup } from "../../ui/base/OctantField";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField, type OctantSelectOption } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { ArtifactField } from "../ArtifactParts";
import type {
  DesignStudioAgentOutcome,
  DesignStudioExploreBrief,
  DesignStudioStartSource,
} from "./designStudioHost";

/** Explore asks for this many directions at least and at most. */
export const STUDIO_EXPLORE_MIN_DIRECTIONS = 2;
export const STUDIO_EXPLORE_MAX_DIRECTIONS = 5;
const BRIEF_MAX_CHARS = 600;
const NAME_MAX_CHARS = 40;
const ROUTING = "routing";

interface BriefDraft {
  readonly key: string;
  readonly name: string;
  readonly brief: string;
  readonly model: string;
}

const STARTER_NAMES = ["Calm", "Bold", "Playful", "Editorial", "Compact"] as const;

function starterDraft(index: number): BriefDraft {
  return {
    key: `direction-${String(index)}-${String(Date.now())}`,
    name: STARTER_NAMES[index] ?? `Direction ${String(index + 1)}`,
    brief: "",
    model: ROUTING,
  };
}

/** The models Explore offers: each tool-capable model of each ready provider. */
export function studioExploreModelOptions(
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<OctantSelectOption> {
  const options: OctantSelectOption[] = [{ id: ROUTING, label: "Use this thread's model" }];
  for (const group of groups) {
    for (const section of group.sections) {
      if (section.id !== "tool-capable") continue;
      for (const picker of section.models) {
        options.push({
          id: `${String(group.instance.id)}\u0000${String(picker.model.id)}`,
          label: picker.model.displayName,
          group: group.instance.displayName,
        });
      }
    }
  }
  return options;
}

/** The briefs a set of drafts makes, or why they cannot be sent yet. */
export function studioExploreBriefs(
  drafts: ReadonlyArray<{ readonly name: string; readonly brief: string; readonly model: string }>,
  options: ReadonlyArray<OctantSelectOption>,
):
  | { readonly ok: true; readonly briefs: ReadonlyArray<DesignStudioExploreBrief> }
  | { readonly ok: false; readonly reason: string } {
  if (drafts.length < STUDIO_EXPLORE_MIN_DIRECTIONS) {
    return { ok: false, reason: "Explore needs at least two directions." };
  }
  const names = new Set<string>();
  const briefs: DesignStudioExploreBrief[] = [];
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (name === "") return { ok: false, reason: "Name every direction." };
    if (names.has(name.toLowerCase()))
      return { ok: false, reason: "Give each direction its own name." };
    names.add(name.toLowerCase());
    if (draft.brief.trim() === "") return { ok: false, reason: `Write a brief for ${name}.` };
    const option = options.find((entry) => entry.id === draft.model);
    const [providerInstanceId, modelId] =
      draft.model === ROUTING || option === undefined ? [] : draft.model.split("\u0000");
    if (draft.model !== ROUTING && (providerInstanceId === undefined || modelId === undefined)) {
      return { ok: false, reason: `Pick a model for ${name} again.` };
    }
    briefs.push({
      name,
      brief: draft.brief.trim(),
      ...(providerInstanceId === undefined || modelId === undefined || option === undefined
        ? {}
        : {
            providerInstanceId: decodeProviderInstanceId(providerInstanceId),
            modelId: decodeProviderModelId(modelId),
            modelLabel: option.label,
          }),
    });
  }
  return { ok: true, briefs };
}

function useSend() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const run = async (
    send: () => Promise<DesignStudioAgentOutcome>,
    onSent: () => void,
  ): Promise<void> => {
    setBusy(true);
    setProblem(undefined);
    const outcome = await send().catch((): DesignStudioAgentOutcome => ({
      status: "refused",
      message: "The thread did not take the message. Try again.",
    }));
    setBusy(false);
    if (outcome.status === "sent") onSent();
    else setProblem(outcome.message);
  };
  return { busy, problem, run };
}

/**
 * Explore: two to five directions, each with a short brief and its own
 * provider and model. The host makes a named direction for each and asks the
 * owning thread to run one agent per direction; the person compares them in
 * the Canvas's directions and adopts what they like.
 */
export function StudioExploreDialog({
  providerGroups,
  onStart,
  onClose,
  restoreFocus,
}: {
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly onStart: (
    briefs: ReadonlyArray<DesignStudioExploreBrief>,
  ) => Promise<DesignStudioAgentOutcome>;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const options = useMemo(() => studioExploreModelOptions(providerGroups), [providerGroups]);
  const [drafts, setDrafts] = useState<ReadonlyArray<BriefDraft>>(() => [
    starterDraft(0),
    starterDraft(1),
  ]);
  const { busy, problem, run } = useSend();
  const checked = studioExploreBriefs(drafts, options);
  const nonEmptyError = useMemo(() => {
    if (drafts.length < STUDIO_EXPLORE_MIN_DIRECTIONS) {
      return "Explore needs at least two directions.";
    }
    const seen = new Set<string>();
    for (const draft of drafts) {
      const name = draft.name.trim();
      if (name !== "") {
        if (seen.has(name.toLowerCase())) return "Give each direction its own name.";
        seen.add(name.toLowerCase());
      }
      const option = options.find((entry) => entry.id === draft.model);
      const [providerInstanceId, modelId] =
        draft.model === ROUTING || option === undefined ? [] : draft.model.split("\u0000");
      if (draft.model !== ROUTING && (providerInstanceId === undefined || modelId === undefined)) {
        return `Pick a model for ${name || "each direction"} again.`;
      }
    }
    return undefined;
  }, [drafts, options]);
  const shownReason = checked.ok ? undefined : nonEmptyError;
  const update = (key: string, patch: Partial<Omit<BriefDraft, "key">>) =>
    setDrafts((current) =>
      current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)),
    );
  return (
    <OctantDialog
      className="design-studio-agent-dialog design-studio-agent-dialog--explore"
      describedBy={descriptionId}
      label="Explore directions"
      labelledBy={titleId}
      onClose={() => {
        if (!busy) onClose();
      }}
      open
      {...(restoreFocus === undefined ? {} : { restoreFocus })}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!checked.ok || busy) return;
          void run(() => onStart(checked.briefs), onClose);
        }}
      >
        <OctantDialogHeader
          description="Each direction starts a separate agent using its selected model."
          descriptionId={descriptionId}
          title="Explore directions"
          titleId={titleId}
        />
        <OctantFieldGroup className="design-studio-agent-dialog__fields">
          {drafts.map((draft, index) => (
            <fieldset
              className="design-studio-agent-dialog__direction"
              data-testid="design-studio-explore-direction"
              key={draft.key}
            >
              <legend className="sr-only">{`Direction ${String(index + 1)}`}</legend>
              <div className="design-studio-agent-dialog__row">
                <OctantInput
                  aria-label={`Direction ${String(index + 1)} name`}
                  maxLength={NAME_MAX_CHARS}
                  onChange={(event) => update(draft.key, { name: event.target.value })}
                  value={draft.name}
                />
                <OctantSelectField
                  aria-label={`Direction ${String(index + 1)} model`}
                  onValueChange={(value) => update(draft.key, { model: value })}
                  options={options}
                  value={draft.model}
                />
                <OctantButton
                  aria-label={`Remove direction ${String(index + 1)}`}
                  disabled={drafts.length <= STUDIO_EXPLORE_MIN_DIRECTIONS}
                  onClick={() =>
                    setDrafts((current) => current.filter((entry) => entry.key !== draft.key))
                  }
                  type="button"
                  variant="ghost"
                >
                  Remove
                </OctantButton>
              </div>
              <OctantTextarea
                aria-label={`Direction ${String(index + 1)} brief`}
                maxLength={BRIEF_MAX_CHARS}
                onChange={(event) => update(draft.key, { brief: event.target.value })}
                placeholder="What this direction tries, in a sentence or two"
                rows={2}
                value={draft.brief}
              />
            </fieldset>
          ))}
          <OctantButton
            disabled={drafts.length >= STUDIO_EXPLORE_MAX_DIRECTIONS}
            className="design-studio-agent-dialog__add"
            onClick={() => setDrafts((current) => [...current, starterDraft(current.length)])}
            type="button"
            variant="secondary"
          >
            Add a direction
          </OctantButton>
        </OctantFieldGroup>
        <p aria-live="polite" className="design-studio-agent-dialog__problem">
          {problem}
        </p>
        <OctantDialogFooter
          {...(shownReason === undefined ? {} : { reason: shownReason, reasonId })}
        >
          <OctantButton disabled={busy} onClick={onClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton
            {...(shownReason === undefined ? {} : { "aria-describedby": reasonId })}
            data-testid="design-studio-explore-start"
            disabled={busy || !checked.ok}
            type="submit"
          >
            {busy ? "Starting…" : `Explore ${String(drafts.length)} directions`}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}

/**
 * Start from a picture: a picture in the Project or a screenshot this thread
 * kept in its Browser, which the agent recreates as editable layers.
 */
export function StudioStartFromDialog({
  onStart,
  onClose,
  restoreFocus,
}: {
  readonly onStart: (
    source: DesignStudioStartSource,
    note: string,
  ) => Promise<DesignStudioAgentOutcome>;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const pathId = useId();
  const noteId = useId();
  const [kind, setKind] = useState<DesignStudioStartSource["kind"]>("project-file");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const { busy, problem, run } = useSend();
  const trimmed = reference.trim();
  const invalidPath =
    trimmed !== "" &&
    kind === "project-file" &&
    (trimmed.startsWith("/") || trimmed.split("/").includes(".."));
  const canStart = trimmed !== "" && !invalidPath;
  const reason = invalidPath ? "Name the picture by its path inside the Project." : undefined;
  return (
    <OctantDialog
      className="design-studio-agent-dialog"
      describedBy={descriptionId}
      label="Start from a picture"
      labelledBy={titleId}
      onClose={() => {
        if (!busy) onClose();
      }}
      open
      {...(restoreFocus === undefined ? {} : { restoreFocus })}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!canStart || busy) return;
          const source: DesignStudioStartSource =
            kind === "project-file"
              ? { kind: "project-file", path: trimmed }
              : { kind: "browser-capture", captureId: trimmed };
          void run(() => onStart(source, note), onClose);
        }}
      >
        <OctantDialogHeader
          description="The agent recreates a screenshot, a sketch photo, or a captured page as editable layers in this design's look."
          descriptionId={descriptionId}
          title="Start from a picture"
          titleId={titleId}
        />
        <div className="artifact-panel">
          <div className="artifact-fields">
            <ArtifactField htmlFor={`${pathId}-kind`} label="Picture">
              <OctantSelectField
                id={`${pathId}-kind`}
                onValueChange={(value) =>
                  setKind(value === "browser-capture" ? "browser-capture" : "project-file")
                }
                options={[
                  { id: "project-file", label: "A picture in the Project" },
                  { id: "browser-capture", label: "A screenshot from this thread's Browser" },
                ]}
                value={kind}
              />
            </ArtifactField>
            <ArtifactField
              htmlFor={pathId}
              label={kind === "project-file" ? "Path in the Project" : "Capture id"}
            >
              <OctantInput
                id={pathId}
                onChange={(event) => setReference(event.target.value)}
                placeholder={kind === "project-file" ? "screens/home.png" : "capture id"}
                value={reference}
              />
            </ArtifactField>
            <ArtifactField htmlFor={noteId} label="Note (optional)">
              <OctantTextarea
                id={noteId}
                maxLength={BRIEF_MAX_CHARS}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                value={note}
              />
            </ArtifactField>
          </div>
        </div>
        <p aria-live="polite" className="design-studio-agent-dialog__problem">
          {problem}
        </p>
        <OctantDialogFooter {...(reason === undefined ? {} : { reason, reasonId })}>
          <OctantButton disabled={busy} onClick={onClose} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton
            {...(reason === undefined ? {} : { "aria-describedby": reasonId })}
            disabled={busy || !canStart}
            type="submit"
          >
            {busy ? "Sending…" : "Recreate"}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}

/** The quiet zone the QR specification asks for around the symbol, in modules. */
const QUIET_ZONE = 4;

/**
 * Open on phone: the address of the owning thread as a QR code the phone app
 * reads. The phone opens the thread, where a running design is run by
 * single-use ticket in its sandboxed web view as it already is.
 */
export function StudioPhoneDialog({
  link,
  onClose,
  restoreFocus,
}: {
  readonly link: string;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [status, setStatus] = useState<string | undefined>(undefined);
  const symbol = useMemo(() => generate(link), [link]);
  const extent = symbol.size + QUIET_ZONE * 2;
  let modules = "";
  for (let y = 0; y < symbol.size; y += 1) {
    for (let x = 0; x < symbol.size; x += 1) {
      if (symbol.get(x, y)) {
        modules += `M${String(x + QUIET_ZONE)} ${String(y + QUIET_ZONE)}h1v1h-1z`;
      }
    }
  }
  return (
    <OctantDialog
      className="design-studio-agent-dialog"
      describedBy={descriptionId}
      label="Open on phone"
      labelledBy={titleId}
      onClose={onClose}
      open
      {...(restoreFocus === undefined ? {} : { restoreFocus })}
    >
      <OctantDialogHeader
        description="Scan this with the Octant app on a phone paired with this computer. It opens this design's thread."
        descriptionId={descriptionId}
        title="Open on phone"
        titleId={titleId}
      />
      <div className="design-studio-agent-dialog__qr">
        <svg
          aria-label="Thread address QR"
          className="design-studio-phone-qr"
          data-testid="design-studio-phone-qr"
          role="img"
          shapeRendering="crispEdges"
          viewBox={`0 0 ${String(extent)} ${String(extent)}`}
        >
          <rect className="design-studio-phone-qr__ground" height={extent} width={extent} />
          <path className="design-studio-phone-qr__modules" d={modules} />
        </svg>
      </div>
      <p aria-live="polite" className="design-studio-agent-dialog__problem">
        {status}
      </p>
      <OctantDialogFooter>
        <OctantButton
          onClick={() => {
            const clipboard = globalThis.navigator?.clipboard;
            if (clipboard === undefined || typeof clipboard.writeText !== "function") {
              setStatus("This window has no clipboard to copy to.");
              return;
            }
            void clipboard.writeText(link).then(
              () => setStatus("Copied the address."),
              () => setStatus("The clipboard refused the address."),
            );
          }}
          type="button"
          variant="secondary"
        >
          Copy address
        </OctantButton>
        <OctantButton onClick={onClose} type="button">
          Done
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
