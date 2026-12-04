import {
  decodeVideoGenerateOffer,
  decodeVideoSaveOffer,
  type VideoClipOptions,
  type VideoGenerateOffer,
  type VideoSaveOffer,
} from "@octant/contracts";
import {
  describeVideoOffer,
  videoOfferChoices,
} from "@octant/client-runtime/service-offer-choices";
import { useId, useState } from "react";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { strictOfferCard, type OfferCardProps } from "../offers/strictOfferCard";

export const VideoGenerateOfferCard = strictOfferCard(decodeVideoGenerateOffer, GenerateCard);
export const VideoSaveOfferCard = strictOfferCard(decodeVideoSaveOffer, SaveCard);

const ROLE_LABELS: Record<VideoGenerateOffer["images"][number]["role"], string> = {
  "first-frame": "First frame",
  "last-frame": "Last frame",
  reference: "Reference",
};

function GenerateCard(props: OfferCardProps<VideoGenerateOffer>) {
  const { offer: pending, busy } = props;
  const [chosen, setChosen] = useState<VideoClipOptions>();
  const [remember, setRemember] = useState(false);
  const rememberId = useId();
  const options = chosen ?? pending.options;
  const choices = videoOfferChoices(pending);
  const described = describeVideoOffer(pending, options);
  const change = (next: Partial<VideoClipOptions>) => setChosen({ ...options, ...next });

  const decide = (decision: "video-generate" | "cancel") => {
    if (decision === "cancel") {
      props.decide({ offerId: pending.offerId, decision });
      return;
    }
    props.decide({
      offerId: pending.offerId,
      decision,
      options,
      rememberForThread: pending.canRemember && remember,
    });
  };

  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => decide("cancel")} tone="way-out">
            Don't make it
          </AskAnswer>
          <AskAnswer
            disabled={busy || !described.approvable}
            onClick={() => decide("video-generate")}
            tone="proceed"
          >
            Generate
          </AskAnswer>
        </>
      }
      context={<AskWell label="The clip it asks for" text={pending.prompt} />}
      detail={`${pending.profileName} · ${pending.model.displayName}`}
      error={props.error}
      kind="proposal"
      label="Video generation request"
      summary="Make this video clip?"
    >
      {pending.images.length === 0 ? null : (
        <div className="oct-row-detail">
          <p>These images will be sent to {pending.providerName}:</p>
          <ul>
            {pending.images.map((image, index) => (
              <li key={index}>
                {ROLE_LABELS[image.role]}: {image.label}
                {image.signedIn === true ? " (signed-in page)" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <OctantSelectField
          aria-label="Clip length"
          disabled={busy || choices.durations.length < 2}
          onValueChange={(value) => change({ durationSeconds: Number(value) })}
          options={choices.durations.map((seconds) => ({
            id: String(seconds),
            label: `${String(seconds)} s`,
          }))}
          value={String(options.durationSeconds)}
        />
        <OctantSelectField
          aria-label="Resolution"
          disabled={busy || choices.resolutions.length < 2}
          onValueChange={(value) => change({ resolution: value })}
          options={choices.resolutions.map((resolution) => ({ id: resolution, label: resolution }))}
          value={options.resolution}
        />
        <OctantSelectField
          aria-label="Aspect ratio"
          disabled={busy || choices.aspectRatios.length < 2}
          onValueChange={(value) => change({ aspectRatio: value })}
          options={choices.aspectRatios.map((ratio) => ({ id: ratio, label: ratio }))}
          value={options.aspectRatio}
        />
        <OctantSelectField
          aria-label="Audio"
          disabled={busy || choices.audio.length < 2}
          onValueChange={(value) => change({ audio: value === "on" })}
          options={choices.audio.map((audio) => ({
            id: audio ? "on" : "off",
            label: audio ? "With audio" : "No audio",
          }))}
          value={options.audio ? "on" : "off"}
        />
      </div>
      <p className="oct-row-detail">{described.price}</p>
      {described.stop === undefined ? null : <p className="oct-row-detail">{described.stop}</p>}
      <p className="oct-row-detail">{described.retention}</p>
      {described.refusal === undefined ? null : (
        <p className="oct-row-detail">{described.refusal}</p>
      )}
      {pending.canRemember ? (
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
    </OctantApprovalCard>
  );
}

function SaveCard({ offer: pending, busy, decide: answer, error }: OfferCardProps<VideoSaveOffer>) {
  const decide = (decision: "video-save" | "cancel") =>
    answer({ offerId: pending.offerId, decision });
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => decide("cancel")} tone="way-out">
            Don't save
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => decide("video-save")} tone="proceed">
            Save
          </AskAnswer>
        </>
      }
      context={<AskWell label="The file it would write" text={pending.relativePath} />}
      detail={`The agent wants to save a clip this thread made in the folder it works in (${(pending.sizeBytes / 1_000_000).toFixed(1)} MB). An existing file is never replaced.`}
      error={error}
      kind="proposal"
      label="Video save request"
      summary="Save this video clip as a new file?"
    />
  );
}
