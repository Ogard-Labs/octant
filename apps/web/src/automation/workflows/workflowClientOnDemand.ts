import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";

/**
 * A workflow client whose calls wait for the shell's loader, so the page can
 * hold a client before the client's code has loaded.
 */
export function workflowClientOnDemand(
  load: () => Promise<ScriptedWorkflowClient>,
): ScriptedWorkflowClient {
  return {
    definitions: (input, signal) => load().then((client) => client.definitions(input, signal)),
    definition: (input, signal) => load().then((client) => client.definition(input, signal)),
    runs: (input, signal) => load().then((client) => client.runs(input, signal)),
    run: (input, signal) => load().then((client) => client.run(input, signal)),
    step: (input, signal) => load().then((client) => client.step(input, signal)),
    revision: (input, signal) => load().then((client) => client.revision(input, signal)),
    turnOwner: (input, signal) => load().then((client) => client.turnOwner(input, signal)),
    command: (command, signal) => load().then((client) => client.command(command, signal)),
  };
}
