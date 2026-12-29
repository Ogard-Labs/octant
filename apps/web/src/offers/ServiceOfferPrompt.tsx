import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import type {
  ImageGenerationProfileView,
  ServiceOffer,
  ServiceOfferDecision,
  ServiceOfferEnvelope,
  ServiceOfferEnvelopes,
} from "@octant/contracts";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { ThreadFocusRequestContext } from "../transcript/threadAsks";
import type { ListedOfferCardProps } from "./strictOfferCard";

const ACTIVE_OFFER_POLL_MS = 500;
const IDLE_OFFER_POLL_MS = 5_000;

type ListedOfferCard = LazyExoticComponent<ComponentType<ListedOfferCardProps>>;

/**
 * Each kind's card brings its payload schema with it, when the first such
 * offer shows. A card that cannot load is set aside as an offer this build
 * cannot read is, rather than taking the thread's pane down with it; the
 * offer stays listed and waiting, and the thread's next offer is asked. The
 * next offer of that kind tries the card again, in this thread or another:
 * `lazy` alone would hold one failed load for the life of the window.
 */
function offerCard(load: () => Promise<ComponentType<ListedOfferCardProps>>) {
  const attempt = (): ListedOfferCard =>
    lazy(() =>
      load().then(
        (Card) => ({ default: Card }),
        () => {
          current = attempt();
          return { default: UnloadedCard };
        },
      ),
    );
  let current = attempt();
  return () => current;
}

/** Set aside like a refused offer, so the thread's next offer is asked. */
function UnloadedCard({ offer, refuse }: ListedOfferCardProps) {
  useLayoutEffect(() => refuse(offer.offerId), [offer.offerId, refuse]);
  return null;
}

const CARDS: Record<ServiceOffer["kind"], () => ListedOfferCard> = {
  generate: offerCard(
    async () => (await import("../image/imageOfferCards")).ImageGenerateOfferCard,
  ),
  save: offerCard(async () => (await import("../image/imageOfferCards")).ImageSaveOfferCard),
  transcribe: offerCard(
    async () => (await import("./TranscriptionOfferCard")).TranscriptionOfferCard,
  ),
  narrate: offerCard(async () => (await import("./NarrationOfferCard")).NarrationOfferCard),
  "video-generate": offerCard(
    async () => (await import("../video/videoOfferCards")).VideoGenerateOfferCard,
  ),
  "repo-lesson": offerCard(async () => (await import("./RepoLessonCard")).RepoLessonOfferCard),
  "video-save": offerCard(
    async () => (await import("../video/videoOfferCards")).VideoSaveOfferCard,
  ),
};

const CARD_KINDS: ReadonlyMap<string, () => ListedOfferCard> = new Map(Object.entries(CARDS));

export function ServiceOfferPrompt(props: {
  readonly client: ServiceOfferClient | undefined;
  readonly threadKind: ServiceOffer["threadKind"];
  readonly scopeId: ServiceOffer["scopeId"] | undefined;
  readonly keptIn: "project" | "thread";
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly turnActive: boolean;
}) {
  const { client, scopeId, threadKind, turnActive } = props;
  const [listed, setListed] = useState<ServiceOfferEnvelopes>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    readonly offerId: ServiceOffer["offerId"];
    readonly message: string;
  }>();
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const revision = useThreadActivityRevision("toolApprovals");

  useEffect(() => {
    setListed(undefined);
    setRefused(new Set());
  }, [client, scopeId, threadKind]);

  const refuse = useCallback(
    (offerId: ServiceOfferEnvelope["offerId"]) =>
      setRefused((current) => new Set([...current, String(offerId)])),
    [],
  );

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined || scopeId === undefined) return;
      try {
        const listed = await client.offers({ threadKind, scopeId });
        if (signal.aborted) return;
        setListed((current) =>
          current !== undefined && samePollingData(current, listed) ? current : listed,
        );
      } catch {
        if (!signal.aborted) setListed(undefined);
      }
    },
    [client, scopeId, threadKind],
  );
  useVisibleRefresh(
    refresh,
    revision,
    useRequestRereadMs(
      turnActive
        ? ACTIVE_OFFER_POLL_MS
        : revision === undefined
          ? IDLE_OFFER_POLL_MS
          : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );

  const focusRequestId = useContext(ThreadFocusRequestContext)?.requestId;
  // An offer this build cannot show waits for a build that can; the thread's
  // other offers are asked meanwhile.
  const eligibleOffers =
    listed?.offers.filter(
      (offer) =>
        CARD_KINDS.has(offer.kind) &&
        !refused.has(String(offer.offerId)) &&
        (offer.kind !== "repo-lesson" || client?.repoLesson !== undefined),
    ) ?? [];
  const pending =
    (focusRequestId === undefined
      ? undefined
      : eligibleOffers.find((offer) => String(offer.offerId) === focusRequestId)) ??
    eligibleOffers[0];
  const Card = pending === undefined ? undefined : CARD_KINDS.get(pending.kind)?.();
  if (
    pending === undefined ||
    Card === undefined ||
    client === undefined ||
    pending.threadKind !== threadKind ||
    String(pending.scopeId) !== String(scopeId)
  )
    return null;
  const message = failure?.offerId === pending.offerId ? failure.message : undefined;

  function forget(offerId: string) {
    setListed((current) =>
      current === undefined
        ? undefined
        : { ...current, offers: current.offers.filter((offer) => offer.offerId !== offerId) },
    );
  }

  async function decide(answer: ServiceOfferDecision) {
    if (client === undefined || busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await client.decide(answer);
      if (result.kind === "offer-refused") {
        setFailure({ offerId: answer.offerId, message: result.reason });
        return;
      }
      forget(answer.offerId);
    } catch {
      setFailure({
        offerId: answer.offerId,
        message: "Your answer could not be sent. The request is still waiting; try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  // Each kind's card is one of the cards that ask, standing in the stack
  // above the composer; a refused answer is said on the card, which stays open.
  return (
    <Suspense fallback={null}>
      <Card
        key={pending.offerId}
        offer={pending}
        profiles={listed?.imageProfiles ?? props.profiles}
        keptIn={props.keptIn}
        busy={busy}
        decide={(answer) => void decide(answer)}
        refuse={refuse}
        repoLesson={client.repoLesson}
        onAnswered={forget}
        {...(message === undefined ? {} : { error: message })}
      />
    </Suspense>
  );
}
