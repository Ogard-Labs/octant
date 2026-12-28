import { useEffect } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { useServerCodeProjects, type ServerCheckoutProject } from "./serverProjectEntries";

export interface CloudMachineProjectWakeStatus {
  readonly kind: "waking" | "resuming" | "failed" | "suspended";
  readonly tone: "neutral" | "warning";
  readonly role: "status" | "alert";
  readonly transient?: true;
  readonly label?: string;
  readonly text: string;
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
  };
}

/**
 * Wakes a suspended cloud machine when the person opens its server Project
 * (draft, thread, thread tab, or Project tools), and returns the structured
 * live waking status or refusal for any surface to render.
 *
 * The server enforces person-only authority; `autoWake: false` suppresses the
 * automatic request and person-only recovery buttons on read-only or restricted
 * views so they read a plain suspended notice instead of triggering an expected
 * refusal.
 */
export function useCloudMachineProjectWakeStatus(input: {
  readonly project: ServerCheckoutProject | undefined;
  readonly autoWake?: boolean | undefined;
}): CloudMachineProjectWakeStatus | undefined {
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
      kind: "waking",
      tone: "neutral",
      role: "status",
      transient: true,
      label: "Cloud computer status",
      text: `Waking ${project.name}…`,
    };
  }

  if (wakeState?.kind === "failed") {
    return {
      kind: "failed",
      tone: "warning",
      role: "alert",
      text: wakeState.message,
      ...(!autoWake || wakeState.reason === "needs-person" || wakeCloudMachine === undefined
        ? {}
        : {
            action: {
              label: "Try again",
              onClick: () => wakeCloudMachine(project.projectId, { force: true }),
            },
          }),
    };
  }

  if (cloudMachine.state === "resuming" || cloudMachine.state === "provisioning") {
    return {
      kind: "resuming",
      tone: "neutral",
      role: "status",
      text:
        cloudMachine.state === "provisioning"
          ? `${project.name} is starting…`
          : `Waking ${project.name}…`,
      ...(!autoWake || refreshCloudMachine === undefined
        ? {}
        : {
            action: {
              label: "Check status",
              onClick: () => refreshCloudMachine(project.projectId, cloudMachine.machineId),
            },
          }),
    };
  }

  if (cloudMachine.state === "suspended") {
    if (autoWake && wakeCloudMachine !== undefined) {
      return {
        kind: "waking",
        tone: "neutral",
        role: "status",
        transient: true,
        label: "Cloud computer status",
        text: `Waking ${project.name}…`,
      };
    }
    return {
      kind: "suspended",
      tone: "warning",
      role: "status",
      text: `${project.name} is suspended. Resume it in Settings › Computers & devices.`,
    };
  }

  return undefined;
}

/**
 * Composer-notice projection of {@link useCloudMachineProjectWakeStatus} for
 * the checkout and folder composers.
 */
export function useCloudMachineProjectWake(input: {
  readonly project: ServerCheckoutProject | undefined;
  readonly autoWake?: boolean | undefined;
}): ComposerNoticeItem | undefined {
  const status = useCloudMachineProjectWakeStatus(input);
  if (status === undefined) return undefined;
  return {
    key: "cloud-machine-wake",
    tone: status.tone,
    role: status.role,
    ...(status.transient === true ? { transient: true as const } : {}),
    ...(status.label === undefined ? {} : { label: status.label }),
    text: status.text,
    ...(status.action === undefined
      ? {}
      : {
          action: (
            <OctantButton
              onClick={status.action.onClick}
              size="sm"
              type="button"
              variant="secondary"
            >
              {status.action.label}
            </OctantButton>
          ),
        }),
  };
}
