import type { OctantHarnessSettings } from "@octant/contracts/shell";
import { useState, type ReactNode } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { focusRowControl } from "../primitives";
import type { OctantHarnessControl } from "./harnessPage";

/**
 * Changes made in the rows of the harness's page, and what a row says when the
 * computer did not take its change: the page is long, so a reason at its top
 * is out of sight from the limits. Where a change that waited behind a refused
 * one is dropped with it, both rows say so.
 */
export function useHarnessChanges(harness: OctantHarnessControl): {
  readonly change: (change: Partial<OctantHarnessSettings>) => void;
  readonly problemAt: (setting: keyof OctantHarnessSettings) => ReactNode;
} {
  const [refused, setRefused] = useState<ReadonlyArray<string>>([]);
  const { busy, refusal, onChange } = harness;
  return {
    change: (change) => {
      if (!busy) setRefused([]);
      void onChange(change).then((taken) => {
        if (!taken) setRefused((rows) => [...rows, ...Object.keys(change)]);
      });
    },
    problemAt: (setting) => {
      if (refusal === undefined || !refused.includes(setting)) return undefined;
      const { message, reload } = refusal;
      if (reload === undefined) return message;
      return (
        <>
          {message}{" "}
          <OctantButton
            onClick={(event) => {
              // The button goes with the reason, so the field it is about takes the focus.
              focusRowControl(event.currentTarget);
              reload();
            }}
            type="button"
            variant="link"
          >
            Reload settings
          </OctantButton>
        </>
      );
    },
  };
}
