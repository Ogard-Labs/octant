import "../styles/connection-diagnosis.css";
import { useState } from "react";
import {
  formatHostConnectionReport,
  hostConnectionStoppedAt,
  type HostConnectionDiagnosis,
} from "@octant/client-runtime/host-connection-diagnosis";
import { REMOTE_WEB_BUILD_VERSION } from "../remote/useRemotePairing";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * Under a failed connection's reason: the stage that stopped it, what to try
 * next, and **Copy connection report**. The report names no address, host,
 * pin, fingerprint or id, and goes only where the person pastes it.
 */
export function ConnectionDiagnosisNote(props: {
  readonly diagnosis: HostConnectionDiagnosis;
  readonly appVersion?: string;
  readonly now?: () => Date;
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async (): Promise<void> => {
    const report = formatHostConnectionReport(props.diagnosis, {
      appVersion: props.appVersion ?? REMOTE_WEB_BUILD_VERSION,
      at: (props.now ?? (() => new Date()))(),
    });
    try {
      if (navigator.clipboard === undefined) throw new Error("No clipboard.");
      await navigator.clipboard.writeText(report);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="connection-diagnosis">
      <p className="connection-diagnosis__stopped">
        Stopped at: {hostConnectionStoppedAt(props.diagnosis)}
      </p>
      <ul className="connection-diagnosis__steps">
        {props.diagnosis.nextSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <div className="connection-diagnosis__actions">
        <OctantButton onClick={() => void copy()} size="sm" type="button" variant="secondary">
          Copy connection report
        </OctantButton>
        {copied === "idle" ? null : (
          <span role="status">
            {copied === "copied" ? "Report copied." : "Couldn't copy the report."}
          </span>
        )}
      </div>
    </div>
  );
}
