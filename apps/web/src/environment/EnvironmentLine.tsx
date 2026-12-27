import type { ProviderInstanceId } from "@octant/contracts";
import type { ReactNode } from "react";
import { UsageRing } from "../context/ComposerContextMeter";
import { Folder, GitBranch, Monitor, ReviewDiff, TriangleAlert, Upload } from "../ui/icons";
import type { IconComponent } from "../ui/icons";
import type { ThreadEnvironmentSummaryFacts } from "./ThreadEnvironmentPanel";
import { useThreadPlanReading } from "./EnvironmentPlanRows";

/**
 * What the thread stands on, in one line under its header while the side panel
 * holds a tool: the computer, the branch, what waits to be pushed, what is
 * uncommitted, and at the far end what is left of the plan. Each fact is the
 * card's own, in its words, and one with nothing to say is not drawn. Pressing
 * the line opens the card, so nothing in it is a control of its own.
 */
export function EnvironmentLine(props: {
  readonly summary: ThreadEnvironmentSummaryFacts;
  readonly hostName: string | undefined;
  readonly providerInstanceId: ProviderInstanceId | undefined;
  /** A move that waits for the person, which the folded card would hide. */
  readonly moveWaits: boolean;
}) {
  const { branch, changesRead, commitsToPush, identity } = props.summary;
  return (
    <>
      {props.moveWaits ? (
        <Fact icon={TriangleAlert} name="move" tone="held">
          Move needs you
        </Fact>
      ) : null}
      {props.hostName === undefined ? null : (
        <Fact icon={Monitor} name="computer">
          {props.hostName}
        </Fact>
      )}
      {branch === undefined ? (
        <Fact icon={Folder} name="folder">
          {identity.label}
        </Fact>
      ) : (
        <Fact icon={GitBranch} name="branch">
          {branch}
        </Fact>
      )}
      {commitsToPush === undefined ? null : (
        <Fact icon={Upload} name="push">{`${String(commitsToPush)} to push`}</Fact>
      )}
      {props.summary.changes !== "dirty" || changesRead === undefined ? null : (
        <Fact icon={ReviewDiff} name="changes" spoken={changesRead.spoken}>
          {changesRead.value}
        </Fact>
      )}
      <PlanLeft providerInstanceId={props.providerInstanceId} />
    </>
  );
}

/** The tighter of the plan's two windows, with the ring the composer draws. */
function PlanLeft(props: { readonly providerInstanceId: ProviderInstanceId | undefined }) {
  const plan = useThreadPlanReading(props.providerInstanceId);
  if (plan === undefined) return null;
  const { inner, outer } = plan.reading;
  const window = inner !== undefined && inner.percent < outer.percent ? inner : outer;
  const spent = window.level === "spent" || window.percent === 0;
  return (
    <span
      className="environment-line__fact"
      data-fact="plan"
      data-tone={spent ? "held" : undefined}
      title={`${window.name}, ${spent ? "limit reached" : `${String(window.percent)}% left`}`}
    >
      <UsageRing alert={false} usedPercent={spent ? 100 : 100 - window.percent} />
      <span className="environment-line__value">
        {spent ? "Limit reached" : `${String(window.percent)}% left`}
      </span>
    </span>
  );
}

function Fact(props: {
  readonly icon: IconComponent;
  readonly name: string;
  readonly tone?: "held";
  /** The value in words, where what is drawn is figures and signs. */
  readonly spoken?: string;
  readonly children: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <span className="environment-line__fact" data-fact={props.name} data-tone={props.tone}>
      <Icon aria-hidden="true" size={16} />
      {props.spoken === undefined ? null : <span className="visually-hidden">{props.spoken}</span>}
      <span
        aria-hidden={props.spoken === undefined ? undefined : true}
        className="environment-line__value"
        title={typeof props.children === "string" ? props.children : undefined}
      >
        {props.children}
      </span>
    </span>
  );
}
