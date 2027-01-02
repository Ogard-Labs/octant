import type {
  StorageCommand,
  StorageHistoryEntry,
  StorageLink,
  StorageResult,
} from "@octant/contracts/storage";
import { useEffect, useState } from "react";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { StorageDialog, StorageLocation, Comparison } from "./StorageDialog";
import {
  StorageObservation,
  storageMessage,
  useStorageRequest,
  type FileState,
  type Preview,
} from "./storageHost";
import { StoragePicker } from "./StoragePicker";

const status: Readonly<Record<StorageLink["status"], string>> = {
  linked: "Linked",
  "saved-locally": "Saved locally",
  "saved-to-provider": "Saved to provider",
  conflict: "The original changed. Check the current file.",
  unconfirmed: "Save unconfirmed. Check the result before saving again.",
  unavailable: "Access unavailable. Reconnect in Settings or choose the file again.",
};

interface FilesProps {
  readonly threadId: string;
  readonly linkId?: string | undefined;
  readonly onClose: () => void;
  readonly onTurn?: ((turnId: string) => void) | undefined;
}
function FileName({ link }: { readonly link: StorageLink }) {
  return (
    <div>
      <strong>{link.name}</strong> ·{" "}
      <StorageLocation provider={link.provider} name={link.profile} />
      {link.scope === "selection" ? " · Selected region" : ""}
      {link.revision ? <> · Revision {link.revision}</> : null}
    </div>
  );
}

function Review({
  link,
  busy,
  send,
}: {
  readonly link: StorageLink;
  readonly busy: boolean;
  readonly send: (command: StorageCommand) => void;
}) {
  const [remember, setRemember] = useState(false);
  if (!link.proposal || link.status === "unavailable") return null;
  const { proposalId, before, after } = link.proposal;
  const ids = { threadId: link.threadId, linkId: link.linkId, proposalId };
  const blocked = link.needsReview || link.status === "conflict" || link.status === "unconfirmed";
  return (
    <>
      <Comparison left="Original" right="Proposed change" before={before} after={after} />
      {link.canRemember && !blocked ? (
        <label>
          <OctantCheckbox
            checked={remember}
            onChange={(e) => setRemember(e.currentTarget.checked)}
            disabled={busy}
          />
          Allow edits to this file in this thread
        </label>
      ) : null}
      {remember ? (
        <p>
          Future edits can save automatically while this file, account, model and access stay the
          same. You can stop this at any time.
        </p>
      ) : null}
      <div className="storage-actions">
        <OctantButton
          variant="secondary"
          disabled={busy || link.status === "unconfirmed"}
          onClick={() => send({ kind: "dismiss", ...ids })}
        >
          Dismiss change
        </OctantButton>
        {link.status !== "unconfirmed" ? (
          <OctantButton
            variant="secondary"
            disabled={busy}
            onClick={() => send({ kind: "proposal-copy", ...ids })}
          >
            Save proposed change as a copy
          </OctantButton>
        ) : null}
        <OctantButton
          disabled={busy || blocked}
          onClick={() => send({ kind: "save", ...ids, remember: remember && link.canRemember })}
        >
          {remember && link.canRemember ? "Save and allow edits" : "Save once"}
        </OctantButton>
      </div>
    </>
  );
}

function VersionHistory(props: {
  readonly link: StorageLink;
  readonly onClose: () => void;
  readonly onTurn: FilesProps["onTurn"];
  readonly onChange: (message: string) => void;
}) {
  const { link, onClose } = props;
  const timestampFormat = useTimestampFormat();
  const date = (value: number) => absoluteTimeFormatter.format(value, timestampFormat);
  const { run, busy, message, setMessage, host } = useStorageRequest();
  const [entries, setEntries] = useState<ReadonlyArray<StorageHistoryEntry>>();
  const [comparison, setComparison] = useState<Extract<StorageResult, { outcome: "compare" }>>();
  const [confirm, setConfirm] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("current");
  const [revision, setRevision] = useState(0);
  const { threadId, linkId } = link;
  useEffect(() => {
    void run({ kind: "history", threadId, linkId }).then((result) => {
      if (result?.outcome === "history") {
        const ordered = [...result.entries].sort((a, b) => b.createdAt - a.createdAt);
        setEntries(ordered);
        setFrom(ordered.find((entry) => entry.expiresAt > Date.now())?.id ?? "");
        setTo("current");
      } else if (result) setMessage(storageMessage(result));
    });
  }, [threadId, linkId, revision, run, setMessage]);
  useEffect(() => {
    const expiry = entries?.filter((e) => e.expiresAt > Date.now()).at(-1)?.expiresAt;
    if (!expiry) return;
    const timer = setTimeout(
      () => {
        setComparison(undefined);
        setConfirm(false);
        setRevision((n) => n + 1);
      },
      Math.max(1, expiry - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [entries]);
  const options = (entries ?? []).map((e, index) => ({
    id: e.id,
    label: `${e.first ? "Before first edit" : e.restoredFrom ? "Restore" : "Version " + String((entries?.length ?? 0) - index)} · ${date(e.createdAt)}`,
    disabled: e.expiresAt <= Date.now(),
  }));
  async function compare() {
    setComparison(undefined);
    const result = await run({ kind: "compare", threadId, linkId, from, to });
    if (result?.outcome === "compare") setComparison(result);
    else if (result) setMessage(storageMessage(result));
  }
  async function restore() {
    if (!comparison?.restoreId || to !== "current" || from === "current" || busy) return;
    const restoreId = comparison.restoreId;
    setConfirm(false);
    setComparison(undefined);
    const result = await run({ kind: "restore", threadId, linkId, restoreId });
    if (!result) return;
    host.changes.dispatchEvent(new Event(threadId));
    props.onChange(storageMessage(result));
  }
  const selection = link.scope === "selection";
  return (
    <StorageDialog title="Version history" busy={busy} message={message} onClose={onClose}>
      <FileName link={link} />
      <strong>Current · {status[link.status]}</strong>
      {entries?.length === 0 ? <p>No previous versions are available on this computer.</p> : null}
      {entries?.map((e, index) => (
        <div key={e.id} className="storage-row">
          <span>
            {options[index]?.label} · {e.actor === "person" ? "Person" : "Agent"} ·{" "}
            {e.size.toLocaleString()} bytes
            <br />
            {e.expiresAt <= Date.now() ? "Expired and unavailable" : "Expires " + date(e.expiresAt)}
          </span>
          {e.turnId && props.onTurn ? (
            <OctantButton
              variant="ghost"
              onClick={() => {
                if (e.turnId) props.onTurn?.(e.turnId);
              }}
            >
              Go to turn
            </OctantButton>
          ) : null}
        </div>
      ))}
      {from ? (
        <div className="storage-actions">
          <OctantSelectField
            aria-label="Earlier version"
            options={options}
            disabled={busy}
            value={from}
            onValueChange={(id) => {
              setComparison(undefined);
              setFrom(id);
            }}
          />
          <OctantSelectField
            aria-label="Compare with"
            options={[{ id: "current", label: "Current" }, ...options]}
            disabled={busy}
            value={to}
            onValueChange={(id) => {
              setComparison(undefined);
              setTo(id);
            }}
          />
          <OctantButton
            variant="secondary"
            disabled={busy || from === to}
            onClick={() => void compare()}
          >
            Compare
          </OctantButton>
        </div>
      ) : null}
      {comparison ? (
        <>
          <Comparison
            before={comparison.before}
            after={comparison.after}
            left={options.find((e) => e.id === from)?.label ?? "Earlier version"}
            right={options.find((e) => e.id === to)?.label ?? "Current"}
          />
          {to === "current" && !comparison.restoreId && comparison.before === comparison.after ? (
            <p>This text already matches the current file.</p>
          ) : to === "current" &&
            comparison.restoreId &&
            link.status !== "unconfirmed" &&
            link.status !== "conflict" ? (
            <OctantButton disabled={busy} onClick={() => setConfirm(true)}>
              {selection ? "Restore selection" : "Restore this version"}
            </OctantButton>
          ) : (
            <p>Compare with the verified current version to restore safely.</p>
          )}
        </>
      ) : null}
      <OctantDialogPresence>
        {confirm && comparison ? (
          <OctantConfirmDialog
            title={selection ? "Restore this selection?" : "Restore this version?"}
            confirmLabel="Restore version"
            onCancel={() => setConfirm(false)}
            onConfirm={() => void restore()}
            details={
              <>
                <FileName link={link} />
                <Comparison
                  before={comparison.after}
                  after={comparison.before}
                  left="Current"
                  right="After restore"
                />
              </>
            }
          >
            Only this {selection ? "selection" : "file"} will change. Octant keeps the displaced
            version and pauses automatic edits. Other files, messages and Git history stay
            unchanged.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </StorageDialog>
  );
}

export function StorageFiles(props: FilesProps) {
  const { host, busy, run, message, setMessage } = useStorageRequest();
  const [state, setState] = useState<FileState>();
  const [opened, setOpened] = useState<{ readonly link: StorageLink; readonly preview: Preview }>();
  const [history, setHistory] = useState<StorageLink>();
  const [action, setAction] = useState<"clear" | StorageLink>();
  const [revision, setRevision] = useState(0);
  const [receipt, setReceipt] = useState<string>();
  const [copy, setCopy] = useState(false);
  const [proposalCopy, setProposalCopy] = useState<Preview>();
  const { threadId } = props;
  useEffect(() => {
    void run({ kind: "state", threadId }).then((result) => {
      if (result?.outcome === "state" && result.links.every((l) => l.threadId === threadId)) {
        setState(result);
      } else if (result) {
        setState(undefined);
        setMessage(storageMessage(result));
      }
    });
  }, [threadId, revision, run, setMessage]);
  useEffect(() => {
    const invalidate = (event: Event) => {
      // Opening a replacement records a conflict. Let the person finish
      // reviewing it when the next poll reports that same transition.
      if (event instanceof StorageObservation && opened && !copy) {
        const next = event.detail.links.find((link) => link.linkId === opened.link.linkId);
        if (
          next?.status === "conflict" &&
          opened.link.status !== "conflict" &&
          opened.link.status !== "unconfirmed" &&
          opened.preview.revision !== opened.link.revision &&
          next.revision === opened.link.revision &&
          next.provider === opened.link.provider &&
          // Opening an outside revision also retires the cached online snapshot.
          (next.needsReview === opened.link.needsReview ||
            (next.provider !== "local" && next.needsReview)) &&
          next.proposal?.proposalId === opened.link.proposal?.proposalId
        ) {
          setState(event.detail);
          setOpened({ ...opened, link: next });
          return;
        }
      }
      setHistory(undefined);
      setOpened(undefined);
      setAction(undefined);
      setCopy(false);
      setProposalCopy(undefined);
      setState(undefined);
      setRevision((n) => n + 1);
    };
    host.changes.addEventListener("profiles", invalidate);
    const observed = "observed:" + threadId;
    if (!busy) host.changes.addEventListener(observed, invalidate);
    return () => {
      host.changes.removeEventListener("profiles", invalidate);
      host.changes.removeEventListener(observed, invalidate);
    };
  }, [host, threadId, busy, opened, copy]);
  function refreshed(text?: string) {
    setHistory(undefined);
    setOpened(undefined);
    setAction(undefined);
    setCopy(false);
    setProposalCopy(undefined);
    setState(undefined);
    setReceipt(text);
    setRevision((n) => n + 1);
  }
  async function send(command: StorageCommand) {
    if (busy) return;
    setReceipt(undefined);
    setAction(undefined);
    const result = await run(command);
    if (!result) return;
    if (command.kind === "proposal-copy" && result.outcome === "preview") {
      setProposalCopy(result);
      return;
    }
    if (command.kind === "open" && result.outcome === "preview") {
      const link = state?.links.find((l) => l.linkId === command.linkId);
      if (result.choiceId) void host.request({ kind: "cancel-choice", choiceId: result.choiceId });
      if (link) setOpened({ link, preview: result });
      return;
    }
    host.changes.dispatchEvent(new Event(threadId));
    refreshed(result.outcome === "ok" ? undefined : storageMessage(result));
  }
  const links = state?.links.filter((link) => !props.linkId || props.linkId === link.linkId) ?? [];
  const turn = props.onTurn;
  return (
    <StorageDialog
      title="Changed in this thread"
      busy={busy}
      message={message ?? receipt}
      onClose={props.onClose}
    >
      {state ? (
        <section className="storage-stack">
          <div className="storage-row">
            <strong>Keep file history on this computer</strong>
            <OctantSwitch
              disabled={busy}
              label="Keep file history on this computer"
              checked={state.historyEnabled}
              onCheckedChange={(enabled) =>
                void send({ kind: "history-policy", threadId, enabled })
              }
            />
          </div>
          <p>
            Protect eligible edits made through Octant in this thread. Up to five previous versions
            per file stay here for seven days, with a 128 MiB limit across this computer. The oldest
            expire first. Turning this off stops future capture.
          </p>
          <OctantButton variant="secondary" disabled={busy} onClick={() => setAction("clear")}>
            Clear history
          </OctantButton>
          {links.length === 0 ? <p>No linked files are available in this thread.</p> : null}
        </section>
      ) : null}
      {links.map((link) => {
        const ids = { threadId, linkId: link.linkId };
        return (
          <section className="storage-stack" key={link.linkId}>
            <FileName link={link} />
            <p>
              {status[link.status]}
              {link.remembered ? " · Edits allowed in this thread" : ""}
              {link.needsReview
                ? " · Open the original and approve the current version before sharing it with the model again."
                : ""}
            </p>
            <div className="storage-actions">
              <OctantButton
                variant="secondary"
                disabled={busy || link.status === "unavailable"}
                onClick={() => void send({ kind: "open", ...ids })}
              >
                Open original
              </OctantButton>
              <OctantButton
                variant="secondary"
                disabled={busy || link.status === "unavailable"}
                onClick={() => setHistory(link)}
              >
                Version history
              </OctantButton>
              {link.status === "unconfirmed" ? (
                <OctantButton disabled={busy} onClick={() => void send({ kind: "check", ...ids })}>
                  Check result
                </OctantButton>
              ) : null}
              {link.remembered ? (
                <OctantButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void send({ kind: "revoke", ...ids })}
                >
                  Stop allowing edits
                </OctantButton>
              ) : null}
              <OctantButton variant="ghost" disabled={busy} onClick={() => setAction(link)}>
                Unlink
              </OctantButton>
            </div>
            {link.proposal ? (
              <Review
                key={link.proposal.proposalId}
                link={link}
                busy={busy}
                send={(command) => void send(command)}
              />
            ) : null}
          </section>
        );
      })}
      <OctantButton disabled={busy} variant="ghost" onClick={() => refreshed()}>
        Refresh
      </OctantButton>
      <OctantDialogPresence>
        {action ? (
          <OctantConfirmDialog
            title={action === "clear" ? "Clear history for this thread?" : "Unlink this file?"}
            destructive
            confirmLabel={action === "clear" ? "Clear history" : "Unlink"}
            onCancel={() => setAction(undefined)}
            onConfirm={() =>
              void send(
                action === "clear"
                  ? { kind: "clear-history", threadId }
                  : { kind: "unlink", threadId, linkId: action.linkId },
              )
            }
          >
            {action === "clear"
              ? "This removes protected previous versions from this computer. The original files stay in place."
              : `This thread will lose access to ${action.name} and its history. Sent copies stay unchanged.`}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {history ? (
          <VersionHistory
            link={history}
            onClose={() => setHistory(undefined)}
            onChange={refreshed}
            onTurn={
              turn
                ? (turnId) => {
                    props.onClose();
                    turn(turnId);
                  }
                : undefined
            }
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {proposalCopy ? (
          <StoragePicker copy={proposalCopy} onClose={() => setProposalCopy(undefined)} />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {opened ? (
          <StorageDialog title="Open original" onClose={() => setOpened(undefined)}>
            <FileName
              link={{ ...opened.link, revision: opened.preview.revision ?? opened.link.revision }}
            />
            <pre>{opened.preview.text ?? "No text preview is available."}</pre>
            {opened.link.status === "unconfirmed" && !opened.preview.recoveryId ? (
              <p>
                Octant still cannot verify the earlier save. Close this preview and choose Check
                result before saving again.
              </p>
            ) : null}
            {(opened.link.needsReview ||
              opened.preview.recoveryId ||
              opened.link.status === "conflict" ||
              opened.preview.revision !== opened.link.revision) &&
            (opened.link.status !== "unconfirmed" || opened.preview.recoveryId) &&
            opened.preview.canEdit &&
            opened.preview.text !== undefined &&
            opened.preview.revision ? (
              <>
                {opened.preview.recoveryId ? (
                  <p>
                    The file has changed since the save attempt. Using this version leaves the
                    earlier save unverified. Octant will not retry it.
                  </p>
                ) : null}
                <p>
                  Use this current version for future changes and share its contents with this
                  thread’s model. Review any edits again.
                </p>
                {opened.link.proposal && opened.link.status !== "unconfirmed" ? (
                  <p>
                    This dismisses the pending change. To keep it, close the preview and save the
                    proposed change as a copy first.
                  </p>
                ) : null}
                <OctantButton
                  disabled={busy}
                  onClick={() => {
                    if (opened.preview.revision)
                      void send({
                        kind: "refresh",
                        threadId,
                        linkId: opened.link.linkId,
                        expectedRevision: opened.preview.revision,
                        ...(opened.preview.recoveryId
                          ? { recoveryId: opened.preview.recoveryId }
                          : {}),
                      });
                  }}
                >
                  Use current version
                </OctantButton>
              </>
            ) : null}
            <OctantButton variant="secondary" onClick={() => setCopy(true)}>
              Save a copy
            </OctantButton>
            <OctantDialogPresence>
              {copy ? <StoragePicker copy={opened.preview} onClose={() => setCopy(false)} /> : null}
            </OctantDialogPresence>
          </StorageDialog>
        ) : null}
      </OctantDialogPresence>
    </StorageDialog>
  );
}
