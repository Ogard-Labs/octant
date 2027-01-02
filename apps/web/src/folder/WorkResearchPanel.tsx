import "../styles/folder-overview.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { WorkResearchBriefView } from "@octant/client-runtime/work-research-client";
import { TriangleAlert, FileText, Quote } from "../ui/icons";
import type { WorkResearchStatus } from "./useWorkResearchController";
import { OctantButton } from "../ui/base/OctantButton";

export interface WorkResearchPanelProps {
  readonly briefs: ReadonlyArray<WorkResearchBriefView>;
  readonly status: WorkResearchStatus;
  readonly onRetry?: () => void;
}

const STATUS_COPY: Record<Exclude<WorkResearchStatus, "ready">, string> = {
  idle: "Research is unavailable for this Project.",
  loading: "Loading research…",
  unauthorized: "Research is not authorized in this window.",
  unavailable: "The research service on this computer is unavailable.",
  failure: "Research could not be loaded.",
};

/**
 * The research briefs saved on this Project, to read. Nothing makes a new one.
 *
 * Every claim is shown with the citation anchors that support it, and a claim
 * the host marked unsupported is labeled with an icon *and* words so the
 * distinction never depends on colour alone. Sources display their confined
 * relative reference and host-classified availability; the renderer never
 * derives freshness or resolves a host path itself.
 */
export function WorkResearchPanel(props: WorkResearchPanelProps) {
  if (props.status !== "ready") {
    return (
      <section aria-label="Research" className="work-research">
        <OctantEmpty
          layout="line"
          action={
            props.onRetry !== undefined && props.status !== "loading" ? (
              <OctantButton
                className="work-research__retry"
                onClick={props.onRetry}
                type="button"
                variant="secondary"
              >
                Retry
              </OctantButton>
            ) : undefined
          }
          title={STATUS_COPY[props.status]}
        />
      </section>
    );
  }

  return (
    <section aria-label="Research" className="work-research">
      <ul className="work-research__briefs">
        {props.briefs.map((view) => (
          <li key={String(view.briefId)}>
            <BriefCard view={view} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function BriefCard(props: { readonly view: WorkResearchBriefView }) {
  const { brief, sources, claims, evidence, report, revokedSourceIds } = props.view;
  const revoked = new Set(revokedSourceIds.map(String));
  const sourceNames = new Map(
    sources.map((source) => [String(source.sourceId), source.displayName]),
  );

  return (
    <article className="work-research__brief" data-status={brief.status}>
      <header className="work-research__brief-header">
        <span className="work-research__brief-status">{brief.status}</span>
        <span className="work-research__brief-meta">
          {sources.length} source{sources.length === 1 ? "" : "s"} · {evidence.length} evidence ·{" "}
          {claims.length} claim{claims.length === 1 ? "" : "s"}
        </span>
      </header>

      <ul className="work-research__questions">
        {brief.questions.map((question, index) => (
          <li key={`${String(brief.briefId)}-q${index}`}>{question}</li>
        ))}
      </ul>

      {sources.length > 0 ? (
        <section aria-label="Sources" className="work-research__sources">
          <h4>Sources</h4>
          <ul>
            {sources.map((source) => (
              <li key={String(source.sourceId)} data-availability={source.availability}>
                <FileText aria-hidden="true" size={16} />
                <span className="work-research__source-name">{source.displayName}</span>
                <span className="work-research__source-ref">{source.sourceRef}</span>
                <span className="work-research__source-availability">
                  {revoked.has(String(source.sourceId)) ? "revoked" : source.availability}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {evidence.length > 0 ? (
        <section aria-label="Evidence" className="work-research__evidence">
          <h4>Evidence</h4>
          <ul>
            {evidence.map((entry) => (
              <li key={String(entry.evidenceId)}>
                <span className="work-research__evidence-source">
                  {sourceNames.get(String(entry.sourceId)) ?? "Unknown source"}
                </span>
                <span className="work-research__evidence-excerpt">{entry.excerpt}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {claims.length > 0 ? (
        <section aria-label="Claims" className="work-research__claims">
          <h4>Claims</h4>
          <ul>
            {claims.map((claim) => (
              <li key={String(claim.claimId)} data-unsupported={claim.unsupported}>
                {claim.unsupported ? (
                  <TriangleAlert aria-hidden="true" size={16} />
                ) : (
                  <Quote aria-hidden="true" size={16} />
                )}
                <span className="work-research__claim-text">{claim.text}</span>
                <span className="work-research__claim-support">
                  {claim.unsupported
                    ? "Unsupported"
                    : `${claim.citationAnchors.length} citation${
                        claim.citationAnchors.length === 1 ? "" : "s"
                      }`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report === undefined ? null : (
        <p className="work-research__report" role="note">
          Report finalized with {report.claims.length} claim
          {report.claims.length === 1 ? "" : "s"} and {report.evidence.length} evidence entr
          {report.evidence.length === 1 ? "y" : "ies"}.
        </p>
      )}
    </article>
  );
}
