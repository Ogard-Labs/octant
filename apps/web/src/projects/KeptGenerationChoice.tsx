import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

export interface KeptGenerationChoiceProps {
  readonly disabled: boolean;
  readonly media: "image" | "video";
  readonly modelId: string;
  readonly onAskAgain: () => Promise<boolean> | undefined;
}

/**
 * The model a person told a thread of this Project to keep using
 * ("Don't ask again" on the generation card). Shown only while one is kept,
 * because the card is where a model is chosen; here the person takes the
 * standing permission back with one click.
 */
export function KeptGenerationChoice(props: KeptGenerationChoiceProps) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = props.media === "image" ? "Image generation" : "Video generation";
  const output = props.media === "image" ? "images" : "video clips";
  const unit = props.media === "image" ? "image" : "clip";
  // Sharing pictures asks at every level: a kept model is no permission for that.
  const fromPictures =
    props.media === "image" ? "An image made from reference images" : "A clip made from images";
  const handleAskAgain = () => {
    setPending(true);
    setFailed(false);
    void Promise.resolve()
      .then(() => props.onAskAgain())
      .then(
        (ok) => {
          if (ok === false) setFailed(true);
        },
        () => {
          setFailed(true);
        },
      )
      .finally(() => setPending(false));
  };
  return (
    <section aria-label={label} className="project-overview-inspector">
      <div className="project-overview-inspector__row">
        <div>
          <h3>{label}</h3>
          <p>
            Agents in this Project generate {output} with {props.modelId} without asking, in
            automations too. Your {props.media} provider may charge for each {unit}. {fromPictures}{" "}
            still asks you first, and threads with Plan access never generate.
          </p>
        </div>
        <OctantButton
          disabled={props.disabled || pending}
          onClick={handleAskAgain}
          size="sm"
          type="button"
          variant="secondary"
        >
          Ask again
        </OctantButton>
      </div>
      {failed ? <OctantAlert tone="danger">Couldn't change “{label}”.</OctantAlert> : null}
    </section>
  );
}
