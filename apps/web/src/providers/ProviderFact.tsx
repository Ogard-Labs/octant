import type { ReactNode } from "react";

/**
 * One fact of a provider's details: its name at the start and its value on
 * the content edge, as every row in Settings reads. "Process: Running" run
 * together in two columns, beside the label and value rows of Runtime details,
 * made two fact layouts in one card.
 */
export function ProviderFact(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <span className="provider-card__fact">
      <span className="provider-card__fact-label">{props.label}</span>{" "}
      <span className="provider-card__fact-value">{props.children}</span>
    </span>
  );
}
