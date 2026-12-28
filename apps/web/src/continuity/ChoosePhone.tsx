import type {
  DesktopContinuation,
  WorkspaceContinuity,
  WorkspaceCommand,
} from "@octant/contracts/continue-on-desktop";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { createDesktopContinuationClient } from "@octant/client-runtime/continue-on-desktop";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import type { PhoneLocation } from "./PhoneContinuation";
import "../styles/conversation-inputs.css";

export default function ChoosePhone({
  location,
  port,
  onClose,
  onResume,
  view,
}: {
  readonly location: PhoneLocation;
  readonly port: Required<AccessActivityPort>;
  readonly onResume?: ((location: DesktopContinuation) => void) | undefined;
  readonly view: WorkspaceCommand["view"];
  readonly onClose: () => void;
}) {
  const client = useMemo(() => createDesktopContinuationClient(port), [port]);
  const title = useId();
  const active = useRef<typeof client | undefined>(client);
  useEffect(() => {
    active.current = client;
    return () => {
      active.current = undefined;
    };
  }, [client]);
  // A design travels alone; the thread's draft stays with the thread.
  const [draft] = useState(() =>
    location.canvas === undefined
      ? composerThreadDrafts.read(location.mode, location.threadId)?.text
      : undefined,
  );
  const [includeDraft, setIncludeDraft] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceContinuity>();
  const update = useMemo(
    () => (action: WorkspaceCommand["action"]) =>
      client.workspace({
        kind: "workspace",
        action,
        mode: location.mode,
        threadId: location.threadId,
        view,
      }),
    [client, location, view],
  );
  useEffect(() => {
    if (!onResume) return;
    let active = true;
    void update("read").then((value) => {
      if (active) setWorkspace(value);
    });
    return () => {
      active = false;
    };
  }, [update, !!onResume]);
  const recent = workspace?.recent;
  const [phones, setPhones] = useState<Awaited<ReturnType<typeof client.phones>>>();
  const [updating, setUpdating] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    let active = true;
    void client.phones().then((list) => {
      if (!active) return;
      if (list === undefined)
        setNotice("Couldn’t read paired phones. Check this computer’s connection.");
      else if (!list.length)
        setNotice(
          "No phones found. Open Octant on a phone paired with this computer, check that it has Full access and try again.",
        );
      else setPhones(list);
    });
    return () => {
      active = false;
    };
  }, [client]);
  async function offer(deviceId: string, name: string) {
    setSending(true);
    if (
      includeDraft &&
      composerThreadDrafts.read(location.mode, location.threadId)?.text !== draft
    ) {
      setNotice("Your draft changed. Close this dialog and try again.");
      return;
    }
    const sent = await client.offer(deviceId, location, includeDraft ? draft : undefined);
    setNotice(
      sent
        ? "Open Octant on " +
            name +
            " within a minute and choose " +
            (includeDraft ? "Open with draft." : "Open.")
        : "Couldn’t offer this location. Check that the phone still has Full access and the location is current.",
    );
  }
  return (
    <OctantDialog
      open
      label="Continue on phone"
      labelledBy={title}
      onClose={onClose}
      className="continuation-dialog"
    >
      <OctantDialogHeader title="Continue on phone" titleId={title} />
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        <>
          <p>
            Choose a phone to open{" "}
            {location.canvas
              ? "this design"
              : location.diff
                ? "the diff for " +
                  location.diff.path +
                  (location.diff.line
                    ? " · " + location.diff.line.side + " line " + location.diff.line.number
                    : "")
                : location.turnId
                  ? "this message"
                  : "this thread"}
            .
            {location.canvas
              ? " The phone shows it from this computer, as it shows this thread's other artifacts."
              : includeDraft
                ? " Only text is copied. Nothing is sent to the conversation."
                : " Your draft stays here."}
          </p>
          {draft?.trim() && (
            <label>
              <OctantCheckbox
                disabled={sending}
                checked={includeDraft}
                onChange={(event) => setIncludeDraft(event.target.checked)}
              />{" "}
              Include draft text
            </label>
          )}
          {phones ? (
            <div className="continuation-dialog__input-choice">
              {phones.map(({ deviceId, name }) => (
                <OctantButton
                  key={deviceId}
                  disabled={sending}
                  variant="secondary"
                  onClick={() => void offer(deviceId, name)}
                >
                  {name}
                  {phones.some((other) => other.deviceId !== deviceId && other.name === name)
                    ? " · " + deviceId.slice(0, 8)
                    : ""}
                </OctantButton>
              ))}
            </div>
          ) : (
            <p role="status">Looking for phones…</p>
          )}
        </>
      )}
      {/* A design is a place on a Canvas, not a Project and view to remember. */}
      {workspace && onResume && !sending && location.canvas === undefined && (
        <>
          <label>
            <OctantCheckbox
              disabled={updating}
              checked={workspace.enabled}
              onChange={(event) => {
                setUpdating(true);
                void update(event.target.checked ? "enable" : "disable").then((value) => {
                  setUpdating(false);
                  if (value) setWorkspace(value);
                  else setNotice("Couldn’t update workspace history.");
                });
              }}
            />{" "}
            Remember Project and view until Octant restarts
          </label>
          {workspace.enabled && (
            <p>
              Turn this on in Thread details on your phone too.{" "}
              {workspace.lastDevice && "Last opened on " + workspace.lastDevice + "."}
            </p>
          )}
          {recent && (
            <OctantButton
              variant="secondary"
              disabled={updating}
              onClick={async () => {
                setUpdating(true);
                const result = await client.resume(recent.requestId);
                if (active.current !== client) return;
                setUpdating(false);
                if (!result) {
                  setNotice("This view is no longer available.");
                  return;
                }
                onClose();
                onResume(result);
              }}
            >
              Resume {recent.view} from {recent.device} · {recent.title}
            </OctantButton>
          )}
        </>
      )}
      <OctantDialogFooter>
        <OctantButton variant="outline" onClick={onClose}>
          Close
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
