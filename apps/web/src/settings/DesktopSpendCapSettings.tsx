import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { DesktopSpendSummary } from "@octant/contracts/desktop-lease";
import { useCallback, useEffect, useState } from "react";
import { desktopDollars } from "../desktop/desktopPaneModel";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { SettingRow } from "./primitives";

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly summary: DesktopSpendSummary }
  /** The host answers only its own person, at a local window or a Full paired device. */
  | { readonly status: "local-only" }
  | { readonly status: "failed" };

/** The cap the field offers while billed desktops are off. */
const SUGGESTED_CAP_DOLLARS = 50;

function spendStatus(loaded: Loaded, hidden: boolean): string {
  if (loaded.status === "loading") return "Checking this month's spending…";
  if (loaded.status === "local-only") return "Set on the computer Octant runs on.";
  if (loaded.status === "failed")
    return "This window can't ask this computer about desktop spending.";
  const { monthlyCapUsdCents, spentUsdCents } = loaded.summary;
  if (hidden) {
    return monthlyCapUsdCents === undefined
      ? "Off. This month’s spending is hidden."
      : "This month’s spending and cap are hidden.";
  }
  return monthlyCapUsdCents === undefined
    ? `Off. ${desktopDollars(spentUsdCents)} counted this month.`
    : `${desktopDollars(spentUsdCents)} of ${desktopDollars(monthlyCapUsdCents)} counted this month (UTC).`;
}

/**
 * The rows of Settings › Computer use › Disposable desktops that hold the
 * monthly cap for desktops that bill the person. Billed desktops stay off until a cap is set; the host refuses
 * any lease whose estimate would pass it, and only the host's own person (at a
 * local window or a Full paired device) may read or change it.
 */
export function DesktopSpendCapSettings(props: {
  readonly client: Pick<DesktopPaneClient, "request">;
  readonly focusedSetting?: string | undefined;
}) {
  const { client } = props;
  const display = useSettingsDisplay();
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [draft, setDraft] = useState({ dollars: SUGGESTED_CAP_DOLLARS, unfinished: false });
  const { dollars, unfinished } = draft;
  const markPending = useCallback((pending: boolean) => {
    setDraft((current) =>
      current.unfinished === pending ? current : { ...current, unfinished: pending },
    );
  }, []);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  function show(
    answer: Awaited<ReturnType<DesktopPaneClient["request"]>>,
    submittedDraft?: typeof draft,
  ): void {
    if (answer.status === "spend") {
      setLoaded({ status: "loaded", summary: answer.summary });
      const cap = answer.summary.monthlyCapUsdCents;
      const next = cap === undefined ? SUGGESTED_CAP_DOLLARS : Math.round(cap / 100);
      // A save may finish after a newer edit, including while that edit is hidden.
      setDraft((current) =>
        submittedDraft !== undefined && (current !== submittedDraft || current.unfinished)
          ? current
          : { dollars: next, unfinished: false },
      );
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
    if (display.enabled || (monthlyCapUsdCents !== undefined && unfinished)) return;
    setBusy(true);
    setProblem(undefined);
    try {
      show(
        await client.request(
          monthlyCapUsdCents === undefined
            ? { kind: "set-spend-cap" }
            : { kind: "set-spend-cap", monthlyCapUsdCents },
        ),
        draft,
      );
    } catch {
      setProblem("This computer didn't take the cap. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const summary = loaded.status === "loaded" ? loaded.summary : undefined;

  return (
    <>
      <SettingRow
        settingId="desktop-spend-cap"
        label="Monthly cap"
        description="Cloud desktops cost money while they run, and none starts without a cap."
        more="One whose estimate would take the month past the cap does not start either."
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
            onChange={(amount) => setDraft((current) => ({ ...current, dollars: amount }))}
            onDraftPendingChange={markPending}
            readOnlyText={display.enabled ? display.text(String(dollars), "billing") : undefined}
            saved={summary.monthlyCapUsdCents === dollars * 100}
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
                // The cap it already has is not a change to save.
                disabled={
                  display.enabled ||
                  unfinished ||
                  busy ||
                  summary.monthlyCapUsdCents === dollars * 100
                }
                onClick={() => void save(dollars * 100)}
              >
                Set cap
              </OctantButton>
              {summary.monthlyCapUsdCents === undefined ? null : (
                <OctantButton
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={display.enabled || busy}
                  onClick={() => void save(undefined)}
                >
                  Turn off
                </OctantButton>
              )}
            </>
          )
        }
      >
        {spendStatus(loaded, display.enabled)}
      </OctantAlert>
      {problem === undefined ? null : <OctantFieldError>{problem}</OctantFieldError>}
    </>
  );
}
