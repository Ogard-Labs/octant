import type { ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";

/** What is wrong with a model's box, under it, and the way to send a refused value again. */
export function ModelFieldProblem(props: {
  readonly id: string;
  readonly children: ReactNode;
  readonly onRetry?: () => void;
}) {
  return (
    <OctantFieldError id={props.id}>
      {props.children}
      {props.onRetry === undefined ? null : (
        <>
          {" "}
          <OctantButton onClick={props.onRetry} type="button" variant="link">
            Retry
          </OctantButton>
        </>
      )}
    </OctantFieldError>
  );
}
