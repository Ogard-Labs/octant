import type { ProtectedFilesClient } from "@octant/client-runtime/protected-files-client";
import {
  decodeProtectedFilesCommand,
  type BuiltInProtectedFiles,
  type ProtectedFilesCommand,
  type ProtectedFilesSettings as ProtectedFilesSnapshot,
} from "@octant/contracts/protected-files";
import { useCallback, useEffect, useId, useState } from "react";
import { middleTruncate } from "../projects/SidebarThreadRowContent";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import {
  SettingRow,
  SettingsAddField,
  SettingsCompactRow,
  SettingsFold,
  SettingsSection,
  SettingsState,
} from "./primitives";

export interface ProtectedFilesSettingsProps {
  /** Absent where the host publishes no protected list, such as a paired device. */
  readonly client: ProtectedFilesClient | undefined;
  readonly focusedSetting?: string | undefined;
}

/** A command as the window builds it; the version is the one it last read. */
type ProtectedFilesChange = {
  [Kind in ProtectedFilesCommand["kind"]]: Omit<
    Extract<ProtectedFilesCommand, { readonly kind: Kind }>,
    "expectedVersion"
  >;
}[ProtectedFilesCommand["kind"]];

/** What the section says the guard is, in the person's words. */
export const PROTECTED_FILES_FACT =
  "Below Full access, agents cannot read or change these files. At Full access agents can read them, except that Octant's own tools still refuse provider sign-ins, and secret values are redacted from what Octant records. Use your SSH agent, the system's Git credential helper, and the keys you link in Octant instead.";

const CHANNEL_HINT: Record<BuiltInProtectedFiles["channel"], string> = {
  "ssh-agent": "Use SSH through your SSH agent.",
  "git-credential-helper": "Git signs in through the system credential helper.",
  "credential-broker": "Link the credential in Octant instead.",
  "keychain-api": "Programs use the keychain service instead.",
  "provider-sign-in": "Each runtime still reads its own sign-in.",
  none: "No agent channel replaces these.",
};

/** The most paths a group's row names; the rest are counted, and listed behind its More. */
const SHOWN_PATHS = 2;

/**
 * The characters of path a row's line holds beside its count, its More and
 * its action at the narrowest Settings width, so every protection is one line.
 */
const PATH_LINE_CHARACTERS = 64;

/**
 * A path as its row names it. A path outside the home folder (Octant's own
 * data folder, say) is read, not copied, so it shows its last two folders.
 */
function protectedPathLabel(path: string): string {
  const parts = path.split("/").filter((part) => part !== "");
  return path.startsWith("/") && parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : path;
}

/**
 * The paths a row names: whole, as many as share its one line, at least one.
 * Only a lone path too long for the line is cut, in the middle; two shown
 * paths are always whole, so they never read alike where only their middles
 * differ.
 */
export function shownProtectedPaths(
  paths: ReadonlyArray<string>,
): ReadonlyArray<{ readonly path: string; readonly label: string }> {
  const shown: Array<{ readonly path: string; readonly label: string }> = [];
  let used = 0;
  for (const path of paths) {
    if (shown.length === SHOWN_PATHS) break;
    const label = protectedPathLabel(path);
    const width = label.length + (shown.length === 0 ? 0 : 2);
    if (shown.length > 0 && used + width > PATH_LINE_CHARACTERS) break;
    shown.push({ path, label: middleTruncate(label, PATH_LINE_CHARACTERS) });
    used += width;
  }
  return shown;
}

/**
 * The row's sentence: each path one unit with the whole path in its tooltip,
 * then how many more, with a no-break space so the count never parts from
 * its word.
 */
function ProtectedPaths(props: { readonly paths: ReadonlyArray<string> }) {
  const shown = shownProtectedPaths(props.paths);
  const hidden = props.paths.length - shown.length;
  return (
    <>
      {shown.map(({ path, label }, index) => (
        <span key={path}>
          {index === 0 ? null : ", "}
          <span className="protected-files__path" title={path}>
            {label}
          </span>
        </span>
      ))}
      {hidden > 0 ? `, +${String(hidden)}\u00a0more` : null}
    </>
  );
}

/**
 * Settings › Permissions › Protected files. The built-in groups are on by
 * default; removing one asks first, because every agent on this host can then
 * read those files, and the host journals the confirmed removal. Added paths
 * are protected like built-ins and removed without asking.
 */
export function ProtectedFilesSettings(props: ProtectedFilesSettingsProps) {
  const { client } = props;
  const inputId = useId();
  const [settings, setSettings] = useState<ProtectedFilesSnapshot>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // A refused path is said under its own field; any other refusal (a
  // removal, a stale list) is the section's notice.
  const [problem, setProblem] = useState<{ readonly text: string; readonly field: boolean }>();
  const [confirming, setConfirming] = useState<BuiltInProtectedFiles>();

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      setSettings(await client.settings());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(change: ProtectedFilesChange): Promise<boolean> {
    if (client === undefined || settings === undefined) return false;
    const field = change.kind === "add-protected-path";
    let command: ProtectedFilesCommand;
    try {
      command = decodeProtectedFilesCommand({ ...change, expectedVersion: settings.version });
    } catch {
      setProblem({
        text: "Use an absolute path, or one that starts with ~/ for your home folder.",
        field,
      });
      return false;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(command);
      if (result.kind === "protected-files-settings") {
        setSettings(result.settings);
        return true;
      }
      setProblem({ text: result.message, field: field && result.reason !== "stale-version" });
      if (result.reason === "stale-version") await load();
      return false;
    } catch {
      setProblem({ text: "Protected files could not be changed.", field: false });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const addPath = () => {
    const path = draft.trim();
    if (path === "") return;
    void send({ kind: "add-protected-path", path }).then((added) => {
      if (added) setDraft("");
    });
  };
  const removedGroups = settings?.builtIns.filter((group) => group.removed) ?? [];
  const protectedGroups = settings?.builtIns.filter((group) => !group.removed) ?? [];
  const body =
    client === undefined ? (
      <SettingsState kind="empty">
        Protected files are set on the computer running Octant.
      </SettingsState>
    ) : settings === undefined ? (
      <SettingsState kind={loadFailed ? "error" : "loading"}>
        {loadFailed
          ? "Protected files could not be read from this computer."
          : "Reading protected files…"}
      </SettingsState>
    ) : (
      <>
        {/* One group: a group no longer protected leads, because it is a
            decision; the built-in groups still protected are one fold row,
            each a row whose sentence is every path it guards, never cut. */}
        <div className="setgroup">
          {removedGroups.map((group) => (
            <BuiltInRow
              busy={busy}
              group={group}
              key={group.id}
              onRemove={setConfirming}
              send={send}
            />
          ))}
          <SettingsFold
            focused={props.focusedSetting === "protected-files"}
            settingId="protected-files"
            state={`${protectedGroups.length} protected`}
            title="Built-in protections"
          >
            {protectedGroups.map((group) => (
              <BuiltInRow
                busy={busy}
                group={group}
                key={group.id}
                onRemove={setConfirming}
                send={send}
              />
            ))}
          </SettingsFold>
          {settings.added.map((path) => (
            <SettingsCompactRow
              key={path}
              label={path}
              labelWraps
              meta="Added by you"
              settingId="protected-files"
            >
              <OctantButton
                disabled={busy}
                onClick={() => void send({ kind: "remove-protected-path", path })}
                size="sm"
                type="button"
                variant="secondary"
              >
                Remove
              </OctantButton>
            </SettingsCompactRow>
          ))}
          <SettingRow
            description="A file, or a folder and everything in it, absolute or starting with ~/."
            htmlFor={inputId}
            label="Protect another path"
            scope="host"
            settingId="protected-files-add"
          >
            {/* No form element: the add line has to be the control slot's
                own child to keep its one line at the row's end. */}
            <SettingsAddField
              error={
                problem?.field === true ? (
                  <OctantFieldError id={`${inputId}-error`}>{problem.text}</OctantFieldError>
                ) : undefined
              }
            >
              <OctantInput
                aria-describedby={problem?.field === true ? `${inputId}-error` : undefined}
                aria-invalid={problem?.field === true}
                aria-label="Path to protect"
                disabled={busy}
                id={inputId}
                onChange={(event) => {
                  setDraft(event.currentTarget.value);
                  // The line goes as soon as the person changes what it was about.
                  if (problem?.field === true) setProblem(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addPath();
                }}
                placeholder="~/secrets"
                type="text"
                value={draft}
              />
              <OctantButton disabled={busy || draft.trim() === ""} onClick={addPath} type="button">
                Add
              </OctantButton>
            </SettingsAddField>
          </SettingRow>
        </div>
        <div className="settings-feedback-slot" aria-live="polite">
          {problem === undefined || problem.field ? null : (
            <OctantAlert tone="danger">{problem.text}</OctantAlert>
          )}
        </div>
      </>
    );

  return (
    <SettingsSection
      className="protected-files"
      description={PROTECTED_FILES_FACT}
      title="Protected files"
    >
      {body}
      <OctantDialogPresence>
        {confirming === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Remove protection"
            destructive
            onCancel={() => setConfirming(undefined)}
            onConfirm={() => {
              const group = confirming;
              setConfirming(undefined);
              void send({
                kind: "remove-built-in-protected-files",
                id: group.id,
                confirmed: true,
              });
            }}
            pending={busy}
            title={`Stop protecting ${confirming.label}?`}
          >
            Every agent on this computer will be able to read and change{" "}
            {confirming.paths.join(", ")}. The change is recorded, and you can protect them again
            here.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}

/** One built-in group: its name, every path it guards and what replaces them, and its one action. */
function BuiltInRow(props: {
  readonly group: BuiltInProtectedFiles;
  readonly busy: boolean;
  readonly onRemove: (group: BuiltInProtectedFiles) => void;
  readonly send: (change: ProtectedFilesChange) => Promise<boolean>;
}) {
  const { group } = props;
  return (
    <SettingRow
      description={<ProtectedPaths paths={group.paths} />}
      label={group.removed ? `${group.label} (not protected)` : group.label}
      more={
        <>
          {group.paths.length > shownProtectedPaths(group.paths).length ? (
            <ul aria-label={`Paths ${group.label} covers`} className="protected-files__all">
              {group.paths.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          ) : null}
          <p>{group.removed ? "Agents can read these now." : CHANNEL_HINT[group.channel]}</p>
        </>
      }
      scope="host"
      settingId={`protected-files-${group.id}`}
    >
      {group.removed ? (
        <OctantButton
          disabled={props.busy}
          onClick={() =>
            void props.send({ kind: "restore-built-in-protected-files", id: group.id })
          }
          size="sm"
          type="button"
          variant="secondary"
        >
          Protect again
        </OctantButton>
      ) : (
        <OctantButton
          disabled={props.busy}
          onClick={() => props.onRemove(group)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Remove
        </OctantButton>
      )}
    </SettingRow>
  );
}
