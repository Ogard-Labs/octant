import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import {
  agentMentionChoices,
  agentMentionFromChoice,
  agentMentionProjects,
  formatAgentMentionAccountMeta,
  formatAgentMentionProviderRowMeta,
  type AgentMention,
} from "@octant/domain/agent-mentions";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { Folder, Monitor } from "../ui/icons";
import {
  useAgentCatalog,
  type AgentPickerState,
  type ChosenDestination,
  type ModelChoice,
  type ScopedAgentReader,
} from "./agentMenu";
import "./subagent-model.css";

interface Row {
  readonly key: string;
  readonly title: string;
  readonly meta?: string;
  readonly icon?: "project" | "computer";
  readonly driverKind?: string;
  readonly providerName?: string;
  readonly current?: boolean;
  readonly choose: () => void;
}

/**
 * Follow a deliberate choice in the @ menu. Only choosing a computer reads
 * its Projects, and only the selected Project can supply remote models.
 * A remote search filters in memory. Escape leaves the source text intact.
 */
export function SubagentModelPicker(props: {
  readonly picker: AgentPickerState;
  readonly catalog: AgentMentionCatalog | undefined;
  readonly pending: boolean;
  readonly read: ScopedAgentReader | undefined;
  readonly onChoose: (tag: AgentMention, chosen?: ChosenDestination) => void;
  readonly onDismiss: () => void;
  readonly onSearch: (query: string) => void;
}) {
  const listId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const { computer, initial } = props.picker;
  const [query, setQuery] = useState("");
  const [model, setModel] = useState<ModelChoice | undefined>(props.picker.model);
  const [selection, setSelection] = useState<number>();
  const [projectId, setProjectId] = useState(initial?.destination?.projectId);
  const links = useAgentCatalog(props.read, { enabled: !!computer, member: computer?.memberId });
  const projects = useMemo(
    () => agentMentionProjects(links.catalog?.projects ?? []),
    [links.catalog],
  );
  const project = projects.find((item) => item.projectId === projectId);
  const remote = useAgentCatalog(props.read, {
    enabled: !!project,
    member: computer?.memberId,
    destinationProjectId: project?.projectId,
  });
  const destination = computer && project && { computer, project };
  const address = destination && {
    member: destination.computer.memberId,
    projectId: destination.project.projectId,
  };
  const pickingProject = computer !== undefined && project === undefined;
  const catalog = computer === undefined ? props.catalog : remote.catalog;
  const limited =
    computer && project && !model && remote.catalog?.targets.some((row) => row.omittedModels);
  const pending =
    computer === undefined ? props.pending : pickingProject ? links.pending : remote.pending;
  const providersOnly = computer === undefined && initial?.kind === "provider";
  const choices = useMemo(() => {
    if (catalog === undefined || model !== undefined) return [];
    const category = providersOnly ? "provider" : "model";
    const word = query.trim();
    const options = agentMentionChoices(catalog, word || (computer ? "" : category), 512);
    return options.filter(
      (choice) => choice.kind !== "computer" && (computer || choice.kind === category),
    );
  }, [catalog, computer, model, providersOnly, query]);
  const move = (next: ModelChoice | undefined) => {
    setQuery("");
    props.onSearch("");
    setModel(next);
    setSelection(undefined);
  };
  const back =
    model !== undefined
      ? () => move(undefined)
      : project !== undefined
        ? () => {
            setProjectId(undefined);
            move(undefined);
          }
        : undefined;
  useEffect(() => {
    searchRef.current?.focus();
  }, [model, project]);
  const rows: Array<Row> = [];
  let empty = pending ? "Loading…" : "No models match.";
  if (model !== undefined) {
    const reason =
      initial?.kind === "model" &&
      initial.modelId === model.modelId &&
      initial.providerInstanceId === model.providerInstanceId
        ? initial.reasoning
        : undefined;
    for (const value of [undefined, ...model.reasoningValues]) {
      const chosen = destination && { ...destination, account: model };
      rows.push({
        key: `reason:${value ?? ""}`,
        title: value ?? "Provider default",
        current: value === reason,
        choose: () => props.onChoose(agentMentionFromChoice(model, address, value), chosen),
      });
    }
  } else if (pickingProject) {
    if (!pending)
      empty =
        links.catalog === undefined
          ? "Couldn’t load this computer’s Projects."
          : projects.length === 0
            ? "No Projects available for agents."
            : "No Projects match.";
    for (const item of projects) {
      if (!item.name.toLowerCase().includes(query.trim().toLowerCase())) continue;
      rows.push({
        key: item.projectId,
        title: item.name,
        meta: "Project",
        icon: "project",
        choose: () => {
          setProjectId(item.projectId);
          move(undefined);
        },
      });
    }
  } else {
    if (!pending && catalog === undefined) empty = "Couldn’t load agent choices.";
    else if (catalog?.targets.length === 0) empty = "No models available for agents.";
    else if (!pending && providersOnly) empty = "No providers match.";
    if (address && destination && choices.length > 0 && query.trim() === "") {
      rows.push({
        key: "computer",
        icon: "computer",
        title: "Use this computer",
        meta: destination.project.name,
        current: initial?.kind === "computer",
        choose: () =>
          props.onChoose(
            {
              kind: "computer",
              destination: address,
            },
            destination,
          ),
      });
    }
    for (const choice of choices) {
      if (choice.kind === "computer") continue;
      const chosen = destination && { ...destination, account: choice };
      const isModel = choice.kind === "model";
      rows.push({
        key: `${choice.kind}:${choice.providerInstanceId}/${isModel ? choice.modelId : ""}`,
        driverKind: choice.driverKind,
        providerName: choice.providerName,
        title: isModel ? choice.modelName : choice.providerName,
        meta: isModel
          ? formatAgentMentionAccountMeta(choice)
          : formatAgentMentionProviderRowMeta(choice),
        current:
          initial?.kind === choice.kind &&
          initial.providerInstanceId === choice.providerInstanceId &&
          (!isModel || (initial.kind === "model" && choice.modelId === initial.modelId)),
        choose: () => {
          if (isModel && choice.reasoningValues.length > 0) move(choice);
          else props.onChoose(agentMentionFromChoice(choice, address), chosen);
        },
      });
    }
  }
  const listbox = useOctantListbox({
    activeIndex:
      selection ??
      Math.max(
        0,
        rows.findIndex((row) => row.current),
      ),
    count: rows.length,
    onActivate: (index) => rows[index]?.choose(),
    onActiveIndexChange: setSelection,
    allowTabActivate: true,
    onDismiss: props.onDismiss,
    stopEscapePropagation: true,
  });
  const active = listbox.activeIndex;
  const optionId = (index: number) => `${listId}-${index}`;
  const list = model
    ? "Reasoning"
    : pickingProject
      ? "Projects"
      : providersOnly
        ? "Providers"
        : "Agent models";
  const search = model
    ? "Choose reasoning"
    : pickingProject
      ? "Search Projects"
      : providersOnly
        ? "Search providers"
        : "Search models";
  const place = [computer?.name, project?.name].filter(Boolean).join(" · ");
  return (
    <div
      aria-label={
        model
          ? `Reasoning for ${model.modelName}`
          : place || (providersOnly ? "Choose a provider" : "Choose an agent model")
      }
      className="folderless-composer__command-typeahead subagent-model-picker"
      role="group"
    >
      <div className="subagent-model-picker__head">
        {back === undefined ? null : (
          <OctantButton
            aria-label={model ? "Back to models" : "Back to Projects"}
            className="subagent-model-picker__back"
            onClick={back}
            onMouseDown={(event) => event.preventDefault()}
            size="xs"
            type="button"
            variant="ghost"
          >
            Back
          </OctantButton>
        )}
        <OctantListboxInput
          activeDescendantId={active < 0 ? undefined : optionId(active)}
          aria-autocomplete="list"
          aria-label={search}
          className="subagent-model-picker__search"
          controlsId={listId}
          expanded
          readOnly={model !== undefined}
          onBlur={(event) => {
            if (
              !event.currentTarget.closest(".subagent-model-picker")?.contains(event.relatedTarget)
            ) {
              props.onDismiss();
            }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            if (!computer) props.onSearch(event.target.value);
            setSelection(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (back && query === "" && (event.key === "Backspace" || event.key === "ArrowLeft")) {
              event.preventDefault();
              back();
              return;
            }
            if (!listbox.handleKeyDown(event) && event.key === "Enter") event.preventDefault();
          }}
          placeholder={model?.modelName ?? search}
          ref={searchRef}
          unstyled
          value={query}
        />
        {place ? (
          <span className="folderless-composer__command-meta" title={place}>
            {place}
          </span>
        ) : null}
      </div>
      <OctantListbox
        activeDescendantId={active < 0 ? undefined : optionId(active)}
        aria-label={list}
        as="ul"
        className="folderless-composer__command-list"
        id={listId}
      >
        {rows.map((row, index) => (
          <li className="folderless-composer__command-option" key={row.key} role="presentation">
            <OctantListboxOption
              id={optionId(index)}
              onClick={row.choose}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSelection(index)}
              selected={index === active}
              size="sm"
              variant={index === active ? "secondary" : "ghost"}
            >
              {row.driverKind ? (
                <ProviderGlyph
                  displayName={row.providerName ?? row.title}
                  driverKind={row.driverKind}
                  size={16}
                />
              ) : row.icon === "project" ? (
                <Folder size={16} aria-hidden="true" />
              ) : row.icon === "computer" ? (
                <Monitor size={16} aria-hidden="true" />
              ) : null}
              <span className="folderless-composer__command-title">{row.title}</span>
              {row.meta ? (
                <span className="folderless-composer__command-meta">{row.meta}</span>
              ) : null}
            </OctantListboxOption>
          </li>
        ))}
        {limited ? (
          <li className="folderless-composer__command-empty" role="status">
            This computer shared a partial model list.
          </li>
        ) : null}
        {rows.length === 0 ? (
          <li className="folderless-composer__command-empty" role="status">
            {empty}
          </li>
        ) : null}
      </OctantListbox>
    </div>
  );
}
