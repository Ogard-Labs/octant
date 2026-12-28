import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/device.css";
import "../styles/desktop.css";
import type {
  DesktopFrameAnswer,
  DesktopPaneClient,
} from "@octant/client-runtime/desktop-pane-client";
import { InfoTip, PaneBar } from "../shell/PaneBar";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";
import type {
  DesktopInputEvent,
  DesktopLease,
  DesktopLeaseId,
  DesktopLeaseMode,
  DesktopMachine,
  DesktopPaneAnswer,
  DesktopPaneRequest,
  DesktopPaneStart,
  DesktopPlacementId,
  DesktopViewId,
  LeasableDesktopProvider,
} from "@octant/contracts";
import { decodeDesktopPaneRequest } from "@octant/contracts";
import { Clock, Keyboard, Monitor, Play, Power, RotateCw, Settings } from "../ui/icons";
import { useDockBarControls, type DockBarItem } from "../shell/dockBarControls";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { samePollingData } from "../polling/samePollingData";
import { useSettingsDisplay } from "../privacy/displayMask";
import { DeviceCard } from "../device/DeviceCard";
import { DeviceLine } from "../device/DeviceLine";
import { DeviceSpinner } from "../device/DeviceStage";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { notifyDesktopLeasesChanged } from "../composer/ComposerDesktopDestination";
import { HostDisplayPane } from "./HostDisplayPane";
import { DesktopPreview } from "./DesktopPreview";
import {
  desktopDollars,
  desktopHours,
  desktopKeyIntent,
  desktopPaneState,
  desktopWhere,
  endedMessage,
  extensionMinutes,
  providerName,
  runningDesktops,
  screenPoint,
  selectedDesktop,
  startRefusalMessage,
  type DesktopOverview,
  type DesktopPaneState,
} from "./desktopPaneModel";

/** How often the pane asks for a frame while it is on screen, and while the window is hidden. */
const FRAME_INTERVAL_MS = 250;
const HIDDEN_FRAME_INTERVAL_MS = 10_000;
/** How often the pane re-reads the thread's leases, so an expiry or a release shows. */
const OVERVIEW_INTERVAL_MS = 3_000;
/** Frames in a row the host may answer without a picture before the view counts as lost. */
const MISSED_FRAMES_BEFORE_LOST = 4;
/** Typed characters wait this long for the next one, so a word crosses as one input. */
const TEXT_FLUSH_MS = 80;
/** Wheel movement is gathered this long into one scroll. */
const SCROLL_FLUSH_MS = 100;

interface OpenView {
  readonly leaseId: DesktopLeaseId;
  readonly viewId: DesktopViewId;
}

/** The provider, placement, and machine a person is asked to confirm before a desktop starts. */
interface StartToConfirm {
  readonly provider: LeasableDesktopProvider;
  readonly placementId?: DesktopPlacementId;
  readonly machine?: DesktopMachine;
  /** For a billed desktop: its estimate and this month's spend against the cap. */
  readonly spend?: Extract<DesktopPaneStart, { readonly status: "available" }>["spend"];
}

/** What this tab holds of one lease's screen in this window session. */
type Shown =
  | { readonly leaseId: DesktopLeaseId; readonly presence: "opening" | "lost" | "readable" }
  | { readonly leaseId: DesktopLeaseId; readonly presence: "open"; readonly view: OpenView };

/**
 * A checkout thread's disposable desktops in the dock. The host decides every
 * state; this pane shows it and carries the person's input. A tab shows a
 * screen only after the person starts a desktop here or presses Show desktop:
 * a tab restored from a saved layout or a reload never reconnects on its own,
 * and the host holds no view across a restart to reconnect to.
 */
export function DesktopPane(props: {
  readonly client: DesktopPaneClient;
  readonly threadId: string;
  readonly mode?: DesktopLeaseMode;
  readonly now?: () => number;
  /** Opens the thread's Project page, where its Disposable desktop is set up. */
  readonly onOpenProjectSettings?: () => void;
}) {
  const { client, threadId, mode } = props;
  const modeField = mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {};
  const now = props.now ?? Date.now;
  const [overview, setOverview] = useState<DesktopOverview>();
  const [failure, setFailure] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const [acquiring, setAcquiring] = useState(false);
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [confirmStart, setConfirmStart] = useState<StartToConfirm>();
  const [shown, setShown] = useState<Shown>();
  const mounted = useRef(true);
  const refreshSeq = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const ask = useCallback(
    (request: DesktopPaneRequest) =>
      client.request(
        decodeDesktopPaneRequest(
          mode === THREAD_ROUTE.folder && "threadId" in request
            ? { ...request, mode: THREAD_ROUTE.folder }
            : request,
        ),
      ),
    [client, mode],
  );

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const answer = await ask({ kind: "overview", threadId });
      if (!mounted.current || seq !== refreshSeq.current) return;
      if (answer.status === "overview") {
        setOverview((current) => (samePollingData(current, answer) ? current : answer));
        setFailure(undefined);
      } else if (answer.status === "refused") {
        setOverview(undefined);
        setFailure(startRefusalMessage(answer.reason));
      }
    } catch {
      if (mounted.current && seq === refreshSeq.current) {
        setFailure("This computer could not be reached.");
      }
    }
  }, [ask, threadId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, OVERVIEW_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const selected = overview === undefined ? undefined : selectedDesktop(overview, chosen);
  const state = desktopPaneState({
    overview,
    ...(failure === undefined ? {} : { failure }),
    ...(chosen === undefined ? {} : { chosen }),
    acquiring,
    view:
      shown !== undefined &&
      selected !== undefined &&
      String(shown.leaseId) === String(selected.leaseId)
        ? shown.presence
        : "none",
  });
  const view = shown?.presence === "open" ? shown.view : undefined;

  const closeView = useCallback(
    (closing: OpenView | undefined) => {
      if (closing === undefined) return;
      void ask({ kind: "close-view", threadId, ...closing }).catch(() => undefined);
    },
    [ask, threadId],
  );

  // A view belongs to this mount. Unmounting closes it, so a tab that went
  // away holds idle release off no longer than the host's own lapse.
  const viewRef = useRef<OpenView>(undefined);
  viewRef.current = view;
  useEffect(() => () => closeView(viewRef.current), [closeView]);

  const hide = useCallback(() => {
    closeView(viewRef.current);
    viewRef.current = undefined;
    setShown(undefined);
  }, [closeView]);

  const show = useCallback(
    async (leaseId: DesktopLeaseId) => {
      hide();
      setShown({ leaseId, presence: "opening" });
      setChosen(String(leaseId));
      const answer = await ask({ kind: "open-view", threadId, leaseId }).catch(() => undefined);
      if (!mounted.current) {
        if (answer?.status === "viewing") closeView({ leaseId, viewId: answer.viewId });
        return;
      }
      if (answer?.status === "viewing") {
        setShown({ leaseId, presence: "open", view: { leaseId, viewId: answer.viewId } });
        setNotice(undefined);
        return;
      }
      // The stage says why in full; a notice would only repeat it.
      if (answer?.status === "refused" && answer.reason === "session-readable") {
        setShown({ leaseId, presence: "readable" });
        setNotice(undefined);
        return;
      }
      setShown({ leaseId, presence: "lost" });
      setNotice(
        answer?.status === "refused"
          ? startRefusalMessage(answer.reason)
          : "This computer could not be reached.",
      );
      void refresh();
    },
    [ask, closeView, hide, refresh, threadId],
  );

  const act = useCallback(
    async (label: string, request: DesktopPaneRequest): Promise<DesktopPaneAnswer | undefined> => {
      setPending(label);
      try {
        const answer = await ask(request);
        if (answer.status === "refused") setNotice(startRefusalMessage(answer.reason));
        return answer;
      } catch {
        setNotice("This computer could not be reached.");
        return undefined;
      } finally {
        if (mounted.current) setPending(undefined);
        void refresh();
        if (
          request.kind === "acquire" ||
          request.kind === "release" ||
          request.kind === "retry-release"
        ) {
          notifyDesktopLeasesChanged(threadId);
        }
      }
    },
    [ask, refresh],
  );

  const start = useCallback(
    async (confirmed?: StartToConfirm) => {
      setConfirmStart(undefined);
      setNotice(undefined);
      setAcquiring(true);
      try {
        const answer = await act("start", {
          kind: "acquire",
          threadId,
          ...(confirmed === undefined ? {} : { confirmedProvider: confirmed.provider.providerId }),
          ...(confirmed?.placementId === undefined
            ? {}
            : { confirmedPlacement: confirmed.placementId }),
          ...(confirmed?.machine === undefined
            ? {}
            : { confirmedMachine: confirmed.machine.machineId }),
          // The estimate the person saw; the host declines if it changed since.
          ...(confirmed?.spend === undefined
            ? {}
            : { confirmedEstimateUsdCents: confirmed.spend.estimateUsdCents }),
        });
        if (answer?.status === "acquired") await show(answer.lease.leaseId);
        else if (answer?.status === "not-acquired") {
          setChosen(String(answer.lease.leaseId));
          setNotice("The desktop could not be started.");
        }
      } finally {
        if (mounted.current) setAcquiring(false);
      }
    },
    [act, show, threadId],
  );

  const release = useCallback(
    async (lease: DesktopLease) => {
      setConfirmRelease(false);
      hide();
      await act("release", { kind: "release", threadId, leaseId: lease.leaseId });
    },
    [act, hide, threadId],
  );

  const lost = useCallback(
    (reason?: string) => {
      setShown((current) =>
        current === undefined ? undefined : { leaseId: current.leaseId, presence: "lost" },
      );
      if (reason !== undefined) setNotice(reason);
      void refresh();
    },
    [refresh],
  );

  // The host stopped the open view because the connection could be read.
  const readable = useCallback(() => {
    setShown((current) =>
      current === undefined ? undefined : { leaseId: current.leaseId, presence: "readable" },
    );
    void refresh();
  }, [refresh]);

  const leases = overview === undefined ? [] : runningDesktops(overview);
  const providers = overview?.providers ?? [];
  const where = selected === undefined ? undefined : desktopWhere(providers, selected);
  const title =
    selected === undefined
      ? "Desktop"
      : `${providerName(providers, String(selected.providerId))}${where === undefined ? "" : ` · ${where}`}`;

  return (
    <section aria-label="Desktop" className="device-pane desktop-pane">
      <DesktopToolbar
        describe={(lease) => {
          const place = desktopWhere(providers, lease);
          return `${providerName(providers, String(lease.providerId))}${place === undefined ? "" : ` · ${place}`}`;
        }}
        leases={leases}
        now={now}
        onExtend={(lease) => {
          const byMinutes = extensionMinutes(lease);
          if (byMinutes > 0) {
            void act("extend", { kind: "extend", threadId, leaseId: lease.leaseId, byMinutes });
          }
        }}
        onRelease={() => setConfirmRelease(true)}
        onSelect={(lease) => {
          if (String(lease.leaseId) === String(selected?.leaseId)) return;
          if (lease.state === "ready") void show(lease.leaseId);
          else {
            hide();
            setChosen(String(lease.leaseId));
          }
        }}
        pending={pending}
        selected={selected}
        state={state}
        title={title}
      />
      <div className="desktop-pane__notices">
        {overview?.hostDisplay && (
          <HostDisplayPane
            key={`${mode ?? THREAD_ROUTE.checkout}:${threadId}`}
            client={client}
            {...modeField}
            threadId={threadId}
          />
        )}
        {notice === undefined ? null : (
          <DeviceLine
            content={{
              kind: "error",
              problem: { message: notice },
              onDismiss: () => setNotice(undefined),
            }}
          />
        )}
        {mode !== THREAD_ROUTE.folder && selected?.state === "ready" ? (
          <DesktopPreview
            key={`${threadId}:${selected.leaseId}`}
            client={client}
            threadId={threadId}
            leaseId={String(selected.leaseId)}
          />
        ) : null}
      </div>
      <div className="device-stage desktop-pane__stage">
        <DesktopStage
          client={client}
          {...modeField}
          onLost={lost}
          {...(props.onOpenProjectSettings === undefined
            ? {}
            : { onOpenProjectSettings: props.onOpenProjectSettings })}
          onReadable={readable}
          onRetry={(lease) =>
            void act("retry", { kind: "retry-release", threadId, leaseId: lease.leaseId })
          }
          onShow={(lease) => void show(lease.leaseId)}
          onStart={() => {
            // A billed desktop spends the person's money, and one off this
            // computer runs elsewhere and can outlive it, so they confirm
            // every one here, for the provider, placement, and machine they
            // see, until they turn "Confirm each billed desktop" off. The
            // host says which starts ask, and declines one that skipped it.
            const offered = overview?.start.status === "available" ? overview.start : undefined;
            if (offered?.asks !== undefined) {
              setConfirmStart({
                provider: offered.provider,
                ...(offered.placementId === undefined ? {} : { placementId: offered.placementId }),
                ...(offered.machine === undefined ? {} : { machine: offered.machine }),
                ...(offered.spend === undefined ? {} : { spend: offered.spend }),
              });
            } else void start();
          }}
          pending={pending}
          providers={providers}
          state={state}
          threadId={threadId}
          view={view}
        />
      </div>
      <OctantDialogPresence>
        {confirmRelease && selected !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Release desktop"
            destructive
            onCancel={() => setConfirmRelease(false)}
            onConfirm={() => void release(selected)}
            title="Release this desktop?"
          >
            The desktop and everything in it are destroyed. Octant confirms it is gone before it
            says so.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmStart === undefined ? null : (
          <StartConfirmation
            confirm={confirmStart}
            onCancel={() => setConfirmStart(undefined)}
            onConfirm={() => void start(confirmStart)}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}

/**
 * What a person agrees to before a desktop that bills, or runs off this
 * computer, starts: whose account bills, or which computer it runs on and
 * what is left running there if this computer stops.
 */
function StartConfirmation(props: {
  readonly confirm: StartToConfirm;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  // Read the scope here so even a dialog retained for its exit follows a display change.
  const display = useSettingsDisplay();
  const { provider, placementId, machine, spend } = props.confirm;
  const placement = provider.placements?.find(
    (entry) => String(entry.placementId) === String(placementId ?? ""),
  );
  const where = placement === undefined ? undefined : placement.displayName;
  if (!provider.billed && machine !== undefined) {
    return (
      <OctantConfirmDialog
        confirmLabel="Start desktop"
        onCancel={props.onCancel}
        onConfirm={props.onConfirm}
        title={`Start a desktop on ${machine.displayName}?`}
      >
        {provider.displayName} runs it on {machine.displayName}
        {where === undefined ? "" : ` (${where})`}, not on this computer, and it does not bill you.
        It ends when you release it or when it expires. If this computer stops, Octant cannot end
        it, and it may keep running there until you delete it in {provider.displayName}.
      </OctantConfirmDialog>
    );
  }
  if (provider.billed) {
    const account =
      where === undefined ? provider.displayName : `${provider.displayName} · ${where}`;
    return (
      <OctantConfirmDialog
        confirmDisabled={display.enabled}
        confirmLabel="Start desktop"
        onCancel={props.onCancel}
        onConfirm={() => {
          if (!display.enabled) props.onConfirm();
        }}
        title={`Start a desktop on ${account}?`}
      >
        It runs on your own {account} account, which bills you while it runs. It ends when you
        release it or when it expires, and Octant confirms it is gone.
        {placement?.billedIfHostStopsMinutes === undefined
          ? ""
          : ` If this computer stops, Octant cannot end it, and your account can keep billing for up to ${desktopHours(placement.billedIfHostStopsMinutes)} by its own default, longer if you changed that limit.`}
        {display.enabled
          ? " Costs are hidden. Review the estimate with masking off before starting this desktop."
          : spend === undefined
            ? ""
            : ` By your cost per hour it could cost up to ${desktopDollars(spend.estimateUsdCents)}${
                spend.summary.monthlyCapUsdCents === undefined
                  ? ""
                  : `; ${desktopDollars(spend.summary.spentUsdCents)} of this month's ${desktopDollars(spend.summary.monthlyCapUsdCents)} cap is already counted`
              }.`}
      </OctantConfirmDialog>
    );
  }
  return (
    <OctantConfirmDialog
      confirmLabel="Start desktop"
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
      title="Start a desktop off this computer?"
    >
      {provider.displayName} runs it off this computer
      {where === undefined ? "" : ` (${where})`}, and it does not bill you. It ends when you release
      it or when it expires. If this computer stops, Octant cannot end it, and it may keep running
      there until you delete it in {provider.displayName}.
    </OctantConfirmDialog>
  );
}

export function DesktopToolbar(props: {
  readonly title: string;
  /** Provider and place of a lease, said under its name in the desktops menu. */
  readonly describe: (lease: DesktopLease) => string;
  readonly state: DesktopPaneState;
  readonly leases: ReadonlyArray<DesktopLease>;
  readonly selected: DesktopLease | undefined;
  readonly pending: string | undefined;
  readonly now: () => number;
  readonly onSelect: (lease: DesktopLease) => void;
  readonly onExtend: (lease: DesktopLease) => void;
  readonly onRelease: () => void;
}) {
  const { state } = props;
  const lease = "lease" in state ? state.lease : undefined;
  const running = lease?.state === "ready";
  const extendable = running && lease !== undefined && extensionMinutes(lease) > 0;
  // The provider and place of a desktop off this computer, which can bill, stay
  // in words beside its state; they do not fold away.
  // With no desktop chosen the title is the tool's own name, which the tab
  // above already says: the strip then holds the state alone ("Not started").
  const items: DockBarItem[] =
    props.selected === undefined
      ? [
          {
            kind: "text",
            id: "state",
            text: stateWords(state, props.now()),
            dot: dotFor(state),
            cue: true,
            live: true,
          },
        ]
      : [
          {
            kind: "text",
            id: "where",
            text: props.title,
            dot: dotFor(state),
            cue: true,
          },
          // The separator keeps the desktop's name and its state apart; the state
          // folds before the name, so it never stands alone behind the dot.
          { kind: "text", id: "state", text: `· ${stateWords(state, props.now())}`, live: true },
        ];
  if (props.leases.length > 1)
    items.push({
      kind: "choice",
      id: "desktops",
      label: "Desktops",
      options: props.leases.map((each, index) => ({
        id: String(each.leaseId),
        label: `Desktop ${index + 1}`,
        description: props.describe(each),
      })),
      value: String(props.selected?.leaseId ?? ""),
      onChange: (id) => {
        const chosen = props.leases.find((each) => String(each.leaseId) === id);
        if (chosen !== undefined) props.onSelect(chosen);
      },
    });
  if (extendable && lease !== undefined)
    items.push({
      kind: "button",
      id: "extend",
      label: `Add ${extensionMinutes(lease)} minutes`,
      icon: Clock,
      disabled: props.pending !== undefined,
      onSelect: () => props.onExtend(lease),
    });
  if (running)
    items.push({
      kind: "button",
      id: "release",
      label: "Release desktop",
      icon: Power,
      disabled: props.pending !== undefined,
      onSelect: props.onRelease,
    });
  // Nothing started: the pane's own state says so under the tab, so the strip
  // is not drawn. A full row holding a dot and "Not started" pushed nothing
  // useful above that state. Neither does "Unavailable" over the reason.
  const rests =
    state.kind === "unavailable" ||
    (state.kind === "setup" && props.selected === undefined && props.leases.length <= 1);
  const hosted = useDockBarControls(rests ? [] : items);
  if (rests || hosted !== undefined) return null;
  return (
    <PaneBar
      className="device-toolbar"
      lead={
        <>
          <span className="device-toolbar__device">
            <span aria-hidden="true" className="device-dot" data-dot={dotFor(state)} />
            <strong className="device-toolbar__name">{props.title}</strong>
          </span>
          <span aria-live="polite" className="device-toolbar__meta">
            {stateWords(state, props.now())}
          </span>
        </>
      }
      toolbarLabel="Desktop controls"
    >
      {props.leases.length > 1 ? (
        <span aria-label="Desktops" className="desktop-pane__leases" role="group">
          {props.leases.map((each, index) => (
            <OctantButton
              aria-pressed={String(each.leaseId) === String(props.selected?.leaseId)}
              key={String(each.leaseId)}
              onClick={() => props.onSelect(each)}
              size="xs"
              type="button"
              variant={
                String(each.leaseId) === String(props.selected?.leaseId) ? "secondary" : "ghost"
              }
            >
              {`Desktop ${index + 1}`}
            </OctantButton>
          ))}
        </span>
      ) : null}
      {extendable && lease !== undefined ? (
        <OctantIconButton
          disabled={props.pending !== undefined}
          label={`Add ${extensionMinutes(lease)} minutes`}
          onClick={() => props.onExtend(lease)}
          title={`Add ${extensionMinutes(lease)} minutes`}
          type="button"
        >
          <Clock aria-hidden="true" size={16} />
        </OctantIconButton>
      ) : null}
      {running ? (
        <OctantIconButton
          disabled={props.pending !== undefined}
          label="Release desktop"
          onClick={props.onRelease}
          title="Release desktop"
          type="button"
        >
          <Power aria-hidden="true" size={16} />
        </OctantIconButton>
      ) : null}
    </PaneBar>
  );
}

function dotFor(state: DesktopPaneState): "running" | "busy" | "lost" | "idle" {
  switch (state.kind) {
    case "live":
      return "running";
    case "acquiring":
    case "releasing":
    case "not-shown":
      return "busy";
    case "interrupted":
    case "session-readable":
    case "release-failed":
      return "lost";
    default:
      return "idle";
  }
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The toolbar's state in words, with elapsed time and expiry and never a cost. */
export function stateWords(state: DesktopPaneState, now: number): string {
  switch (state.kind) {
    case "loading":
      return "Checking";
    case "unavailable":
      return "Unavailable";
    case "setup":
      return "Not started";
    case "acquiring":
      return "Starting";
    case "releasing":
      return "Ending";
    case "release-failed":
      return "Still running";
    case "ended":
      return "Ended";
    case "live":
    case "interrupted":
    case "session-readable":
    case "not-shown": {
      const minutes = Math.max(0, Math.floor((now - Date.parse(state.lease.requestedAt)) / 60_000));
      const word =
        state.kind === "live"
          ? "Live"
          : state.kind === "interrupted"
            ? "Interrupted"
            : state.kind === "session-readable"
              ? "Not shown"
              : "Running";
      return `${word} · ${minutes} min · ends ${clock(Date.parse(state.lease.expiresAt))}`;
    }
  }
}

function DesktopStage(props: {
  readonly client: DesktopPaneClient;
  readonly threadId: string;
  readonly mode?: DesktopLeaseMode;
  readonly state: DesktopPaneState;
  readonly view: OpenView | undefined;
  readonly providers: DesktopOverview["providers"];
  readonly pending: string | undefined;
  readonly onStart: () => void;
  readonly onShow: (lease: DesktopLease) => void;
  readonly onRetry: (lease: DesktopLease) => void;
  readonly onLost: (reason?: string) => void;
  readonly onReadable: () => void;
  readonly onOpenProjectSettings?: () => void;
}) {
  const { state } = props;
  switch (state.kind) {
    case "loading":
      return <DesktopCard busy title="Checking for desktops" />;
    case "unavailable":
      return (
        <ToolUnavailable reason={state.message} title={toolCannotOpen("desktop")} tool="desktop" />
      );
    case "setup":
      return state.start.status === "available" ? (
        <DesktopCard
          action={{
            label: "Start desktop",
            run: props.onStart,
            busy: props.pending === "start",
            icon: "start",
          }}
          info={`A throwaway Linux desktop on ${state.start.provider.displayName}, with no network and nothing of this computer's. You and the agent can both use it; it is destroyed when it ends.`}
          title="Start a desktop"
        />
      ) : (
        <DesktopCard
          {...(props.onOpenProjectSettings !== undefined &&
          setUpInProjectSettings(state.start.reason)
            ? {
                action: {
                  label: "Open Project settings",
                  run: props.onOpenProjectSettings,
                  icon: "settings",
                },
              }
            : {})}
          lede={startRefusalMessage(state.start.reason)}
          title="No desktop to start"
        />
      );
    case "acquiring":
      return (
        <DesktopCard
          busy
          info="Octant is creating the desktop. This can take a few seconds."
          title="Starting a desktop"
        />
      );
    case "not-shown":
      return (
        <DesktopCard
          action={{ label: "Show desktop", run: () => props.onShow(state.lease), icon: "show" }}
          info="The desktop is running. A tab never reconnects to a desktop on its own."
          title="Desktop not shown here"
        />
      );
    case "interrupted":
      return (
        <DesktopCard
          action={{ label: "Reconnect", run: () => props.onShow(state.lease), icon: "reconnect" }}
          info="The live view stopped. The desktop is still running."
          title="Live view interrupted"
        />
      );
    case "session-readable":
      return (
        <DesktopCard
          action={{ label: "Try again", run: () => props.onShow(state.lease), icon: "reconnect" }}
          lede={`Right now ${providerName(props.providers, String(state.lease.providerId))} reaches this desktop only through a connection that could be read on its way, so Octant shows nothing and sends nothing. The desktop is still running. Try again once it connects another way.`}
          title="Not shown: the connection could be read"
        />
      );
    case "releasing":
      return (
        <DesktopCard
          busy
          info="Octant is destroying the desktop and checking that it is gone."
          title="Ending the desktop"
        />
      );
    case "release-failed":
      return (
        <DesktopCard
          action={{
            label: "Retry",
            run: () => props.onRetry(state.lease),
            busy: props.pending === "retry",
            icon: "reconnect",
          }}
          lede={`Octant could not confirm that ${providerName(props.providers, String(state.lease.providerId))} destroyed this desktop, so it may still be running. Octant keeps trying, and no new desktop starts there until it is gone.`}
          title="Still running"
        />
      );
    case "ended":
      return (
        <DesktopCard
          {...(state.start.status === "available"
            ? {
                action: {
                  label: "Start a new desktop",
                  run: props.onStart,
                  busy: props.pending === "start",
                  icon: "start",
                },
              }
            : props.onOpenProjectSettings !== undefined &&
                setUpInProjectSettings(state.start.reason)
              ? {
                  action: {
                    label: "Open Project settings",
                    run: props.onOpenProjectSettings,
                    icon: "settings",
                  },
                }
              : {})}
          lede={
            state.start.status === "available"
              ? endedMessage(state.lease)
              : `${endedMessage(state.lease)} ${startRefusalMessage(state.start.reason)}`
          }
          title="Desktop ended"
        />
      );
    case "live":
      return props.view === undefined ||
        String(props.view.leaseId) !== String(state.lease.leaseId) ? (
        <DesktopCard busy title="Opening the desktop" />
      ) : (
        <DesktopScreen
          client={props.client}
          key={String(props.view.viewId)}
          {...(props.mode === undefined ? {} : { mode: props.mode })}
          onLost={props.onLost}
          onReadable={props.onReadable}
          threadId={props.threadId}
          view={props.view}
        />
      );
  }
}

/** The refusals the Project's own Disposable desktop settings resolve. */
function setUpInProjectSettings(reason: Parameters<typeof startRefusalMessage>[0]): boolean {
  return (
    reason === "no-provider-configured" ||
    reason === "needs-setup" ||
    reason === "spend-unestimated"
  );
}

function DesktopActionIcon(props: { readonly icon: "reconnect" | "start" | "settings" | "show" }) {
  const Icon =
    props.icon === "start"
      ? Play
      : props.icon === "settings"
        ? Settings
        : props.icon === "show"
          ? Monitor
          : RotateCw;
  return <Icon aria-hidden="true" size={16} />;
}

function DesktopCard(props: {
  readonly title: string;
  /** Status the person needs in order to act: shown as a line under the bar. */
  readonly lede?: string;
  /** An explanation that is not status: carried by an info icon on the bar. */
  readonly info?: string;
  readonly busy?: boolean;
  readonly action?: {
    readonly label: string;
    readonly run: () => void;
    readonly busy?: boolean;
    /** Every card's action carries its mark, as the other tools' empty-state actions do. */
    readonly icon: "reconnect" | "start" | "settings" | "show";
  };
}) {
  return (
    <DeviceCard
      icon={Monitor}
      actions={
        props.action === undefined ? undefined : (
          <OctantButton
            disabled={props.action.busy === true}
            onClick={props.action.run}
            type="button"
            variant="outline"
          >
            <DesktopActionIcon icon={props.action.icon} />
            {props.action.busy === true ? "Working…" : props.action.label}
          </OctantButton>
        )
      }
      marks={
        <>
          {props.busy === true ? <DeviceSpinner /> : null}
          {props.info === undefined ? null : <InfoTip text={props.info} />}
        </>
      }
      title={props.title}
    >
      {props.lede === undefined ? undefined : <p className="device-card__lede">{props.lede}</p>}
    </DeviceCard>
  );
}

/**
 * The live screen. Frames are read one at a time through the host and shown
 * as they arrive; nothing is kept once the next replaces it. Input goes out
 * in the order the person made it.
 */
function DesktopScreen(props: {
  readonly client: DesktopPaneClient;
  readonly threadId: string;
  readonly mode?: DesktopLeaseMode;
  readonly view: OpenView;
  readonly onLost: (reason?: string) => void;
  readonly onReadable: () => void;
}) {
  const { client, threadId, mode, view, onLost, onReadable } = props;
  const [picture, setPicture] = useState<string>();
  const [natural, setNatural] = useState<{ readonly width: number; readonly height: number }>();
  const [focused, setFocused] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const onLostRef = useRef(onLost);
  onLostRef.current = onLost;
  const onReadableRef = useRef(onReadable);
  onReadableRef.current = onReadable;

  // Frames: one request at a time, quickly while the window shows, rarely
  // while it is hidden so the host keeps the view.
  useEffect(() => {
    let stopped = false;
    let missed = 0;
    let shown: string | undefined;
    const controller = new AbortController();
    const next = async () => {
      while (!stopped) {
        const started = Date.now();
        let answer: DesktopFrameAnswer;
        try {
          answer = await client.frame(
            {
              threadId,
              ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
              ...view,
            },
            controller.signal,
          );
        } catch {
          if (!stopped) onLostRef.current("This computer could not be reached.");
          return;
        }
        if (stopped) return;
        if (answer.status === "frame") {
          missed = 0;
          const url = URL.createObjectURL(answer.image);
          if (shown !== undefined) URL.revokeObjectURL(shown);
          shown = url;
          setPicture(url);
        } else if (answer.status === "refused") {
          if (answer.reason === "session-readable") onReadableRef.current();
          else {
            onLostRef.current(
              answer.reason === "view-ended" ? undefined : startRefusalMessage(answer.reason),
            );
          }
          return;
        } else {
          missed += 1;
          if (missed >= MISSED_FRAMES_BEFORE_LOST) {
            onLostRef.current("The desktop stopped sending its screen.");
            return;
          }
        }
        const interval =
          document.visibilityState === "visible" ? FRAME_INTERVAL_MS : HIDDEN_FRAME_INTERVAL_MS;
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", finish);
            document.removeEventListener("visibilitychange", onVisible);
            resolve();
          };
          const onVisible = () => {
            if (document.visibilityState === "visible") finish();
          };
          const timer = setTimeout(finish, Math.max(0, interval - (Date.now() - started)));
          controller.signal.addEventListener("abort", finish, { once: true });
          document.addEventListener("visibilitychange", onVisible);
        });
      }
    };
    void next();
    return () => {
      stopped = true;
      controller.abort();
      if (shown !== undefined) URL.revokeObjectURL(shown);
    };
  }, [client, mode, threadId, view]);

  // Input: in order, one at a time. A pointer move still waiting at the end
  // of the queue is replaced by the newest one rather than queued; once any
  // other input queues behind it, the next move queues after that input, so
  // a move made after a press never overtakes the press.
  const queue = useRef(Promise.resolve());
  const waitingMove = useRef<{ event: DesktopInputEvent } | undefined>(undefined);
  const send = useCallback(
    (event: DesktopInputEvent) => {
      let slot: { event: DesktopInputEvent } | undefined;
      if (event.kind === "pointer" && event.action === "move") {
        if (waitingMove.current !== undefined) {
          waitingMove.current.event = event;
          return;
        }
        slot = { event };
        waitingMove.current = slot;
      } else {
        waitingMove.current = undefined;
      }
      queue.current = queue.current.then(async () => {
        if (slot !== undefined && waitingMove.current === slot) waitingMove.current = undefined;
        const outgoing = slot?.event ?? event;
        const answer = await client
          .request(
            decodeDesktopPaneRequest({
              kind: "input",
              threadId,
              ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
              ...view,
              event: outgoing,
            }),
          )
          .catch(() => undefined);
        if (answer === undefined) onLostRef.current("This computer could not be reached.");
        else if (answer.status === "refused" && answer.reason === "session-readable") {
          onReadableRef.current();
        } else if (answer.status === "refused") {
          onLostRef.current(
            answer.reason === "view-ended" ? undefined : startRefusalMessage(answer.reason),
          );
        }
      });
    },
    [client, mode, threadId, view],
  );

  const typed = useRef("");
  const typedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushText = useCallback(() => {
    if (typedTimer.current !== undefined) clearTimeout(typedTimer.current);
    typedTimer.current = undefined;
    const text = typed.current;
    typed.current = "";
    if (text.length > 0) send({ kind: "text", text });
  }, [send]);
  const wheel = useRef({ deltaX: 0, deltaY: 0, x: 0, y: 0 });
  const wheelTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushWheel = useCallback(() => {
    if (wheelTimer.current !== undefined) clearTimeout(wheelTimer.current);
    wheelTimer.current = undefined;
    const { deltaX, deltaY, x, y } = wheel.current;
    wheel.current = { deltaX: 0, deltaY: 0, x, y };
    const clamp = (delta: number) => Math.max(-10_000, Math.min(10_000, Math.round(delta)));
    if (clamp(deltaX) === 0 && clamp(deltaY) === 0) return;
    send({ kind: "scroll", x, y, deltaX: clamp(deltaX), deltaY: clamp(deltaY) });
  }, [send]);
  // Gathered typing and scrolling go out before whatever the person does
  // next, so a click made after a scroll never reaches the desktop first.
  const flushPending = useCallback(() => {
    flushText();
    flushWheel();
  }, [flushText, flushWheel]);
  useEffect(
    () => () => {
      if (typedTimer.current !== undefined) clearTimeout(typedTimer.current);
      if (wheelTimer.current !== undefined) clearTimeout(wheelTimer.current);
    },
    [],
  );

  const pointAt = useCallback(
    (clientX: number, clientY: number) => {
      const element = image.current;
      if (element === null || natural === undefined) return undefined;
      const rect = element.getBoundingClientRect();
      return screenPoint(
        { x: clientX, y: clientY },
        { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        natural,
      );
    },
    [natural],
  );

  // A wheel listener that may cancel scrolling, which React's is not.
  useEffect(() => {
    const element = surface.current;
    if (element === null) return;
    const onWheel = (event: WheelEvent) => {
      const point = pointAt(event.clientX, event.clientY);
      if (point === undefined) return;
      event.preventDefault();
      const gathered = wheel.current;
      wheel.current = {
        deltaX: gathered.deltaX + event.deltaX,
        deltaY: gathered.deltaY + event.deltaY,
        ...point,
      };
      if (wheelTimer.current !== undefined) return;
      flushText();
      wheelTimer.current = setTimeout(flushWheel, SCROLL_FLUSH_MS);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [flushText, flushWheel, pointAt]);

  const button = (index: number) =>
    index === 1 ? "middle" : index === 2 ? "right" : ("left" as const);

  return (
    <div className="desktop-pane__fit">
      <div
        aria-describedby={captionId}
        aria-label="Desktop screen. Click to use it; keys go to it while it has focus"
        className="desktop-pane__screen"
        onBlur={() => {
          flushPending();
          setFocused(false);
        }}
        onContextMenu={(event) => event.preventDefault()}
        onFocus={() => setFocused(true)}
        onKeyDown={(event) => {
          const intent = desktopKeyIntent({
            key: event.key,
            type: "keydown",
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            altKey: event.altKey,
          });
          if (intent.kind === "ignore") return;
          if (intent.kind === "leave") {
            event.preventDefault();
            flushPending();
            event.currentTarget.blur();
            return;
          }
          event.preventDefault();
          if (intent.kind === "text") {
            flushWheel();
            typed.current += intent.text;
            if (typedTimer.current !== undefined) clearTimeout(typedTimer.current);
            typedTimer.current = setTimeout(flushText, TEXT_FLUSH_MS);
            return;
          }
          flushPending();
          send(intent.event);
        }}
        onKeyUp={(event) => {
          const intent = desktopKeyIntent({
            key: event.key,
            type: "keyup",
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            altKey: event.altKey,
          });
          if (intent.kind !== "key") return;
          event.preventDefault();
          flushPending();
          send(intent.event);
        }}
        onPointerDown={(event) => {
          const point = pointAt(event.clientX, event.clientY);
          event.currentTarget.focus();
          if (point === undefined) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          flushPending();
          send({ kind: "pointer", action: "down", button: button(event.button), ...point });
        }}
        onPointerMove={(event) => {
          const point = pointAt(event.clientX, event.clientY);
          if (point !== undefined) send({ kind: "pointer", action: "move", ...point });
        }}
        onPointerUp={(event) => {
          const point = pointAt(event.clientX, event.clientY);
          if (point === undefined) return;
          flushPending();
          send({ kind: "pointer", action: "up", button: button(event.button), ...point });
        }}
        ref={surface}
        role="application"
        tabIndex={0}
      >
        {picture === undefined ? (
          <div className="desktop-pane__waiting">
            <DeviceSpinner />
          </div>
        ) : (
          <img
            alt="Desktop live screen"
            className="desktop-pane__picture"
            draggable={false}
            onLoad={(event) =>
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            ref={image}
            src={picture}
          />
        )}
      </div>
      <p className="device-stage__caption desktop-pane__caption" id={captionId}>
        {focused ? (
          <>
            <Keyboard aria-hidden="true" size={16} /> Keys go to the desktop. Press{" "}
            {isApple() ? "⌘" : "Ctrl"}+Esc to leave.
          </>
        ) : (
          "Live through this computer. Click the screen to use it."
        )}
      </p>
    </div>
  );
}

function isApple(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}
