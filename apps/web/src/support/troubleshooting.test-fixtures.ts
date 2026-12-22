import { buildModelPickerGroups } from "@octant/domain";
import { openAiProvider, observedProvider, providerModel, providers } from "../App.test-fixtures";
import { toolsOffGroups } from "../composer/toolsOffStart";

export function troubleshootingAccount(baseUrl = "https://gateway.example/v1/") {
  const initial = openAiProvider("90000000-0000-4000-8000-000000000001", "Test API");
  if (initial.driverKind !== "openai-compatible") throw new Error("Expected a direct API account.");
  const instance = {
    ...initial,
    configuration: { ...initial.configuration, baseUrl, authentication: "bearer" as const },
  };
  const model = { ...providerModel({ id: "maple", displayName: "Maple" }), contextLimit: 8192 };
  const observed = observedProvider(instance.id, [model]);
  const groups = toolsOffGroups(
    buildModelPickerGroups({
      mode: "chat",
      instances: [instance],
      observedByInstance: new Map([[instance.id, observed]]),
    }),
  );
  const client = providers();
  return {
    instance,
    model,
    groups,
    client: {
      ...client,
      bootstrap: async () => ({
        ...(await client.bootstrap()),
        instances: [instance],
        observedStates: [observed],
      }),
    },
  };
}
