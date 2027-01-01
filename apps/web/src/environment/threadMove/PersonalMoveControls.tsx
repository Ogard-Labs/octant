import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { directTransport } from "./directMoveTransport";
import { MoveLinkReview } from "../../host/MoveLinkReview";
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeHostId } from "@octant/contracts/host";
import { AddRepositoryToComputerContext } from "../../projects/addRepositoryToComputerContext";
import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import {
  movedMessageCharacterLimit,
  movedMessageFits,
  movedThreadRoute,
  MOVE_CONTINUATION,
  moveCanContinue,
  moveMessageKey,
} from "@octant/domain/thread-move-prompt";
import { AskAnswer, OctantApprovalCard } from "../../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import type { HostFederationStack } from "../../host/useHostFederationLifecycle";
import { continuationLink } from "../../continuity/continuationLink";
import { useHostFederationStack } from "../../host/useHostFederationLifecycle";
import { getInjectedHostBridge } from "../../shell/hostBridge";
import { openExternalUrl } from "../../shell/openExternalUrl";
import { OctantButton } from "../../ui/base/OctantButton";
import { ArrowRight } from "../../ui/icons";
import { EnvironmentTile } from "../EnvironmentGroup";
import { MoveProjectPicker } from "./MoveProjectPicker";
import { MoveContentReview } from "./MoveContentReview";
import type { PersonalMoveControl } from "./usePersonalMove";

const GitHandover = lazy(() => import("./GitHandover"));

export function PersonalMoveControls({
  transfer,
  mode,
}: {
  readonly mode: ThreadRoute;
  readonly transfer: PersonalMoveControl;
}) {
  const federation = useHostFederationStack();
  const { result, run, busy, uncertain } = transfer;
  const back = (
    <OctantButton
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => (transfer.inline ? transfer.openInline?.() : void run({ kind: "inspect" }))}
    >
      Back
    </OctantButton>
  );
  if (uncertain)
    return (
      <div className="environment-move__review" role="status">
        Octant lost contact. Check the move before shutting down.
        <OctantButton
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void run({ kind: "inspect" })}
        >
          Check move
        </OctantButton>
      </div>
    );
  if (transfer.preparingPrompt)
    return (
      <div className="environment-move__review" role="status">
        Checking what moves…
      </div>
    );
  if (!result) return null;
  if (result.status === "available")
    return (
      <>
        {result.computers.map(({ memberId, name }) => (
          <OctantButton
            key={memberId}
            className="environment-row environment-link window-no-drag"
            type="button"
            variant="bare"
            disabled={busy}
            onClick={() => void run({ kind: "preview", destination: memberId })}
          >
            <EnvironmentTile icon={ArrowRight} />
            <span className="environment-move__name">
              {result.previousComputer === memberId ? "Move back to " : "Move to "}
              {name}…
            </span>
          </OctantButton>
        ))}
        <MoveLinkReview
          available={result.computers.map((item) => item.memberId)}
          onReady={() => void run({ kind: "inspect" })}
        />
      </>
    );
  if (result.status === "preview")
    return (
      <div className="environment-move__review" aria-live="polite" aria-busy={busy}>
        <ConfirmMove
          key={moveMessageKey(result)}
          preview={result}
          transfer={transfer}
          back={back}
          stack={mode === movedThreadRoute(result) ? federation : undefined}
        />
      </div>
    );
  const link = () => {
    if (
      result.status !== "complete" ||
      !federation?.transports.remoteTransportFor(result.destination)
    )
      return;
    const slot = federation.transports.get(result.destination);
    if (slot?.kind !== "remote" || !slot.origin || String(slot.hostId) !== result.destination)
      return;
    return continuationLink(slot.origin, mode, result.destinationThreadId);
  };
  return (
    <div className="environment-move__review" aria-live="polite" aria-busy={busy}>
      {result.status === "refused" ? (
        <>
          {result.message}
          {mode === THREAD_ROUTE.checkout &&
            result.setup &&
            directTransport(federation, result.setup.destination) && (
              <SetupProject setup={result.setup} transfer={transfer} />
            )}
          {mode === THREAD_ROUTE.checkout && transfer.handover ? null : back}
        </>
      ) : null}
      {mode === THREAD_ROUTE.checkout && transfer.handover && (
        <Suspense fallback={back}>
          <GitHandover transfer={transfer} target={transfer.handover} back={back} />
        </Suspense>
      )}
      {result.status === "projects" ||
      (mode === THREAD_ROUTE.folder && result.status === "scratch") ? (
        <>
          <MoveProjectPicker
            result={result}
            disabled={busy}
            onChoose={(projectChoice) =>
              void run({ kind: "preview", destination: result.destination, projectChoice })
            }
          />
          {back}
        </>
      ) : null}
      {result.status === "pending" ? (
        <>
          {result.projectTerminalChanged ? (
            <span>Project terminal activity changed. Cancel the move and review it again.</span>
          ) : result.schedulesChanged ? (
            <span>Schedules changed. Cancel the move and review it again.</span>
          ) : (
            <span>
              Waiting for {result.name}. Keep this computer on until the move is confirmed.
            </span>
          )}
          <div className="environment-move__actions">
            {result.canCancel ? (
              <OctantButton
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void run({ kind: "cancel" })}
              >
                Cancel move
              </OctantButton>
            ) : null}
            <OctantButton
              size="sm"
              disabled={busy || result.schedulesChanged || result.projectTerminalChanged}
              onClick={() => void run({ kind: "retry" })}
            >
              Retry
            </OctantButton>
          </div>
        </>
      ) : null}
      {result.status === "complete" ? (
        <>
          <span>{transfer.notice}</span>
          {transfer.continuation === "accepted" ? (
            <span>Your next message was accepted on {result.name}.</span>
          ) : transfer.continuation === "unconfirmed" ? (
            <span>
              The next message wasn’t confirmed. Check the conversation on {result.name} before
              sending again.
            </span>
          ) : null}
          {link() === undefined ? null : (
            <OctantButton
              size="sm"
              variant="secondary"
              onClick={() => {
                const url = link();
                if (url) openExternalUrl(getInjectedHostBridge(), url);
              }}
            >
              Open there
            </OctantButton>
          )}
        </>
      ) : null}
    </div>
  );
}

function SetupProject({
  setup,
  transfer,
}: {
  readonly setup: NonNullable<Extract<PersonalMoveResult, { status: "refused" }>["setup"]>;
  readonly transfer: PersonalMoveControl;
}) {
  const open = useContext(AddRepositoryToComputerContext);
  const { run, busy } = transfer;
  const current = useRef<typeof setup | undefined>(undefined);
  useEffect(() => {
    current.current = setup;
    return () => {
      current.current = undefined;
    };
  }, [setup]);
  if (!open) return null;
  const { projectId, destination, name } = setup;
  return (
    <OctantButton
      size="sm"
      disabled={busy}
      onClick={() =>
        open({
          projectId: decodeProjectId(projectId),
          destinationHostId: decodeHostId(destination),
          onAdded: () => {
            if (current.current === setup) void run({ kind: "preview", destination });
          },
        })
      }
    >
      Add Project to {name}…
    </OctantButton>
  );
}

export function ConfirmMove({
  preview,
  transfer,
  stack,
  back,
  picker,
}: {
  readonly preview: Extract<PersonalMoveResult, { status: "preview" }>;
  readonly transfer: PersonalMoveControl;
  readonly stack: HostFederationStack | undefined;
  readonly back: ReactNode;
  readonly picker?: ReactNode;
}) {
  const summaryCostId = useId();
  const [summaryReview, setSummaryReview] = useState<string>();
  const summary =
    preview.canSummarize &&
    preview.summaryProvider &&
    preview.summaryModel &&
    (preview.folder || preview.checkout)
      ? JSON.stringify([preview.review, preview.summaryProvider, preview.summaryModel])
      : undefined;
  const summarize = !!summary && summaryReview === summary;
  const { busy, run } = transfer;
  const { destination, review } = preview;
  const requested = transfer.continueAt === destination;
  const supported = moveCanContinue(preview);
  const ready = supported && !!directTransport(stack, destination);
  const { message } = transfer;
  const continuing = supported && (message?.draft?.continuing ?? requested);
  const prompt = message?.draft?.prompt ?? (requested ? MOVE_CONTINUATION : "");
  const maxLength = movedMessageCharacterLimit(preview);
  const instruction = prompt.trim();
  const exceedsLimit = !movedMessageFits(preview, instruction);
  const selected = {
    destination,
    ...(preview.projectChoice ? { projectChoice: preview.projectChoice } : {}),
    ...(preview.selectedUntracked ? { selectedUntracked: preview.selectedUntracked } : {}),
  };
  const ask = preview.phoneRequired && !preview.phoneRequestId;
  function confirm() {
    if (ask) return void run({ kind: "preview", ...selected, askPhone: review });
    const action = {
      kind: "confirm" as const,
      ...selected,
      review,
      ...(preview.phoneRequestId ? { phoneRequestId: preview.phoneRequestId } : {}),
      ...(summarize ? { summarize: true as const } : {}),
    };
    if (!continuing) return void run(action);
    if (!ready || !instruction || exceedsLimit) return;
    void run(action, {
      mode: movedThreadRoute(preview),
      send: async (threadId, next, signal) => {
        const { sendMovedMessage } =
          await import("@octant/client-runtime/thread-move-request-client");
        return sendMovedMessage({
          transport: () => directTransport(stack, destination),
          preview,
          threadId,
          next,
          instruction,
          signal,
        });
      },
    });
  }
  const content = (
    <>
      <MoveContentReview
        foldFiles={Boolean(picker)}
        projectInPicker={Boolean(picker && transfer.projects)}
        result={preview}
        disabled={busy}
        onReview={(action) => void run(action)}
      />
      {(!picker || !continuing) && (
        <span>
          {preview.providerName} · {preview.model}
        </span>
      )}
      <span>This copy becomes read-only. Sign-ins, memory and tool activity stay here.</span>
      {preview.phoneRequired ? (
        <span>
          {ask
            ? "This computer requires phone confirmation. Asking sends the thread title for review."
            : "Open Threads on the selected phone, or Overview on an iPad, and approve this thread within five minutes. Then confirm the move here."}
        </span>
      ) : null}
      {summary ? (
        <>
          <label className="environment-move__actions">
            <OctantCheckbox
              aria-describedby={summaryCostId}
              checked={summarize}
              disabled={busy}
              onChange={(event) => setSummaryReview(event.target.checked ? summary : undefined)}
            />
            Ask the agent to summarize
          </label>
          <span id={summaryCostId}>
            Octant prepares a note for the agent at no charge. If selected,{" "}
            {preview.summaryProvider} · {preview.summaryModel} will run one summary turn on this
            computer. This may incur charges.
          </span>
        </>
      ) : null}
      {ready || continuing ? (
        <label className="environment-move__actions">
          <OctantCheckbox
            checked={continuing}
            disabled={busy}
            onChange={(event) => message?.change({ continuing: event.target.checked, prompt })}
          />
          Continue with one message
        </label>
      ) : null}
      {continuing ? (
        <>
          <span>
            {preview.name} will send one message using {preview.providerName} · {preview.model}.
            This may incur charges.
          </span>
          <OctantTextarea
            aria-label="Next message"
            placeholder="Next message"
            disabled={busy}
            value={prompt}
            maxLength={maxLength}
            rows={3}
            onChange={(event) => message?.change({ continuing, prompt: event.target.value })}
          />
          {preview.checkout && exceedsLimit ? (
            <span>Shorten the next message to 64 KiB or less.</span>
          ) : null}
          {!ready && (
            <span>
              Connect directly to {preview.name} or turn off continuation to move and pause.
            </span>
          )}
        </>
      ) : (
        <span>
          {requested && !supported
            ? preview.attachmentReview?.length
              ? "Moves with attachments pause. Send your next message on " + preview.name + "."
              : preview.name + " can only receive a paused thread. Send your next message there."
            : "The new session waits for your next message."}
        </span>
      )}
    </>
  );
  const disabled = busy || (!ask && continuing && (!ready || !instruction || exceedsLimit));
  const label = busy
    ? transfer.checking
      ? "Checking…"
      : "Moving…"
    : ask
      ? "Ask phone"
      : continuing
        ? "Move and continue"
        : ready || requested
          ? "Move and pause"
          : "Move conversation";
  const title = "Move to " + preview.name + "?";
  if (picker)
    return (
      <OctantApprovalCard
        kind="proposal"
        label="Move a thread"
        summary={title}
        actions={
          <>
            {back}
            <AskAnswer tone="proceed" grantsAccess disabled={disabled} onClick={confirm}>
              {label}
            </AskAnswer>
          </>
        }
      >
        <div className="environment-move__review" aria-live="polite" aria-busy={busy}>
          {picker}
          {content}
        </div>
      </OctantApprovalCard>
    );
  return (
    <>
      <strong>{title}</strong>
      {content}
      <div className="environment-move__actions">
        {back}
        <OctantButton size="sm" disabled={disabled} onClick={confirm}>
          {label}
        </OctantButton>
      </div>
    </>
  );
}
