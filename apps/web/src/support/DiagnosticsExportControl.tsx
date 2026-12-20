import { useId, useRef, useState } from "react";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import type {
  CorrelationId,
  DiagnosticFailureDomain,
  DiagnosticEvidencePacket,
  DiagnosticsExportOutcome,
} from "@octant/contracts";
import { serializeDiagnosticsEvidencePacket } from "@octant/domain";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { SettingsFormDialog } from "../settings/SettingsFormDialog";

/**
 * Browser-first support flow: a local authenticated user picks a
 * failure domain, describes what happened, and gets back a sealed, redacted
 * evidence packet and its bounded receipt — or a typed failure, never a
 * fabricated success. All authority and redaction happen server-side; this
 * component only collects input and renders the outcome the server returned.
 * The three fields open in the Settings form dialog from one button at the
 * row's end: drawn under the row, their labels stood over full-width fields,
 * a form of its own among one-line rows.
 */

const DOMAIN_OPTIONS: ReadonlyArray<{
  readonly id: DiagnosticFailureDomain;
  readonly label: string;
}> = [{ id: "provider", label: "Provider" }];

export interface DiagnosticsExportControlProps {
  readonly client: DiagnosticsExportClient;
}

type ExportState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "done"; readonly outcome: DiagnosticsExportOutcome }
  | { readonly kind: "error"; readonly message: string };

export function DiagnosticsExportControl({ client }: DiagnosticsExportControlProps) {
  const domainId = useId();
  const correlationIdInputId = useId();
  const summaryId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [domain, setDomain] = useState<DiagnosticFailureDomain>("provider");
  const [correlationId, setCorrelationId] = useState("");
  const [summary, setSummary] = useState("");
  const [state, setState] = useState<ExportState>({ kind: "idle" });

  const onSubmit = async () => {
    setState({ kind: "pending" });
    try {
      const outcome = await client.exportEvidence({
        correlationId: correlationId.trim() as CorrelationId,
        domain,
        summary: summary.trim(),
      });
      if (outcome.kind === "exported") {
        downloadDiagnosticsPacket(outcome.packet);
        setOpen(false);
      }
      setState({ kind: "done", outcome });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Diagnostics export failed for an unknown reason.";
      setState({ kind: "error", message });
    }
  };

  const problem =
    state.kind === "error" ? (
      <OctantAlert tone="warning">{state.message}</OctantAlert>
    ) : state.kind === "done" && state.outcome.kind === "failed" ? (
      <OctantAlert tone="warning">{state.outcome.failure.message}</OctantAlert>
    ) : undefined;

  return (
    <div className="diagnostics-export">
      <OctantButton
        onClick={() => {
          if (state.kind !== "pending") setState({ kind: "idle" });
          setOpen(true);
        }}
        ref={opener}
        size="sm"
        type="button"
        variant="secondary"
      >
        Export a failure report…
      </OctantButton>
      {state.kind === "done" && state.outcome.kind === "exported" ? (
        <DiagnosticsExportReceipt receipt={state.outcome.receipt} />
      ) : null}
      <SettingsFormDialog
        description="Octant finds the failed action by its ID and redacts the report. Check it before sharing."
        onClose={() => setOpen(false)}
        onSubmit={() => void onSubmit()}
        open={open}
        pending={state.kind === "pending"}
        problem={problem}
        reason={
          !isCorrelationId(correlationId.trim())
            ? "Paste the failed operation's correlation ID."
            : "Describe what happened."
        }
        restoreFocus={opener}
        submitDisabled={summary.trim().length === 0 || !isCorrelationId(correlationId.trim())}
        submitLabel={state.kind === "pending" ? "Exporting…" : "Export diagnostics"}
        title="Export a failure report"
      >
        <OctantField>
          <OctantFieldLabel htmlFor={domainId}>Failure domain</OctantFieldLabel>
          <OctantSelectField
            id={domainId}
            onValueChange={(value) => setDomain(value as DiagnosticFailureDomain)}
            options={DOMAIN_OPTIONS.map((option) => ({
              id: option.id,
              label: option.label,
            }))}
            value={domain}
          />
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={correlationIdInputId}>Failure correlation ID</OctantFieldLabel>
          <OctantInput
            id={correlationIdInputId}
            onChange={(event) => setCorrelationId(event.target.value)}
            placeholder="Paste the correlation ID from the failed operation"
            value={correlationId}
          />
        </OctantField>
        <OctantField>
          <OctantFieldLabel htmlFor={summaryId}>Describe what happened</OctantFieldLabel>
          <OctantTextarea
            id={summaryId}
            maxLength={2_000}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="A short safe description. Do not include passwords, keys, tokens, or private content."
            value={summary}
          />
        </OctantField>
      </SettingsFormDialog>
    </div>
  );
}

const CORRELATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isCorrelationId(value: string): boolean {
  return CORRELATION_ID_PATTERN.test(value);
}

function downloadDiagnosticsPacket(packet: DiagnosticEvidencePacket): void {
  const blob = new Blob([serializeDiagnosticsEvidencePacket(packet)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `octant-diagnostics-${packet.packetId}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** What was saved, under the button: the packet to quote and what was taken out. */
function DiagnosticsExportReceipt({
  receipt,
}: {
  readonly receipt: Extract<DiagnosticsExportOutcome, { readonly kind: "exported" }>["receipt"];
}) {
  return (
    <p aria-live="polite" className="diagnostics-export__receipt">
      <span>Exported</span> · Packet {receipt.packetId} · Redactions applied:{" "}
      {receipt.redactions.join(", ") || "none"}
    </p>
  );
}
