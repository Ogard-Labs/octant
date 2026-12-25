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
import { MAX_CODE_OPERATION_TEXT_BYTES } from "@octant/contracts/code-operations";
import type { PersonalMoveResult } from "@octant/contracts/thread-move-requests";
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
  readonly mode: "chat" | "code" | "work";
  readonly transfer: PersonalMoveControl;
}) {
  const federation = useHostFederationStack();
  const { result, run, busy, uncertain } = transfer;
  const back = (
    <OctantButton
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => void run({ kind: "inspect" })}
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
          variant="outline"
          disabled={busy}
          onClick={() => void run({ kind: "inspect" })}
        >
          Check move
        </OctantButton>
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
          {mode === "code" &&
            result.setup &&
            directTransport(federation, result.setup.destination) && (
              <SetupProject setup={result.setup} transfer={transfer} />
            )}
          {mode === "code" && transfer.handover ? null : back}
        </>
      ) : null}
      {mode === "code" && transfer.handover && (
        <Suspense fallback={back}>
          <GitHandover transfer={transfer} target={transfer.handover} back={back} />
        </Suspense>
      )}
      {result.status === "projects" || (mode === "work" && result.status === "scratch") ? (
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
      {result.status === "preview" ? (
        <>
          <strong>Move to {result.name}?</strong>
          <MoveContentReview
            result={result}
            disabled={busy}
            onReview={(action) => void run(action)}
          />
          <span>
            {result.providerName} · {result.model}
          </span>
          <span>This copy becomes read-only. Sign-ins, memory and tool activity stay here.</span>
          <ConfirmMove
            // File selection refreshes the review. Preserve the person's draft
            // only while the checkout, Project and provider are unchanged.
            key={
              result.code
                ? JSON.stringify([result.destination, result.provider, result.model, result.code])
                : result.review
            }
            preview={result}
            transfer={transfer}
            back={back}
            stack={
              (mode === "code") !== Boolean(result.code) ||
              (mode === "work") !== Boolean(result.work)
                ? undefined
                : federation
            }
          />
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
              variant="outline"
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

function ConfirmMove({
  preview,
  transfer,
  stack,
  back,
}: {
  readonly preview: Extract<PersonalMoveResult, { status: "preview" }>;
  readonly transfer: PersonalMoveControl;
  readonly stack: HostFederationStack | undefined;
  readonly back: ReactNode;
}) {
  const summaryCostId = useId();
  const [summaryReview, setSummaryReview] = useState<string>();
  const summary =
    preview.canSummarize &&
    preview.summaryProvider &&
    preview.summaryModel &&
    (preview.work || preview.code)
      ? JSON.stringify([preview.review, preview.summaryProvider, preview.summaryModel])
      : undefined;
  const summarize = !!summary && summaryReview === summary;
  const [continuing, setContinuing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const { busy, run } = transfer;
  const { destination, review } = preview;
  const maxLength = preview.work ? 200_000 : 1_000_000;
  const instruction = prompt.trim();
  const exceedsLimit = preview.code
    ? new TextEncoder().encode(instruction).byteLength > MAX_CODE_OPERATION_TEXT_BYTES
    : instruction.length > maxLength;
  const ready =
    !preview.attachmentReview?.length &&
    (!preview.code || (preview.canContinueCode && preview.code.project.versions)) &&
    !!directTransport(stack, destination);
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
      mode: preview.code ? "code" : preview.work ? "work" : "chat",
      send: async (threadId, next, signal) => {
        if (preview.code) {
          if (!("checkoutId" in next)) return false;
          const { submitMovedCodeMessage } =
            await import("@octant/client-runtime/thread-move-request-client");
          return submitMovedCodeMessage({
            transport: () => directTransport(stack, destination),
            destination,
            threadId,
            next,
            instruction,
            signal,
          });
        }
        const transport = directTransport(stack, destination);
        if (!transport || signal.aborted) return false;
        const response = await transport.authenticatedFetch({
          method: "POST",
          path: preview.work ? "/api/work/turns" : "/api/chat/commands",
          signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            preview.work
              ? {
                  kind: "start-work-thread-turn",
                  threadId,
                  requestId: next.submissionId,
                  turnId: next.submissionId,
                  prompt: instruction,
                  expectedFirstTurn: {
                    threadVersion: next.expectedVersion,
                    projectVersion: preview.work.project.version,
                    providerVersion: preview.work.project.providerVersion,
                  },
                  authority: {
                    hostId: "local",
                    projectId: preview.work.project.projectId,
                    bindingRevisionId: preview.work.project.bindingRevisionId,
                    workingDirectory: ".",
                    confinementPosture: "project-root-confined",
                    providerInstanceId: preview.provider,
                    modelId: preview.model,
                  },
                }
              : { kind: "send-chat-turn", threadId, ...next, prompt: instruction },
          ),
        });
        if (!response.ok || !preview.work) return response.ok;
        const receipt: unknown = await response.json();
        if (
          !receipt ||
          typeof receipt !== "object" ||
          !("kind" in receipt) ||
          receipt.kind !== "accepted" ||
          !("turn" in receipt)
        )
          return false;
        const { turn } = receipt;
        return (
          !!turn &&
          typeof turn === "object" &&
          "threadId" in turn &&
          turn.threadId === threadId &&
          "requestId" in turn &&
          turn.requestId === next.submissionId &&
          "turnId" in turn &&
          turn.turnId === next.submissionId
        );
      },
    });
  }
  return (
    <>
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
            onChange={(event) => setContinuing(event.target.checked)}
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
            maxLength={preview.code ? undefined : maxLength}
            rows={3}
            onChange={(event) => setPrompt(event.target.value)}
          />
          {preview.code && exceedsLimit ? (
            <span>Shorten the next message to 64 KiB or less.</span>
          ) : null}
          {!ready && <span>Reconnect to {preview.name} or move and pause.</span>}
        </>
      ) : (
        <span>The new session waits for your next message.</span>
      )}
      <div className="environment-move__actions">
        {back}
        <OctantButton
          size="sm"
          disabled={busy || (!ask && continuing && (!ready || !instruction || exceedsLimit))}
          onClick={confirm}
        >
          {busy
            ? transfer.checking
              ? "Checking…"
              : "Moving…"
            : ask
              ? "Ask phone"
              : continuing
                ? "Move and continue"
                : ready
                  ? "Move and pause"
                  : "Move conversation"}
        </OctantButton>
      </div>
    </>
  );
}
