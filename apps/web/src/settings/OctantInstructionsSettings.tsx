import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import {
  decodeOctantInstructionsCommand,
  type OctantInstructionsView,
  type ProjectInstructionsView,
} from "@octant/contracts/octant-instructions";
import {
  OCTANT_INSTRUCTIONS_LIMITS,
  octantInstructionsWithinLimit,
  type OctantInstructionsText,
} from "@octant/domain/octant-instructions-policy";
import { looksLikeSecret } from "@octant/domain/secret-shaped-text-policy";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";
import "./octant-instructions.css";

export const YOUR_INSTRUCTIONS_PURPOSE = "Rules for working in Octant, sent with every new turn.";

export const YOUR_INSTRUCTIONS_MORE =
  "Which provider or model takes which job, and when to use threads, artifacts, automations, or the board. A provider's own instruction files still apply and come first on how it works.";

/** Two rules a person might write, shown in the empty field; never counted, saved or sent. */
export const YOUR_INSTRUCTIONS_EXAMPLE =
  "For example:\nPut long plans and reports in an artifact.\nAsk me before you set up an automation.";

export const ORCHESTRATION_PURPOSE =
  "Rules for coordinators, the threads that hand work to others. Sent after your instructions.";

export const ORCHESTRATION_MORE =
  "When to start a worker, which provider and model suits which task, how workers report back, and when to stop and ask. A coordinator you picked to go over the board gets them too. These rules give no access; what a coordinator may start is set under Orchestration.";

export const ORCHESTRATION_EXAMPLE =
  "For example:\nStart at most three workers at a time.\nStop and ask me before anything is merged.";

export const PROJECT_INSTRUCTIONS_PURPOSE =
  "Rules for this Project's threads in Octant, sent after your instructions with every new turn here.";

export const PROJECT_INSTRUCTIONS_MORE =
  "A provider's own instruction files in the folder still apply and come first on how it works.";

export const PROJECT_INSTRUCTIONS_EXAMPLE =
  "For example:\nKeep a list of open questions in an artifact.\nTell me which tests you ran.";

export const INSTRUCTIONS_READ_ONLY_NOTE =
  "Only you can change these, from a window on this computer or a device you paired.";

export const INSTRUCTIONS_SECRET_WARNING =
  "This looks like it holds a key or password. Everything here is sent to the model with every turn; keep secrets in a password manager instead.";

const numberFormat = new Intl.NumberFormat("en-US");

export interface InstructionsFieldProps {
  readonly settingId: string;
  readonly label: string;
  /** The heading above the field already says its label, which is then only read aloud. */
  readonly labelledBySection?: boolean;
  readonly purpose: string;
  /** What the purpose has to say beyond its one sentence, behind the row's More. */
  readonly purposeMore: string;
  /** What an empty field shows until the person types. */
  readonly example: string;
  readonly text: OctantInstructionsText;
  readonly value: string;
  readonly canChange: boolean;
  readonly busy: boolean;
  readonly problem?: string | undefined;
  readonly focused?: boolean;
  readonly scope: "host" | "project";
  readonly onSave: (value: string) => void;
  /** The host is changing this text for the person, so typing would only be lost. */
  readonly changing?: boolean;
  /** Told whenever the field starts or stops holding something not yet saved. */
  readonly onUnsavedChange?: (unsaved: boolean) => void;
}

/**
 * One of the person's texts: a multi-line field with its count and limit, a
 * line saying what it is for, and Save. A window that cannot change the text
 * shows it read-only and says who can.
 */
export function InstructionsField(props: InstructionsFieldProps) {
  const [draft, setDraft] = useState(props.value);
  const seeded = useRef(props.value);
  const fieldId = useId();
  const countId = useId();
  const secretId = useId();
  const problemId = useId();
  const noteId = useId();
  const tooLongId = useId();
  // A new text from the host replaces the field only when the person has not
  // typed over the last one. A stale refusal rereads the host's text, and the
  // person's unsaved draft must survive it so Save can retry on the new version.
  useEffect(() => {
    const previous = seeded.current;
    seeded.current = props.value;
    setDraft((current) => (current === previous ? props.value : current));
  }, [props.value]);
  const limit = OCTANT_INSTRUCTIONS_LIMITS[props.text];
  const fits = octantInstructionsWithinLimit(props.text, draft);
  const over = draft.length - limit;
  const changed = draft !== props.value;
  const { onUnsavedChange } = props;
  useEffect(() => onUnsavedChange?.(changed), [changed, onUnsavedChange]);
  const warnsOfSecret = props.canChange && looksLikeSecret(draft);
  const describedBy = [
    `${props.settingId}-description`,
    warnsOfSecret ? secretId : undefined,
    props.problem === undefined ? undefined : problemId,
    fits ? undefined : tooLongId,
    countId,
    props.canChange ? undefined : noteId,
  ]
    .filter((id) => id !== undefined)
    .join(" ");
  return (
    <div className="octant-instructions-row">
      <SettingRow
        description={props.purpose}
        more={props.purposeMore}
        focused={props.focused === true}
        htmlFor={fieldId}
        label={props.label}
        labelledBySection={props.labelledBySection === true}
        scope={props.scope}
        settingId={props.settingId}
      >
        <div className="octant-instructions-field">
          <OctantTextarea
            aria-describedby={describedBy}
            aria-invalid={fits ? undefined : true}
            data-text-saved={!changed}
            id={fieldId}
            onChange={(event) => setDraft(event.target.value)}
            // An example in a field nobody here can write in would read as its text.
            placeholder={props.canChange ? props.example : undefined}
            readOnly={!props.canChange || props.changing === true}
            rows={6}
            value={draft}
          />
          {warnsOfSecret ? (
            <OctantAlert id={secretId} tone="warning">
              {INSTRUCTIONS_SECRET_WARNING}
            </OctantAlert>
          ) : null}
          {props.problem === undefined ? null : (
            <OctantAlert id={problemId} tone="danger">
              {props.problem}
            </OctantAlert>
          )}
          {fits ? null : (
            <OctantFieldError id={tooLongId}>
              {over === 1
                ? "Too long to save. Take out 1 character."
                : `Too long to save. Take out ${numberFormat.format(over)} characters.`}
            </OctantFieldError>
          )}
          <div className="octant-instructions-field__foot">
            <span
              className="octant-instructions-field__count"
              data-over={fits ? "false" : "true"}
              id={countId}
            >
              {numberFormat.format(draft.length)} / {numberFormat.format(limit)} characters
            </span>
            {props.canChange ? (
              <OctantButton
                disabled={props.busy || !changed || !fits}
                onClick={() => props.onSave(draft)}
                type="button"
                variant="secondary"
              >
                Save
              </OctantButton>
            ) : (
              <span className="octant-instructions-field__note" id={noteId}>
                {INSTRUCTIONS_READ_ONLY_NOTE}
              </span>
            )}
          </div>
        </div>
      </SettingRow>
    </div>
  );
}

/** Instructions once saved for text threads alone that the host did not add by itself. */
export interface SavedForTextThreads {
  readonly text: string;
  /** Resolves to whether the host removed it. */
  readonly onRemove: () => Promise<boolean>;
}

export interface OctantInstructionsSettingsProps {
  /** Absent where the window has no host to ask. */
  readonly client: OctantInstructionsClient | undefined;
  readonly savedForTextThreads?: SavedForTextThreads | undefined;
  readonly focusedSetting?: string | undefined;
}

/** Settings › Agent instructions: the instructions you write for Octant. */
export function OctantInstructionsSettings(props: OctantInstructionsSettingsProps) {
  const { client, savedForTextThreads: saved } = props;
  const [view, setView] = useState<OctantInstructionsView>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<{
    readonly field: "instructions" | "orchestration";
    readonly message: string;
  }>();

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      setView(await client.read());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Resolves to whether the host saved it. */
  async function save(field: "instructions" | "orchestration", text: string): Promise<boolean> {
    if (client === undefined || view === undefined) return false;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(
        field === "instructions"
          ? {
              kind: "change-person-instructions",
              expectedVersion: view.version,
              instructions: text,
            }
          : {
              kind: "change-orchestration-instructions",
              expectedVersion: view.orchestrationVersion,
              orchestration: text,
            },
      );
      if (result.kind === "octant-instructions") {
        setView(result);
        return true;
      }
      if (result.kind === "octant-instructions-refused") {
        setProblem({ field, message: result.message });
        if (result.reason === "stale-version") await load();
      }
    } catch {
      setProblem({ field, message: "Your instructions could not be saved." });
    } finally {
      setBusy(false);
    }
    return false;
  }

  async function addSaved(instructions: string): Promise<boolean> {
    setAdding(true);
    const added = await save("instructions", instructions);
    setAdding(false);
    return added;
  }

  if (client === undefined || view === undefined) {
    return (
      <InstructionsSection title="For every thread">
        <SettingRow
          description={YOUR_INSTRUCTIONS_PURPOSE}
          more={YOUR_INSTRUCTIONS_MORE}
          label="Your instructions"
          scope="host"
          settingId="your-instructions"
        >
          <SettingsState kind={client !== undefined && !loadFailed ? "loading" : "empty"}>
            {client === undefined
              ? "Your instructions are shown on the computer running Octant."
              : loadFailed
                ? "Your instructions could not be read from this computer."
                : "Reading your instructions…"}
          </SettingsState>
        </SettingRow>
      </InstructionsSection>
    );
  }
  return (
    <>
      <InstructionsSection title="For every thread">
        <InstructionsField
          busy={busy}
          canChange={view.canChange}
          changing={adding}
          example={YOUR_INSTRUCTIONS_EXAMPLE}
          focused={props.focusedSetting === "your-instructions"}
          label="Your instructions"
          onSave={(value) => void save("instructions", value)}
          onUnsavedChange={setUnsaved}
          problem={problem?.field === "instructions" ? problem.message : undefined}
          purpose={YOUR_INSTRUCTIONS_PURPOSE}
          purposeMore={YOUR_INSTRUCTIONS_MORE}
          scope="host"
          settingId="your-instructions"
          text="person"
          value={view.instructions}
        />
        {saved === undefined || !view.canChange ? null : (
          <SavedForTextThreadsRow
            busy={busy}
            onAdd={addSaved}
            saved={saved}
            unsaved={unsaved}
            yours={view.instructions}
          />
        )}
      </InstructionsSection>
      <InstructionsSection title="For coordinators">
        <InstructionsField
          busy={busy}
          canChange={view.canChange}
          example={ORCHESTRATION_EXAMPLE}
          focused={props.focusedSetting === "orchestration-instructions"}
          label="Orchestration"
          onSave={(value) => void save("orchestration", value)}
          problem={problem?.field === "orchestration" ? problem.message : undefined}
          purpose={ORCHESTRATION_PURPOSE}
          purposeMore={ORCHESTRATION_MORE}
          scope="host"
          settingId="orchestration-instructions"
          text="orchestration"
          value={view.orchestration}
        />
      </InstructionsSection>
    </>
  );
}

/**
 * A text saved for text threads that stayed behind, because it would not fit or
 * may not be the person's own. It is only shown, and the person decides. Once
 * added it is removed here: left behind, the next start would put back the words
 * the person had since reworded or taken out.
 */
function SavedForTextThreadsRow(props: {
  readonly saved: SavedForTextThreads;
  readonly yours: string;
  /** The field above holds changes that adding to the saved text would leave out. */
  readonly unsaved: boolean;
  readonly busy: boolean;
  /** Resolves to whether the host saved your instructions with the text in them. */
  readonly onAdd: (instructions: string) => Promise<boolean>;
}) {
  const fieldId = useId();
  const noteId = useId();
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { text } = props.saved;
  // Removing saves every text default as the window last read it, and Add takes
  // a request first, so it uses what the window has read by then.
  const latest = useRef(props.saved);
  useEffect(() => {
    latest.current = props.saved;
  }, [props.saved]);
  const joined = props.yours.trim() === "" ? text : `${props.yours}\n\n${text}`;
  const added = props.yours.includes(text) && !working;
  const fits = added || working || octantInstructionsWithinLimit("person", joined);
  async function remove(failure: string) {
    setWorking(true);
    setProblem(undefined);
    try {
      if (!(await latest.current.onRemove())) setProblem(failure);
    } catch {
      setProblem(failure);
    } finally {
      setWorking(false);
    }
  }
  async function add() {
    setWorking(true);
    setProblem(undefined);
    if (await props.onAdd(joined)) {
      await remove("It was added, but this copy could not be removed. Try again.");
    } else {
      setWorking(false);
    }
  }
  return (
    <div className="octant-instructions-row">
      <SettingRow
        description={
          added
            ? "Your instructions already hold this text. You can remove this copy."
            : "No thread is sent this text until you add it to your instructions."
        }
        more="Text conversations once had instructions of their own. Octant adds them to yours by itself only when it knows you wrote them and they fit."
        htmlFor={fieldId}
        label="Saved for text conversations"
        problem={
          problem ??
          (fits
            ? undefined
            : `Too long to add. Take out ${numberFormat.format(
                joined.length - OCTANT_INSTRUCTIONS_LIMITS.person,
              )} characters from your instructions first.`)
        }
        scope="host"
        settingId="saved-text-instructions"
      >
        <div className="octant-instructions-field">
          <OctantTextarea id={fieldId} readOnly rows={3} value={text} />
          <div className="octant-instructions-field__foot">
            <OctantButton
              disabled={props.busy || working}
              onClick={() => void remove("It could not be removed. Try again.")}
              type="button"
              variant="ghost"
            >
              Remove
            </OctantButton>
            {props.unsaved && !added ? (
              <span className="octant-instructions-field__note" id={noteId}>
                Save your changes above first.
              </span>
            ) : null}
            {added ? null : (
              <OctantButton
                aria-describedby={props.unsaved ? noteId : undefined}
                disabled={props.busy || working || props.unsaved || !fits}
                onClick={() => void add()}
                type="button"
                variant="secondary"
              >
                Add to your instructions
              </OctantButton>
            )}
          </div>
        </div>
      </SettingRow>
    </div>
  );
}

/** One heading for who the text under it reaches. */
function InstructionsSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <SettingsSection title={props.title}>
      <div className="setgroup">{props.children}</div>
    </SettingsSection>
  );
}

export interface ProjectInstructionsSettingsProps {
  readonly client: OctantInstructionsClient;
  readonly projectId: string;
  /** An archived or stale Project shows its text without Save. */
  readonly readOnly?: boolean;
}

/** A Project's settings, beside Project memory: the person's instructions for this Project. */
export function ProjectInstructionsSettings(props: ProjectInstructionsSettingsProps) {
  const { client, projectId } = props;
  const [view, setView] = useState<ProjectInstructionsView>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await client.readProject(projectId);
      if (result.kind === "project-instructions") {
        setView(result);
        setProblem(undefined);
      } else if (result.kind === "octant-instructions-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("This Project's instructions could not be read from this computer.");
    }
  }, [client, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(instructions: string) {
    if (view === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(
        decodeOctantInstructionsCommand({
          kind: "change-project-instructions",
          projectId,
          expectedVersion: view.version,
          instructions,
        }),
      );
      if (result.kind === "project-instructions") {
        setView(result);
        return;
      }
      if (result.kind === "octant-instructions-refused") {
        // The reread clears the problem when it succeeds, so the refusal is
        // shown after it; otherwise the person keeps a draft with no reason.
        if (result.reason === "stale-version") await load();
        setProblem(result.message);
      }
    } catch {
      setProblem("This Project's instructions could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (view === undefined) {
    return (
      <SettingsState kind={problem === undefined ? "loading" : "error"}>
        {problem ?? "Reading this Project's instructions…"}
      </SettingsState>
    );
  }
  return (
    <InstructionsField
      busy={busy}
      canChange={view.canChange && props.readOnly !== true}
      example={PROJECT_INSTRUCTIONS_EXAMPLE}
      label="Project instructions"
      onSave={(value) => void save(value)}
      problem={problem}
      purpose={PROJECT_INSTRUCTIONS_PURPOSE}
      purposeMore={PROJECT_INSTRUCTIONS_MORE}
      scope="project"
      settingId="project-instructions"
      text="project"
      value={view.instructions}
    />
  );
}
