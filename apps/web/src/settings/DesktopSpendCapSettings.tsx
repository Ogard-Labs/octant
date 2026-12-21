import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { DesktopSpendSummary } from "@octant/contracts/desktop-lease";
import { useEffect, useState } from "react";
import { desktopDollars } from "../desktop/desktopPaneModel";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { SettingRow, SettingsSection } from "./primitives";

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly summary: DesktopSpendSummary }
  /** The host answers only its own person, at a local window or a Full paired device. */
  | { readonly status: "local-only" }
  | { readonly status: "failed" };

/** The cap the field offers while billed desktops are off. */
const SUGGESTED_CAP_DOLLARS = 50;

/**
 * Settings › Computer use › the monthly cap for disposable desktops that bill
 * the person. Billed desktops stay off until a cap is set; the host refuses
 * any lease whose estimate would pass it, and only the host's own person (at a
 * local window or a Full paired device) may read or change it.
 */
export function DesktopSpendCapSettings(props: {
  readonly client: Pick<DesktopPaneClient, "request">;
  readonly focusedSetting?: string | undefined;
}) {
  const { client } = props;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [dollars, setDollars] = useState(SUGGESTED_CAP_DOLLARS);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  function show(answer: Awaited<ReturnType<DesktopPaneClient["request"]>>): void {
    if (answer.status === "spend") {
      setLoaded({ status: "loaded", summary: answer.summary });
      const cap = answer.summary.monthlyCapUsdCents;
      setDollars(cap === undefined ? SUGGESTED_CAP_DOLLARS : Math.round(cap / 100));
    } else if (answer.status === "refused" && answer.reason === "spend-cap-local-only") {
      setLoaded({ status: "local-only" });
    } else {
      setLoaded({ status: "failed" });
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    client.request({ kind: "spend" }, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) show(answer);
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ status: "failed" });
      },
    );
    return () => controller.abort();
  }, [client]);

  async function save(monthlyCapUsdCents: number | undefined): Promise<void> {
    setBusy(true);
    setProblem(undefined);
    try {
      show(
        await client.request(
          monthlyCapUsdCents === undefined
            ? { kind: "set-spend-cap" }
            : { kind: "set-spend-cap", monthlyCapUsdCents },
        ),
      );
    } catch {
      setProblem("This computer didn't take the cap. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const summary = loaded.status === "loaded" ? loaded.summary : undefined;
  const status =
    loaded.status === "loading"
      ? "Checking this month's spending…"
      : loaded.status === "local-only"
        ? "Set on the computer Octant runs on."
        : loaded.status === "failed"
          ? "This window can't ask this computer about desktop spending."
          : summary?.monthlyCapUsdCents === undefined
            ? `Off. ${desktopDollars(summary?.spentUsdCents ?? 0)} counted this month.`
            : `${desktopDollars(summary.spentUsdCents)} of ${desktopDollars(summary.monthlyCapUsdCents)} counted this month (UTC).`;

  return (
    <SettingsSection
      title="Desktops that bill you"
      description="Disposable desktops in your cloud account cost money while they run."
    >
      <div className="setgroup">
        <SettingRow
          settingId="desktop-spend-cap"
          label="Monthly cap"
          description="No desktop that bills you starts until you set a cap."
          more="Octant estimates each one's cost before it starts and refuses it if the month's total would pass the cap; desktops already running keep running."
          scope="host"
          focused={props.focusedSetting === "desktop-spend-cap"}
        >
          {/* The field and its buttons wait for the host's answer: a window
              it does not answer has nothing to change, and the line under
              the row says why. */}
          {summary === undefined ? null : (
            <OctantNumberStepper
              field
              label="Monthly cap in US dollars"
              max={999_999}
              min={0}
              onChange={setDollars}
              suffix="USD"
              value={dollars}
            />
          )}
        </SettingRow>
        {/* The month's count belongs to the cap's group; under it, outside
            any card, it read as loose text (review, 2026-12-18). Set cap and
            Turn off stand at the count's end, so the field alone ends the cap's
            row on the content edge as every number field in Settings does;
            beside it they pushed the field 75px in. */}
        <OctantAlert
          layout="row"
          action={
            summary === undefined ? undefined : (
              <>
                <OctantButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void save(dollars * 100)}
                >
                  Set cap
                </OctantButton>
                {summary.monthlyCapUsdCents === undefined ? null : (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void save(undefined)}
                  >
                    Turn off
                  </OctantButton>
                )}
              </>
            )
          }
        >
          {status}
        </OctantAlert>
      </div>
      {problem === undefined ? null : <OctantFieldError>{problem}</OctantFieldError>}
    </SettingsSection>
  );
}
