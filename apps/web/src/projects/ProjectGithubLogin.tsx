import { useEffect, useState } from "react";
import type { GithubProfileRef, ProjectGithubLogins, ProjectId } from "@octant/contracts";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";

export function ProjectGithubLogin(props: {
  readonly projectId: ProjectId;
  readonly saved: GithubProfileRef | undefined;
  readonly disabled: boolean;
  readonly read: (id: ProjectId, signal: AbortSignal) => Promise<ProjectGithubLogins>;
  readonly choose: (id: ProjectId, profile: GithubProfileRef | null) => Promise<boolean>;
}) {
  const { projectId, saved, read, disabled } = props;
  const hidden = useHideAccountIdentities();
  const [choices, setChoices] = useState<ProjectGithubLogins>();
  const [selection, setSelection] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    setChoices(undefined);
    setFailed(false);
    void read(projectId, controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        setChoices(next);
        const index =
          saved === undefined
            ? 0
            : next.profiles.findIndex(
                (entry) =>
                  entry.host === saved.host &&
                  entry.login.toLowerCase() === saved.login.toLowerCase(),
              );
        setSelection(next.profiles[index] ? String(index) : "");
      },
      () => {
        if (!controller.signal.aborted) setChoices({ status: "unavailable", profiles: [] });
      },
    );
    return () => controller.abort();
  }, [projectId, saved?.host, saved?.login, read, disabled, revision]);

  async function save(profile: GithubProfileRef | null) {
    setSaving(true);
    try {
      setFailed(!(await props.choose(projectId, profile)));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const selected = selection === "" ? undefined : choices?.profiles[Number(selection)];
  const current = saved === undefined ? undefined : hidden ? "The saved login" : "@" + saved.login;
  return (
    <div className="flex flex-col gap-2">
      <p className="oct-meta">
        {current === undefined
          ? "This Project uses the GitHub CLI default."
          : current + " is selected for " + saved?.host + "."}{" "}
        Changes apply to pull requests, new agent sessions and new terminals on this computer.
      </p>
      {disabled ? null : choices === undefined ? (
        <p className="oct-meta" role="status">
          Checking repository access…
        </p>
      ) : (
        <>
          {choices.status === "ready" ? null : (
            <OctantAlert layout="row" tone="warning">
              {choices.status === "signed-out"
                ? "The saved login is signed out. Sign in again with gh or choose another login."
                : choices.status === "unavailable"
                  ? "Could not check GitHub logins for this repository."
                  : saved === undefined
                    ? "No eligible GitHub login could read this repository."
                    : "The saved login could not read this repository."}
            </OctantAlert>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {choices.profiles.length === 0 ? null : (
              <>
                <OctantSelectField
                  aria-label="GitHub login"
                  disabled={saving}
                  onValueChange={setSelection}
                  placeholder="Choose a login"
                  value={selection}
                  options={choices.profiles.map((entry, index) => ({
                    id: String(index),
                    label: hidden ? "Account " + String(index + 1) : "@" + entry.login,
                  }))}
                />
                <OctantButton
                  size="sm"
                  type="button"
                  variant="secondary"
                  disabled={
                    saving ||
                    !selected ||
                    (selected.login === saved?.login && selected.host === saved.host)
                  }
                  onClick={() => {
                    if (selected) void save(selected);
                  }}
                >
                  Use login
                </OctantButton>
              </>
            )}
            {saved === undefined ? null : (
              <OctantButton
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => void save(null)}
              >
                Use CLI default
              </OctantButton>
            )}
            <OctantButton
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => retry((value) => value + 1)}
            >
              Check again
            </OctantButton>
          </div>
        </>
      )}
      {failed ? (
        <OctantAlert layout="row" tone="warning">
          Could not save the GitHub login. Check access again.
        </OctantAlert>
      ) : null}
    </div>
  );
}
