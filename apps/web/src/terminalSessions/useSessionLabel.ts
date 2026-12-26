import { displayLabelText } from "@octant/domain/display-masking-policy";
import { useContext } from "react";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";

/** Session labels can collapse whitespace in both the row and its accessible name. */
export function useSessionLabel() {
  const scope = useContext(TranscriptDisplayMaskContext);
  return (value: string) => displayLabelText(value, scope);
}
