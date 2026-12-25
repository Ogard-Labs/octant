import { useEffect, useId, useState } from "react";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import {
  HOST_MEMORY_LIMIT_MAX_GB,
  HOST_MEMORY_LIMIT_MIN_GB,
  type HostMemoryLimits as HostMemoryLimitsValue,
  type HostMemoryStatus,
} from "@octant/contracts/host-control";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsState } from "../settings/primitives";

/**
 * Settings › This computer › Memory limits. Automatic keeps the host's built-in limits,
 * which shrink on a small Mac; Custom sets the two sizes at which the host
 * counts its own memory as low and very low. The host checks the numbers and
 * answers a bad pair with a plain message, shown as it arrived.
 */

export interface HostMemoryLimitsProps {
  readonly client: Pick<HostControlClient, "setMemoryLimits">;
  readonly memory: HostMemoryStatus;
  /** Called after the host saved the limits, so the card can read them back. */
  readonly onSaved: () => void;
}

type Mode = HostMemoryLimitsValue["kind"];

type Feedback =
  | { readonly kind: "success"; readonly text: string }
  | { readonly kind: "error"; readonly text: string };

const MEGABYTES_PER_GB = 1024;

function formatGb(gb: number): string {
  return String(Math.round(gb * 100) / 100);
}

function megabytesToGb(megabytes: number): string {
  return formatGb(megabytes / MEGABYTES_PER_GB);
}

function describeLimits(memory: HostMemoryStatus): string {
  const { limits, effectiveLimits } = memory;
  if (limits.kind === "custom") {
    return `Custom. Low once Octant itself uses ${formatGb(limits.pressuredGb)} GB, very low at ${formatGb(limits.criticalGb)} GB.`;
  }
  return `Automatic. Low once Octant itself uses ${megabytesToGb(effectiveLimits.pressuredMegabytes)} GB, very low at ${megabytesToGb(effectiveLimits.criticalMegabytes)} GB.`;
}

export function HostMemoryLimits({ client, memory, onSaved }: HostMemoryLimitsProps) {
  const fieldId = useId();
  const { limits } = memory;
  const savedPressured =
    limits.kind === "custom"
      ? formatGb(limits.pressuredGb)
      : megabytesToGb(memory.effectiveLimits.pressuredMegabytes);
  const savedCritical =
    limits.kind === "custom"
      ? formatGb(limits.criticalGb)
      : megabytesToGb(memory.effectiveLimits.criticalMegabytes);
  const [mode, setMode] = useState<Mode>(limits.kind);
  const [pressured, setPressured] = useState(savedPressured);
  const [critical, setCritical] = useState(savedCritical);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();

  // The saved limits are the host's word; a reading that changed them, here or
  // from another window, replaces the draft.
  useEffect(() => {
    setMode(limits.kind);
    setPressured(savedPressured);
    setCritical(savedCritical);
  }, [limits.kind, savedPressured, savedCritical]);

  const unchanged =
    mode === limits.kind &&
    (mode === "automatic" || (pressured === savedPressured && critical === savedCritical));

  const save = async (target: Mode = mode) => {
    setFeedback(undefined);
    let request: Parameters<HostControlClient["setMemoryLimits"]>[0];
    if (target === "automatic") {
      request = { limits: { kind: "automatic" } };
    } else {
      const pressuredGb = pressured.trim() === "" ? Number.NaN : Number(pressured);
      const criticalGb = critical.trim() === "" ? Number.NaN : Number(critical);
      if (!Number.isFinite(pressuredGb) || !Number.isFinite(criticalGb)) {
        setFeedback({ kind: "error", text: "Enter both limits as a number of GB." });
        return;
      }
      request = { limits: { kind: "custom", pressuredGb, criticalGb } };
    }
    setBusy(true);
    try {
      const outcome = await client.setMemoryLimits(request);
      if (outcome.kind === "refused") {
        setFeedback({ kind: "error", text: outcome.message });
        return;
      }
      setFeedback({ kind: "success", text: "Memory limits saved." });
      onSaved();
    } catch {
      setFeedback({ kind: "error", text: "The memory limits could not be saved." });
    } finally {
      setBusy(false);
    }
  };

  // The choice is the row's control at the content edge. Automatic applies as
  // it is chosen, as every other select on the page does; Custom opens its two
  // sizes as rows with their own Save, since a pair is saved together. A Save
  // after the select pushed the select off the edge.
  return (
    <>
      <div className="setgroup">
        <SettingRow
          description={describeLimits(memory)}
          htmlFor={`${fieldId}-mode`}
          label="Memory limits"
          scope="host"
          settingId="host-memory-limits"
        >
          <OctantSelectField
            aria-label="Memory limits"
            disabled={busy}
            id={`${fieldId}-mode`}
            onValueChange={(value) => {
              if (value !== "automatic" && value !== "custom") return;
              setMode(value);
              if (value === "automatic" && limits.kind !== "automatic") void save("automatic");
            }}
            options={[
              { id: "automatic", label: "Automatic" },
              { id: "custom", label: "Custom" },
            ]}
            value={mode}
          />
        </SettingRow>
        {mode === "custom" ? (
          <>
            <SettingRow
              description="How much memory Octant itself uses when it counts memory as low."
              label="Low at"
              scope="host"
              settingId="host-memory-limits-low"
            >
              <OctantNumberStepper
                field
                label="Low at"
                max={HOST_MEMORY_LIMIT_MAX_GB}
                min={HOST_MEMORY_LIMIT_MIN_GB}
                onChange={(value) => setPressured(formatGb(value))}
                saved={unchanged}
                step={0.5}
                suffix="GB"
                value={Number(pressured)}
              />
            </SettingRow>
            <SettingRow
              description="The size at which it counts memory as very low; above low."
              label="Very low at"
              scope="host"
              settingId="host-memory-limits-very-low"
            >
              <OctantNumberStepper
                field
                label="Very low at"
                max={HOST_MEMORY_LIMIT_MAX_GB}
                min={HOST_MEMORY_LIMIT_MIN_GB}
                onChange={(value) => setCritical(formatGb(value))}
                saved={unchanged}
                step={0.5}
                suffix="GB"
                value={Number(critical)}
              />
            </SettingRow>
            <SettingRow
              description={`Each from ${HOST_MEMORY_LIMIT_MIN_GB} to ${HOST_MEMORY_LIMIT_MAX_GB} GB, used as entered however much memory the computer has.`}
              label="Apply custom limits"
              more="They change when Octant frees idle work, never what a running turn does."
              scope="host"
              settingId="host-memory-limits-save"
            >
              <OctantButton
                disabled={busy || unchanged}
                onClick={() => void save()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Save memory limits
              </OctantButton>
            </SettingRow>
          </>
        ) : null}
      </div>
      {feedback === undefined ? null : (
        <SettingsState kind={feedback.kind}>{feedback.text}</SettingsState>
      )}
    </>
  );
}
