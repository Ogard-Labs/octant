import type { HiddenProviderModelRef } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { EndpointTone } from "../settings/harness/endpointStatus";
import {
  GATEWAY,
  GATEWAY_SEEN,
  LOCAL,
  LOCAL_SEEN,
  modelOf,
} from "../settings/harness/harness.test-support";
import { harnessProviderState, type HarnessEndpointState } from "./HarnessProviderRow";

const gateway = (tone: EndpointTone, enabled = true) =>
  ({
    instance: { ...GATEWAY, enabled },
    observed: GATEWAY_SEEN,
    status: { tone, label: tone },
  }) as HarnessEndpointState;
const local = (tone: EndpointTone, enabled = true) =>
  ({
    instance: { ...LOCAL, enabled },
    observed: LOCAL_SEEN,
    status: { tone, label: tone },
  }) as HarnessEndpointState;

const state = (
  enabled: boolean,
  endpoints: ReadonlyArray<HarnessEndpointState>,
  hidden: ReadonlyArray<HiddenProviderModelRef> = [],
) => harnessProviderState(enabled, endpoints, hidden);

describe("what the providers list says of Octant Harness", () => {
  it("is ready as soon as one endpoint answers, and says how many don't", () => {
    expect(state(true, [gateway("ready"), local("failed")])).toMatchObject({
      standing: "ready",
      word: "Ready",
      endpoints: "2 endpoints, 1 needs you",
    });
  });

  it.each([
    ["no endpoint", [], "Needs an endpoint"],
    ["only endpoints that are off", [gateway("off", false)], "Its endpoints are off"],
    ["an endpoint that waits for the person", [gateway("needs-you")], "Needs you"],
    ["an endpoint being checked", [gateway("checking")], "Checking"],
    ["an endpoint nobody has checked", [gateway("unchecked")], "Not checked"],
  ] as const)("needs setup with %s", (_with, endpoints, word) => {
    expect(state(true, endpoints)).toMatchObject({ standing: "needs-setup", word });
  });

  it("is off whatever its endpoints say, and asks for nothing then", () => {
    expect(state(false, [gateway("needs-you")])).toMatchObject({
      standing: "off",
      word: "Off",
      endpoints: "1 endpoint",
      wantsEndpoint: false,
    });
    expect(state(false, [])).toMatchObject({ word: "Off", wantsEndpoint: false });
  });

  it("offers to add an endpoint only while it is on without one", () => {
    expect(state(true, []).wantsEndpoint).toBe(true);
    expect(state(true, [gateway("ready")]).wantsEndpoint).toBe(false);
  });

  it("counts the models the model picker offers: none hidden, none at an endpoint that is off", () => {
    const both = [gateway("ready"), local("ready")];
    expect(state(true, both).models).toBe("3 models");
    expect(
      state(true, both, [
        { providerInstanceId: GATEWAY.id, modelId: modelOf(GATEWAY_SEEN, "big-model").id },
      ]).models,
    ).toBe("2 models");
    expect(state(true, [gateway("ready"), local("off", false)]).models).toBe("2 models");
    expect(state(true, []).models).toBeUndefined();
  });
});
