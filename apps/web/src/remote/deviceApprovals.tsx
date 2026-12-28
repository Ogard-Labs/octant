import type { CodeOperationApprovalClient } from "@octant/client-runtime";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type {
  AppleActionRequest,
  CodeApprovalEffect,
  CodeApprovalId,
  CodeOperationApprovalChallenge,
} from "@octant/contracts";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { asQuestion, OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

export interface DeviceApprovals {
  /** Confirms one Code operation, such as staging a hunk in Review. Absent where this device confirms nothing. */
  readonly operation?: (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  /** Confirms one Simulator action, such as Allow input. Absent where this device confirms nothing. */
  readonly apple?: (request: AppleActionRequest) => Promise<string | undefined>;
  /** The question waiting on the person, and why the host refused the last one. */
  readonly prompt: ReactNode;
}

interface Asking {
  readonly challenge: CodeOperationApprovalChallenge;
  readonly answer: (approved: boolean) => void;
}

/**
 * The confirmation a window asks natively, asked here instead: the host
 * prepares the challenge, this page shows it, and the person's answer mints
 * a one-use approval for this device and this exact action. One question at
 * a time; a second action while one is open is not asked.
 */
export function useDeviceApprovals(
  client: CodeOperationApprovalClient | undefined,
): DeviceApprovals {
  const [asking, setAsking] = useState<Asking>();
  const [refusal, setRefusal] = useState<string>();
  const open = useRef<((approved: boolean) => void) | undefined>(undefined);
  // A tool closed mid-question answers no, so its action does not wait forever.
  useEffect(() => () => open.current?.(false), []);

  const request = useCallback(
    async (effect: CodeApprovalEffect): Promise<CodeApprovalId | undefined> => {
      if (client === undefined || open.current !== undefined) return undefined;
      setRefusal(undefined);
      let asked: Awaited<ReturnType<CodeOperationApprovalClient["ask"]>>;
      try {
        asked = await client.ask({ effect });
      } catch {
        setRefusal("Could not reach the computer to confirm this.");
        return undefined;
      }
      if (asked.status === "refused") {
        setRefusal(asked.message);
        return undefined;
      }
      const { challenge } = asked;
      const approved = await new Promise<boolean>((resolve) => {
        const answer = (value: boolean) => {
          open.current = undefined;
          setAsking(undefined);
          resolve(value);
        };
        open.current = answer;
        setAsking({ challenge, answer });
      });
      if (!approved) {
        await client.cancel(challenge).catch(() => undefined);
        return undefined;
      }
      try {
        const approval = await client.confirm(challenge);
        if (approval === undefined) setRefusal("The computer did not accept this confirmation.");
        return approval;
      } catch {
        setRefusal("Could not reach the computer to confirm this.");
        return undefined;
      }
    },
    [client],
  );

  const operation = useCallback(
    async (command: Parameters<CheckoutThreadClient["executeOperation"]>[0]) =>
      await request({ kind: "operation", command }),
    [request],
  );
  const apple = useCallback(
    async (appleRequest: AppleActionRequest) =>
      await request({ kind: "apple-action", request: appleRequest }),
    [request],
  );

  const prompt = (
    <>
      {refusal === undefined ? null : (
        <OctantAlert className="device-approval__refusal" layout="row" tone="warning">
          {refusal}
        </OctantAlert>
      )}
      {asking === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Approve once"
          details={<pre className="device-approval__detail">{asking.challenge.detail}</pre>}
          onCancel={() => asking.answer(false)}
          onConfirm={() => asking.answer(true)}
          title={asQuestion(asking.challenge.message)}
        >
          {`In "${asking.challenge.threadTitle}". It runs once, exactly as shown.`}
        </OctantConfirmDialog>
      )}
    </>
  );
  return client === undefined ? { prompt } : { operation, apple, prompt };
}
