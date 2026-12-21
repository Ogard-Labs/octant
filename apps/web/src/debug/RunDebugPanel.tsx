import "../styles/debug.css";
import {
  CodeDebugClientFailure,
  type CodeDebugClient,
} from "@octant/client-runtime/code-debug-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { ProjectId } from "@octant/contracts/projects";
import type { CodeCheckoutId, CodeRelativePath, CodeThreadId } from "@octant/contracts/code";
import type {
  CodeDebugAdapterAttachMode,
  CodeDebugAdapterSummary,
  CodeDebugApprovalScope,
  CodeDebugAttachTarget,
  CodeDebugConfiguration,
  CodeDebugConfigurationsResult,
} from "@octant/contracts/code-debug";
import type { ExtensionComponentQualifiedId } from "@octant/contracts/extensions";
import { Bug, Play, Plug, Plus, RotateCw } from "../ui/icons";
import { InfoTip } from "../shell/PaneBar";
import { useDockBarControls } from "../shell/dockBarControls";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { CheckoutUnreadable } from "../code/CheckoutUnreadable";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { codeEditorRevealKey, requestCodeEditorReveal } from "../code/codeEditorReveal";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  codeDebugThreadKey,
  fileBreakpoints,
  useCodeDebugThreadState,
  type CodeDebugWindowState,
} from "./codeDebugWindowState";
import { useCodeDebugWindowStore } from "./CodeDebugWindowProvider";
import { useCodeBreakpointValidation } from "./useCodeBreakpointValidation";
import { BreakpointConfigurationList } from "./BreakpointConfigurationList";
import { DebugSessionView } from "./DebugSessionView";
import {
  adapterIdentity,
  adapterName,
  attachAnswerText,
  emptyAttachDraft,
  emptyDraft,
  LOCAL_ONLY_TEXT,
  readAttachDraft,
  readDraft,
  refusalText,
  sameConfiguration,
  startAnswerText,
  unmappableText,
  type AttachDraft,
  type ConfigurationDraft,
} from "./runDebugPanelModel";
import { useFocusWhenShown } from "./useFocusWhenShown";

type Listed = Extract<CodeDebugConfigurationsResult, { readonly status: "listed" }>;

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "listed"; readonly result: Listed }
  | { readonly kind: "refused"; readonly text: string; readonly reason: string }
  | { readonly kind: "unreachable" };

type Editing =
  | { readonly kind: "none" }
  | { readonly kind: "draft"; readonly draft: ConfigurationDraft; readonly message?: string }
  | { readonly kind: "attach"; readonly draft: AttachDraft; readonly message?: string }
  | {
      readonly kind: "confirm";
      readonly configuration: CodeDebugConfiguration;
      /** Present for a launch file entry: what the file asked for that Octant will not do. */
      readonly unusedFields?: ReadonlyArray<string>;
      /** The draft a written configuration came from, so Back keeps the person's typing. */
      readonly draft?: ConfigurationDraft;
    };

export interface RunDebugPanelProps {
  readonly fileClient?: Pick<CodeClient, "openFile" | "content">;
  readonly projectId?: ProjectId;
  readonly client: CodeDebugClient;
  readonly threadId: CodeThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** Opens a checkout file as a Code file tab: the ordinary file-open path. */
  readonly onOpenFile?: (path: CodeRelativePath) => void;
  /** Opens Settings › Skills & Extensions, where a debug adapter is added and switched on. */
  readonly onOpenExtensions?: () => void;
  readonly store?: CodeDebugWindowState;
  readonly pollMs?: { readonly running?: number; readonly stopped?: number };
}

/**
 * The Run and debug panel for one Code thread. A person picks a confirmed
 * configuration, confirms one the repository's launch file proposes or one
 * they write, and starts it; a running session shows its toolbar, call
 * stack, variables, and console. The host decides every step and every
 * refusal (docs/design/language-services.md § Debugger addendum); the panel
 * shows what it answered and never decides itself.
 */
export function RunDebugPanel(props: RunDebugPanelProps) {
  const { client, threadId, checkoutId, onOpenFile } = props;
  const windowStore = useCodeDebugWindowStore();
  const store = props.store ?? windowStore;
  const key = codeDebugThreadKey(String(threadId), String(checkoutId));
  const thread = useCodeDebugThreadState(key, store);
  const admission = useMemo(
    () => ({ client, store, key, fileClient: props.fileClient, projectId: props.projectId }),
    [client, store, key, props.fileClient, props.projectId],
  );
  const currentAdmission = useRef(admission);
  currentAdmission.current = admission;
  const listingAdmission = useRef(admission);
  const [receivedListing, setListing] = useState<Listing>({ kind: "loading" });
  const listing: Listing =
    listingAdmission.current === admission ? receivedListing : { kind: "loading" };
  const [localOnly, setLocalOnly] = useState(false);
  const [editing, setEditing] = useState<Editing>({ kind: "none" });
  /** The person came back to the list from a card or the form, so its heading takes focus. */
  const [returnedToList, setReturnedToList] = useState(false);
  const showList = useCallback(() => {
    setEditing({ kind: "none" });
    setReturnedToList(true);
  }, []);
  /** The last answer the person should read: a refusal warns, a confirmation informs. */
  const [notice, setNotice] = useState<{
    readonly tone: "neutral" | "warning";
    readonly text: string;
  }>();
  const warn = useCallback((text: string) => setNotice({ tone: "warning", text }), []);
  const [ended, setEnded] = useState<string>();
  /** The name of a session a host restart ended, offered back as an ordinary start. */
  const [endedByRestart, setEndedByRestart] = useState<string>();
  const [pending, setPending] = useState<string>();
  useEffect(() => {
    setPending(undefined);
    setLocalOnly(false);
  }, [admission]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Any request the host would not answer: a paired device, or no host at all. */
  const failed = useCallback(
    (error: unknown) => {
      if (!mounted.current) return;
      if (error instanceof CodeDebugClientFailure && error.kind === "local-only") {
        setLocalOnly(true);
      } else {
        warn(
          error instanceof CodeDebugClientFailure && error.kind === "rejected"
            ? error.message
            : "This computer could not be reached.",
        );
      }
    },
    [warn],
  );

  const currentFile = thread.currentFile;
  const refresh = useCallback(async () => {
    setListing((current) => (current.kind === "listed" ? current : { kind: "loading" }));
    try {
      const result = await client.configurations({
        threadId,
        checkoutId,
        ...(currentFile === undefined ? {} : { currentFile }),
      });
      if (!mounted.current || currentAdmission.current !== admission) return;
      listingAdmission.current = admission;
      // A session this window did not start (the thread's agent did, or
      // another window): show it, so the person can watch and stop it.
      if (
        result.status === "listed" &&
        result.session !== undefined &&
        store.read(key).session === undefined
      ) {
        store.setSession(key, result.session);
      }
      setListing(
        result.status === "listed"
          ? { kind: "listed", result }
          : { kind: "refused", text: refusalText(result.reason), reason: result.reason },
      );
    } catch (error) {
      if (!mounted.current || currentAdmission.current !== admission) return;
      if (error instanceof CodeDebugClientFailure && error.kind === "local-only") {
        setLocalOnly(true);
        return;
      }
      listingAdmission.current = admission;
      setListing({ kind: "unreachable" });
    }
  }, [admission, checkoutId, client, currentFile, key, store, threadId]);

  // Read again when the editor's current file changes, since a launch file's
  // `${file}` entries propose from it.
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const validation = useCodeBreakpointValidation({
    ...(props.fileClient === undefined ? {} : { client: props.fileClient }),
    ...(props.projectId === undefined ? {} : { projectId: props.projectId }),
    store,
    threadKey: key,
    threadId,
    checkoutId,
    enabled:
      !localOnly &&
      (listing.kind === "listed" ||
        (listing.kind === "refused" && listing.reason === "plan-read-only")),
  });

  const showLocation = useCallback(
    (path: CodeRelativePath, line: number) => {
      requestCodeEditorReveal(codeEditorRevealKey(String(threadId), String(checkoutId), path), {
        startLineNumber: line,
        startColumn: 1,
        endLineNumber: line,
        endColumn: 1,
      });
      onOpenFile?.(path);
    },
    [checkoutId, onOpenFile, threadId],
  );

  const start = useCallback(
    async (configuration: CodeDebugConfiguration) => {
      setPending("start");
      setNotice(undefined);
      setEnded(undefined);
      setReturnedToList(false);
      try {
        const selection = store.read(key).breakpoints;
        await validation.revalidate();
        if (!mounted.current || currentAdmission.current !== admission) return;
        const current = store.read(key);
        if (current.breakpoints !== selection) {
          warn(
            "The breakpoint selection changed while checking. Review it and press Start again. Nothing was started.",
          );
          return;
        }
        if (
          current.breakpointFiles !== undefined &&
          [...current.breakpoints.keys()].some(
            (path) => current.breakpointFiles?.get(path)?.status !== "verified",
          )
        ) {
          warn(
            "Review or remove unresolved breakpoint locations before starting. Nothing was started.",
          );
          return;
        }
        const answer = await client.start({
          threadId,
          checkoutId,
          configuration,
          breakpoints: fileBreakpoints(store.read(key)),
        });
        if (!mounted.current || currentAdmission.current !== admission) return;
        if (answer.status === "started") {
          store.setSession(key, { sessionId: answer.sessionId, name: configuration.name });
          return;
        }
        warn(startAnswerText(answer));
      } catch (error) {
        if (currentAdmission.current === admission) failed(error);
      } finally {
        if (mounted.current && currentAdmission.current === admission) setPending(undefined);
      }
    },
    [admission, checkoutId, client, failed, key, store, threadId, validation.revalidate, warn],
  );

  const attach = useCallback(
    async (adapter: ExtensionComponentQualifiedId, target: CodeDebugAttachTarget) => {
      setPending("attach");
      setNotice(undefined);
      setEnded(undefined);
      setReturnedToList(false);
      try {
        const selection = store.read(key).breakpoints;
        await validation.revalidate();
        if (!mounted.current || currentAdmission.current !== admission) return;
        const current = store.read(key);
        if (current.breakpoints !== selection) {
          warn(
            "The breakpoint selection changed while checking. Review it and press Attach again. Nothing was attached.",
          );
          return;
        }
        if (
          current.breakpointFiles !== undefined &&
          [...current.breakpoints.keys()].some(
            (path) => current.breakpointFiles?.get(path)?.status !== "verified",
          )
        ) {
          warn(
            "Review or remove unresolved breakpoint locations before attaching. Nothing was attached.",
          );
          return;
        }
        const answer = await client.attach({
          threadId,
          checkoutId,
          adapter,
          target,
          breakpoints: fileBreakpoints(store.read(key)),
        });
        if (!mounted.current || currentAdmission.current !== admission) return;
        if (answer.status === "attached") {
          setEditing({ kind: "none" });
          store.setSession(key, {
            sessionId: answer.sessionId,
            name: answer.name,
            attached: true,
          });
          return;
        }
        warn(attachAnswerText(answer));
      } catch (error) {
        if (currentAdmission.current === admission) failed(error);
      } finally {
        if (mounted.current && currentAdmission.current === admission) setPending(undefined);
      }
    },
    [admission, checkoutId, client, failed, key, store, threadId, validation.revalidate, warn],
  );

  const confirm = useCallback(
    async (configuration: CodeDebugConfiguration, scope: CodeDebugApprovalScope) => {
      setPending(scope);
      setNotice(undefined);
      try {
        const answer = await client.approve({ threadId, checkoutId, configuration, scope });
        if (!mounted.current) return;
        switch (answer.status) {
          case "approved":
            showList();
            setNotice({
              tone: "neutral",
              text:
                scope === "project"
                  ? `Confirmed “${configuration.name}” for this Project. Press Start to run it.`
                  : `Confirmed “${configuration.name}” for this checkout. Press Start to run it.`,
            });
            await refresh();
            return;
          case "refused":
            warn(refusalText(answer.reason));
            return;
          case "not-recorded":
            warn("Octant could not record your confirmation, so it is not in force.");
            return;
        }
      } catch (error) {
        failed(error);
      } finally {
        if (mounted.current) setPending(undefined);
      }
    },
    [checkoutId, client, failed, refresh, showList, threadId],
  );

  const session = thread.session;
  const canStartUnconfirmed =
    listing.kind === "listed" && listing.result.canStartUnconfirmed === true;
  const restartConfiguration =
    endedByRestart === undefined || listing.kind !== "listed"
      ? undefined
      : (listing.result.approved.find((entry) => entry.configuration.name === endedByRestart)
          ?.configuration ??
        (canStartUnconfirmed && listing.result.launchFile.status === "read"
          ? listing.result.launchFile.proposals.find(
              (proposal): proposal is Extract<typeof proposal, { readonly status: "proposed" }> =>
                proposal.status === "proposed" && proposal.configuration.name === endedByRestart,
            )?.configuration
          : undefined));
  // With no adapter, or a checkout out of reach, there is nothing listed to
  // refresh: the state offers its own Check again or Try again, and a bar
  // holding only a refresh mark is not kept.
  const noAdapter = listing.kind === "listed" && listing.result.adapters.length === 0;
  const unreadable = listing.kind === "refused" && listing.reason === "checkout-unavailable";
  const refreshable = session === undefined && !localOnly && !noAdapter && !unreadable;
  const hosted = useDockBarControls(
    refreshable
      ? [
          {
            kind: "button",
            id: "refresh",
            label: "Refresh configurations",
            icon: RotateCw,
            onSelect: () => {
              void refresh();
              validation.refresh();
            },
            disabled: listing.kind === "loading",
          },
        ]
      : [],
  );
  return (
    <section aria-label="Run and debug" className="run-debug">
      {hosted !== undefined ? (
        <h2 className="visually-hidden">Run and debug</h2>
      ) : (
        <header className="run-debug__toolbar">
          <Bug aria-hidden="true" size={16} />
          <h2 className="run-debug__title">Run and debug</h2>
          {session === undefined && !localOnly && !unreadable ? (
            <OctantIconButton
              disabled={listing.kind === "loading"}
              label="Refresh configurations"
              onClick={() => {
                void refresh();
                validation.refresh();
              }}
              type="button"
            >
              <RotateCw aria-hidden="true" size={16} />
            </OctantIconButton>
          ) : null}
        </header>
      )}
      <div className="run-debug__content">
        {!localOnly &&
        (listing.kind === "listed" ||
          (listing.kind === "refused" && listing.reason === "plan-read-only")) ? (
          <BreakpointConfigurationList
            state={thread}
            pending={validation.pending}
            {...(onOpenFile === undefined ? {} : { onOpen: showLocation })}
            onRemove={(path, line) => store.removeBreakpoint(key, path, line)}
            onRecheck={validation.refresh}
            onReaccept={validation.reaccept}
          />
        ) : null}
        {localOnly ? (
          <div className="run-debug__body">
            <Refusal text={LOCAL_ONLY_TEXT} title="Debugging stays on this computer" />
          </div>
        ) : session !== undefined ? (
          <DebugSessionView
            {...(session.attached === true ? { attached: true } : {})}
            checkoutId={checkoutId}
            client={client}
            key={String(session.sessionId)}
            name={session.name}
            onEnded={(text, reason) => {
              store.setSession(key, undefined);
              setEndedByRestart(
                reason === "host-restarted" && session.attached !== true ? session.name : undefined,
              );
              if (text === LOCAL_ONLY_TEXT) setLocalOnly(true);
              else setEnded(text);
              void refresh();
            }}
            onShowLocation={showLocation}
            sessionId={session.sessionId}
            store={store}
            threadId={threadId}
            {...(props.pollMs === undefined ? {} : { pollMs: props.pollMs })}
          />
        ) : (
          <div className="run-debug__body">
            {ended === undefined ? null : <EndedLine text={ended} />}
            {/* A session a host restart ended is offered back by the confirmed
                configuration of the same name, through the ordinary Start: the
                host checks that confirmation and the thread as they are now,
                and nothing the ended session held carries over. */}
            {restartConfiguration === undefined ? null : (
              <OctantButton
                className="run-debug__restart"
                disabled={pending !== undefined}
                focusableWhenDisabled
                onClick={() => {
                  setEndedByRestart(undefined);
                  void start(restartConfiguration);
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <RotateCw aria-hidden="true" size={16} />
                Restart {restartConfiguration.name}
              </OctantButton>
            )}
            {notice === undefined ? null : (
              <OctantAlert tone={notice.tone}>{notice.text}</OctantAlert>
            )}
            {editing.kind === "none" ? (
              <Configurations
                focusHeading={returnedToList}
                listing={listing}
                onAttach={(adapters) =>
                  setEditing({ kind: "attach", draft: emptyAttachDraft(adapters) })
                }
                onConfirm={(configuration, unusedFields) =>
                  setEditing({ kind: "confirm", configuration, unusedFields })
                }
                onStart={(configuration) => void start(configuration)}
                {...(props.onOpenExtensions === undefined
                  ? {}
                  : { onOpenExtensions: props.onOpenExtensions })}
                onRefresh={() => {
                  void refresh();
                  validation.refresh();
                }}
                onWrite={(adapter) => setEditing({ kind: "draft", draft: emptyDraft(adapter) })}
                pending={pending}
              />
            ) : editing.kind === "draft" ? (
              <ConfigurationForm
                adapters={listing.kind === "listed" ? listing.result.adapters : []}
                draft={editing.draft}
                {...(editing.message === undefined ? {} : { message: editing.message })}
                onCancel={showList}
                onReview={(draft) => {
                  const reading = readDraft(draft);
                  setEditing(
                    reading.status === "ready"
                      ? { kind: "confirm", configuration: reading.configuration, draft }
                      : { kind: "draft", draft, message: reading.message },
                  );
                }}
              />
            ) : editing.kind === "attach" ? (
              <AttachForm
                adapters={listing.kind === "listed" ? listing.result.adapters : []}
                draft={editing.draft}
                {...(editing.message === undefined ? {} : { message: editing.message })}
                onAttach={(draft) => {
                  const adapters = listing.kind === "listed" ? listing.result.adapters : [];
                  const reading = readAttachDraft(draft, adapters);
                  if (reading.status === "invalid") {
                    setEditing({ kind: "attach", draft, message: reading.message });
                    return;
                  }
                  setEditing({ kind: "attach", draft });
                  void attach(reading.adapter, reading.target);
                }}
                onCancel={showList}
                pending={pending}
              />
            ) : (
              <ConfirmationCard
                adapters={listing.kind === "listed" ? listing.result.adapters : []}
                configuration={editing.configuration}
                onBack={() =>
                  editing.draft === undefined
                    ? showList()
                    : setEditing({ kind: "draft", draft: editing.draft })
                }
                onConfirm={(scope) => void confirm(editing.configuration, scope)}
                {...(canStartUnconfirmed
                  ? { onStart: () => void start(editing.configuration) }
                  : {})}
                pending={pending}
                {...(editing.unusedFields === undefined
                  ? {}
                  : { unusedFields: editing.unusedFields })}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** Why the last session ended; it takes focus when Stop, which it replaces, had it. */
function EndedLine(props: { readonly text: string }) {
  const ref = useFocusWhenShown<HTMLParagraphElement>();
  return (
    <p className="run-debug__line" ref={ref} role="status" tabIndex={-1}>
      {props.text}
    </p>
  );
}

/**
 * Why the pane has nothing to run: the one centred state every pane uses (a
 * line, then the reason), not a card of its own.
 */
function Refusal(props: { readonly title: string; readonly text: string }) {
  return <OctantEmpty message={props.text} state="neutral" title={props.title} />;
}

function Configurations(props: {
  readonly focusHeading: boolean;
  readonly listing: Listing;
  readonly pending: string | undefined;
  readonly onAttach: (adapters: ReadonlyArray<CodeDebugAdapterSummary>) => void;
  readonly onStart: (configuration: CodeDebugConfiguration) => void;
  readonly onConfirm: (
    configuration: CodeDebugConfiguration,
    unusedFields: ReadonlyArray<string>,
  ) => void;
  readonly onWrite: (adapter: string | undefined) => void;
  readonly onRefresh: () => void;
  readonly onOpenExtensions?: () => void;
}) {
  const confirmedId = useId();
  const attachId = useId();
  const proposedId = useId();
  const { listing } = props;
  const heading = useFocusWhenShown<HTMLHeadingElement>(
    props.focusHeading && listing.kind === "listed",
  );
  switch (listing.kind) {
    case "loading":
      return <p className="run-debug__empty">Reading this thread's debug configurations…</p>;
    case "unreachable":
      return (
        <Refusal text="This computer could not be reached." title="Run and debug is unavailable" />
      );
    case "refused":
      // A checkout out of reach is said as every checkout tool says it, with
      // Try again; the other refusals are this tool's own.
      return listing.reason === "checkout-unavailable" ? (
        <CheckoutUnreadable onRetry={props.onRefresh} reason={listing.text} />
      ) : (
        <Refusal text={listing.text} title="This thread cannot debug a program" />
      );
    case "listed":
      break;
  }
  const { adapters, approved, launchFile } = listing.result;
  const canStartUnconfirmed = listing.result.canStartUnconfirmed === true;
  const attachAdapters = adapters.filter((adapter) => (adapter.attachModes?.length ?? 0) > 0);
  const canAttach = listing.result.canAttach === true && attachAdapters.length > 0;
  if (adapters.length === 0) {
    // One line and one button, the place it names: an empty state holds one
    // action. Check again is the sentence's own link, so the second step is
    // still one press away without a second 32px button beside the first.
    const checkAgain = (
      <OctantButton onClick={props.onRefresh} type="button" variant="link">
        check again
      </OctantButton>
    );
    return (
      <OctantEmpty
        action={
          props.onOpenExtensions === undefined ? (
            <OctantButton onClick={props.onRefresh} type="button" variant="outline">
              <RotateCw aria-hidden="true" size={16} />
              Check again
            </OctantButton>
          ) : (
            <OctantButton onClick={props.onOpenExtensions} type="button" variant="outline">
              <Plug aria-hidden="true" size={16} />
              Open Skills & Extensions
            </OctantButton>
          )
        }
        className="shell-state outline-0"
        icon={<Bug aria-hidden="true" size={16} />}
        message={
          props.onOpenExtensions === undefined ? (
            "Switch one on in Skills & Extensions, then check again."
          ) : (
            <>Switch one on in Skills & Extensions, then {checkAgain}.</>
          )
        }
        role="status"
        title="No debug adapter"
      />
    );
  }
  return (
    <>
      <section aria-labelledby={confirmedId} className="run-debug__section">
        <div className="run-debug__section-head">
          <span className="run-debug__heading-line">
            <h3 className="run-debug__heading" id={confirmedId} ref={heading} tabIndex={-1}>
              Configurations
            </h3>
            {launchFile.status === "absent" ? null : (
              // The launch file's promise is said once, here, rather than as a
              // line under its list that reads the same on every visit.
              <InfoTip
                text={
                  canStartUnconfirmed
                    ? "Octant reads .vscode/launch.json to propose configurations. At Full access you can start one directly or review it first."
                    : "Octant reads .vscode/launch.json only to propose configurations. Nothing in it runs until you confirm it."
                }
              />
            )}
          </span>
          <OctantButton
            onClick={() =>
              props.onWrite(adapters[0] === undefined ? undefined : String(adapters[0].adapter))
            }
            size="xs"
            type="button"
            variant="ghost"
          >
            <Plus aria-hidden="true" size={16} />
            New
          </OctantButton>
        </div>
        {approved.length === 0 ? (
          <p className="run-debug__empty">
            {launchFile.status === "absent"
              ? "No configuration is confirmed here yet. Write a new one."
              : canStartUnconfirmed
                ? "No configuration is confirmed here yet. Start or review one from the repository below, or write a new one."
                : "No configuration is confirmed here yet. Confirm one from the repository below, or write a new one."}
          </p>
        ) : (
          <ul className="run-debug__list">
            {approved.map((entry) => (
              <li className="run-debug__row" key={String(entry.configurationDigest)}>
                <div className="run-debug__row-text">
                  <span className="run-debug__row-name">{entry.configuration.name}</span>
                  <span className="run-debug__row-meta">
                    {adapterName(adapters, String(entry.configuration.adapter))} ·{" "}
                    {entry.configuration.program} ·{" "}
                    {entry.scope === "project" ? "this Project" : "this checkout"}
                  </span>
                </div>
                <OctantButton
                  aria-label={`Start ${entry.configuration.name}`}
                  disabled={props.pending !== undefined}
                  focusableWhenDisabled
                  onClick={() => props.onStart(entry.configuration)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  <Play aria-hidden="true" size={16} />
                  {props.pending === "start" ? "Starting…" : "Start"}
                </OctantButton>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby={attachId} className="run-debug__section">
        <div className="run-debug__section-head">
          <h3 className="run-debug__heading" id={attachId}>
            Attach to running process
          </h3>
          <OctantButton
            disabled={!canAttach || props.pending !== undefined}
            focusableWhenDisabled
            onClick={() => props.onAttach(attachAdapters)}
            size="xs"
            type="button"
            variant="ghost"
          >
            <Plug aria-hidden="true" size={16} />
            Attach
          </OctantButton>
        </div>
        {canAttach ? (
          <p className="run-debug__empty">
            Attach to your own running process in this checkout by PID or loopback port.
          </p>
        ) : (
          <p className="run-debug__empty">
            {attachAdapters.length === 0
              ? "No installed debug adapter supports attaching to a running process."
              : "Switch this thread to Full access to attach to a running process."}
          </p>
        )}
      </section>
      {launchFile.status === "absent" ? null : (
        <section aria-labelledby={proposedId} className="run-debug__section">
          <h3 className="run-debug__heading" id={proposedId}>
            From .vscode/launch.json
          </h3>
          {launchFile.status === "unreadable" ? (
            <p className="run-debug__empty">
              Octant could not read .vscode/launch.json: it is not valid JSON with comments, is too
              large, or lists no configurations.
            </p>
          ) : launchFile.proposals.length === 0 ? (
            <p className="run-debug__empty">.vscode/launch.json lists no configurations.</p>
          ) : (
            <ul className="run-debug__list">
              {launchFile.proposals.map((proposal, index) =>
                proposal.status === "proposed" ? (
                  <li className="run-debug__row" key={`proposal-${index}`}>
                    <div className="run-debug__row-text">
                      <span className="run-debug__row-name">{proposal.configuration.name}</span>
                      <span className="run-debug__row-meta">
                        {adapterName(adapters, String(proposal.configuration.adapter))} ·{" "}
                        {proposal.configuration.program}
                        {approved.some((entry) =>
                          sameConfiguration(entry.configuration, proposal.configuration),
                        )
                          ? " · confirmed"
                          : ""}
                      </span>
                    </div>
                    <div className="run-debug__card-actions">
                      {canStartUnconfirmed ? (
                        <OctantButton
                          aria-label={`Start ${proposal.configuration.name}`}
                          disabled={props.pending !== undefined}
                          focusableWhenDisabled
                          onClick={() => props.onStart(proposal.configuration)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          <Play aria-hidden="true" size={16} />
                          {props.pending === "start" ? "Starting…" : "Start"}
                        </OctantButton>
                      ) : null}
                      <OctantButton
                        aria-label={`Review ${proposal.configuration.name}`}
                        onClick={() =>
                          props.onConfirm(proposal.configuration, proposal.unusedFields)
                        }
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Review
                      </OctantButton>
                    </div>
                  </li>
                ) : (
                  <li
                    className="run-debug__row run-debug__row--unmappable"
                    key={`proposal-${index}`}
                  >
                    <div className="run-debug__row-text">
                      <span className="run-debug__row-name">
                        {proposal.name ?? "An unnamed entry"}
                      </span>
                      <span className="run-debug__row-meta">{unmappableText(proposal.reason)}</span>
                    </div>
                  </li>
                ),
              )}
            </ul>
          )}
          {launchFile.status === "read" && launchFile.truncated ? (
            <p className="run-debug__empty">Only the first 64 entries are shown.</p>
          ) : null}
        </section>
      )}
    </>
  );
}

function ConfigurationForm(props: {
  readonly adapters: ReadonlyArray<CodeDebugAdapterSummary>;
  readonly draft: ConfigurationDraft;
  readonly message?: string;
  readonly onReview: (draft: ConfigurationDraft) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState(props.draft);
  const ids = {
    name: useId(),
    program: useId(),
    args: useId(),
    cwd: useId(),
    env: useId(),
    stop: useId(),
    heading: useId(),
  };
  const nameField = useFocusWhenShown<HTMLInputElement>();
  const change = (patch: Partial<ConfigurationDraft>) => setDraft({ ...draft, ...patch });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.onReview(draft);
  };
  return (
    <form aria-labelledby={ids.heading} className="run-debug__form" noValidate onSubmit={submit}>
      <h3 className="run-debug__heading" id={ids.heading}>
        New configuration
      </h3>
      <label className="run-debug__field" htmlFor={ids.name}>
        <span>Name</span>
        <OctantInput
          autoComplete="off"
          id={ids.name}
          onChange={(event) => change({ name: event.currentTarget.value })}
          ref={nameField}
          value={draft.name}
        />
      </label>
      <div className="run-debug__field">
        <span aria-hidden="true">Adapter</span>
        <OctantSelectField
          aria-label="Adapter"
          onValueChange={(adapter) => change({ adapter })}
          options={props.adapters.map((adapter) => ({
            id: String(adapter.adapter),
            label: adapterName(props.adapters, String(adapter.adapter)),
          }))}
          value={draft.adapter}
        />
      </div>
      <label className="run-debug__field" htmlFor={ids.program}>
        <span>Program, in the checkout</span>
        <OctantInput
          autoComplete="off"
          id={ids.program}
          onChange={(event) => change({ program: event.currentTarget.value })}
          placeholder="src/main.js"
          spellCheck={false}
          value={draft.program}
        />
      </label>
      <label className="run-debug__field" htmlFor={ids.args}>
        <span>Arguments, one per line</span>
        <OctantTextarea
          id={ids.args}
          onChange={(event) => change({ args: event.currentTarget.value })}
          rows={2}
          spellCheck={false}
          value={draft.args}
        />
      </label>
      <label className="run-debug__field" htmlFor={ids.cwd}>
        <span>Working folder, in the checkout</span>
        <OctantInput
          autoComplete="off"
          id={ids.cwd}
          onChange={(event) => change({ cwd: event.currentTarget.value })}
          placeholder="The checkout's root"
          spellCheck={false}
          value={draft.cwd}
        />
      </label>
      <label className="run-debug__field" htmlFor={ids.env}>
        <span>Environment, one NAME=value per line</span>
        <OctantTextarea
          id={ids.env}
          onChange={(event) => change({ env: event.currentTarget.value })}
          rows={2}
          spellCheck={false}
          value={draft.env}
        />
      </label>
      <label className="run-debug__check" htmlFor={ids.stop}>
        <OctantCheckbox
          checked={draft.stopOnEntry}
          id={ids.stop}
          onChange={(event) => change({ stopOnEntry: event.currentTarget.checked })}
        />
        <span>Pause at the program's first line</span>
      </label>
      {props.message === undefined ? null : (
        <OctantAlert tone="warning">{props.message}</OctantAlert>
      )}
      <div className="run-debug__card-actions">
        <OctantButton onClick={props.onCancel} size="sm" type="button" variant="ghost">
          Cancel
        </OctantButton>
        <OctantButton size="sm" type="submit">
          Review
        </OctantButton>
      </div>
    </form>
  );
}

function AttachForm(props: {
  readonly adapters: ReadonlyArray<CodeDebugAdapterSummary>;
  readonly draft: AttachDraft;
  readonly message?: string;
  readonly pending: string | undefined;
  readonly onAttach: (draft: AttachDraft) => void;
  readonly onCancel: () => void;
}) {
  const attachAdapters = props.adapters.filter((adapter) => (adapter.attachModes?.length ?? 0) > 0);
  const [draft, setDraft] = useState(props.draft);
  const ids = {
    heading: useId(),
    processId: useId(),
    port: useId(),
  };
  const targetField = useFocusWhenShown<HTMLInputElement>();
  const selectedAdapter = attachAdapters.find(
    (candidate) => String(candidate.adapter) === draft.adapter,
  );
  const modes: ReadonlyArray<CodeDebugAdapterAttachMode> = selectedAdapter?.attachModes ?? [
    "process",
  ];
  const activeMode: CodeDebugAdapterAttachMode = modes.includes(draft.mode)
    ? draft.mode
    : (modes[0] ?? "process");
  const change = (patch: Partial<AttachDraft>) => setDraft({ ...draft, ...patch });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.onAttach({ ...draft, mode: activeMode });
  };
  return (
    <form aria-labelledby={ids.heading} className="run-debug__form" noValidate onSubmit={submit}>
      <h3 className="run-debug__heading" id={ids.heading}>
        Attach to running process
      </h3>
      <div className="run-debug__field">
        <span aria-hidden="true">Adapter</span>
        <OctantSelectField
          aria-label="Adapter"
          onValueChange={(adapter) => {
            const next = attachAdapters.find((candidate) => String(candidate.adapter) === adapter);
            const nextModes = next?.attachModes ?? ["process"];
            change({
              adapter,
              mode: nextModes.includes(draft.mode) ? draft.mode : (nextModes[0] ?? "process"),
            });
          }}
          options={attachAdapters.map((adapter) => ({
            id: String(adapter.adapter),
            label: adapterName(attachAdapters, String(adapter.adapter)),
          }))}
          value={draft.adapter}
        />
      </div>
      {modes.length > 1 ? (
        <div className="run-debug__field">
          <span aria-hidden="true">Attach by</span>
          <OctantSelectField
            aria-label="Attach by"
            onValueChange={(mode) => change({ mode: mode === "port" ? "port" : "process" })}
            options={[
              { id: "process", label: "Process ID (PID)" },
              { id: "port", label: "Loopback port" },
            ]}
            value={activeMode}
          />
        </div>
      ) : null}
      {activeMode === "process" ? (
        <label className="run-debug__field" htmlFor={ids.processId}>
          <span>Process ID (PID)</span>
          <OctantInput
            autoComplete="off"
            id={ids.processId}
            inputMode="numeric"
            onChange={(event) => change({ processId: event.currentTarget.value })}
            placeholder="12345"
            ref={targetField}
            spellCheck={false}
            value={draft.processId}
          />
        </label>
      ) : (
        <>
          <div className="run-debug__field">
            <span aria-hidden="true">Loopback address</span>
            <OctantSelectField
              aria-label="Loopback address"
              onValueChange={(host) =>
                change({
                  host: host === "localhost" || host === "::1" ? host : "127.0.0.1",
                })
              }
              options={[
                { id: "127.0.0.1", label: "127.0.0.1" },
                { id: "localhost", label: "localhost" },
                { id: "::1", label: "::1" },
              ]}
              value={draft.host}
            />
          </div>
          <label className="run-debug__field" htmlFor={ids.port}>
            <span>Loopback port</span>
            <OctantInput
              autoComplete="off"
              id={ids.port}
              inputMode="numeric"
              onChange={(event) => change({ port: event.currentTarget.value })}
              placeholder="9229"
              ref={targetField}
              spellCheck={false}
              value={draft.port}
            />
          </label>
        </>
      )}
      <p className="run-debug__hint">
        Runs the adapter outside Octant&apos;s sandbox at Full access for a process inside this
        checkout. Detaching leaves the process running.
      </p>
      {props.message === undefined ? null : (
        <OctantAlert tone="warning">{props.message}</OctantAlert>
      )}
      <div className="run-debug__card-actions">
        <OctantButton onClick={props.onCancel} size="sm" type="button" variant="ghost">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={props.pending !== undefined}
          focusableWhenDisabled
          size="sm"
          type="submit"
        >
          <Plug aria-hidden="true" size={16} />
          {props.pending === "attach" ? "Attaching…" : "Attach"}
        </OctantButton>
      </div>
    </form>
  );
}

/**
 * What confirming allows, in full, before the person allows it: the card is
 * the shell-command approval for this configuration.
 */
function ConfirmationCard(props: {
  readonly adapters: ReadonlyArray<CodeDebugAdapterSummary>;
  readonly configuration: CodeDebugConfiguration;
  readonly unusedFields?: ReadonlyArray<string>;
  readonly pending: string | undefined;
  readonly onConfirm: (scope: CodeDebugApprovalScope) => void;
  readonly onStart?: () => void;
  readonly onBack: () => void;
}) {
  const headingId = useId();
  const heading = useFocusWhenShown<HTMLHeadingElement>();
  const { configuration } = props;
  return (
    <section aria-labelledby={headingId} className="run-debug__card run-debug__confirm">
      <h3 className="run-debug__card-title" id={headingId} ref={heading} tabIndex={-1}>
        Confirm “{configuration.name}”
      </h3>
      <p className="run-debug__card-lede">
        Confirming lets you start this program from this panel. It runs confined to this checkout,
        reaching only the hosts this thread's network rules allow, and never in Plan, for a paired
        device, or for an agent.
      </p>
      <dl className="run-debug__facts">
        <dt>Adapter</dt>
        <dd>{adapterIdentity(props.adapters, String(configuration.adapter))}</dd>
        <dt>Program</dt>
        <dd>
          <code>{configuration.program}</code>
        </dd>
        <dt>Arguments</dt>
        <dd>
          {configuration.args.length === 0 ? (
            "None"
          ) : (
            <ul>
              {configuration.args.map((argument, index) => (
                <li key={index}>
                  <code>{argument}</code>
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Working folder</dt>
        <dd>
          {configuration.cwd === undefined ? (
            "The checkout's root"
          ) : (
            <code>{configuration.cwd}</code>
          )}
        </dd>
        <dt>Environment</dt>
        <dd>
          {configuration.env.length === 0 ? (
            "None"
          ) : (
            <ul>
              {configuration.env.map((entry) => (
                <li key={String(entry.key)}>
                  <code>
                    {entry.key}={entry.value}
                  </code>
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Pause at first line</dt>
        <dd>{configuration.stopOnEntry ? "Yes" : "No"}</dd>
        {props.unusedFields === undefined || props.unusedFields.length === 0 ? null : (
          <>
            <dt>Octant does not use</dt>
            <dd>
              <ul>
                {props.unusedFields.map((field) => (
                  <li key={field}>
                    <code>{field}</code>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      <p className="run-debug__hint">
        The arguments and environment values are kept in this Project's record of what you allowed
        to run. Editing the configuration, or any change to its adapter, asks again.
      </p>
      <div className="run-debug__card-actions">
        <OctantButton onClick={props.onBack} size="sm" type="button" variant="ghost">
          Back
        </OctantButton>
        {props.onStart === undefined ? null : (
          <OctantButton
            aria-label={`Start ${configuration.name}`}
            disabled={props.pending !== undefined}
            focusableWhenDisabled
            onClick={props.onStart}
            size="sm"
            type="button"
          >
            <Play aria-hidden="true" size={16} />
            {props.pending === "start" ? "Starting…" : "Start"}
          </OctantButton>
        )}
        <OctantButton
          disabled={props.pending !== undefined}
          focusableWhenDisabled
          onClick={() => props.onConfirm("checkout")}
          size="sm"
          type="button"
          variant="secondary"
        >
          Allow in this checkout
        </OctantButton>
        <OctantButton
          disabled={props.pending !== undefined}
          focusableWhenDisabled
          onClick={() => props.onConfirm("project")}
          size="sm"
          type="button"
          variant="secondary"
        >
          Allow in this Project
        </OctantButton>
      </div>
    </section>
  );
}
