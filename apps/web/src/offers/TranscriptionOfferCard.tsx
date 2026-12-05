import { useId, useState } from "react";
import { decodeTranscriptionOffer, type TranscriptionOffer } from "@octant/contracts";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { strictOfferCard, type OfferCardProps } from "./strictOfferCard";

export const TranscriptionOfferCard = strictOfferCard(decodeTranscriptionOffer, TranscriptionCard);

function TranscriptionCard({ offer, busy, decide, error }: OfferCardProps<TranscriptionOffer>) {
  const [remember, setRemember] = useState(false);
  const id = useId();
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => decide({ decision: "cancel", offerId: offer.offerId })}
            tone="way-out"
          >
            Don't transcribe
          </AskAnswer>
          <AskAnswer
            disabled={busy}
            onClick={() =>
              decide({
                decision: "transcribe",
                offerId: offer.offerId,
                rememberForThread: remember,
              })
            }
            tone="proceed"
          >
            Transcribe
          </AskAnswer>
        </>
      }
      context={
        <AskWell
          label="The recording it would send"
          text={`${offer.relativePath} (${offer.sizeBytes.toLocaleString()} bytes)`}
        />
      }
      detail={`Sent to ${offer.endpointName} (${offer.modelId}). Your provider may charge for transcription.`}
      error={error}
      kind="proposal"
      label="Transcription request"
      summary="Transcribe this recording?"
    >
      <label className="oct-row-detail" htmlFor={id}>
        <OctantCheckbox
          id={id}
          disabled={busy}
          checked={remember}
          onChange={(event) => setRemember(event.currentTarget.checked)}
        />{" "}
        Don't ask again in this thread
      </label>
    </OctantApprovalCard>
  );
}
