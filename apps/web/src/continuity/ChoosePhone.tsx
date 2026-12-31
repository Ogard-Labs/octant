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
import { History, Smartphone } from "../ui/icons";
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
  const [draft, setDraft] = useState(() =>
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
  const [stage, setStage] = useState<"ready" | "sending" | "offered" | "expired">("ready");
  const sending = stage !== "ready";
  const [notice, setNotice] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (stage !== "offered") return;
    // The computer enforces the minute. This timer only offers a fresh choice.
    const timeout = window.setTimeout(() => {
      setStage("expired");
      setNotice("The one-minute window has ended. If you missed the offer, choose a phone again.");
    }, 60_000);
    return () => window.clearTimeout(timeout);
  }, [stage]);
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
  }, [client, attempt]);
  function chooseAgain() {
    setStage("ready");
    setPhones(undefined);
    setNotice(undefined);
    setIncludeDraft(false);
    setDraft(
      location.canvas === undefined
        ? composerThreadDrafts.read(location.mode, location.threadId)?.text
        : undefined,
    );
    setAttempt((current) => current + 1);
  }
  async function offer(deviceId: string, name: string) {
    if (sending) return;
    setStage("sending");
    if (
      includeDraft &&
      composerThreadDrafts.read(location.mode, location.threadId)?.text !== draft
    ) {
      setStage("ready");
      setNotice("Your draft changed. Choose a phone again to use the latest text.");
      return;
    }
    const sent = await client.offer(deviceId, location, includeDraft ? draft : undefined);
    if (active.current !== client) return;
    setStage(sent ? "offered" : "ready");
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
          <p>Keep Octant open on the unlocked phone. You have one minute to accept there.</p>
          {draft?.trim() && (
            <label className="continuation-dialog__tick">
              <OctantCheckbox
                disabled={sending}
                checked={includeDraft}
                onChange={(event) => setIncludeDraft(event.target.checked)}
              />
              Include draft text
            </label>
          )}
          {phones ? (
            <div className="octant-options">
              {phones.map(({ deviceId, name }) => (
                <OctantButton
                  className="octant-option"
                  data-acts=""
                  key={deviceId}
                  disabled={sending}
                  size={null}
                  variant="bare"
                  onClick={() => void offer(deviceId, name)}
                >
                  <Smartphone aria-hidden="true" size={16} />
                  <span className="octant-option__text">
                    {name}
                    {phones.some((other) => other.deviceId !== deviceId && other.name === name)
                      ? " · " + deviceId.slice(0, 8)
                      : ""}
                  </span>
                </OctantButton>
              ))}
            </div>
          ) : (
            <p role="status">Looking for phones…</p>
          )}
        </>
      )}
      {/* A design is a place on a Canvas, not a Project and view to remember. */}
      {workspace && onResume && !sending && !notice && location.canvas === undefined && (
        <section className="continuation-dialog__later">
          <label className="continuation-dialog__tick">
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
            />
            Remember Project and view until Octant restarts
          </label>
          {workspace.enabled && (
            <p>
              Turn this on in Thread details on your phone too.{" "}
              {workspace.lastDevice && "Last opened on " + workspace.lastDevice + "."}
            </p>
          )}
          {recent && (
            <div className="octant-options">
              <OctantButton
                className="octant-option"
                data-acts=""
                size={null}
                variant="bare"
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
                <History aria-hidden="true" size={16} />
                <span className="octant-option__text">
                  Resume {recent.view} from {recent.device} · {recent.title}
                </span>
              </OctantButton>
            </div>
          )}
        </section>
      )}
      <OctantDialogFooter>
        {notice && (stage === "expired" || stage === "ready") ? (
          <OctantButton variant="secondary" onClick={chooseAgain}>
            {stage === "expired" ? "Offer again" : "Try again"}
          </OctantButton>
        ) : null}
        <OctantButton variant="secondary" onClick={onClose}>
          Close
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
