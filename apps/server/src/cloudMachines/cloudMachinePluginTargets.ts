import type { ExtensionPackageState } from "@octant/contracts/extensions";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import {
  CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND,
  type CloudMachineActInput,
  type CloudMachineActResult,
  type CloudMachineCreateResult,
} from "@octant/plugin-api/cloud-machine-target";
import { resolveStoredCloudMachineTargetActivation } from "@octant/plugin-host/activation";
import type { CloudMachineTargetContribution } from "@octant/plugin-host/cloud-machine-targets";
import type { CloudMachineCredentialHandles } from "./cloudMachineHttpsPort";
import {
  runCloudMachineWorker,
  type CloudMachineWorkerProcessOptions,
} from "./cloudMachineWorkerProcess";

function candidates(
  snapshot: ExtensionSnapshot,
  platform: NodeJS.Platform,
  compatibility: ((packageState: ExtensionPackageState) => boolean) | undefined,
  windowsConfinementAvailable: boolean | undefined,
) {
  return snapshot.packages.flatMap((pkg) =>
    pkg.components.flatMap((state) => {
      const declaration = state.component.cloudMachineTarget;
      if (
        pkg.source.kind === "bundled" ||
        state.component.kind !== "cloud-machine-target" ||
        declaration === undefined
      ) {
        return [];
      }
      const compatible = compatibility === undefined ? true : compatibility(pkg);
      const effective = resolveStoredCloudMachineTargetActivation({
        platform,
        packageState: pkg,
        componentId: String(state.component.id),
        compatible,
        ...(windowsConfinementAvailable === undefined ? {} : { windowsConfinementAvailable }),
      });
      if (effective.kind !== "effective") return [];
      return [
        {
          reference: {
            extensionId: String(pkg.extensionId),
            packageId: String(pkg.packageId),
            version: String(pkg.version),
            digest: String(pkg.digest),
          },
          componentId: String(state.component.id),
          displayName: state.component.displayName,
          declaration,
          identity: JSON.stringify([
            pkg.extensionId,
            pkg.packageId,
            pkg.version,
            pkg.digest,
            state.component.id,
            pkg.activationVersion ?? pkg.stateVersion,
          ]),
        },
      ];
    }),
  );
}

/**
 * Projects effective stored third-party `cloud-machine-target` packages into
 * host contributions backed by confined out-of-process workers. Executable
 * package code never enters the server process; every provider HTTPS call runs
 * through `handles.createPort` on the host.
 */
export function cloudMachinePluginTargets(options: {
  readonly worker: CloudMachineWorkerProcessOptions;
  readonly handles: Pick<CloudMachineCredentialHandles, "createPort">;
  readonly snapshot: () => ExtensionSnapshot;
  readonly compatibility?: (packageState: ExtensionPackageState) => boolean;
}): ReadonlyArray<CloudMachineTargetContribution> {
  return candidates(
    options.snapshot(),
    options.worker.platform,
    options.compatibility,
    options.worker.windowsConfinementAvailable,
  ).map((candidate) => {
    const current = () =>
      candidates(
        options.snapshot(),
        options.worker.platform,
        options.compatibility,
        options.worker.windowsConfinementAvailable,
      ).some((entry) => entry.identity === candidate.identity);
    const https = options.handles.createPort({
      targetId: candidate.declaration.targetId,
      hosts: () => candidate.declaration.hosts,
    });
    const runAct = async (
      act: "describe" | "suspend" | "resume" | "destroy",
      input: CloudMachineActInput,
    ): Promise<CloudMachineActResult> => {
      const outcome = await runCloudMachineWorker(options.worker, {
        reference: candidate.reference,
        componentId: candidate.componentId,
        current,
        https,
        request: {
          act,
          providerMachineId: input.providerMachineId,
          credential: input.credential,
          ...(input.sshPublicKey === undefined ? {} : { sshPublicKey: input.sshPublicKey }),
        },
      });
      if (outcome.kind !== "act-result") {
        throw new Error("Cloud machine target worker did not complete.");
      }
      return outcome.result;
    };
    return {
      targetId: candidate.declaration.targetId,
      displayName: candidate.displayName,
      facts: { installed: true, trusted: true, enabled: true },
      target: {
        kind: CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND,
        hosts: candidate.declaration.hosts,
        create: async (input): Promise<CloudMachineCreateResult> => {
          const outcome = await runCloudMachineWorker(options.worker, {
            reference: candidate.reference,
            componentId: candidate.componentId,
            current,
            https,
            request: {
              act: "create",
              name: input.name,
              recipe: input.recipe,
              credential: input.credential,
              ...(input.sshPublicKey === undefined ? {} : { sshPublicKey: input.sshPublicKey }),
            },
          });
          if (outcome.kind !== "create-result") {
            throw new Error("Cloud machine target worker did not complete.");
          }
          return outcome.result;
        },
        describe: (input) => runAct("describe", input),
        suspend: (input) => runAct("suspend", input),
        resume: (input) => runAct("resume", input),
        destroy: (input) => runAct("destroy", input),
      },
    };
  });
}
