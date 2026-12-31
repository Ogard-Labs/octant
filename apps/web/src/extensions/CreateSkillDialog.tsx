import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  CreateSkillRequest,
  ExtensionCommandFailure,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { ProjectId } from "@octant/contracts/projects";
import { useId, useState, type FormEvent } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";

const SKILL_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

export interface CreateSkillProjectOption {
  readonly projectId: ProjectId;
  readonly name: string;
}

export interface CreateSkillDialogProps {
  readonly open: boolean;
  readonly client: Pick<ExtensionClient, "createSkill">;
  readonly projects: ReadonlyArray<CreateSkillProjectOption>;
  readonly onClose: () => void;
  readonly onCreated: (snapshot: ExtensionSnapshot) => void;
}

/**
 * Creates a new `SKILL.md` package on this computer under `~/.agents/skills/`
 * or a bound local Work/Code Project's `.agents/skills/`. Discovery picks it up
 * right away for review and enabling.
 */
export function CreateSkillDialog(props: CreateSkillDialogProps) {
  const titleId = useId();
  return (
    <OctantDialog
      className="endpoint-add"
      label="Create a skill"
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader title="New skill" titleId={titleId} />
      <CreateSkillForm
        client={props.client}
        onClose={props.onClose}
        onCreated={props.onCreated}
        projects={props.projects}
      />
    </OctantDialog>
  );
}

function CreateSkillForm(props: Omit<CreateSkillDialogProps, "open">) {
  const display = useSettingsDisplay();
  const ids = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [target, setTarget] = useState<string>("personal");
  const [instructions, setInstructions] = useState("");
  const [problem, setProblem] = useState<string>();
  const [failure, setFailure] = useState<ExtensionCommandFailure>();
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!SKILL_NAME_PATTERN.test(trimmedName)) {
      return setProblem(
        "Use lowercase letters, digits, and hyphens, starting with a letter (for example code-review).",
      );
    }
    const trimmedDescription = description.trim();
    if (trimmedDescription.length === 0) {
      return setProblem("Give the skill a short description.");
    }
    const trimmedInstructions = instructions.trim();
    if (trimmedInstructions.length === 0) {
      return setProblem("Enter instructions for the skill.");
    }
    if (props.client.createSkill === undefined) {
      return setProblem("Creating skills is only available in the Octant window on this computer.");
    }
    const selectedProject = props.projects.find((project) => String(project.projectId) === target);
    const request: CreateSkillRequest = {
      name: trimmedName,
      description: trimmedDescription,
      instructions: trimmedInstructions,
      target:
        selectedProject === undefined
          ? { kind: "personal" }
          : { kind: "project", projectId: selectedProject.projectId },
    };
    setProblem(undefined);
    setFailure(undefined);
    setSubmitting(true);
    try {
      const result = await props.client.createSkill(request);
      if (result.kind === "extension-command-failed") {
        setFailure(result.failure);
        return;
      }
      props.onCreated(result.snapshot);
    } catch (error) {
      setFailure({
        category: "unavailable",
        message:
          error instanceof Error
            ? error.message
            : "Skills could not be reached. Restart Octant and try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      aria-label="Create a skill"
      className="endpoint-flow__form"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <p className="endpoint-flow__detail">
        Creates a <code>SKILL.md</code> file on this computer. Review and turn it on before threads
        use it.
      </p>
      <div className="endpoint-flow__field">
        <label htmlFor={`${ids}-name`}>Name</label>
        <OctantInput
          aria-describedby={`${ids}-name-hint`}
          className="settings-view__text-input"
          id={`${ids}-name`}
          placeholder="code-review"
          spellCheck={false}
          {...display.field(name, setName, "host")}
        />
        <span className="endpoint-flow__hint" id={`${ids}-name-hint`}>
          Lowercase letters, digits, and hyphens. Used as the folder name and <code>$name</code>{" "}
          mention.
        </span>
      </div>
      <div className="endpoint-flow__field">
        <label htmlFor={`${ids}-description`}>Description</label>
        <OctantInput
          className="settings-view__text-input"
          id={`${ids}-description`}
          placeholder="What this skill helps with"
          {...display.field(description, setDescription, "host")}
        />
      </div>
      <div className="endpoint-flow__field">
        <label htmlFor={`${ids}-target`}>Save in</label>
        <OctantSelectField
          id={`${ids}-target`}
          onValueChange={(value) => setTarget(value)}
          options={[
            { id: "personal", label: "Personal (~/.agents/skills)" },
            ...props.projects.map((project) => ({
              id: String(project.projectId),
              label: `${display.text(project.name, "host")} (.agents/skills)`,
            })),
          ]}
          value={target}
        />
      </div>
      <div className="endpoint-flow__field">
        <label htmlFor={`${ids}-instructions`}>Instructions</label>
        <OctantTextarea
          aria-describedby={`${ids}-instructions-hint`}
          className="settings-view__text-input"
          id={`${ids}-instructions`}
          placeholder="Step-by-step instructions the agent should follow…"
          rows={6}
          {...display.field(instructions, setInstructions, "host")}
        />
        <span className="endpoint-flow__hint" id={`${ids}-instructions-hint`}>
          Markdown written below the YAML frontmatter. Add sibling <code>references/</code>,{" "}
          <code>scripts/</code>, or <code>assets/</code> folders beside <code>SKILL.md</code> when
          needed.
        </span>
      </div>
      {problem === undefined ? null : (
        <OctantAlert className="provider-settings__alert" tone="warning">
          {problem}
        </OctantAlert>
      )}
      {failure === undefined ? null : (
        <OctantAlert className="provider-settings__alert" tone="warning">
          {display.enabled ? "Could not create the skill." : failure.message}
        </OctantAlert>
      )}
      <div className="endpoint-flow__actions">
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton disabled={submitting} type="submit">
          {submitting ? "Creating…" : "Create skill"}
        </OctantButton>
      </div>
    </form>
  );
}
