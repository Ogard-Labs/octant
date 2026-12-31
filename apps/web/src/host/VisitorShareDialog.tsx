import { VISITOR_LINK_DEFAULT_LIFETIME_MS, VISITOR_LINK_MAX_LIFETIME_MS } from "@octant/contracts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { copyToClipboard, field, useHubEntranceAction, type HubRequest } from "./hubEntranceAction";
import { readVisitors, VISITOR_REFUSALS, VisitorLinkList, type VisitorsView } from "./VisitorLinks";

/**
 * Share with visitor, from the folder row of a thread's Environment on the
 * computer that owns the thread: make a read-only link with an expiry, see the
 * link once, and stop sharing it. This computer signs and checks every link; this
 * dialog only asks it over the loopback administration route. Loaded as its
 * own chunk (hub-and-spokes.md, Visitor links).
 */

const HOUR_MS = 60 * 60 * 1000;
/** How often the open dialog reads again while shown. */
const REREAD_MS = 15_000;
const EXPIRY_CHOICES: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly ms: number;
}> = [
  { id: "hour", label: "1 hour", ms: HOUR_MS },
  { id: "day", label: "1 day", ms: VISITOR_LINK_DEFAULT_LIFETIME_MS },
  { id: "week", label: "7 days", ms: VISITOR_LINK_MAX_LIFETIME_MS },
];

/** The last good read stays beside a later failure so the open dialog does not flicker. */
interface Loaded {
  readonly view?: VisitorsView;
  readonly error?: string | undefined;
}

export default function VisitorShareDialog(props: {
  readonly request: HubRequest;
  readonly mode: string;
  readonly threadId: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly now?: () => number;
}) {
  const action = useHubEntranceAction(props.request);
  const [loaded, setLoaded] = useState<Loaded>({});
  const [expiry, setExpiry] = useState("day");
  const [shared, setShared] = useState<{
    readonly linkId: string;
    readonly url: string;
    readonly published: boolean;
  }>();
  const sharedPanel = useRef<HTMLDivElement>(null);
  // The link is shown once; focus goes to it so it is not missed.
  useEffect(() => {
    if (shared !== undefined) sharedPanel.current?.focus();
  }, [shared]);
  const titleId = useId();
  const expiryId = useId();
  const keepId = useId();
  const makeButton = useRef<HTMLButtonElement>(null);
  /** The read in progress and any waiting behind it; reads never overlap. */
  const reads = useRef(Promise.resolve());
  const { request, mode, threadId } = props;

  const read = useCallback(async () => {
    const failed = (error: string) => setLoaded((previous) => ({ ...previous, error }));
    try {
      const reply = await request("visitor-list");
      const view = reply.status === 200 ? readVisitors(field(reply.body, "visitors")) : undefined;
      if (view === undefined) {
        failed("This computer is not set up for visitor links. Check Public entrance in Settings.");
        return;
      }
      // Only this thread's links.
      const links = view.links.filter((link) => link.mode === mode && link.threadId === threadId);
      setLoaded({ view: { ...view, links } });
    } catch {
      failed("Octant could not read this computer's visitor links.");
    }
  }, [request, mode, threadId]);

  // A read asked for after an action waits its turn, so an earlier read can
  // never answer last and bring back what the action just removed.
  const refresh = useCallback(() => {
    reads.current = reads.current.then(read);
    return reads.current;
  }, [read]);

  // A visitor can post a request at any time, so the dialog reads again while
  // it is open and the window is shown, each wait starting once a read ends.
  useEffect(() => {
    let closed = false;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => document.visibilityState === "hidden";
    const reread = async () => {
      clearTimeout(timer);
      if (closed || reading) return;
      reading = true;
      await refresh();
      reading = false;
      if (!closed && !hidden()) timer = setTimeout(() => void reread(), REREAD_MS);
    };
    const onVisibility = () => {
      if (hidden()) clearTimeout(timer);
      else void reread();
    };
    document.addEventListener("visibilitychange", onVisibility);
    // Opened in a hidden window, the first read waits until it is shown.
    if (!hidden()) void reread();
    return () => {
      closed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  const share = async () => {
    const lifetimeMs = EXPIRY_CHOICES.find((choice) => choice.id === expiry)?.ms;
    const body = await action.run(
      "visitor-share",
      {
        mode,
        threadId,
        scope: "read",
        ...(lifetimeMs === undefined ? {} : { lifetimeMs }),
      },
      "shared",
      "Octant could not share this thread.",
      VISITOR_REFUSALS,
    );
    const url = field(body, "url");
    const linkId = field(body, "linkId");
    if (typeof url === "string" && typeof linkId === "string") {
      setShared({ linkId, url, published: field(body, "published") === true });
    }
    await refresh();
  };

  // The host answers a whole link when it knows this computer's public address.
  const whole = shared?.url.startsWith("https://") === true;

  return (
    <OctantDialog
      className="project-dialog hub-entrance-dialog"
      label="Share with visitor"
      labelledBy={titleId}
      onClose={props.onClose}
      open
      popupId="visitor-share-dialog"
    >
      <OctantDialogHeader title="Share with visitor" titleId={titleId} />
      <p>
        {/* A title that is a sentence loses its own stop inside the quotes:
            with it the line read “…switching modes.”. with two. */}
        {`Give someone outside your computers a read-only link to “${props.title.replace(/[.!?…]+$/u, "")}”. They see its messages and state, never tool output, files or approvals.`}
      </p>
      <OctantField>
        <OctantFieldLabel htmlFor={expiryId}>Link ends after</OctantFieldLabel>
        <OctantSelectField
          id={expiryId}
          onValueChange={setExpiry}
          options={EXPIRY_CHOICES.map((choice) => ({ id: choice.id, label: choice.label }))}
          value={expiry}
        />
      </OctantField>
      {shared === undefined ? null : (
        <div
          aria-label="New visitor link"
          className="settings-panel__stack"
          ref={sharedPanel}
          role="group"
          tabIndex={-1}
        >
          <p className="setrow-hint">
            {whole
              ? "Send this link to your visitor now. The part after # is its secret; Octant does not show it again."
              : "This is the link's path, not a whole link. Put your public address in front of it and send the whole link now. The part after # is its secret; Octant does not show it again."}
          </p>
          <code className="hub-entrance__secret">{shared.url}</code>
          <div className="host-settings__controls">
            <OctantButton
              onClick={() =>
                void copyToClipboard(shared.url).then((copied) =>
                  action.say(
                    copied
                      ? { kind: "success", text: whole ? "Link copied." : "Path copied." }
                      : {
                          kind: "error",
                          text: `The ${whole ? "link" : "path"} could not be copied. Select it instead.`,
                        },
                  ),
                )
              }
              size="sm"
            >
              {whole ? "Copy link" : "Copy path"}
            </OctantButton>
            <OctantButton
              onClick={() => {
                // The button is enabled again before focus goes back to it.
                flushSync(() => setShared(undefined));
                makeButton.current?.focus();
              }}
              size="sm"
              variant="secondary"
            >
              Done
            </OctantButton>
          </div>
          {shared.published ? null : (
            <p className="setrow-hint">
              The public entrance does not have the link yet; this computer tries again shortly.
            </p>
          )}
        </div>
      )}
      {action.notice === undefined ? null : (
        <SettingsState kind={action.notice.kind}>{action.notice.text}</SettingsState>
      )}
      {loaded.view === undefined && loaded.error === undefined ? (
        <SettingsState kind="loading">Reading this thread's links…</SettingsState>
      ) : null}
      {loaded.error === undefined ? null : (
        <SettingsState kind="error">{loaded.error}</SettingsState>
      )}
      {loaded.view === undefined ? null : (
        <VisitorLinkList
          action={action}
          onChanged={refresh}
          // The kept rows may have ended or changed since the last good read.
          stale={loaded.error !== undefined}
          onStopped={(linkId) =>
            setShared((current) => (current?.linkId === linkId ? undefined : current))
          }
          view={loaded.view}
        />
      )}
      {/* The footer ends the dialog: the link list and any notice stand above
          it, not under its way out and Make link. Beside a main action still
          to take the way out is Cancel; once the link is made the dialog only
          shows it, and the way out is Close. */}
      <OctantDialogFooter
        reason={
          shared === undefined
            ? undefined
            : "Once you have sent it, press Done. Until then you cannot make another link."
        }
        reasonId={keepId}
      >
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          {shared === undefined ? "Cancel" : "Close"}
        </OctantButton>
        <OctantButton
          aria-describedby={shared === undefined ? undefined : keepId}
          disabled={
            action.busy ||
            shared !== undefined ||
            loaded.view === undefined ||
            loaded.error !== undefined
          }
          onClick={() => void share()}
          ref={makeButton}
          type="button"
        >
          Make link
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
