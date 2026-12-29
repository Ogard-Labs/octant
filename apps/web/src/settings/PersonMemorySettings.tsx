import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import { decodeProjectId } from "@octant/contracts";
import {
  decodePersonMemoryCommand,
  PERSON_MEMORY_ENTRY_MAX_CHARACTERS,
  PERSON_MEMORY_MAX_ENTRIES,
  type PersonMemoryCommand,
  type PersonMemoryEntry,
  type PersonMemoryKind,
  type PersonMemorySettings as MemorySettings,
  type PersonMemoryView,
  type PersonMemorySyncView,
} from "@octant/contracts/person-memory";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { THREAD_SCOPE_LABEL } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  SettingRow,
  SettingsAddField,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "./primitives";
import "./person-memory-settings.css";

export interface PersonMemorySettingsProps {
  /** Absent where the host does not show memory, such as a paired device. */
  readonly client: PersonMemoryClient | undefined;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly focusedSetting?: string | undefined;
}

/** What the notes are. It holds whatever the switches on the page say, so it promises nothing they decide. */
const PERSON_MEMORY_NOTES =
  "Your preferences, how you work and what you worked on, learned from what you write.";

/** What the section says memory is, on the computer that keeps it. */
export const PERSON_MEMORY_FACT = `${PERSON_MEMORY_NOTES} They are saved on this computer, and on your other computers only if you turn on sync.`;

export const PERSON_MEMORY_PROVIDER_NOTE =
  "Learns from your threads and gives the notes to new ones, on any provider.";

const KIND_LABEL: Record<PersonMemoryKind, string> = {
  preference: "Preference",
  "working-style": "How you work",
  "past-work": "Earlier work",
};

type Editing = { readonly id: string; readonly text: string; readonly revision?: number };
type SyncChange = Extract<PersonMemoryCommand, { kind: "configure-person-memory-sync" }>;
type Change = DistributiveOmit<PersonMemoryCommand, "expectedVersion">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** The part of the page a refused change is said beside. */
type Place = "notes" | "choices" | "forget";

function placeOf(kind: PersonMemoryCommand["kind"]): Place {
  if (kind === "edit-person-memory-entry" || kind === "delete-person-memory-entry") return "notes";
  return kind === "forget-person-memory" ? "forget" : "choices";
}

/**
 * Settings › Memory: first every note with where it came from, each editable
 * and deletable, then the switches, the shared copy and what is kept out, and
 * last the one action that erases it all.
 */
export function PersonMemorySettings(props: PersonMemorySettingsProps) {
  const { client } = props;
  const [view, setView] = useState<PersonMemoryView>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ readonly place: Place; readonly text: string }>();
  const [editing, setEditing] = useState<Editing>();
  const [confirmingForget, setConfirmingForget] = useState(false);
  const [projectToExclude, setProjectToExclude] = useState("");
  const editId = useId();
  const latestRequest = useRef(0);
  const acceptView = useCallback((next: PersonMemoryView) => {
    setView(next);
    setEditing((draft) =>
      draft !== undefined && displayedEntries(next).some(({ id }) => id === draft.id)
        ? draft
        : undefined,
    );
  }, []);

  const load = useCallback(async () => {
    if (client === undefined) return;
    const request = ++latestRequest.current;
    try {
      const next = await client.read();
      if (request !== latestRequest.current) return;
      acceptView(next);
      setLoadFailed(false);
    } catch {
      if (request === latestRequest.current) setLoadFailed(true);
    }
  }, [client, acceptView]);

  useEffect(() => {
    void load();
  }, [load]);

  const reportsSync = view?.sync !== undefined;
  useEffect(() => {
    if (!reportsSync || busy) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [reportsSync, busy, load]);

  async function send(change: Change): Promise<boolean> {
    if (client === undefined || view === undefined) return false;
    const refuse = (text: string) => setProblem({ place: placeOf(change.kind), text });
    let command: PersonMemoryCommand;
    try {
      command = decodePersonMemoryCommand(
        change.kind === "change-person-memory-settings"
          ? { ...change, expectedVersion: view.version }
          : change,
      );
    } catch {
      refuse(`A memory is one line of at most ${PERSON_MEMORY_ENTRY_MAX_CHARACTERS} characters.`);
      return false;
    }
    latestRequest.current += 1;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(command);
      if (result.kind === "person-memory") {
        acceptView(result);
        return true;
      }
      refuse(result.message);
      if (result.reason === "stale-version" || result.reason === "not-found") await load();
      return false;
    } catch {
      refuse("Memory could not be changed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const changeSettings = (next: Partial<MemorySettings>) => {
    if (view === undefined) return;
    void send({ kind: "change-person-memory-settings", settings: { ...view.settings, ...next } });
  };

  if (client === undefined) {
    return (
      <SettingsSection description={PERSON_MEMORY_NOTES} title="What Octant remembers">
        <SettingsState kind="empty">
          Memory is shown on the computer running Octant only.
        </SettingsState>
      </SettingsSection>
    );
  }
  if (view === undefined) {
    return (
      <SettingsSection description={PERSON_MEMORY_FACT} title="What Octant remembers">
        <SettingsState kind={loadFailed ? "error" : "loading"}>
          {loadFailed ? "Memory could not be read from this computer." : "Reading memory…"}
        </SettingsState>
      </SettingsSection>
    );
  }

  const { settings, sync } = view;
  const entries = displayedEntries(view);
  const syncing = sync !== undefined && sync.role !== "off";
  const nothingToForget = !syncing && view.entries.length === 0 && view.rememberedThreads === 0;
  const problemLine = (place: Place) => (
    <div className="settings-feedback-slot" aria-live="polite">
      {problem?.place === place ? (
        <OctantFieldError className="settings-section-line">{problem.text}</OctantFieldError>
      ) : null}
    </div>
  );
  const excluded = new Set(settings.excludedProjectIds.map(String));
  const projectOptions = [...props.projectNames.entries()]
    .filter(([id]) => !excluded.has(id))
    .sort((left, right) => left[1].localeCompare(right[1]))
    .map(([id, name]) => ({ id, label: name }));

  return (
    <>
      <SettingsSection
        description={
          entries.length === 0
            ? PERSON_MEMORY_FACT
            : syncing
              ? `${PERSON_MEMORY_FACT} ${entries.length} ${entries.length === 1 ? "shared entry" : "shared entries"}.`
              : `${PERSON_MEMORY_FACT} ${entries.length} ${entries.length === 1 ? "entry" : "entries"} from ${view.rememberedThreads} ${view.rememberedThreads === 1 ? "thread" : "threads"}.`
        }
        title="What Octant remembers"
      >
        {/* The note is the row's own words: named by its kind, every row of
            the list read "Preference". */}
        <div className="setgroup">
          {entries.length === 0 ? (
            <SettingsEmptyRow>
              {settings.enabled
                ? "Nothing is remembered yet."
                : "Memory is off, so nothing is learned from your threads."}
            </SettingsEmptyRow>
          ) : (
            entries.map((entry) => {
              const revision = "revision" in entry ? entry.revision : undefined;
              const conflicted = editing?.id === entry.id && editing.revision !== revision;
              return editing?.id === String(entry.id) ? (
                <SettingRow
                  description={
                    conflicted ? `The shared entry now says “${entry.content}”` : undefined
                  }
                  htmlFor={editId}
                  key={String(entry.id)}
                  label={KIND_LABEL[entry.kind]}
                  scope="host"
                  settingId="person-memory-entry"
                >
                  <form
                    className="protected-files__add"
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      void send({
                        kind: "edit-person-memory-entry",
                        entryId: entry.id,
                        content: editing.text.trim(),
                        ...(revision === undefined ? {} : { syncRevision: revision }),
                      }).then((saved) => {
                        if (saved) setEditing(undefined);
                      });
                    }}
                  >
                    <OctantInput
                      aria-label="Memory text"
                      className="settings-view__text-input"
                      disabled={busy}
                      id={editId}
                      maxLength={PERSON_MEMORY_ENTRY_MAX_CHARACTERS}
                      onChange={(event) =>
                        setEditing({ ...editing, text: event.currentTarget.value })
                      }
                      type="text"
                      value={editing.text}
                    />
                    <OctantButton
                      disabled={busy || editing.text.trim() === ""}
                      size="sm"
                      type="submit"
                    >
                      {conflicted ? "Save over current" : "Save"}
                    </OctantButton>
                    <OctantButton
                      onClick={() => setEditing(undefined)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Cancel
                    </OctantButton>
                  </form>
                </SettingRow>
              ) : (
                <SettingRow
                  description={`${KIND_LABEL[entry.kind]}. ${
                    "computers" in entry
                      ? `Learned on ${entry.computers.join(", ")}.`
                      : sourceLine(entry, props.projectNames)
                  }`}
                  key={String(entry.id)}
                  label={entry.content}
                  scope="host"
                  settingId="person-memory-entry"
                >
                  <div className="protected-files__add">
                    <OctantButton
                      disabled={busy}
                      onClick={() =>
                        setEditing({
                          id: String(entry.id),
                          text: entry.content,
                          ...(revision === undefined ? {} : { revision }),
                        })
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Edit
                    </OctantButton>
                    <OctantButton
                      disabled={busy}
                      onClick={() =>
                        void send({ kind: "delete-person-memory-entry", entryId: entry.id })
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Delete
                    </OctantButton>
                  </div>
                </SettingRow>
              );
            })
          )}
        </div>
        {problemLine("notes")}
      </SettingsSection>
      <SettingsSection title="Across threads">
        <div className="setgroup">
          <SettingRow
            description={PERSON_MEMORY_PROVIDER_NOTE}
            focused={props.focusedSetting === "person-memory"}
            label="Remember across threads"
            more="Memory learned in a thread on one provider can reach a thread on another. Turning this off keeps the notes you have, and threads get none of them."
            scope="host"
            settingId="person-memory"
          >
            <OctantSwitch
              checked={settings.enabled}
              disabled={busy}
              label="Remember across threads"
              onCheckedChange={(enabled) => changeSettings({ enabled })}
            />
          </SettingRow>
          <SettingRow
            description="Lets agents search notes on past threads, never files or whole conversations."
            focused={props.focusedSetting === "past-thread-search"}
            label="Search past threads"
            scope="host"
            settingId="past-thread-search"
          >
            <OctantSwitch
              checked={settings.pastThreadSearch}
              disabled={busy || !settings.enabled}
              label="Search past threads"
              onCheckedChange={(pastThreadSearch) => changeSettings({ pastThreadSearch })}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      {/* Each group is a section of its own, under its own heading: a heading
          drawn inside the card sat on the card's first hairline. */}
      {sync === undefined ? null : (
        <PersonMemorySyncSettings
          sync={sync}
          busy={busy}
          focusedSetting={props.focusedSetting}
          send={send}
        />
      )}
      <SettingsSection
        description="Nothing is learned from these, or shared from them with other threads."
        title="Projects kept out of memory"
      >
        <div className="setgroup">
          {settings.excludedProjectIds.map((projectId) => (
            <SettingRow
              key={String(projectId)}
              label={props.projectNames.get(String(projectId)) ?? "A Project no longer listed"}
              scope="host"
              settingId="person-memory-excluded-project"
            >
              <OctantButton
                disabled={busy}
                onClick={() =>
                  changeSettings({
                    excludedProjectIds: settings.excludedProjectIds.filter(
                      (id) => String(id) !== String(projectId),
                    ),
                  })
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Remember again
              </OctantButton>
            </SettingRow>
          ))}
          <SettingRow
            description="Nothing is learned from threads in the Project you choose."
            focused={props.focusedSetting === "person-memory-exclude"}
            label="Keep a Project out"
            scope="host"
            settingId="person-memory-exclude"
          >
            {/* The choice and its button are one line at the row's end; the
                button stood under the select, off the row. */}
            <SettingsAddField>
              <OctantSelectField
                aria-label="Project to keep out of memory"
                disabled={busy || projectOptions.length === 0}
                onValueChange={setProjectToExclude}
                options={[{ id: "", label: "Choose a Project" }, ...projectOptions]}
                triggerClassName="w-(--oct-settings-control)"
                value={projectToExclude}
              />
              {/* One width for both choosers' buttons, so the two selects
                  start on one edge whichever word the button says. */}
              <OctantButton
                className="person-memory-settings__choose"
                disabled={busy || projectToExclude === ""}
                onClick={() => {
                  const id = projectToExclude;
                  setProjectToExclude("");
                  changeSettings({
                    excludedProjectIds: [...settings.excludedProjectIds, decodeProjectId(id)],
                  });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Keep out
              </OctantButton>
            </SettingsAddField>
          </SettingRow>
        </div>
        {problemLine("choices")}
      </SettingsSection>
      {view.untracedThreads.length === 0 ? null : (
        <SettingsSection
          description="Threads you marked to leave no trace. Nothing is learned from them, and they get no memory."
          title="Threads that leave no trace"
        >
          <div className="setgroup">
            {view.untracedThreads.map((thread) => (
              <SettingRow
                description={THREAD_SCOPE_LABEL[thread.mode]}
                key={`${thread.mode}:${String(thread.threadId)}`}
                label={thread.title ?? "Untitled thread"}
                scope="host"
                settingId="person-memory-untraced"
              >
                <OctantButton
                  disabled={busy}
                  onClick={() =>
                    void send({
                      kind: "set-thread-leaves-no-trace",
                      mode: thread.mode,
                      threadId: thread.threadId,
                      leavesNoTrace: false,
                    })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Allow memory
                </OctantButton>
              </SettingRow>
            ))}
          </div>
        </SettingsSection>
      )}
      <SettingsSection title="Erase memory" tone="danger">
        <div className="setgroup">
          <SettingRow
            description={
              syncing
                ? "Erases memory on your enrolled computers as they reconnect."
                : nothingToForget
                  ? "There is nothing to erase on this computer."
                  : "Erases every memory entry and remembered thread on this computer."
            }
            focused={props.focusedSetting === "person-memory-forget"}
            label="Forget everything"
            scope="host"
            settingId="person-memory-forget"
          >
            <OctantButton
              disabled={busy || nothingToForget}
              onClick={() => setConfirmingForget(true)}
              size="sm"
              type="button"
              variant="destructive"
            >
              Forget everything
            </OctantButton>
          </SettingRow>
        </div>
        {problemLine("forget")}
        <OctantDialogPresence>
          {confirmingForget ? (
            <OctantConfirmDialog
              confirmLabel="Forget everything"
              destructive
              onCancel={() => setConfirmingForget(false)}
              onConfirm={() => {
                setConfirmingForget(false);
                void send({ kind: "forget-person-memory", confirmed: true });
              }}
              pending={busy}
              title="Forget everything Octant remembers?"
            >
              {syncing
                ? "Memory is erased here immediately and on your other enrolled computers after they reconnect."
                : "Every entry and every remembered thread is erased from this computer."}{" "}
              Your threads stay available.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
      </SettingsSection>
    </>
  );
}

function displayedEntries(view: PersonMemoryView) {
  return view.sync !== undefined && view.sync.role !== "off" ? view.sync.entries : view.entries;
}

function PersonMemorySyncSettings({
  sync,
  busy,
  focusedSetting,
  send,
}: {
  readonly sync: PersonMemorySyncView;
  readonly busy: boolean;
  readonly focusedSetting: string | undefined;
  readonly send: (command: SyncChange) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState("");
  const [confirmingOff, setConfirmingOff] = useState(false);
  const primary = sync.role === "primary";
  const off = sync.role === "off";
  const enrolled = sync.enrolledComputers.map(({ id }) => id);
  const ownerName = sync.enrolledComputers[0]?.name;
  const available = sync.availableComputers.filter(({ id }) => !enrolled.includes(id));
  const choices = available.map(({ id, name }) => ({ id, label: name }));
  const options = [
    { id: "", label: "Choose a computer" },
    ...(off && !sync.pendingErasure ? [{ id: "this-computer", label: "This computer" }] : []),
    ...choices,
  ];
  const selectedComputer = options.find(({ id }) => id !== "" && id === selected);
  const configurable = sync.canConfigure !== false;
  const status = primary
    ? `This computer keeps shared memory. Applied revision ${sync.revision}.`
    : `${sync.pending ? "Waiting for" : "Connected to"} ${ownerName}. Applied revision ${sync.revision}.`;
  const whileOff = sync.pendingErasure
    ? `Off here; reconnect to ${sync.unconfirmedComputers.join(", ")} to deliver a pending erasure.`
    : !configurable
      ? "Off here; turn it on in a window on the computer itself."
      : "Off here; choose one of your computers to keep the redacted notes they share.";

  // Enable sync leaves the row as sync turns on, so focus goes to the button
  // that takes its place.
  const turnOff = useRef<HTMLButtonElement>(null);
  const enabling = useRef(false);
  useEffect(() => {
    if (off || !enabling.current) return;
    enabling.current = false;
    if (document.activeElement === document.body) turnOff.current?.focus();
  }, [off]);

  function applySelection() {
    if (selectedComputer === undefined) return;
    const role = primary || selected === "this-computer" ? "primary" : "replica";
    const computers = selected === "this-computer" ? [] : [...enrolled, selected];
    enabling.current = off;
    void send({ kind: "configure-person-memory-sync", role, computers }).then((saved) => {
      if (!saved) enabling.current = false;
      if (saved) setSelected("");
    });
  }

  const chooser = (
    <SettingsAddField>
      <OctantSelectField
        aria-label={primary ? "Computer to allow" : "Computer that keeps shared memory"}
        disabled={busy || options.length <= 1}
        onValueChange={setSelected}
        options={options}
        triggerClassName="w-(--oct-settings-control)"
        value={selectedComputer?.id ?? ""}
      />
      <OctantButton
        className="person-memory-settings__choose"
        disabled={busy || selectedComputer === undefined}
        onClick={applySelection}
        size="sm"
        type="button"
        variant="secondary"
      >
        {primary ? "Allow sync" : "Enable sync"}
      </OctantButton>
    </SettingsAddField>
  );
  const howToLink =
    choices.length === 0
      ? "Select Allow memory sync when linking your computers, then enroll them in Settings › Memory on each computer."
      : undefined;

  return (
    <SettingsSection title="Sync across my computers">
      <div className="setgroup">
        <SettingRow
          description={
            <span aria-live="polite">
              {off ? (
                whileOff
              ) : (
                <>
                  {status} {sync.pendingErasure ? "An erasure is waiting to sync. " : ""}
                  {sync.pendingComputers.length > 0
                    ? `Erasure waiting for ${sync.pendingComputers.join(", ")}. `
                    : sync.lastErasureRevision > 0 && !sync.pendingErasure && !sync.pending
                      ? "All enrolled computers have applied the last erasure. "
                      : ""}
                  {sync.atCapacity
                    ? `Memory holds ${PERSON_MEMORY_MAX_ENTRIES} edited entries. Delete one to make space.`
                    : ""}
                </>
              )}
            </span>
          }
          focused={
            focusedSetting === "person-memory-sync" ||
            (off && focusedSetting === "person-memory-sync-enroll")
          }
          label="Shared memory"
          more={
            !off
              ? undefined
              : configurable
                ? [
                    "Only your own computers take part, and the notes go between them over a direct private connection.",
                    ...(howToLink === undefined ? [] : [howToLink]),
                  ].join(" ")
                : sync.pendingErasure
                  ? "Turn it on in a window on the computer itself."
                  : undefined
          }
          scope="host"
          settingId="person-memory-sync"
        >
          {!configurable ? null : off ? (
            chooser
          ) : (
            <OctantButton
              disabled={busy}
              onClick={() => setConfirmingOff(true)}
              ref={turnOff}
              size="sm"
              type="button"
              variant="destructive"
            >
              Turn off sync
            </OctantButton>
          )}
        </SettingRow>
        {primary
          ? sync.enrolledComputers.map(({ id, name }, index) => (
              <SettingRow
                focused={focusedSetting === "person-memory-sync-computer" && index === 0}
                key={id}
                label={name}
                scope="host"
                settingId={`person-memory-sync-computer-${id}`}
              >
                {!configurable ? null : (
                  <OctantButton
                    disabled={busy}
                    onClick={() =>
                      void send({
                        kind: "configure-person-memory-sync",
                        role: "primary",
                        computers: enrolled.filter((computer) => computer !== id),
                      })
                    }
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Remove
                  </OctantButton>
                )}
              </SettingRow>
            ))
          : null}
        {primary && configurable ? (
          <SettingRow
            description="Only your own computers, sharing redacted notes over a direct private connection."
            focused={focusedSetting === "person-memory-sync-enroll"}
            label="Allow another computer"
            more={howToLink}
            scope="host"
            settingId="person-memory-sync-enroll"
          >
            {chooser}
          </SettingRow>
        ) : null}
      </div>
      <OctantDialogPresence>
        {confirmingOff ? (
          <OctantConfirmDialog
            confirmLabel="Turn off sync"
            destructive
            onCancel={() => setConfirmingOff(false)}
            onConfirm={() => {
              setConfirmingOff(false);
              void send({ kind: "configure-person-memory-sync", role: "off", computers: [] });
            }}
            pending={busy}
            title="Turn off memory sync?"
          >
            This clears the shared copy and unpublished sync entries on this computer. Turn sync
            back on with the original pairing to send any queued erasures.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </SettingsSection>
  );
}

function sourceLine(entry: PersonMemoryEntry, projectNames: ReadonlyMap<string, string>): string {
  const [latest] = [...entry.sources].sort((left, right) =>
    right.endedAt.localeCompare(left.endedAt),
  );
  if (latest === undefined) return "";
  const project =
    latest.projectId === undefined ? undefined : projectNames.get(String(latest.projectId));
  const where = [THREAD_SCOPE_LABEL[latest.mode], project]
    .filter((part) => part !== undefined)
    .join(", ");
  const more = entry.sources.length > 1 ? ` and ${entry.sources.length - 1} more` : "";
  const edited = entry.editedAt === undefined ? "" : " Edited by you.";
  return `From “${latest.title}” (${where}, ${latest.endedAt.slice(0, 10)})${more}.${edited}`;
}
