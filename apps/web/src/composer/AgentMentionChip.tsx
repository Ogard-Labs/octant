import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import type { PickerGroup } from "@octant/domain";
import {
  agentMentionDriverName,
  agentMentionNames,
  formatAgentMentionAccountMeta,
  type AgentMention,
} from "@octant/domain/agent-mentions";
import { hasProviderLogo, ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantButton } from "../ui/base/OctantButton";
import { Monitor } from "../ui/icons";
import { localAgentCatalog, type ChosenDestination } from "./agentMenu";
import "./composer-chip.css";

function accountDetails(
  groups: ReadonlyArray<PickerGroup>,
  tag: Exclude<AgentMention, { kind: "computer" }>,
  chosen: ChosenDestination | undefined,
  approved: AgentMentionCatalog | undefined,
  extra: AgentMentionCatalog | undefined,
) {
  if (tag.destination !== undefined) {
    // A pasted destination is not authority to contact it. Never resolve a
    // remote account against the local computer, even if its ID is identical.
    const account = chosen?.account;
    return {
      name: account?.providerName ?? `Provider ${tag.providerInstanceId.slice(-6)}`,
      driver: account?.driverKind,
      model: account?.kind === "model" ? account.modelName : undefined,
      problem: undefined,
    };
  }
  const group = groups.find((item) => String(item.instance.id) === tag.providerInstanceId);
  const available =
    approved === undefined
      ? group && localAgentCatalog([group]).targets[0]
      : approved.targets.find((item) => item.providerInstanceId === tag.providerInstanceId);
  const target =
    tag.kind === "model" && !available?.modelIds.includes(tag.modelId)
      ? (extra?.targets.find(
          (item) =>
            item.providerInstanceId === tag.providerInstanceId &&
            item.modelIds.includes(tag.modelId),
        ) ?? available)
      : available;
  const names = agentMentionNames(
    groups.map(({ instance }) => ({ id: String(instance.id), name: instance.displayName })),
  );
  const name = names.get(tag.providerInstanceId) ?? target?.displayName ?? "Unknown provider";
  const model =
    tag.kind === "model"
      ? (group?.sections
          .flatMap((section) => section.models)
          .find((item) => String(item.model.id) === tag.modelId)?.model.displayName ??
        target?.models?.find((item) => item.id === tag.modelId)?.label)
      : undefined;
  let problem: string | undefined;
  if (group === undefined && target === undefined)
    problem = "This provider is no longer configured.";
  else if (group && group.readiness !== "ready" && group.readiness !== "degraded") {
    problem = group.readinessReason ?? `${name} is not ready.`;
  } else if (tag.kind === "model") {
    if (model === undefined) problem = `${name} no longer offers this model.`;
    else if (!target?.modelIds.includes(tag.modelId)) {
      problem =
        approved === undefined
          ? `${model} cannot run Octant's tools, so it cannot run an agent.`
          : `${model} is not available to agents here.`;
    } else if (
      tag.reasoning !== undefined &&
      !target.reasoningByModel?.[tag.modelId]?.includes(tag.reasoning)
    ) {
      problem = `${model} does not offer reasoning “${tag.reasoning}”.`;
    }
  } else if (target === undefined) problem = `${name} has no model available for agents.`;
  return { name, driver: group?.instance.driverKind ?? target?.driverKind, model, problem };
}

export function AgentMentionChip(props: {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly tag: AgentMention;
  readonly approved: AgentMentionCatalog | undefined;
  readonly extra: AgentMentionCatalog | undefined;
  readonly chosen?: ChosenDestination | undefined;
  readonly computerName?: string | undefined;
  readonly onActivate: () => void;
}) {
  const { tag, chosen } = props;
  const account =
    tag.kind === "computer"
      ? undefined
      : accountDetails(props.groups, tag, chosen, props.approved, props.extra);
  const model = tag.kind === "model" ? (account?.model ?? tag.modelId) : undefined;
  const reasoning = tag.kind === "model" ? (tag.reasoning ?? "Provider default") : undefined;
  const computer =
    tag.destination === undefined
      ? undefined
      : (chosen?.computer.name ??
        props.computerName ??
        `Computer ${tag.destination.member.slice(-6)}`);
  const project =
    tag.destination === undefined
      ? undefined
      : (chosen?.project.name ?? `Project ${tag.destination.projectId.slice(-6)}`);
  const problem = account?.problem;
  const summary = [account?.name, model, reasoning, computer, project].filter(Boolean).join(", ");
  const label = `Agent ${tag.kind}: ${summary}${problem === undefined ? "" : `. Needs attention: ${problem}`}`;
  const hasMultipleAccounts =
    tag.kind !== "computer" &&
    account?.driver !== undefined &&
    props.groups.some(
      (group) =>
        group.instance.driverKind === account.driver &&
        String(group.instance.id) !== tag.providerInstanceId,
    );
  const driverName =
    account?.driver === undefined ? undefined : agentMentionDriverName(account.driver);
  const chipAccountLabel =
    account === undefined
      ? undefined
      : account.driver === undefined
        ? account.name
        : formatAgentMentionAccountMeta({
            providerName: account.name,
            driverKind: account.driver,
          });
  const hasCustomProfileName =
    account !== undefined &&
    driverName !== undefined &&
    chipAccountLabel !== undefined &&
    chipAccountLabel.toLowerCase() !== driverName.toLowerCase();
  const showProfile = tag.destination !== undefined || hasMultipleAccounts || hasCustomProfileName;
  const logo = account?.driver !== undefined && hasProviderLogo(account.driver);
  const showName = !logo || model === undefined || showProfile;
  return (
    <OctantButton
      aria-label={label}
      className="composer-chip__button"
      data-unavailable={problem === undefined ? undefined : "true"}
      onClick={props.onActivate}
      onMouseDown={(event) => event.preventDefault()}
      title={label}
      type="button"
      variant="bare"
    >
      {account !== undefined && logo && account.driver !== undefined ? (
        <ProviderGlyph displayName={account.name} driverKind={account.driver} size={14} />
      ) : null}
      {account !== undefined && showName ? (
        <span className="composer-chip__text">{chipAccountLabel}</span>
      ) : null}
      {model && showName ? (
        <span aria-hidden="true" className="composer-chip__meta">
          ·
        </span>
      ) : null}
      {model === undefined ? null : <span className="composer-chip__text">{model}</span>}
      {tag.kind === "model" && tag.reasoning !== undefined ? (
        <span className="composer-chip__text composer-chip__meta">· {tag.reasoning}</span>
      ) : null}
      {computer === undefined ? null : (
        <>
          <Monitor aria-hidden="true" size={16} />
          <span className="composer-chip__text">
            {computer} · {project}
          </span>
        </>
      )}
    </OctantButton>
  );
}
