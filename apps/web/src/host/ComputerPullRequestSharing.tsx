import { OctantAlert } from "../ui/base/OctantAlert";
import {
  decodeComputerPullRequestScope,
  decodeSharedPullRequestResult,
  type ComputerEndpoint,
  type ComputerLinkAccess,
  type ComputerLinkCommand,
  type ComputerLinkInventory,
  type ComputerPullRequestScope,
  type ProjectId,
  type SharedPullRequestResult,
} from "@octant/contracts";
import { useState } from "react";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";

type Grant = NonNullable<ComputerLinkAccess["offerPullRequests"]>;
type PullRequest = Extract<ComputerLinkCommand, { kind: "pull-request" }>["request"];
function label(scope: ComputerPullRequestScope) {
  const { host, owner, repository } = scope.repository;
  return `${host}/${owner}/${repository} · @${scope.account}`;
}

// Shrinking the incoming grant also removes any wider PR permission at
// either end. Raising it later must not restore an old permission.
export function narrowSharing(offering: ComputerLinkAccess, using: ComputerLinkAccess) {
  const { offerPullRequests: offer, ...provider } = offering;
  const { usePullRequests: use, ...consumer } = using;
  const allows = (grant: Grant | undefined) =>
    grant &&
    offering.incoming !== "off" &&
    (offering.projects === "all" || offering.projects.includes(grant.projectId)) &&
    (grant.level === "read" || offering.incoming === "full");
  return [allows(offer) ? offering : provider, allows(use) ? using : consumer] as const;
}

export function ComputerPullRequestSharing({
  offering,
  using,
  from,
  to,
  projects,
  lookup,
  onChange,
}: {
  readonly offering: ComputerLinkAccess;
  readonly using: ComputerLinkAccess;
  readonly from: string;
  readonly to: string;
  readonly projects: ComputerLinkInventory["projects"];
  readonly lookup: (id: ProjectId) => Promise<unknown>;
  readonly onChange: (offering: ComputerLinkAccess, using: ComputerLinkAccess) => void;
}) {
  const { offerPullRequests: offer, ...provider } = offering;
  const { usePullRequests: use, ...consumer } = using;
  const [scope, setScope] = useState<ComputerPullRequestScope | undefined>(offer ?? use);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const allowed = projects.filter(
    (project) => offering.projects === "all" || offering.projects.includes(project.id),
  );
  if (offering.incoming === "off" || (!allowed.length && !scope)) return null;
  async function select(value: string) {
    if (offer || use) onChange(provider, consumer);
    setScope(undefined);
    setError(false);
    const project = allowed.find((item) => item.id === value);
    if (!project) return;
    setBusy(true);
    try {
      const resolved = decodeComputerPullRequestScope(await lookup(project.id));
      if (resolved.projectId !== project.id) throw new Error("Project changed");
      setScope(resolved);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function level(name: string, current: Grant | undefined, update: (grant?: Grant) => void) {
    return (
      <label className="connections-map__actions">
        {name}
        <OctantSelectField
          aria-label={name}
          value={current?.level ?? "off"}
          options={[
            { id: "off", label: "Off" },
            { id: "read", label: "Read" },
            {
              id: "act",
              label: "Read and act",
              disabled: offering.incoming !== "full",
              disabledReason: "Requires full access to this computer.",
            },
          ]}
          onValueChange={(value) => {
            if (value === "off") update();
            else if (scope && (value === "read" || value === "act"))
              update({ ...scope, level: value });
          }}
        />
      </label>
    );
  }
  const mismatch =
    offer && use && (label(offer) !== label(use) || offer.projectId !== use.projectId);
  return (
    <div className="connections-map__list-copy">
      <label className="connections-map__actions">
        Pull requests from {to}
        <OctantSelectField
          aria-label={`Pull requests from ${to}`}
          disabled={busy}
          value={scope?.projectId ?? ""}
          options={[{ id: "", label: "Off" }, ...allowed.map((p) => ({ id: p.id, label: p.name }))]}
          onValueChange={(value) => void select(value)}
        />
      </label>
      {busy && <span role="status">Checking repository and account…</span>}
      {error && (
        <OctantAlert tone="warning">
          Choose a connected Code Project with a signed-in repository account.
        </OctantAlert>
      )}
      {mismatch ? (
        <OctantAlert tone="warning">
          The two choices differ. Turn sharing off and select the Project again.
        </OctantAlert>
      ) : (
        scope && (
          <>
            <span className="connections-map__node-meta">{label(scope)}</span>
            <div className="connections-map__actions">
              {level("Offer on " + to, offer, (value) =>
                onChange(value ? { ...provider, offerPullRequests: value } : provider, using),
              )}
              {level("Use on " + from, use, (value) =>
                onChange(offering, value ? { ...consumer, usePullRequests: value } : consumer),
              )}
            </div>
            <span className="connections-map__node-meta">
              Both computers must allow reading. Read and act also lets you post review comments as
              @{scope.account} from {to}. Approvals and merges stay on {to}.
            </span>
          </>
        )
      )}
    </div>
  );
}

export function SharedPullRequest({
  hub,
  peer,
  version,
  grant,
}: {
  readonly hub: HubAdministrationBridge;
  readonly peer: ComputerEndpoint;
  readonly version: number;
  readonly grant: Grant;
}) {
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<Extract<SharedPullRequestResult, { status: "read" }>>();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const number = Number(input);
  async function send(request: PullRequest) {
    setBusy(true);
    setMessage("");
    try {
      const reply = await hub.hubAdministrationRequest("computer-links", {
        kind: "pull-request",
        id: peer.id,
        expectedVersion: version,
        request,
      } satisfies ComputerLinkCommand);
      const result = decodeSharedPullRequestResult(reply.body);
      if (
        reply.status === 200 &&
        request.kind === "read" &&
        result.status === "read" &&
        result.number === request.number
      ) {
        setPreview(result);
      } else if (
        reply.status === 200 &&
        request.kind === "review-comment" &&
        result.status === "done"
      ) {
        setMessage("Comment posted.");
        setPreview(undefined);
        setBody("");
      } else throw new Error("Unconfirmed request");
    } catch {
      setPreview(undefined);
      setMessage(
        request.kind === "read"
          ? "Could not read the pull request. Check access on both computers."
          : "Comment unconfirmed. Check the pull request before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="connections-map__list-copy">
      <span className="connections-map__node-meta">
        Pull requests via {peer.name} · {label(grant)}
      </span>
      <div className="connections-map__actions">
        <OctantInput
          className="connections-map__search"
          aria-label={`PR number on ${peer.name}`}
          inputMode="numeric"
          placeholder="PR number"
          value={input}
          disabled={busy}
          onChange={(event) => {
            setInput(event.target.value);
            setPreview(undefined);
            setBody("");
            setMessage("");
          }}
        />
        <OctantButton
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy || !/^\d+$/.test(input) || !Number.isSafeInteger(number) || number < 1}
          onClick={() => void send({ kind: "read", number })}
        >
          Read pull request
        </OctantButton>
      </div>
      {preview && (
        <>
          <span>
            <span data-forge-state={preview.state}>#{preview.number}</span> {preview.title} ·{" "}
            <span data-forge-state={preview.state}>{preview.state}</span> ·{" "}
            {preview.headSha.slice(0, 12)}
          </span>
          {preview.canComment && grant.level === "act" && (
            <>
              <OctantTextarea
                aria-label="Review comment"
                placeholder="Review comment"
                maxLength={4096}
                rows={2}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                disabled={busy}
              />
              <div className="connections-map__actions">
                <OctantButton
                  type="button"
                  size="sm"
                  variant="default"
                  disabled={busy || !body.trim()}
                  onClick={() =>
                    void send({
                      kind: "review-comment",
                      number: preview.number,
                      headSha: preview.headSha,
                      providerVersion: preview.providerVersion,
                      body: body.trim(),
                    })
                  }
                >
                  Post as @{grant.account} on {peer.name}
                </OctantButton>
              </div>
            </>
          )}
        </>
      )}
      {message && <span role="status">{message}</span>}
    </div>
  );
}
