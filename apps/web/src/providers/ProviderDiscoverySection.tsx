import type { DiscoveryCandidate, DiscoverySnapshot, ProviderInstance } from "@octant/contracts";
import { useState, type ReactNode } from "react";
import { SettingsEmptyRow, SettingsSection, SettingsStateWord } from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

export interface ProviderDiscoverySectionProps {
  readonly snapshot: DiscoverySnapshot | undefined;
  readonly scanning: boolean;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly onScan: () => Promise<void>;
  readonly onConnect: (candidate: DiscoveryCandidate) => Promise<boolean>;
  readonly connectingPaths: ReadonlySet<string>;
  readonly message?: string;
  /** A person asked for this scan, so finding nothing is an answer to give. */
  readonly asked?: boolean;
}

/**
 * What the scan found on this computer that the list does not hold yet, or why
 * it could not look. With nothing to say it draws nothing: the scan runs each
 * time the page opens, and a section that said so was one more empty box.
 */
export function ProviderDiscoverySection(props: ProviderDiscoverySectionProps) {
  const { snapshot, scanning, instances } = props;

  // One configured instance per driver family hides further detected candidates.
  const configuredDriverKinds = new Set<string>(instances.map((instance) => instance.driverKind));
  const configuredPaths = new Set(
    instances.flatMap((instance) =>
      "binaryPath" in instance.configuration ? [instance.configuration.binaryPath] : [],
    ),
  );
  const newCandidates = (snapshot?.candidates ?? []).filter(
    (candidate) =>
      !configuredDriverKinds.has(candidate.driverKind) &&
      !configuredPaths.has(candidate.binaryPath),
  );
  const lookAgain = (
    <OctantButton
      disabled={scanning}
      onClick={() => void props.onScan()}
      size="sm"
      type="button"
      variant="secondary"
    >
      Check again
    </OctantButton>
  );
  const news = scanNews(props, newCandidates.length, lookAgain);

  if (news === undefined && newCandidates.length === 0) return null;
  return (
    <SettingsSection className="provider-discovery" title="Found on this computer">
      <div className="setgroup" aria-live="polite">
        {news}
        {newCandidates.map((candidate) => (
          <DiscoveryRow
            key={`${candidate.driverKind}-${candidate.binaryPath}`}
            candidate={candidate}
            connecting={props.connectingPaths.has(candidate.binaryPath)}
            onConnect={props.onConnect}
          />
        ))}
      </div>
    </SettingsSection>
  );
}

/** The section's first row: what went wrong with the scan, or that it found nothing. */
function scanNews(
  props: ProviderDiscoverySectionProps,
  found: number,
  lookAgain: ReactNode,
): ReactNode | undefined {
  const { snapshot, scanning } = props;
  const failure =
    props.message ??
    (snapshot?.status === "failed"
      ? (snapshot.message ?? "Couldn't look for installed providers.")
      : undefined);
  if (failure !== undefined) {
    return (
      <OctantAlert onRetry={() => void props.onScan()} tone="danger">
        {failure}
      </OctantAlert>
    );
  }
  if (scanning) return undefined;
  if (snapshot?.status === "cancelled") {
    return <SettingsEmptyRow action={lookAgain}>The scan was stopped.</SettingsEmptyRow>;
  }
  if (snapshot?.status === "partial") {
    return (
      <SettingsEmptyRow action={lookAgain}>
        {snapshot.message ?? "The scan could not look everywhere."} Something may be missing.
      </SettingsEmptyRow>
    );
  }
  return props.asked === true && found === 0 && snapshot?.status === "completed" ? (
    <SettingsEmptyRow>Nothing new. Add provider sets one up by hand.</SettingsEmptyRow>
  ) : undefined;
}

interface DiscoveryRowProps {
  readonly candidate: DiscoveryCandidate;
  readonly connecting: boolean;
  readonly onConnect: (candidate: DiscoveryCandidate) => Promise<boolean>;
}

function DiscoveryRow(props: DiscoveryRowProps) {
  const { candidate, connecting } = props;
  const [connected, setConnected] = useState(false);

  return (
    <div className="setrow">
      <span className="setrow-label">
        {candidate.displayName}
        {candidate.version !== undefined ? (
          <span className="oct-meta oct-meta--mono provider-discovery__version">
            {candidate.version}
          </span>
        ) : null}
      </span>
      <p className="setrow-hint">
        <span className="oct-meta--mono">{candidate.pathSummary}</span>
        {candidate.readiness === "unauthenticated" && candidate.onboardingGuidance !== undefined ? (
          <span className="provider-discovery__guidance">{candidate.onboardingGuidance}</span>
        ) : null}
      </p>
      <div className="setrow-control row">
        <ReadinessText readiness={candidate.readiness} />
        {connected ? (
          <SettingsStateWord tone="ok">Turned on</SettingsStateWord>
        ) : (
          <OctantButton
            size="sm"
            variant="secondary"
            disabled={connecting}
            onClick={() => {
              void props.onConnect(candidate).then((ok) => {
                if (ok) setConnected(true);
              });
            }}
            type="button"
          >
            {connecting ? "Turning on…" : "Turn on"}
          </OctantButton>
        )}
      </div>
    </div>
  );
}

/** What the scan can say about a runtime on disk before anyone turns it on. */
const READINESS = {
  ready: { tone: "ok", label: "Ready" },
  unauthenticated: { tone: "attention", label: "Needs sign-in" },
  incompatible: { tone: "failed", label: "Not compatible" },
  unavailable: { tone: "failed", label: "Doesn’t start" },
} as const;

function ReadinessText(props: { readonly readiness: DiscoveryCandidate["readiness"] }) {
  const state =
    props.readiness === "ready" ||
    props.readiness === "unauthenticated" ||
    props.readiness === "incompatible" ||
    props.readiness === "unavailable"
      ? READINESS[props.readiness]
      : ({ tone: "off", label: "Not checked" } as const);
  return <SettingsStateWord tone={state.tone}>{state.label}</SettingsStateWord>;
}
