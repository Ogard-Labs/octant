import { useEffect } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { useServerCodeProjects, type ServerCodeProject } from "./serverProjectEntries";

/**
 * Wakes a suspended cloud machine when the person opens its server Project
 * (draft or existing thread), and reports live waking status or any refusal
 * right above the composer.
 *
 * The server enforces person-only authority; `autoWake: false` suppresses the
 * automatic request on read-only or restricted views so they read a plain
 * suspended notice instead of triggering an expected refusal.
 */
export function useCloudMachineProjectWake(input: {
  readonly project: ServerCodeProject | undefined;
  readonly autoWake?: boolean | undefined;
}): ComposerNoticeItem | undefined {
  const { cloudMachineWake, wakeCloudMachine, refreshCloudMachine } = useServerCodeProjects();
  const project = input.project;
  const projectId = project?.projectId;
  const cloudMachine = project?.cloudMachine;
  const state = cloudMachine?.state;
  const observedAt = cloudMachine?.stateObservedAt;
  const autoWake = input.autoWake !== false;

  useEffect(() => {
    if (
      !autoWake ||
      projectId === undefined ||
      state !== "suspended" ||
      wakeCloudMachine === undefined
    ) {
      return;
    }
    wakeCloudMachine(projectId, { observedAt });
  }, [autoWake, projectId, state, observedAt, wakeCloudMachine]);

  if (project === undefined || cloudMachine === undefined) return undefined;
  const wakeState = cloudMachineWake?.[String(project.projectId)];

  if (wakeState?.kind === "waking") {
    return {
      key: "cloud-machine-wake",
      tone: "neutral",
      role: "status",
      transient: true,
      label: "Cloud computer status",
      text: `Waking ${project.name}…`,
    };
  }

  if (wakeState?.kind === "failed") {
    return {
      key: "cloud-machine-wake",
      tone: "warning",
      role: "alert",
      text: wakeState.message,
      ...(wakeState.reason === "needs-person" || wakeCloudMachine === undefined
        ? {}
        : {
            action: (
              <OctantButton
                onClick={() => wakeCloudMachine(project.projectId, { force: true })}
                size="sm"
                type="button"
                variant="ghost"
              >
                Try again
              </OctantButton>
            ),
          }),
    };
  }

  if (cloudMachine.state === "resuming" || cloudMachine.state === "provisioning") {
    return {
      key: "cloud-machine-wake",
      tone: "neutral",
      role: "status",
      text:
        cloudMachine.state === "provisioning"
          ? `${project.name} is starting…`
          : `Waking ${project.name}…`,
      ...(refreshCloudMachine === undefined
        ? {}
        : {
            action: (
              <OctantButton
                onClick={() => refreshCloudMachine(project.projectId, cloudMachine.machineId)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Check status
              </OctantButton>
            ),
          }),
    };
  }

  if (cloudMachine.state === "suspended") {
    if (autoWake && wakeCloudMachine !== undefined) {
      return {
        key: "cloud-machine-wake",
        tone: "neutral",
        role: "status",
        transient: true,
        label: "Cloud computer status",
        text: `Waking ${project.name}…`,
      };
    }
    return {
      key: "cloud-machine-wake",
      tone: "warning",
      text: `${project.name} is suspended. Resume it in Settings › Permissions.`,
    };
  }

  return undefined;
}
