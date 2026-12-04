import {
  decodeImageGenerationGenerateOffer,
  decodeImageGenerationSaveOffer,
  type ImageGenerationGenerateOffer,
  type ImageGenerationSaveOffer,
} from "@octant/contracts";
import { imageOfferModelChoices } from "@octant/client-runtime/service-offer-choices";
import { useId, useState } from "react";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { strictOfferCard, type OfferCardProps } from "../offers/strictOfferCard";

export const ImageGenerateOfferCard = strictOfferCard(
  decodeImageGenerationGenerateOffer,
  GenerateCard,
);
export const ImageSaveOfferCard = strictOfferCard(decodeImageGenerationSaveOffer, SaveCard);

function SaveCard({
  offer: pending,
  busy,
  decide: answer,
  error,
}: OfferCardProps<ImageGenerationSaveOffer>) {
  const decide = (decision: "save" | "cancel") => answer({ offerId: pending.offerId, decision });
  const iconSet = pending.fileCount;
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => void decide("cancel")} tone="way-out">
            Don't save
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("save")} tone="proceed">
            Save
          </AskAnswer>
        </>
      }
      context={
        <AskWell
          label={iconSet === undefined ? "The file it would write" : "The directory it would write"}
          text={pending.relativePath}
        />
      }
      detail={
        iconSet === undefined
          ? "The agent wants to save an image this thread generated in the folder it works in. An existing file is never replaced."
          : "The agent wants to resize an image this thread generated into icons in the folder it works in. If any of the files already exists, nothing is written."
      }
      error={error}
      kind="proposal"
      label={iconSet === undefined ? "Image save request" : "Icon set save request"}
      summary={
        iconSet === undefined
          ? "Save this image as a new file?"
          : `Save an icon set as ${iconSet} new files in this directory?`
      }
    />
  );
}

function GenerateCard(props: OfferCardProps<ImageGenerationGenerateOffer>) {
  const { offer: pending, busy } = props;
  const [selected, setSelected] = useState<string>();
  const [remember, setRemember] = useState(false);
  const rememberId = useId();
  const references = pending.references;
  const choices = imageOfferModelChoices(
    props.profiles,
    pending.suggested,
    references !== undefined,
  );
  const choice = choices.find((candidate) => candidate.id === selected) ?? choices[0];
  const title = pending.revision
    ? "Revise this image with an image model?"
    : "Generate this image?";

  function decide(decision: "generate" | "agent-draws" | "cancel") {
    if (decision !== "generate") {
      props.decide({ offerId: pending.offerId, decision });
    } else if (choice !== undefined) {
      props.decide({
        offerId: pending.offerId,
        decision,
        profileInstanceId: choice.profileInstanceId,
        modelId: choice.modelId,
        rememberForThread: references === undefined && remember,
        ...(references === undefined ? {} : { referenceImagesConfirmed: true }),
      });
    }
  }

  return (
    <OctantApprovalCard
      actions={
        // Cancelling spends nothing and draws nothing; letting the agent draw
        // it is a further choice that still gets a picture, so it is quiet.
        <>
          <AskAnswer
            aria-label="Cancel image generation"
            disabled={busy}
            onClick={() => void decide("cancel")}
            tone="way-out"
          >
            Cancel
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("agent-draws")} tone="quiet">
            Let the agent draw it
          </AskAnswer>
          <AskAnswer
            disabled={busy || choice === undefined}
            onClick={() => void decide("generate")}
            tone="proceed"
          >
            Generate
          </AskAnswer>
        </>
      }
      context={<AskWell label="The picture it asks for" text={pending.prompt} />}
      detail={`An image model gives a far better picture than one the agent draws as SVG. It is billed to the image provider you set up${pending.variantCount > 1 ? `, ${String(pending.variantCount)} images` : ""}.`}
      error={props.error}
      kind="proposal"
      label="Image generation request"
      summary={title}
    >
      {references === undefined ? null : (
        <div className="oct-row-detail">
          <p>These images will be sent to the selected image provider:</p>
          <ul>
            {references.map((reference, index) => (
              <li key={index}>
                {reference.label}
                {reference.signedIn === true ? " (signed-in page)" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <OctantSelectField
          aria-label="Image model"
          disabled={busy}
          onValueChange={setSelected}
          options={choices.map((candidate) => ({ id: candidate.id, label: candidate.label }))}
          value={choice?.id ?? ""}
        />
        {references === undefined ? (
          <label className="oct-row-detail" htmlFor={rememberId}>
            <OctantCheckbox
              checked={remember}
              disabled={busy}
              id={rememberId}
              onChange={(event) => setRemember(event.currentTarget.checked)}
            />{" "}
            {props.keptIn === "project"
              ? "Don't ask again in this Project"
              : "Don't ask again in this thread"}
          </label>
        ) : null}
      </div>
    </OctantApprovalCard>
  );
}
