import type { AggregateId } from "@octant/contracts/events";
import type { SafeNetworksClient } from "@octant/client-runtime/safe-networks-client";
import type {
  SafeNetworkPlace,
  SafeNetworkPrivateTag,
  SafeNetworkRefusalView,
  SafeNetworksCommand,
  SafeNetworksView,
} from "@octant/contracts/safe-networks";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
  SettingsState,
  revealSettingsWithin,
} from "./primitives";

export interface SafeNetworksSettingsProps {
  /** Absent where the host has no Safe networks route. */
  readonly client: Pick<SafeNetworksClient, "read" | "command"> | undefined;
  /** Project names by Project id, for the Project picker. */
  readonly projectNames: ReadonlyMap<string, string>;
  readonly focusedSetting?: string | undefined;
}

/** What the switch does now, as the row's own sentence. */
export const NETWORK_LIMITS_ON_NOTE =
  "On. Sandboxed runtimes and Claude's commands reach only their provider, the Project's network rules and the places below; the rest is refused.";
export const NETWORK_LIMITS_OFF_NOTE = "Off, as it starts. Runtimes have open network.";
export const NETWORK_LIMITS_TIMING_NOTE =
  "A change applies to the next runtime you start. Runtimes already running keep the network they were launched with. Full access without the sandbox always has open network.";
const NOT_ENFORCED_NOTE =
  "Runtimes on this computer do not run through these rules yet, so the places are saved but not applied.";
const SAVE_FAILED = "Safe networks could not be saved.";
const LIMITS_FAILED = "Network limits could not be changed.";

type PlaceKind = SafeNetworkPlace["kind"];

const KIND_OPTIONS: ReadonlyArray<{ readonly id: PlaceKind; readonly label: string }> = [
  { id: "host", label: "Host" },
  { id: "domain", label: "Domain" },
  { id: "range", label: "Address range" },
  { id: "private-network", label: "Private network" },
];

const TAG_LABELS: Readonly<Record<SafeNetworkPrivateTag, string>> = {
  "this-mac": "This Mac",
  "local-network": "Local network",
  "overlay-network": "Overlay network",
};

const TAG_OPTIONS = (Object.keys(TAG_LABELS) as ReadonlyArray<SafeNetworkPrivateTag>).map((id) => ({
  id,
  label: TAG_LABELS[id],
}));

const VALUE_PLACEHOLDERS: Readonly<Record<Exclude<PlaceKind, "private-network">, string>> = {
  host: "api.example.com",
  domain: "example.com",
  range: "192.168.1.0/24",
};

const RUNTIME_LABELS: Readonly<Record<SafeNetworkRefusalView["runtime"], string>> = {
  terminal: "Terminal",
  claude: "Claude",
  "claude-sandbox": "Claude commands",
  codex: "Codex",
  opencode: "OpenCode",
  acp: "ACP agent",
  pi: "Pi",
};

function placeKindLabel(place: SafeNetworkPlace): string {
  return KIND_OPTIONS.find((option) => option.id === place.kind)?.label ?? place.kind;
}

function placeValue(place: SafeNetworkPlace): string {
  switch (place.kind) {
    case "host":
      return place.host;
    case "domain":
      return place.domain;
    case "range":
      return place.range;
    case "private-network":
      return TAG_LABELS[place.tag];
  }
}

function placeName(place: SafeNetworkPlace): string {
  return `${placeKindLabel(place)} ${placeValue(place)}${place.port === undefined ? "" : `, port ${place.port}`}`;
}

function samePlaces(
  a: ReadonlyArray<SafeNetworkPlace>,
  b: ReadonlyArray<SafeNetworkPlace>,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

type Problem = {
  readonly scope: "account" | "project";
  readonly message: string;
  readonly placeIndex?: number | undefined;
};

interface PlaceListProps {
  /** Names the list for assistive technology: "Every Project" or the Project's name. */
  readonly label: string;
  readonly saveLabel: string;
  readonly places: ReadonlyArray<SafeNetworkPlace>;
  readonly saved: ReadonlyArray<SafeNetworkPlace>;
  readonly disabled: boolean;
  readonly problem: Problem | undefined;
  readonly onChange: (places: ReadonlyArray<SafeNetworkPlace>) => void;
  readonly onSave: () => void;
}

/**
 * One scope's list of trusted places. Remove and Add change a draft; Save
 * sends the whole list, which the host canonicalizes or refuses with a
 * message that this list shows beside the place it concerns.
 */
function PlaceList(props: PlaceListProps) {
  const display = useSettingsDisplay();
  const fieldId = useId();
  const [kind, setKind] = useState<PlaceKind>("host");
  const [tag, setTag] = useState<SafeNetworkPrivateTag>("this-mac");
  const [value, setValue] = useState("");
  const [port, setPort] = useState("");
  // A refused entry is said under the add line, against the field it is about.
  const [formProblem, setFormProblem] = useState<
    { readonly text: string; readonly field: "value" | "port" } | undefined
  >(undefined);
  const problemId = `${fieldId}-problem`;

  const dirty = !samePlaces(props.places, props.saved);
  // The count under the list's name; an empty list says so where its rows would be.
  const hint = [
    props.places.length === 0
      ? undefined
      : props.places.length === 1
        ? "1 place trusted."
        : `${String(props.places.length)} places trusted.`,
    dirty ? "Not saved yet." : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" ");

  function add() {
    // Enter in either read-only field can still reach this handler.
    if (display.enabled) return;
    const trimmedPort = port.trim();
    let parsedPort: number | undefined;
    if (trimmedPort !== "") {
      parsedPort = Number(trimmedPort);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) {
        setFormProblem({ text: "A port is a number from 1 to 65535.", field: "port" });
        return;
      }
    }
    const withPort = parsedPort === undefined ? {} : { port: parsedPort };
    const trimmed = value.trim();
    let place: SafeNetworkPlace;
    if (kind === "private-network") {
      place = { kind, tag, ...withPort };
    } else {
      if (trimmed === "") {
        setFormProblem({ text: "Enter a name or address to trust.", field: "value" });
        return;
      }
      place =
        kind === "host"
          ? { kind, host: trimmed, ...withPort }
          : kind === "domain"
            ? { kind, domain: trimmed, ...withPort }
            : { kind, range: trimmed, ...withPort };
    }
    setFormProblem(undefined);
    props.onChange([...props.places, place]);
    setValue("");
    setPort("");
  }

  return (
    <div className="safe-networks__list" role="group" aria-label={`${props.label} places`}>
      {/* Rows like every other Settings list: the list's name and count with
          Save at the row's end, a row per place, and an add row whose fields
          end the row, so no field has a label above it. */}
      <div className="setrow">
        <span className="setrow-label">{props.label}</span>
        {/* No hint line while there is nothing to count, so the name stands
            level with Save. */}
        {hint === "" ? null : <p className="setrow-hint">{hint}</p>}
        <div className="setrow-control">
          <OctantButton
            disabled={props.disabled || !dirty}
            onClick={props.onSave}
            size="sm"
            type="button"
            variant="secondary"
          >
            {props.saveLabel}
          </OctantButton>
        </div>
      </div>
      {/* An empty list is the page's one grey line where its rows would be,
          not a count in the hint under the list's name. */}
      {props.places.length === 0 ? (
        <SettingsEmptyRow>No places trusted.</SettingsEmptyRow>
      ) : (
        <ul className="safe-networks__places">
          {props.places.map((place, index) => {
            const refused = props.problem?.placeIndex === index;
            return (
              <li
                className="safe-networks__place"
                data-refused={refused ? "true" : "false"}
                key={`${placeName(place)}:${String(index)}`}
              >
                <span className="safe-networks__kind">{placeKindLabel(place)}</span>
                <span className="safe-networks__value">
                  {display.text(placeValue(place), "host")}
                </span>
                {display.enabled || place.port === undefined ? null : (
                  <span className="safe-networks__port">port {place.port}</span>
                )}
                {refused ? <span className="safe-networks__refused-mark">Refused</span> : null}
                <OctantButton
                  aria-label={`Remove ${display.enabled ? "hidden place" : placeName(place)} from ${props.label}`}
                  disabled={props.disabled}
                  onClick={() => props.onChange(props.places.filter((_, at) => at !== index))}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Remove
                </OctantButton>
              </li>
            );
          })}
        </ul>
      )}
      <div className="setrow">
        <span className="setrow-label">Add a place</span>
        <div className="setrow-control">
          <div className="setadd">
            <div className="safe-networks__add">
              {/* Remount just the pickers to close open menus, keeping the drafts here. */}
              <OctantSelectField
                aria-label={`Kind of place for ${props.label}`}
                className="safe-networks__kind-field"
                disabled={display.enabled}
                key={display.enabled ? "hidden-kind" : "kind"}
                onValueChange={(next) => {
                  const chosen = KIND_OPTIONS.find((option) => option.id === next);
                  if (chosen !== undefined) setKind(chosen.id);
                  setFormProblem(undefined);
                }}
                options={KIND_OPTIONS}
                value={kind}
              />
              {kind === "private-network" ? (
                <OctantSelectField
                  aria-label={`Private network for ${props.label}`}
                  className="safe-networks__value-field"
                  disabled={display.enabled}
                  key={display.enabled ? "hidden-network" : "network"}
                  onValueChange={(next) => {
                    const chosen = TAG_OPTIONS.find((option) => option.id === next);
                    if (chosen !== undefined) setTag(chosen.id);
                  }}
                  options={display.enabled ? [] : TAG_OPTIONS}
                  placeholder="Hidden"
                  value={display.enabled ? "" : tag}
                />
              ) : (
                <>
                  <label className="sr-only" htmlFor={`${fieldId}-value`}>
                    {kind === "range" ? "Address range" : kind === "domain" ? "Domain" : "Host"}
                  </label>
                  <OctantInput
                    autoCapitalize="off"
                    autoComplete="off"
                    className="safe-networks__value-field"
                    aria-describedby={formProblem?.field === "value" ? problemId : undefined}
                    aria-invalid={formProblem?.field === "value"}
                    id={`${fieldId}-value`}
                    {...display.field(
                      value,
                      (next) => {
                        setValue(next);
                        if (formProblem?.field === "value") setFormProblem(undefined);
                      },
                      "host",
                    )}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        add();
                      }
                    }}
                    placeholder={display.enabled ? "Hidden" : VALUE_PLACEHOLDERS[kind]}
                    spellCheck={false}
                    type="text"
                  />
                </>
              )}
              <label className="sr-only" htmlFor={`${fieldId}-port`}>
                Port (optional)
              </label>
              <OctantInput
                aria-describedby={formProblem?.field === "port" ? problemId : undefined}
                aria-invalid={formProblem?.field === "port"}
                className="safe-networks__port-field"
                id={`${fieldId}-port`}
                inputMode="numeric"
                {...display.field(
                  port,
                  (next) => {
                    setPort(next);
                    if (formProblem?.field === "port") setFormProblem(undefined);
                  },
                  "host",
                )}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    add();
                  }
                }}
                placeholder="Any port"
                type="text"
              />
              {/* Held until there is something to add, like Add and Block on
                this page; a private network's choice is never empty. */}
              <OctantButton
                disabled={props.disabled || (kind !== "private-network" && value.trim() === "")}
                onClick={add}
                size="sm"
                type="button"
                variant="secondary"
              >
                Add place
              </OctantButton>
            </div>
            {formProblem === undefined ? null : (
              <OctantFieldError id={problemId}>{formProblem.text}</OctantFieldError>
            )}
          </div>
        </div>
      </div>
      {kind === "private-network" && !display.enabled ? (
        <p className="safe-networks__hint">
          This Mac is its own loopback address, Local network covers private home and office
          addresses, and Overlay network covers the addresses private overlay networks hand out.
        </p>
      ) : null}
      {props.problem === undefined ? null : (
        <SettingsState kind="error">
          {display.enabled ? SAVE_FAILED : props.problem.message}
        </SettingsState>
      )}
    </div>
  );
}

/**
 * Settings › Permissions › Network limits: the switch, the places provider
 * runtimes may reach beyond their own endpoints while it is on, for every
 * Project and for one Project that keeps its own list, and the hosts they were
 * recently refused so a person can trust one in a click. Only a local window
 * changes places; the host canonicalizes a list or refuses it with a message
 * shown as it arrived.
 */
export function SafeNetworksSettings(props: SafeNetworksSettingsProps) {
  const { client } = props;
  const display = useSettingsDisplay();
  const pickerId = useId();
  const root = useRef<HTMLDivElement>(null);
  const requestNumber = useRef(0);
  /**
   * The Project the picker names now. An answer read or saved for another
   * selection is dropped when it arrives, so a slow answer about Project A
   * never lands on Project B.
   */
  const selected = useRef("");
  const [projectId, setProjectId] = useState("");
  const [view, setView] = useState<SafeNetworksView | undefined>(undefined);
  /** The selection `view` was read for; Project controls show only when it is the picker's. */
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [accountDraft, setAccountDraft] = useState<ReadonlyArray<SafeNetworkPlace>>([]);
  /** `null` while the Project follows the every-Project list. */
  const [projectDraft, setProjectDraft] = useState<ReadonlyArray<SafeNetworkPlace> | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | undefined>(undefined);
  const [limitsProblem, setLimitsProblem] = useState<string | undefined>(undefined);
  const [placesOpen, setPlacesOpen] = useState(false);

  const focused = props.focusedSetting === "safe-networks";
  // The panel is drawn once the places are read, so a link lands then.
  const drawn = client !== undefined && view !== undefined;
  useEffect(() => {
    const panel = root.current;
    if (!focused || panel === null) return;
    setPlacesOpen(true);
    const land = () => {
      panel.focus();
      panel.scrollIntoView?.({ block: "center" });
    };
    if (!revealSettingsWithin(panel)) {
      land();
      return;
    }
    const frame = requestAnimationFrame(land);
    return () => cancelAnimationFrame(frame);
  }, [drawn, focused]);

  const apply = useCallback(
    (next: SafeNetworksView, scopes: ReadonlyArray<"account" | "project">) => {
      setView(next);
      if (scopes.includes("account")) setAccountDraft(next.account);
      if (scopes.includes("project")) setProjectDraft(next.project?.override ?? null);
    },
    [],
  );

  const load = useCallback(
    async (chosen: string) => {
      if (client === undefined) return;
      const mine = ++requestNumber.current;
      try {
        const next = await client.read(chosen === "" ? undefined : chosen);
        if (mine !== requestNumber.current || chosen !== selected.current) return;
        apply(next, ["account", "project"]);
        setLoadedFor(chosen);
        setLoadFailed(false);
      } catch {
        if (mine === requestNumber.current) setLoadFailed(true);
      }
    },
    [client, apply],
  );

  useEffect(() => {
    void load(projectId);
  }, [load, projectId]);

  const projectOptions = useMemo(
    () => [
      { id: "", label: "No Project chosen" },
      ...[...props.projectNames.entries()]
        .map(([id, name]) => ({ id, label: name }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    [props.projectNames],
  );
  const projectName = display.enabled
    ? "This Project"
    : (props.projectNames.get(projectId) ?? "this Project");

  async function send(command: SafeNetworksCommand, scope: "account" | "project") {
    if (client === undefined) return;
    const sentFor = projectId;
    setProblem(undefined);
    setBusy(true);
    try {
      const result = await client.command(command, sentFor === "" ? undefined : sentFor);
      // The person picked another Project while this was saved: the answer
      // describes the old one, so only the every-Project list may be taken
      // from it.
      if (sentFor !== selected.current) {
        if (result.kind === "safe-networks-updated" && scope === "account") {
          setAccountDraft(result.view.account);
          setView((current) =>
            current === undefined ? current : { ...current, account: result.view.account },
          );
        }
        return;
      }
      if (result.kind === "safe-networks-updated") {
        apply(result.view, [scope]);
        return;
      }
      setProblem({
        scope,
        message: result.message,
        ...(result.placeIndex === undefined ? {} : { placeIndex: result.placeIndex }),
      });
    } catch {
      setProblem({ scope, message: SAVE_FAILED });
    } finally {
      setBusy(false);
    }
  }

  async function setLimits(enabled: boolean) {
    if (client === undefined) return;
    setLimitsProblem(undefined);
    setBusy(true);
    try {
      const result = await client.command({ kind: "set-limits", enabled });
      if (result.kind === "safe-networks-updated") {
        // Only the switch is taken from the answer: it describes no Project
        // and must not overwrite a list being edited.
        setView((current) =>
          current === undefined ? current : { ...current, limitsOn: result.view.limitsOn },
        );
      } else {
        setLimitsProblem(result.message);
      }
    } catch {
      setLimitsProblem(LIMITS_FAILED);
    } finally {
      setBusy(false);
    }
  }

  /** The picker only offers the host's own Project ids. */
  const chosenProject = () => projectId as AggregateId;
  /** Whether what is shown for the Project is the picker's Project, read for it. */
  const showsChosenProject =
    projectId !== "" &&
    loadedFor === projectId &&
    view?.project !== undefined &&
    String(view.project.projectId) === projectId;

  const saveAccount = (places: ReadonlyArray<SafeNetworkPlace>) =>
    send({ kind: "set-places", scope: { kind: "account" }, places }, "account");
  const saveProject = async (places: ReadonlyArray<SafeNetworkPlace>) => {
    // A list is only ever saved to the Project it was read for.
    if (!showsChosenProject) return;
    await send(
      { kind: "set-places", scope: { kind: "project", projectId: chosenProject() }, places },
      "project",
    );
  };

  function chooseProject(next: string) {
    if (display.enabled || next === selected.current) return;
    selected.current = next;
    setProblem(undefined);
    setProjectDraft(null);
    setLoadedFor(undefined);
    setProjectId(next);
  }

  function followEveryProject() {
    if (!showsChosenProject) return;
    if (view?.project?.override == null) {
      setProjectDraft(null);
      setProblem(undefined);
      return;
    }
    void send({ kind: "clear-project-override", projectId: chosenProject() }, "project");
  }

  function trust(refusal: SafeNetworkRefusalView) {
    const place: SafeNetworkPlace =
      refusal.port >= 1
        ? { kind: "host", host: refusal.host, port: refusal.port }
        : { kind: "host", host: refusal.host };
    if (loadedFor !== projectId) return;
    const editingProject = showsChosenProject;
    const current = editingProject ? (projectDraft ?? accountDraft) : accountDraft;
    const places = current.some((entry) => JSON.stringify(entry) === JSON.stringify(place))
      ? current
      : [...current, place];
    if (editingProject) {
      setProjectDraft(places);
      void saveProject(places);
    } else {
      setAccountDraft(places);
      void saveAccount(places);
    }
  }

  if (client === undefined || view === undefined) {
    return (
      <SettingsSection title="Network limits">
        <SettingsState kind={client === undefined ? "empty" : loadFailed ? "error" : "loading"}>
          {client === undefined
            ? "Network limits are set on the computer running Octant."
            : loadFailed
              ? "Safe networks could not be read from this computer."
              : "Reading safe networks…"}
        </SettingsState>
      </SettingsSection>
    );
  }

  const projectView = showsChosenProject ? view.project : undefined;
  const disabled = busy || display.enabled;
  // Saved limits nothing applies hold nobody back, so the switch says off.
  const limitsApply = view.enforced && view.limitsOn;
  const limitsNote = limitsApply ? NETWORK_LIMITS_ON_NOTE : NETWORK_LIMITS_OFF_NOTE;
  const readingProject = loadedFor !== projectId;
  const ownList = projectDraft !== null;
  const problemFor = (scope: "account" | "project") =>
    problem?.scope === scope ? problem : undefined;

  // The places a runtime may reach are the switch's own list: on view while
  // it is on, and one fold that says what is saved while it is not.
  const places = (
    <>
      <PlaceList
        disabled={disabled}
        label="Every Project"
        onChange={(next) => {
          setAccountDraft(next);
          setProblem(undefined);
        }}
        onSave={() => void saveAccount(accountDraft)}
        places={accountDraft}
        problem={problemFor("account")}
        saveLabel="Save every-Project list"
        saved={view.account}
      />
      <SettingRow
        description="A Project follows the every-Project list unless you give it a list of its own."
        htmlFor={pickerId}
        label="Project"
        scope="host"
        settingId="safe-networks-project"
      >
        <OctantSelectField
          id={pickerId}
          aria-label="Project"
          disabled={display.enabled}
          key={display.enabled ? "hidden-project" : "project"}
          onValueChange={chooseProject}
          options={display.enabled ? [] : projectOptions}
          placeholder={
            display.enabled ? (projectId === "" ? "No Project chosen" : projectName) : undefined
          }
          value={display.enabled ? "" : projectId}
        />
      </SettingRow>
      {projectId !== "" && readingProject ? (
        <SettingsState kind="loading">Reading this Project's list…</SettingsState>
      ) : null}
      {projectView === undefined ? null : (
        <>
          <div className="safe-networks__status">
            <p>
              {ownList
                ? `${projectName} has its own list.`
                : `${projectName} follows the every-Project list.`}
            </p>
            {ownList ? (
              <OctantButton
                disabled={disabled}
                onClick={followEveryProject}
                size="sm"
                type="button"
                variant="secondary"
              >
                Follow every-Project list
              </OctantButton>
            ) : (
              <OctantButton
                disabled={disabled}
                onClick={() => setProjectDraft(accountDraft)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Use its own list
              </OctantButton>
            )}
          </div>
          {projectDraft === null ? null : (
            <PlaceList
              disabled={disabled}
              label={projectName}
              onChange={(next) => {
                setProjectDraft(next);
                setProblem(undefined);
              }}
              onSave={() => void saveProject(projectDraft)}
              places={projectDraft}
              problem={problemFor("project")}
              saveLabel="Save Project list"
              saved={projectView.override ?? []}
            />
          )}
        </>
      )}
    </>
  );
  // A refusal waits for a decision, so it is never folded away or left out.
  const refusals =
    !view.limitsOn && view.refused.length === 0 ? null : (
      <SettingsFold
        // A refusal is waiting for a decision, so it is never folded away.
        defaultOpen={view.refused.length > 0}
        state={
          view.refused.length === 0
            ? "Nothing has been refused lately"
            : `${view.refused.length} refused, waiting for a decision`
        }
        title="Recently refused"
      >
        <p className="oct-meta">
          {display.enabled
            ? "Trust is unavailable while addresses are hidden."
            : projectView !== undefined
              ? `Trusting a host adds it to ${projectName}'s own list.`
              : "Trusting a host adds it to the every-Project list."}
        </p>
        {readingProject ? (
          <SettingsState kind="loading">Reading recent refusals…</SettingsState>
        ) : view.refused.length === 0 ? (
          <SettingsState kind="empty">Nothing has been refused lately.</SettingsState>
        ) : (
          <ul className="safe-networks__refusals">
            {view.refused.map((refusal) => {
              const target = refusal.port >= 1 ? `${refusal.host}:${refusal.port}` : refusal.host;
              return (
                <li className="safe-networks__refusal" key={`${refusal.runtime}:${target}`}>
                  <span className="safe-networks__value">{display.text(target, "host")}</span>
                  <span className="safe-networks__detail">
                    {RUNTIME_LABELS[refusal.runtime]} ·{" "}
                    {refusal.requests === 1 ? "1 request" : `${refusal.requests} requests`} ·{" "}
                    {relativeTimeLabel(refusal.lastRefusedAt)}
                  </span>
                  <OctantButton
                    aria-label={display.enabled ? "Trust hidden place" : `Trust ${target}`}
                    disabled={disabled}
                    onClick={() => trust(refusal)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Trust
                  </OctantButton>
                </li>
              );
            })}
          </ul>
        )}
      </SettingsFold>
    );

  return (
    <div
      className="safe-networks"
      data-focused={focused ? "true" : "false"}
      data-setting-id="safe-networks"
      ref={root}
      tabIndex={-1}
    >
      <SettingsSection
        {...(view.enforced ? {} : { description: NOT_ENFORCED_NOTE })}
        title="Network limits"
      >
        <div className="setgroup">
          <SettingRow
            description={
              display.enabled
                ? `${limitsNote} Network settings are read-only while addresses are hidden.`
                : limitsNote
            }
            label="Limit runtime network"
            more={NETWORK_LIMITS_TIMING_NOTE}
            scope="host"
            settingId="network-limits"
          >
            <OctantSwitch
              checked={limitsApply}
              disabled={disabled || !view.enforced}
              label="Limit runtime network"
              onCheckedChange={(checked) => void setLimits(checked)}
            />
          </SettingRow>
          {limitsProblem === undefined ? null : (
            <SettingsState kind="error">
              {display.enabled ? LIMITS_FAILED : limitsProblem}
            </SettingsState>
          )}
          {view.limitsOn ? (
            places
          ) : (
            <SettingsFold
              onOpenChange={setPlacesOpen}
              open={placesOpen}
              state={
                view.account.length === 0
                  ? "None saved"
                  : `${view.account.length === 1 ? "1 place" : `${String(view.account.length)} places`} saved, not used while limits are off`
              }
              title="Safe networks"
            >
              <div className="setgroup">{places}</div>
            </SettingsFold>
          )}
          {refusals}
        </div>
      </SettingsSection>
    </div>
  );
}
