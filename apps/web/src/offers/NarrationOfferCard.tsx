import { useId, useState } from "react";
import { decodeNarrationOffer, type NarrationOffer } from "@octant/contracts";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { strictOfferCard, type OfferCardProps } from "./strictOfferCard";

export const NarrationOfferCard = strictOfferCard(decodeNarrationOffer, NarrationCard);

function NarrationCard({ offer, busy, decide, error }: OfferCardProps<NarrationOffer>) {
  const [remember, setRemember] = useState(false);
  const id = useId();
  const truncated = offer.characters > offer.excerpt.length;
  const canRemember = offer.canRemember !== false;
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => decide({ decision: "cancel", offerId: offer.offerId })}
            tone="way-out"
          >
            Don't narrate
          </AskAnswer>
          <AskAnswer
            disabled={busy}
            onClick={() =>
              decide({
                decision: "narrate",
                offerId: offer.offerId,
                rememberForThread: canRemember && remember,
              })
            }
            tone="proceed"
          >
            Narrate
          </AskAnswer>
        </>
      }
      context={
        <AskWell
          label="The text it would narrate"
          text={`${offer.excerpt}${truncated ? "…" : ""}`}
        />
      }
      detail={`Saves to ${offer.relativePath} (${offer.format}, never replaces an existing file) · ${offer.characters.toLocaleString()} ${offer.characters === 1 ? "character" : "characters"} · Voice ${offer.voice} on ${offer.endpointName} (${offer.modelId}). Your provider may charge for synthesis.`}
      error={error}
      kind="proposal"
      label="Narration request"
      summary="Narrate this text to an audio file?"
    >
      {canRemember ? (
        <label className="oct-row-detail" htmlFor={id}>
          <OctantCheckbox
            id={id}
            disabled={busy}
            checked={remember}
            onChange={(event) => setRemember(event.currentTarget.checked)}
          />{" "}
          Don't ask again in this thread
        </label>
      ) : null}
    </OctantApprovalCard>
  );
}
