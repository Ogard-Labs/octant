import { describe, expect, it } from "vitest";
import {
  AUTOMATION_WEBHOOK_DELIVERY_RESULTS,
  decodeAutomationWebhookDeliveryQueryResponse,
} from "./automationWebhookDeliveries";

describe("a webhook routine's recent deliveries", () => {
  const decode = (row: Readonly<Record<string, unknown>>) => {
    const answer = decodeAutomationWebhookDeliveryQueryResponse({
      kind: "automation-webhook-deliveries",
      automationId: "00000000-0000-4000-8000-000000000001",
      deliveries: [{ at: 1, outcome: "accepted", ...row }],
    });
    return answer.kind === "automation-webhook-deliveries" ? answer.deliveries[0] : undefined;
  };

  it("read with what came of each, without it, and with a word a later host adds", () => {
    expect(decode({})).toEqual({ at: 1, outcome: "accepted" });
    for (const result of AUTOMATION_WEBHOOK_DELIVERY_RESULTS)
      expect(decode({ result })).toMatchObject({ result });
    expect(decode({ result: "word-of-a-later-host" })).toMatchObject({
      result: "word-of-a-later-host",
    });
    expect(() => decode({ result: "x".repeat(65) })).toThrow();
  });
});
