import type { MultiModelPool, MultiModelPoolCandidate } from "@octant/contracts/multi-model-pool";
import type {
  ComposerPoolCandidateView,
  ComposerPoolModel,
} from "@octant/domain/composer-pool-policy";
import { Layers } from "../ui/icons";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { readableModelId } from "./providerModelLabel";
import "./composer-pool-control.css";

export interface ComposerPoolControlProps {
  /** Settings-derived pool projection; the control can only narrow it. */
  readonly model: ComposerPoolModel;
  /** Currently persisted thread pool, when multi-model routing is active. */
  readonly pool?: MultiModelPool | undefined;
  /**
   * Applies the narrowed pool, or `undefined` to restore the unchanged
   * single-model flow. Must resolve `true` only when the server accepted it.
   */
  readonly onApply: (pool: MultiModelPool | undefined) => Promise<boolean> | boolean;
  readonly disabled?: boolean;
}

function candidateKey(candidate: MultiModelPoolCandidate): string {
  return `${candidate.hostId}:${candidate.providerInstanceId}:${candidate.modelId}`;
}

function initialSelection(
  model: ComposerPoolModel,
  pool: MultiModelPool | undefined,
): ReadonlySet<string> {
  if (pool !== undefined) return new Set(pool.candidates.map(candidateKey));
  if (model.kind !== "ready") return new Set();
  return new Set(
    model.candidates
      .filter((view) => view.isCurrent && view.selectable)
      .map((view) => candidateKey(view.candidate)),
  );
}

export function ComposerPoolControl(props: ComposerPoolControlProps) {
  const [open, setOpen] = useState(false);
  // Turning the switch on opens the editor that asks for the models; the
  // switch shows that choice while the editor is open and goes back on cancel.
  const [turningOn, setTurningOn] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set());
  const [mixedVendorAllowed, setMixedVendorAllowed] = useState(false);
  const [higherCostFallbackAllowed, setHigherCostFallbackAllowed] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const statusId = useId();
  const applyHintId = useId();
  const higherCostHintId = useId();
  const titleId = useId();

  // A local binding narrows where the property does not, and a narrowed value
  // is the answer here: asserting past `undefined` claims knowledge the
  // compiler was never given.
  const pool = props.pool;
  const active = pool !== undefined;

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setTurningOn(false);
      return;
    }
    // Reopening always starts from the persisted pool (or the current route),
    // so a prior draft never leaks into a fresh editing session.
    setSelectedKeys(initialSelection(props.model, props.pool));
    setMixedVendorAllowed(
      pool !== undefined &&
        props.model.kind === "ready" &&
        props.model.candidates.some(
          (view) =>
            view.requiresMixedVendor &&
            pool.candidates.some(
              (candidate) => candidateKey(candidate) === candidateKey(view.candidate),
            ),
        ),
    );
    setHigherCostFallbackAllowed(pool?.higherCostFallbackAllowed === true);
    setQuery("");
    setError(undefined);
  }

  const disabledReason =
    props.model.kind === "loading"
      ? "Loading eligible models…"
      : props.model.kind === "unavailable"
        ? props.model.reason
        : undefined;

  const status =
    pool === undefined
      ? disabledReason
      : `Multi-model pool of ${pool.candidates.length} models is active.`;

  const ready = props.model.kind === "ready" ? props.model : undefined;
  const visible =
    ready === undefined ? [] : ready.candidates.filter((view) => matchesQuery(view, query));
  const selectedCount = selectedKeys.size;

  function toggleCandidate(view: ComposerPoolCandidateView, checked: boolean) {
    setSelectedKeys((current) => {
      const next = new Set(current);
      const key = candidateKey(view.candidate);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  function withdrawMixedVendor() {
    setMixedVendorAllowed(false);
    // Cross-vendor selections lose their explicit consent, so they leave the
    // draft immediately rather than lingering silently.
    if (ready === undefined) return;
    setSelectedKeys((current) => {
      const next = new Set(current);
      for (const view of ready.candidates) {
        if (view.requiresMixedVendor) next.delete(candidateKey(view.candidate));
      }
      return next;
    });
  }

  async function apply(pool: MultiModelPool | undefined) {
    setApplying(true);
    setError(undefined);
    try {
      const accepted = await props.onApply(pool);
      if (accepted) {
        setOpen(false);
        setTurningOn(false);
      } else {
        setError(
          pool === undefined
            ? "The single-model flow could not be restored. Try again."
            : "The pool could not be applied. Try again.",
        );
      }
    } catch {
      setError(
        pool === undefined
          ? "The single-model flow could not be restored. Try again."
          : "The pool could not be applied. Try again.",
      );
    } finally {
      setApplying(false);
    }
  }

  function applySelection() {
    if (ready === undefined) return;
    const candidates = ready.candidates
      .filter((view) => selectedKeys.has(candidateKey(view.candidate)))
      .map((view) => view.candidate);
    // The persisted pool grants routing among exactly these pinned candidates;
    // cross-vendor members were individually gated behind the explicit opt-in.
    void apply({
      candidates,
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed,
    } as MultiModelPool);
  }

  // The row's second line says what the switch does or why it cannot: the
  // reason a pool is unavailable, the pool's size, or what turning it on asks.
  const detail =
    pool !== undefined
      ? `${pool.candidates.length} models share the turns`
      : (disabledReason ?? "Share the turns across models");
  const switchDisabled = props.disabled === true || (disabledReason !== undefined && !active);

  return (
    <div className="composer-pool-control">
      <OctantPopover
        className="composer-pool-control__editor"
        onOpenChange={handleOpenChange}
        open={open}
        side="top"
        titledBy={titleId}
        trigger={
          <>
            <Layers aria-hidden="true" size={16} />
            <span className="composer-pool-control__text">
              <span className="oct-menu-option">Use multiple models</span>
              <span className="oct-menu-detail">{detail}</span>
            </span>
          </>
        }
        triggerAriaPressed={active}
        triggerClassName="composer-pool-control__trigger"
        triggerDescribedBy={statusId}
        triggerDisabled={props.disabled === true || disabledReason !== undefined}
        triggerLabel="Use multiple models"
        {...(disabledReason === undefined ? {} : { triggerTooltip: disabledReason })}
      >
        <h2 className="composer-pool-control__title" id={titleId}>
          Use multiple models
        </h2>
        {ready === undefined ? null : (
          <>
            <label className="composer-pool-control__search">
              <span className="composer-pool-control__visually-hidden">Search models</span>
              <OctantInput
                aria-label="Search models"
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="Search models"
                type="search"
                value={query}
              />
            </label>
            <ul className="composer-pool-control__options">
              {visible.map((view) => {
                const key = candidateKey(view.candidate);
                const gatedByMixedVendor = view.requiresMixedVendor && !mixedVendorAllowed;
                const checkboxDisabled = !view.selectable || gatedByMixedVendor || applying;
                // Named as the picker and the composer's pill name it.
                const name = `${view.providerName} — ${readableModelId(view.modelName)}`;
                return (
                  <li className="composer-pool-control__option" key={key}>
                    <label
                      className={`composer-pool-control__option-label${
                        checkboxDisabled ? " composer-pool-control__option-label--disabled" : ""
                      }`}
                    >
                      <OctantCheckbox
                        aria-label={name}
                        checked={selectedKeys.has(key)}
                        className="window-no-drag"
                        disabled={checkboxDisabled}
                        onChange={(event) => toggleCandidate(view, event.currentTarget.checked)}
                      />
                      <span title={String(view.candidate.modelId)}>
                        {name}
                        {view.isCurrent
                          ? view.hiddenCurrent
                            ? " (current · hidden in Settings)"
                            : " (current)"
                          : ""}
                      </span>
                    </label>
                    {view.unavailableReason === undefined ? null : (
                      <span className="composer-pool-control__option-reason">
                        {view.unavailableReason}
                      </span>
                    )}
                    {view.selectable && gatedByMixedVendor ? (
                      <span className="composer-pool-control__option-reason">
                        Requires the mixed-vendor opt-in.
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {ready.mixedVendorRequired ? (
              <div className="composer-pool-control__mixed-vendor">
                <label className="composer-pool-control__option-label">
                  <OctantCheckbox
                    aria-label="Allow mixed-vendor routing"
                    checked={mixedVendorAllowed}
                    className="window-no-drag"
                    disabled={applying}
                    onChange={(event) =>
                      event.currentTarget.checked
                        ? setMixedVendorAllowed(true)
                        : withdrawMixedVendor()
                    }
                  />
                  <span>Allow mixed-vendor routing</span>
                </label>
                <p className="composer-pool-control__disclosure">
                  Models from other vendors can receive this thread&apos;s context when routing
                  selects them. This never configures credentials or widens authority.
                </p>
              </div>
            ) : null}
            <div className="composer-pool-control__fallback-cost">
              <label className="composer-pool-control__option-label">
                <OctantCheckbox
                  aria-describedby={higherCostHintId}
                  aria-label="Allow higher-cost fallback"
                  checked={higherCostFallbackAllowed}
                  className="window-no-drag"
                  disabled={applying}
                  onChange={(event) => setHigherCostFallbackAllowed(event.currentTarget.checked)}
                />
                <span>Allow higher-cost fallback</span>
              </label>
              <p className="composer-pool-control__disclosure" id={higherCostHintId}>
                Allow fallback to pricier or unpriced models (such as local or custom models) when
                the first model is unavailable.
              </p>
            </div>
            {error === undefined ? null : (
              <OctantAlert className="composer-pool-control__error" tone="danger">
                {error}
              </OctantAlert>
            )}
            <div className="composer-pool-control__actions">
              <OctantButton
                aria-describedby={applyHintId}
                disabled={selectedCount < 2 || applying}
                onClick={applySelection}
                type="button"
              >
                Apply pool
              </OctantButton>
              <span className="composer-pool-control__hint" id={applyHintId}>
                Select at least two eligible models to route across a pool.
              </span>
              {active ? (
                <OctantButton
                  disabled={applying}
                  onClick={() => void apply(undefined)}
                  type="button"
                  variant="secondary"
                >
                  Use single model
                </OctantButton>
              ) : null}
            </div>
          </>
        )}
      </OctantPopover>
      {/* On asks which models share the turns, since a pool of one is no
          pool; off goes back to the thread's one model at once. */}
      <OctantSwitch
        checked={active || turningOn}
        disabled={switchDisabled || applying}
        label="Multiple models"
        onCheckedChange={(checked) => {
          if (checked) {
            handleOpenChange(true);
            setTurningOn(true);
          } else if (turningOn && !active) handleOpenChange(false);
          else void apply(undefined);
        }}
      />
      <span
        className="composer-pool-control__status composer-pool-control__visually-hidden"
        id={statusId}
        role="status"
      >
        {status ?? ""}
      </span>
    </div>
  );
}

function matchesQuery(view: ComposerPoolCandidateView, query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === "") return true;
  return `${view.providerName} ${view.modelName} ${String(view.candidate.modelId)}`
    .toLowerCase()
    .includes(trimmed);
}
