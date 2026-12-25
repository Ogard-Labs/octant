import { useContext, useState } from "react";
import { decodeSandboxRestrictionsCommand } from "@octant/contracts/sandbox-policy";
import { TaskAccessContext } from "./TaskAccessContext";
import {
  publishSandboxRestrictionsSnapshot,
  useSandboxRestrictionsSnapshot,
} from "./useSandboxRestrictionsSnapshot";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * What the sandbox last refused in this thread, for the composer's pill. Every
 * answer stands in the popover, under the words that say what it grants, and
 * only the person's press grants anything.
 */
export function useSandboxRestrictionsNotice(): ComposerNoticeItem | undefined {
  const context = useContext(TaskAccessContext);
  const client = context?.sandboxRestrictionsClient;
  const threadId = context?.subject.aggregateId;
  const { snapshot } = useSandboxRestrictionsSnapshot(
    client,
    threadId === undefined ? undefined : { kind: "session", threadId },
  );
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const denial = snapshot?.denials[0];
  if (client === undefined || snapshot === undefined || denial === undefined) return undefined;
  async function answer(duration?: "session" | "project") {
    if (client === undefined || snapshot === undefined || denial === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(
        decodeSandboxRestrictionsCommand(
          duration === undefined
            ? { kind: "keep-blocked", denialId: denial.id, expectedVersion: snapshot.version }
            : {
                kind: "grant-denial",
                denialId: denial.id,
                duration,
                expectedVersion: snapshot.version,
              },
        ),
      );
      if (result.kind === "sandbox-restrictions-refused") setProblem(result.message);
      else publishSandboxRestrictionsSnapshot(client, result);
    } catch {
      setProblem("This computer could not save this choice. Retry from Sandbox restrictions.");
    } finally {
      setBusy(false);
    }
  }
  return {
    key: "sandbox-restrictions",
    tone: "warning",
    title: "Blocked by sandbox",
    text: [
      denial.count > 1 ? `${denial.message} (${denial.count} attempts)` : denial.message,
      denial.grantable
        ? `Allow ${denial.operation} access to ${denial.resource}. Applies next turn.`
        : denial.remedy,
      denial.localService === undefined
        ? undefined
        : "The named service then acts with its own access. Other services on this computer stay blocked.",
      snapshot.denials.length > 1
        ? `${snapshot.denials.length - 1} more blocked actions in Sandbox restrictions.`
        : undefined,
      problem,
    ]
      .filter((part) => part !== undefined)
      .join(" "),
    moreLabel: "Review",
    more: (
      <>
        {context?.onOpenSandboxRestrictions === undefined ? null : (
          <OctantButton
            onClick={context.onOpenSandboxRestrictions}
            size="sm"
            type="button"
            variant="ghost"
          >
            Sandbox restrictions…
          </OctantButton>
        )}
        <OctantButton
          disabled={busy}
          onClick={() => void answer()}
          size="sm"
          type="button"
          variant="secondary"
        >
          Keep blocked
        </OctantButton>
        {denial.grantable ? (
          <>
            <OctantButton
              disabled={busy}
              onClick={() => void answer("project")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Remember for this Project
            </OctantButton>
            <OctantButton
              disabled={busy}
              onClick={() => void answer("session")}
              size="sm"
              type="button"
            >
              Allow for this session
            </OctantButton>
          </>
        ) : null}
      </>
    ),
  };
}
