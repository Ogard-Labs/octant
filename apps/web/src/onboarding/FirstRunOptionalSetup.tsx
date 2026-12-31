import { useState, type ReactNode } from "react";
import { FirstRunOption } from "./FirstRunOption";

export interface FirstRunOptionalSetupProps {
  /** Signing in to Octant Connect, its own section where this window may; absent hides it. */
  readonly connect?: ReactNode;
  readonly computerUse: ReactNode;
  readonly options: ReactNode;
  /** Moving Octant's data folder, offered where this window may; absent hides it. */
  readonly dataFolder?: ReactNode;
  /** The optional step that brings in past provider sessions; absent hides it. */
  readonly sessionImport?: ReactNode;
  /** What Octant can do beyond a thread, read when its fold opens. */
  readonly children: ReactNode;
}

/** Memory is optional; the capability card reports its current host setting. */
export const FIRST_RUN_MEMORY_NOTICE =
  "Octant can remember preferences and earlier work across threads and Projects. Review what it keeps and turn it on or off in Settings › Memory.";

/** Everything a first thread does not need, on a page of its own behind the last step. */
export function FirstRunOptionalSetup(props: FirstRunOptionalSetupProps) {
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  return (
    <div className="first-run__step">
      <div className="first-run__intro">
        <p>None of this is needed for a first thread. It is all in Settings later.</p>
        <p role="note">{FIRST_RUN_MEMORY_NOTICE}</p>
      </div>
      {props.connect}
      <section aria-label="Optional setup" className="first-run__options">
        {props.computerUse}
        {props.options}
        {props.dataFolder}
        {props.sessionImport}
        {props.children === null ? null : (
          <FirstRunOption
            label="Memory and capabilities"
            open={capabilitiesOpen}
            onOpenChange={setCapabilitiesOpen}
          >
            {capabilitiesOpen ? props.children : null}
          </FirstRunOption>
        )}
      </section>
    </div>
  );
}
