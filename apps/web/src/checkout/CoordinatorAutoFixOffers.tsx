import type { CheckoutThreadClient } from "@octant/client-runtime";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  type CodeProjectPullRequestSwitchTarget,
  type ThreadId,
} from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  AUTO_FIX_OFFER,
  pullRequestHandoffLines,
  pullRequestOfferTarget,
} from "@octant/domain/code-pull-request-switch-policy";
import { useCallback, useRef, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { onFirstPress, preventPermissionEnter } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { GitPullRequest } from "../ui/icons";
import { startAutoFix, type AutoFixOfferClient } from "./AutoFixOffer";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";
import "./coordinator-auto-fix-offers.css";

export type CoordinatorAutoFixClient = AutoFixOfferClient &
  Pick<CheckoutThreadClient, "readFollowUp">;

export interface CoordinatorAutoFixOffersProps {
  readonly client: CoordinatorAutoFixClient;
  readonly workers: ReadonlyArray<CoordinatorWorkerRow>;
  readonly mayStartAutoFix: boolean;
  readonly onOpenWorker: (threadId: string) => void;
  /** Takes the offer out of the worker's own Pull request updates. */
  readonly onDismissLine: (threadId: ThreadId, line: string) => Promise<boolean>;
  /** Where the conversation stands: what was started is said until it goes on. */
  readonly conversationAt: string | undefined;
}

/** One worker's open offer, as its own thread shows it. */
interface WorkerOffer {
  readonly threadId: ThreadId;
  readonly line: string;
  readonly target: CodeProjectPullRequestSwitchTarget;
  readonly attempts: number;
}

const offerKey = (offer: WorkerOffer) => `${String(offer.threadId)} ${offer.line}`;

const pullRequestName = (target: Omit<CodeProjectPullRequestSwitchTarget, "projectId">) =>
  `${target.repositoryOwner}/${target.repositoryName}#${String(target.number)}`;

/** The offers a worker's own Pull request updates still hold on its open pull requests. */
async function workerOffers(
  client: CoordinatorAutoFixClient,
  worker: CoordinatorWorkerRow,
): Promise<ReadonlyArray<WorkerOffer>> {
  const threadId = decodeThreadId(worker.threadId);
  const { followUp } = await client.readFollowUp(threadId);
  if (followUp?.state !== "open" || followUp.origin !== "automatic") return [];
  const offers = await Promise.all(
    pullRequestHandoffLines(followUp.reason).map(async (line): Promise<WorkerOffer | undefined> => {
      const offered = line.endsWith(` ${AUTO_FIX_OFFER}`)
        ? pullRequestOfferTarget(line)
        : undefined;
      const open =
        offered &&
        worker.openPullRequests?.find(
          (identity) =>
            pullRequestName(identity).toLowerCase() === pullRequestName(offered).toLowerCase(),
        );
      if (offered === undefined || open === undefined) return undefined;
      const target = { projectId: open.projectId, ...offered };
      // The host validates a start even when this read failed.
      const switches = await client
        .queryProjectPullRequestSwitches?.(target)
        .catch(() => undefined);
      return switches?.autoFix.status === "on"
        ? undefined
        : {
            threadId,
            line,
            target,
            attempts: switches?.autoFixAttempts ?? CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
          };
    }),
  );
  return offers.filter((offer) => offer !== undefined);
}

/**
 * The Auto-fix offers the coordinator's workers still have open, gathered at
 * the end of its transcript so the person need not open each worker. They are
 * the workers' own offers: starting or dismissing one here answers it there,
 * and nothing starts until the person clicks. Each start asks the host for that
 * worker's own thread, as the worker's offer does.
 */
export function CoordinatorAutoFixOffers(props: CoordinatorAutoFixOffersProps) {
  const { client, conversationAt } = props;
  const workers = props.workers.filter(
    (row) => row.state !== "settled" && row.openPullRequests !== undefined,
  );
  const shown = useRef(workers);
  shown.current = workers;
  const [offers, setOffers] = useState<ReadonlyArray<WorkerOffer>>([]);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(new Map());
  const [started, setStarted] = useState<{
    readonly at: string | undefined;
    readonly names: ReadonlyArray<string>;
  }>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const conversationNow = useRef(conversationAt);
  conversationNow.current = conversationAt;
  const open = offers.flatMap((offer) => {
    const worker = workers.find((row) => row.threadId === String(offer.threadId));
    return worker === undefined || answered.has(offerKey(offer))
      ? []
      : [{ offer, title: worker.title }];
  });

  // The rows are built anew with every read of the thread list, so what is
  // read here hangs on which pull requests are open and not on the rows.
  const asked = workers
    .map((row) => [row.threadId, ...(row.openPullRequests ?? []).map(pullRequestName)].join(" "))
    .sort()
    .join("\n");
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      const read = await Promise.all(
        shown.current.map(async (worker) => ({
          threadId: worker.threadId,
          offers: await workerOffers(client, worker).catch(() => undefined),
        })),
      );
      if (signal.aborted) return;
      // A worker whose read failed keeps what it last offered.
      setOffers((current) =>
        read.flatMap(
          (worker) =>
            worker.offers ?? current.filter((offer) => String(offer.threadId) === worker.threadId),
        ),
      );
    },
    [client, asked],
  );
  const revision = useThreadActivityRevision("threadFollowUps");
  // The window hears of a changed follow-up, and not of Auto-fix turned on from
  // the pull request itself. So what stands here is asked about again.
  useVisibleRefresh(
    refresh,
    revision,
    revision === undefined || open.length > 0 ? THREAD_ACTIVITY_RECOVERY_MS : undefined,
  );

  const mayStart = props.mayStartAutoFix && client.setProjectPullRequestAutoFix !== undefined;
  const receipt = started !== undefined && started.at === conversationAt ? started : undefined;

  async function answer(chosen: ReadonlyArray<WorkerOffer>, start: boolean) {
    if (running.current || !mayStart) return;
    running.current = true;
    setBusy(true);
    const asking = new Set(chosen.map(offerKey));
    setRefusals((current) => new Map([...current].filter(([key]) => !asking.has(key))));
    const refuse = (offer: WorkerOffer, why: string) =>
      setRefusals((current) => new Map(current).set(offerKey(offer), why));
    const names = [...(receipt?.names ?? [])];
    // One at a time: a refusal on one leaves the rest to start.
    for (const offer of chosen) {
      if (start) {
        const refusal = await startAutoFix(client, offer.target, offer.threadId);
        if (refusal !== undefined) {
          refuse(offer, refusal);
          continue;
        }
        names.push(pullRequestName(offer.target));
        // A message may have arrived since the click; what started is said after it.
        setStarted({ at: conversationNow.current, names: [...names] });
      }
      const dismissed = await props.onDismissLine(offer.threadId, offer.line).catch(() => false);
      // A started one is answered whatever became of its line.
      if (start || dismissed) setAnswered((current) => new Set(current).add(offerKey(offer)));
      else refuse(offer, "Octant could not dismiss the offer.");
    }
    running.current = false;
    setBusy(false);
  }

  const [first] = open;
  if (first === undefined && receipt === undefined) return null;
  return (
    <section aria-label="Workers' pull requests" className="reply-card worker-offers thread-column">
      {first === undefined ? null : (
        <>
          <p className="reply-card__head">
            <GitPullRequest aria-hidden="true" size={16} />
            <strong className="reply-card__title">
              {open.length === 1
                ? `Watch #${String(first.offer.target.number)} and fix failing checks?`
                : `Watch ${String(open.length)} pull requests and fix failing checks?`}
            </strong>
          </p>
          <div className="reply-card__body">
            <p>
              Auto-fix wakes the worker when a required check fails, a review thread opens or the
              branch conflicts with its base, at most {first.offer.attempts} times for each failure.
              You can turn it off from the pull request.
            </p>
            {mayStart ? null : (
              <p>Start it from this computer's Octant window or a device you paired at Full.</p>
            )}
          </div>
          <ul className="reply-card__rows">
            {open.map(({ offer, title }) => {
              const name = pullRequestName(offer.target);
              const refusal = refusals.get(offerKey(offer));
              return (
                <li className="reply-card__row worker-offer" key={offerKey(offer)}>
                  <span className="worker-offer__worker">
                    <OctantButton
                      className="worker-offer__title"
                      onClick={() => props.onOpenWorker(String(offer.threadId))}
                      size={null}
                      title={`${title}\n${name}`}
                      type="button"
                      variant="link"
                    >
                      <span>{title}</span>
                    </OctantButton>
                    <span className="worker-offer__number">#{offer.target.number}</span>
                  </span>
                  {mayStart ? (
                    <span className="reply-card__answers">
                      <OctantButton
                        aria-label={`Not now for ${name}`}
                        disabled={busy}
                        onClick={onFirstPress(() => void answer([offer], false))}
                        type="button"
                        variant="ghost"
                      >
                        Not now
                      </OctantButton>
                      <OctantButton
                        aria-label={`Start Auto-fix for ${name}`}
                        disabled={busy}
                        onClick={onFirstPress(() => void answer([offer], true))}
                        onKeyDown={preventPermissionEnter}
                        type="button"
                        variant="secondary"
                      >
                        Start Auto-fix
                      </OctantButton>
                    </span>
                  ) : null}
                  {refusal === undefined ? null : (
                    <span className="worker-offer__refusal" role="status">
                      {refusal}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {mayStart && open.length > 1 ? (
            <div className="reply-card__foot">
              <OctantButton
                disabled={busy}
                onClick={() =>
                  void answer(
                    open.map(({ offer }) => offer),
                    true,
                  )
                }
                onKeyDown={preventPermissionEnter}
                type="button"
                variant="secondary"
              >
                Start Auto-fix for all {open.length}
              </OctantButton>
            </div>
          ) : null}
        </>
      )}
      {receipt === undefined ? null : (
        <p className="worker-offers__started" role="status">
          Auto-fix is on for {receipt.names.join(", ")}.
        </p>
      )}
    </section>
  );
}
