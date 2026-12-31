import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readRemoteSessionStanding, type MobileRemoteTransport } from "@octant/client-runtime";
import { createMobileDesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { createMobileProjectClient } from "@octant/client-runtime/project-client";
import {
  decodeDesktopMachineId,
  decodeDesktopPlacementId,
  decodeDesktopProviderId,
  type DesktopNetworkPosture,
  type DesktopPaneAnswer,
  type DesktopRecipe,
  type DesktopRecipeKeyChange,
  type DesktopSpendSummary,
  type LeasableDesktopProvider,
} from "@octant/contracts/desktop-lease";
import type { ProjectSummary } from "@octant/contracts/projects";
import { desktopNetworkAllowed } from "@octant/domain";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text, TextInput } from "../ui/Text";
import { t, tShared, tSpan } from "../language/translate";

type DesktopRecipeProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

type SpendState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly summary: DesktopSpendSummary }
  | { readonly status: "local-only" }
  | { readonly status: "failed" };

type ListedMachines = Extract<
  DesktopPaneAnswer,
  { readonly status: "recipe-machines" }
>["machines"];

type RecipeKeyView = Extract<DesktopPaneAnswer, { readonly status: "recipe-key" }>;

interface RecipeDraft {
  readonly providerId: string;
  readonly placementId: string;
  readonly machineId: string;
  readonly machineName: string;
  readonly screen: string;
  readonly network: DesktopNetworkPosture;
  readonly leaseMinutes: number;
  readonly maximumLeaseMinutes: number;
  readonly idleMinutes: number;
  readonly hourlyCost: string;
}

const DEFAULT_LIMITS = { leaseMinutes: 30, maximumLeaseMinutes: 240, idleMinutes: 15 } as const;
const DEFAULT_SCREEN = "1280x800";
const SCREEN_SIZES: ReadonlyArray<DesktopRecipe["screen"]> = [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];
const MINUTE_FIELDS: ReadonlyArray<{
  readonly key: "leaseMinutes" | "maximumLeaseMinutes" | "idleMinutes";
  readonly label: string;
  readonly presets: ReadonlyArray<number>;
}> = [
  { key: "leaseMinutes", label: t("Lasts"), presets: [15, 30, 60, 120] },
  { key: "maximumLeaseMinutes", label: t("Longest"), presets: [30, 60, 120, 240] },
  { key: "idleMinutes", label: t("Idle"), presets: [5, 15, 30, 60] },
];

function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function parseCapCents(typed: string): number | undefined {
  const match = /^\$?\s*(\d{1,6})(?:\.(\d{1,2}))?$/.exec(typed.trim());
  if (match === null) return undefined;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

function parseHourlyCents(typed: string): number | undefined {
  const match = /^\$?\s*(\d{1,5})(?:\.(\d{1,2}))?$/.exec(typed.trim());
  if (match === null) return undefined;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents >= 1 && cents <= 1_000_000 ? cents : undefined;
}

function minuteLabel(minutes: number): string {
  if (minutes % 60 === 0) return tSpan(`${minutes / 60}h`);
  return tSpan(`${minutes}m`);
}

function screenKey(screen: DesktopRecipe["screen"]): string {
  return `${screen.width}x${screen.height}`;
}

function screenOf(key: string): DesktopRecipe["screen"] {
  const [width, height] = key.split("x").map(Number);
  if (
    width !== undefined &&
    height !== undefined &&
    Number.isFinite(width) &&
    Number.isFinite(height)
  ) {
    return { width, height };
  }
  return { width: 1280, height: 800 };
}

function findProvider(
  providers: ReadonlyArray<LeasableDesktopProvider>,
  providerId: string,
): LeasableDesktopProvider | undefined {
  return providers.find((provider) => String(provider.providerId) === providerId);
}

function defaultPlacementOf(provider: LeasableDesktopProvider | undefined): string {
  return String(provider?.placements?.[0]?.placementId ?? "");
}

function draftFromRecipe(
  recipe: DesktopRecipe | undefined,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): RecipeDraft {
  if (recipe !== undefined) {
    const provider = findProvider(providers, String(recipe.providerId));
    return {
      providerId: String(recipe.providerId),
      placementId: String(recipe.placementId ?? defaultPlacementOf(provider)),
      machineId: String(recipe.machine?.machineId ?? ""),
      machineName: recipe.machine?.displayName ?? "",
      screen: screenKey(recipe.screen),
      network: recipe.network,
      leaseMinutes: recipe.leaseMinutes,
      maximumLeaseMinutes: recipe.maximumLeaseMinutes,
      idleMinutes: recipe.idleMinutes,
      hourlyCost:
        recipe.hourlyCostUsdCents === undefined ? "" : (recipe.hourlyCostUsdCents / 100).toFixed(2),
    };
  }
  const firstReady =
    providers.find((provider) => provider.needsSetup === undefined) ?? providers[0];
  return {
    providerId: firstReady === undefined ? "" : String(firstReady.providerId),
    placementId: defaultPlacementOf(firstReady),
    machineId: "",
    machineName: "",
    screen: DEFAULT_SCREEN,
    network: "none",
    ...DEFAULT_LIMITS,
    hourlyCost: "",
  };
}

function selectedPlacement(provider: LeasableDesktopProvider | undefined, placementId: string) {
  return provider?.placements?.find((entry) => String(entry.placementId) === placementId);
}

function draftIsBilled(
  draft: RecipeDraft,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): boolean {
  const provider = findProvider(providers, draft.providerId);
  if (provider === undefined) return false;
  if (provider.placements !== undefined) {
    return selectedPlacement(provider, draft.placementId)?.billed === true;
  }
  return provider.billed === true;
}

function draftNetworkIsAllowed(
  draft: RecipeDraft,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): boolean {
  const provider = findProvider(providers, draft.providerId);
  if (provider === undefined) return false;
  return desktopNetworkAllowed({
    locality: provider.locality,
    placed: (provider.placements?.length ?? 0) > 0,
  });
}

function providerTakesKey(provider: LeasableDesktopProvider | undefined): boolean {
  return provider !== undefined && provider.locality === "cloud" && provider.daemon !== true;
}

function draftToRecipe(
  draft: RecipeDraft,
  saved: DesktopRecipe | undefined,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): DesktopRecipe {
  const provider = findProvider(providers, draft.providerId);
  const placement = selectedPlacement(provider, draft.placementId);
  const hourlyCostUsdCents = draftIsBilled(draft, providers)
    ? parseHourlyCents(draft.hourlyCost)
    : undefined;
  const keep =
    saved !== undefined && String(saved.providerId) === draft.providerId
      ? {
          ...(saved.image === undefined ? {} : { image: saved.image }),
          ...(saved.credentialRef === undefined || provider?.daemon === true
            ? {}
            : { credentialRef: saved.credentialRef }),
        }
      : {};
  return {
    providerId: decodeDesktopProviderId(draft.providerId),
    ...keep,
    ...(provider?.placements !== undefined && draft.placementId !== ""
      ? { placementId: decodeDesktopPlacementId(draft.placementId) }
      : {}),
    ...(placement?.choosesMachine === true && draft.machineId !== ""
      ? {
          machine: {
            machineId: decodeDesktopMachineId(draft.machineId),
            displayName: draft.machineName || draft.machineId,
          },
        }
      : {}),
    screen: screenOf(draft.screen),
    network: draft.network,
    leaseMinutes: draft.leaseMinutes,
    maximumLeaseMinutes: draft.maximumLeaseMinutes,
    idleMinutes: draft.idleMinutes,
    ...(hourlyCostUsdCents === undefined ? {} : { hourlyCostUsdCents }),
  };
}

export interface DesktopSettingsPanelProps {
  readonly transport: MobileRemoteTransport | undefined;
  /** Override standing in tests; live callers read it from the host session. */
  readonly actsAsHostPerson?: boolean;
}

/**
 * Host-wide monthly desktop spend cap and Project disposable desktop recipes
 * on a phone the host's own person paired at Full. The host enforces standing
 * on every request and refuses restricted or unproved devices.
 */
export function DesktopSettingsPanel(props: DesktopSettingsPanelProps) {
  const { colors } = useTheme();
  const { transport } = props;
  const [person, setPerson] = useState(props.actsAsHostPerson === true);

  useEffect(() => {
    if (transport === undefined) {
      setPerson(false);
      return;
    }
    if (props.actsAsHostPerson !== undefined) {
      setPerson(props.actsAsHostPerson);
      return;
    }
    let cancelled = false;
    void readRemoteSessionStanding(transport).then(
      (standing) => {
        if (!cancelled) setPerson(standing.actsAsHostPerson);
      },
      () => {
        if (!cancelled) setPerson(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [transport, props.actsAsHostPerson]);

  const desktopClient = useMemo(
    () => (transport === undefined ? undefined : createMobileDesktopPaneClient(transport)),
    [transport],
  );
  const projectClient = useMemo(
    () => (transport === undefined ? undefined : createMobileProjectClient(transport)),
    [transport],
  );

  // Spend cap state
  const [spend, setSpend] = useState<SpendState>({ status: "loading" });
  const [capInput, setCapInput] = useState("");
  const [spendBusy, setSpendBusy] = useState(false);
  const [spendError, setSpendError] = useState<string>();

  const applySpendAnswer = useCallback((answer: DesktopPaneAnswer) => {
    if (answer.status === "spend") {
      setSpend({ status: "loaded", summary: answer.summary });
      const cap = answer.summary.monthlyCapUsdCents;
      setCapInput(cap === undefined ? "" : (cap / 100).toFixed(2));
    } else if (answer.status === "refused" && answer.reason === "spend-cap-local-only") {
      setSpend({ status: "local-only" });
    } else {
      setSpend({ status: "failed" });
    }
  }, []);

  // Project recipes state
  const [projects, setProjects] = useState<ReadonlyArray<DesktopRecipeProjectSummary>>([]);
  const [providers, setProviders] = useState<ReadonlyArray<LeasableDesktopProvider>>([]);
  const [recipesLoaded, setRecipesLoaded] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>();
  const [draft, setDraft] = useState<RecipeDraft>(() => draftFromRecipe(undefined, []));
  const [recipeKey, setRecipeKey] = useState<RecipeKeyView>();
  const [keyInput, setKeyInput] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [machines, setMachines] = useState<ListedMachines>();
  const [machinesError, setMachinesError] = useState<string>();
  const [recipeBusy, setRecipeBusy] = useState(false);
  const [recipeError, setRecipeError] = useState<string>();
  const [recipeNotice, setRecipeNotice] = useState<string>();

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      if (desktopClient === undefined || projectClient === undefined) return;
      const [spendRes, providersRes, bootstrapRes] = await Promise.allSettled([
        desktopClient.request({ kind: "spend" }, signal),
        desktopClient.request({ kind: "recipe-providers" }, signal),
        projectClient.bootstrap(),
      ]);
      if (signal?.aborted === true) return;
      if (spendRes.status === "fulfilled") applySpendAnswer(spendRes.value);
      else setSpend({ status: "failed" });
      const nextProviders =
        providersRes.status === "fulfilled" && providersRes.value.status === "recipe-providers"
          ? providersRes.value.providers
          : [];
      setProviders(nextProviders);
      if (bootstrapRes.status === "fulfilled") {
        const activeProjects = bootstrapRes.value.active.filter(
          (project): project is DesktopRecipeProjectSummary =>
            (project.type === THREAD_ROUTE.checkout || project.type === THREAD_ROUTE.folder) &&
            project.lifecycle === "active",
        );
        setProjects(activeProjects);
      }
      setRecipesLoaded(true);
    },
    [desktopClient, projectClient, applySpendAnswer],
  );

  useEffect(() => {
    if (!person || desktopClient === undefined || projectClient === undefined) return;
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [person, desktopClient, projectClient, loadAll]);

  const activeProject =
    projects.find((project) => String(project.id) === selectedProjectId) ?? projects[0];

  useEffect(() => {
    setDraft(draftFromRecipe(activeProject?.desktopRecipe, providers));
    setKeyInput("");
    setRemoveKey(false);
    setRecipeError(undefined);
  }, [activeProject?.id, activeProject?.version, activeProject?.desktopRecipe, providers]);

  useEffect(() => {
    if (!person || desktopClient === undefined || activeProject === undefined) {
      setRecipeKey(undefined);
      return;
    }
    const controller = new AbortController();
    void desktopClient
      .request({ kind: "recipe-key", projectId: activeProject.id }, controller.signal)
      .then(
        (answer) => {
          if (!controller.signal.aborted && answer.status === "recipe-key") setRecipeKey(answer);
        },
        () => {
          if (!controller.signal.aborted) setRecipeKey(undefined);
        },
      );
    return () => controller.abort();
  }, [person, desktopClient, activeProject?.id, activeProject?.version]);

  const provider = findProvider(providers, draft.providerId);
  const placement = selectedPlacement(provider, draft.placementId);

  useEffect(() => {
    if (
      !person ||
      desktopClient === undefined ||
      provider === undefined ||
      placement?.choosesMachine !== true
    ) {
      setMachines(undefined);
      setMachinesError(undefined);
      return;
    }
    const controller = new AbortController();
    void desktopClient
      .request(
        {
          kind: "recipe-machines",
          providerId: provider.providerId,
          placementId: placement.placementId,
        },
        controller.signal,
      )
      .then(
        (answer) => {
          if (controller.signal.aborted) return;
          if (answer.status === "recipe-machines") {
            setMachines(answer.machines);
            setMachinesError(undefined);
          } else {
            setMachines(undefined);
            setMachinesError(t("Couldn't list your computers for this provider."));
          }
        },
        () => {
          if (!controller.signal.aborted) {
            setMachines(undefined);
            setMachinesError(t("Couldn't list your computers for this provider."));
          }
        },
      );
    return () => controller.abort();
  }, [person, desktopClient, provider, placement]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { gap: mobileSpacing.md },
        help: { ...mobileTypography.caption, color: colors.textSecondary },
        error: { ...mobileTypography.caption, color: colors.danger },
        card: {
          gap: mobileSpacing.sm,
          padding: mobileSpacing.md,
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
        },
        cardTitle: { ...mobileTypography.body, color: colors.textPrimary, fontWeight: "600" },
        fieldLabel: { ...mobileTypography.caption, color: colors.textSecondary, fontWeight: "500" },
        input: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          borderWidth: 1,
          borderColor: colors.edge,
          backgroundColor: colors.instrumentWell,
          borderRadius: mobileRadii.sm,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.sm,
          minHeight: 44,
        },
        row: { flexDirection: "row", flexWrap: "wrap", gap: mobileSpacing.xs },
        chip: {
          paddingVertical: mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: mobileRadii.sm,
          borderWidth: 1,
          borderColor: colors.edge,
          backgroundColor: colors.control,
          minHeight: 36,
          justifyContent: "center",
        },
        chipSelected: { backgroundColor: colors.selection },
        chipLabel: { ...mobileTypography.caption, color: colors.textPrimary },
        button: {
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          borderRadius: mobileRadii.md,
          borderWidth: 1,
          borderColor: colors.edge,
          backgroundColor: colors.control,
          minHeight: 44,
          justifyContent: "center",
        },
        primaryButton: { backgroundColor: colors.send, borderColor: colors.send },
        primaryLabel: { ...mobileTypography.body, color: colors.sendLabel, fontWeight: "500" },
        buttonLabel: { ...mobileTypography.body, color: colors.textPrimary },
        disabled: { opacity: 0.45 },
      }),
    [colors],
  );

  if (!person || desktopClient === undefined || projectClient === undefined) return null;

  const summary = spend.status === "loaded" ? spend.summary : undefined;
  const typedCapCents = parseCapCents(capInput);
  const capInvalid = capInput.trim() !== "" && typedCapCents === undefined;
  const capUnchanged = typedCapCents === summary?.monthlyCapUsdCents;
  const spendStatusText =
    spend.status === "loading"
      ? t("Checking this month's spending…")
      : spend.status === "local-only"
        ? t("Set on the computer Octant runs on.")
        : spend.status === "failed"
          ? t("Couldn't read desktop spending from this computer.")
          : summary?.monthlyCapUsdCents === undefined
            ? t`Off. ${formatDollars(summary?.spentUsdCents ?? 0)} counted this month.`
            : t`${formatDollars(summary.spentUsdCents)} of ${formatDollars(summary.monthlyCapUsdCents)} counted this month (UTC).`;

  const saveSpendCap = async (monthlyCapUsdCents: number | undefined): Promise<void> => {
    setSpendBusy(true);
    setSpendError(undefined);
    try {
      const answer = await desktopClient.request(
        monthlyCapUsdCents === undefined
          ? { kind: "set-spend-cap" }
          : { kind: "set-spend-cap", monthlyCapUsdCents },
      );
      applySpendAnswer(answer);
    } catch {
      setSpendError(t("This computer didn't take the cap. Try again."));
    } finally {
      setSpendBusy(false);
    }
  };

  const billed = draftIsBilled(draft, providers);
  const allowNetwork = draftNetworkIsAllowed(draft, providers);
  const networkIncompatible = draft.network === "allow" && !allowNetwork;
  const hourlyCents = parseHourlyCents(draft.hourlyCost);
  const costInvalid = billed && draft.hourlyCost.trim() !== "" && hourlyCents === undefined;
  const costReady = !billed || hourlyCents !== undefined;
  const machineReady =
    placement?.choosesMachine !== true ||
    (draft.machineId !== "" &&
      (machines === undefined ||
        machines.some(
          (machine) => String(machine.machineId) === draft.machineId && machine.online,
        )));
  const limitsValid =
    draft.leaseMinutes <= draft.maximumLeaseMinutes &&
    draft.idleMinutes <= draft.maximumLeaseMinutes;
  const providerReady = provider !== undefined && provider.needsSetup === undefined;
  const trimmedKey = keyInput.trim();
  const canSaveRecipe =
    activeProject !== undefined &&
    !recipeBusy &&
    providerReady &&
    !networkIncompatible &&
    costReady &&
    machineReady &&
    limitsValid;

  const saveRecipe = async (nextRecipe: DesktopRecipe | null): Promise<void> => {
    if (activeProject === undefined) return;
    setRecipeBusy(true);
    setRecipeError(undefined);
    setRecipeNotice(undefined);
    const acceptsKey = providerTakesKey(provider);
    const keyChange: DesktopRecipeKeyChange | undefined =
      nextRecipe === null || !acceptsKey
        ? undefined
        : removeKey
          ? { action: "remove" }
          : trimmedKey !== ""
            ? { action: "enter", key: trimmedKey }
            : undefined;
    try {
      const isWork = activeProject.type === THREAD_ROUTE.folder;
      const result = await projectClient.executeProject({
        kind: isWork ? "change-work-project-desktop-recipe" : "change-code-project-desktop-recipe",
        projectId: activeProject.id,
        expectedVersion: activeProject.version,
        recipe: nextRecipe,
        ...(keyChange === undefined ? {} : { key: keyChange }),
      });
      if (
        result.kind !==
        (isWork ? "work-project-desktop-recipe-changed" : "code-project-desktop-recipe-changed")
      ) {
        setRecipeError(t("This computer didn't save the recipe."));
        return;
      }
      setKeyInput("");
      setRemoveKey(false);
      setRecipeNotice(
        nextRecipe === null ? t("Desktop recipe removed.") : t("Desktop recipe saved."),
      );
      await loadAll();
    } catch (error) {
      setRecipeError(
        error instanceof Error && error.message !== ""
          ? error.message
          : t("This computer didn't save the recipe."),
      );
    } finally {
      setRecipeBusy(false);
    }
  };

  const screenOptions = SCREEN_SIZES.map(screenKey);
  if (!screenOptions.includes(draft.screen)) screenOptions.push(draft.screen);

  return (
    <View style={styles.panel} testID="mobile-desktop-settings">
      <View style={styles.card} testID="mobile-desktop-spend-cap">
        <Text style={styles.cardTitle}>{t("Desktops that bill you")}</Text>
        <Text style={styles.help}>
          {t(
            "No billed desktop starts until you set a monthly cap. Lowering it blocks the next billed start; running desktops keep running.",
          )}
        </Text>
        <Text style={styles.help} testID="mobile-desktop-spend-status">
          {spendStatusText}
        </Text>
        <TextInput
          accessibilityLabel={t("Monthly cap in US dollars")}
          editable={!spendBusy && summary !== undefined}
          keyboardType="decimal-pad"
          onChangeText={setCapInput}
          placeholder="50.00"
          placeholderTextColor={colors.textSecondary}
          style={styles.input}
          testID="mobile-desktop-spend-cap-input"
          value={capInput}
        />
        {capInvalid ? (
          <Text style={styles.error}>{t("Enter the cap in dollars, such as 50.")}</Text>
        ) : null}
        {spendError === undefined ? null : <Text style={styles.error}>{tShared(spendError)}</Text>}
        <View style={styles.row}>
          <Pressable
            accessibilityLabel={t("Set monthly cap")}
            accessibilityRole="button"
            accessibilityState={{
              disabled:
                spendBusy || summary === undefined || typedCapCents === undefined || capUnchanged,
            }}
            disabled={
              spendBusy || summary === undefined || typedCapCents === undefined || capUnchanged
            }
            onPress={() => void saveSpendCap(typedCapCents)}
            style={[
              styles.button,
              styles.primaryButton,
              spendBusy || summary === undefined || typedCapCents === undefined || capUnchanged
                ? styles.disabled
                : null,
            ]}
            testID="mobile-desktop-spend-cap-save"
          >
            <Text style={styles.primaryLabel}>{t("Set cap")}</Text>
          </Pressable>
          {summary?.monthlyCapUsdCents === undefined ? null : (
            <Pressable
              accessibilityLabel={t("Turn off billed desktops")}
              accessibilityRole="button"
              accessibilityState={{ disabled: spendBusy }}
              disabled={spendBusy}
              onPress={() => void saveSpendCap(undefined)}
              style={[styles.button, spendBusy ? styles.disabled : null]}
              testID="mobile-desktop-spend-cap-clear"
            >
              <Text style={styles.buttonLabel}>{t("Turn off")}</Text>
            </Pressable>
          )}
        </View>
      </View>

      <View style={styles.card} testID="mobile-desktop-recipes">
        <Text style={styles.cardTitle}>{t("Project desktop recipes")}</Text>
        {!recipesLoaded ? (
          <Text style={styles.help}>{t("Loading Projects…")}</Text>
        ) : activeProject === undefined ? (
          <Text style={styles.help}>{t("No Projects with folders on this computer yet.")}</Text>
        ) : (
          <>
            {projects.length > 1 ? (
              <View style={styles.row}>
                {projects.map((project) => {
                  const chosen = String(project.id) === String(activeProject.id);
                  return (
                    <Pressable
                      key={String(project.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: chosen }}
                      onPress={() => setSelectedProjectId(String(project.id))}
                      style={[styles.chip, chosen ? styles.chipSelected : null]}
                      testID={`mobile-desktop-project-${String(project.id)}`}
                    >
                      <Text style={styles.chipLabel}>
                        {formatScreenshotSafeLabel(project.name)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Text style={styles.help}>{formatScreenshotSafeLabel(activeProject.name)}</Text>
            )}

            {providers.length === 0 ? (
              <Text style={styles.help}>
                {t("No desktop providers are available on this computer.")}
              </Text>
            ) : (
              <>
                <Text style={styles.fieldLabel}>{t("Provider")}</Text>
                <View style={styles.row}>
                  {providers.map((entry) => {
                    const id = String(entry.providerId);
                    const chosen = draft.providerId === id;
                    return (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: chosen }}
                        onPress={() => {
                          setKeyInput("");
                          setRemoveKey(false);
                          setDraft((current) => ({
                            ...current,
                            providerId: id,
                            placementId: defaultPlacementOf(entry),
                            machineId: "",
                            machineName: "",
                          }));
                        }}
                        style={[styles.chip, chosen ? styles.chipSelected : null]}
                        testID={`mobile-desktop-provider-${id}`}
                      >
                        <Text style={styles.chipLabel}>
                          {entry.needsSetup === undefined
                            ? entry.displayName
                            : t`${entry.displayName} (setup needed)`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {provider?.placements !== undefined && provider.placements.length > 0 ? (
                  <>
                    <Text style={styles.fieldLabel}>{t("Runs on")}</Text>
                    <View style={styles.row}>
                      {provider.placements.map((entry) => {
                        const id = String(entry.placementId);
                        const chosen = draft.placementId === id;
                        return (
                          <Pressable
                            key={id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: chosen }}
                            onPress={() =>
                              setDraft((current) => ({
                                ...current,
                                placementId: id,
                                machineId: "",
                                machineName: "",
                              }))
                            }
                            style={[styles.chip, chosen ? styles.chipSelected : null]}
                            testID={`mobile-desktop-placement-${id}`}
                          >
                            <Text style={styles.chipLabel}>{entry.displayName}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                {placement?.choosesMachine === true ? (
                  <>
                    <Text style={styles.fieldLabel}>{t("Computer")}</Text>
                    {machinesError === undefined ? null : (
                      <Text style={styles.error}>{tShared(machinesError)}</Text>
                    )}
                    <View style={styles.row}>
                      {(machines ?? []).map((machine) => {
                        const id = String(machine.machineId);
                        const chosen = draft.machineId === id;
                        return (
                          <Pressable
                            key={id}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: !machine.online, selected: chosen }}
                            disabled={!machine.online}
                            onPress={() =>
                              setDraft((current) => ({
                                ...current,
                                machineId: id,
                                machineName: machine.displayName,
                              }))
                            }
                            style={[
                              styles.chip,
                              chosen ? styles.chipSelected : null,
                              !machine.online ? styles.disabled : null,
                            ]}
                            testID={`mobile-desktop-machine-${id}`}
                          >
                            <Text style={styles.chipLabel}>
                              {machine.online
                                ? formatScreenshotSafeLabel(machine.displayName)
                                : t`${formatScreenshotSafeLabel(machine.displayName)} (offline)`}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                <Text style={styles.fieldLabel}>{t("Screen")}</Text>
                <View style={styles.row}>
                  {screenOptions.map((size) => {
                    const chosen = draft.screen === size;
                    return (
                      <Pressable
                        key={size}
                        accessibilityRole="button"
                        accessibilityState={{ selected: chosen }}
                        onPress={() => setDraft((current) => ({ ...current, screen: size }))}
                        style={[styles.chip, chosen ? styles.chipSelected : null]}
                        testID={`mobile-desktop-screen-${size}`}
                      >
                        <Text style={styles.chipLabel}>{size}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                {allowNetwork || draft.network === "allow" ? (
                  <>
                    <Text style={styles.fieldLabel}>{t("Network")}</Text>
                    <View style={styles.row}>
                      {(["none", "allow"] as const).map((posture) => {
                        const chosen = draft.network === posture;
                        const disabledOption = posture === "allow" && !allowNetwork;
                        return (
                          <Pressable
                            key={posture}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: disabledOption, selected: chosen }}
                            disabled={disabledOption}
                            onPress={() =>
                              setDraft((current) => ({ ...current, network: posture }))
                            }
                            style={[
                              styles.chip,
                              chosen ? styles.chipSelected : null,
                              disabledOption ? styles.disabled : null,
                            ]}
                            testID={`mobile-desktop-network-${posture}`}
                          >
                            <Text style={styles.chipLabel}>
                              {posture === "none" ? t("None (offline)") : t("Allowed")}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {networkIncompatible ? (
                      <Text style={styles.error} testID="mobile-desktop-network-error">
                        {t(
                          "This provider does not allow outbound network. Choose None (offline) before saving.",
                        )}
                      </Text>
                    ) : null}
                  </>
                ) : null}

                {MINUTE_FIELDS.map((field) => {
                  const currentValue = draft[field.key];
                  const choices = field.presets.includes(currentValue)
                    ? field.presets
                    : [...field.presets, currentValue].sort((a, b) => a - b);
                  return (
                    <View key={field.key} style={{ gap: mobileSpacing.xs }}>
                      <Text style={styles.fieldLabel}>{field.label}</Text>
                      <View style={styles.row}>
                        {choices.map((minutes) => {
                          const chosen = currentValue === minutes;
                          return (
                            <Pressable
                              key={minutes}
                              accessibilityRole="button"
                              accessibilityState={{ selected: chosen }}
                              onPress={() =>
                                setDraft((current) => ({ ...current, [field.key]: minutes }))
                              }
                              style={[styles.chip, chosen ? styles.chipSelected : null]}
                              testID={`mobile-desktop-${field.key}-${minutes}`}
                            >
                              <Text style={styles.chipLabel}>{minuteLabel(minutes)}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}

                {!limitsValid ? (
                  <Text style={styles.error}>
                    {t("Longest time must be at least as long as Lasts and Idle.")}
                  </Text>
                ) : null}

                {billed ? (
                  <>
                    <Text style={styles.fieldLabel}>{t("Cost per hour (US dollars)")}</Text>
                    <TextInput
                      accessibilityLabel={t("Cost per hour in US dollars")}
                      keyboardType="decimal-pad"
                      onChangeText={(hourlyCost) =>
                        setDraft((current) => ({ ...current, hourlyCost }))
                      }
                      placeholder="0.40"
                      placeholderTextColor={colors.textSecondary}
                      style={styles.input}
                      testID="mobile-desktop-hourly-cost"
                      value={draft.hourlyCost}
                    />
                    {costInvalid ? (
                      <Text style={styles.error}>
                        {t("Enter a cost per hour in dollars, such as 0.40.")}
                      </Text>
                    ) : null}
                  </>
                ) : null}

                {providerTakesKey(provider) ? (
                  <>
                    <Text style={styles.fieldLabel}>
                      {recipeKey?.key === "saved"
                        ? t`Provider key (saved on computer)`
                        : t`Provider key`}
                    </Text>
                    <TextInput
                      accessibilityLabel={t("Desktop provider API key")}
                      autoCapitalize="none"
                      autoCorrect={false}
                      onChangeText={(value) => {
                        setKeyInput(value);
                        if (value.trim() !== "") setRemoveKey(false);
                      }}
                      placeholder={
                        recipeKey?.key === "saved"
                          ? t("Enter a new key to replace it")
                          : t("Enter API key")
                      }
                      placeholderTextColor={colors.textSecondary}
                      secureTextEntry
                      style={styles.input}
                      testID="mobile-desktop-recipe-key"
                      value={keyInput}
                    />
                    {recipeKey?.key === "saved" ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: removeKey }}
                        onPress={() => {
                          setRemoveKey((current) => !current);
                          setKeyInput("");
                        }}
                        style={[styles.chip, removeKey ? styles.chipSelected : null]}
                        testID="mobile-desktop-recipe-key-remove"
                      >
                        <Text style={styles.chipLabel}>
                          {removeKey ? t("Key will be removed on save") : t("Remove saved key")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : null}

                {recipeError === undefined ? null : (
                  <Text style={styles.error} testID="mobile-desktop-recipe-error">
                    {tShared(recipeError)}
                  </Text>
                )}
                {recipeNotice === undefined ? null : (
                  <Text style={styles.help} testID="mobile-desktop-recipe-notice">
                    {tShared(recipeNotice)}
                  </Text>
                )}

                <View style={styles.row}>
                  <Pressable
                    accessibilityLabel={
                      activeProject.desktopRecipe === undefined ? t("Set recipe") : t("Save recipe")
                    }
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !canSaveRecipe }}
                    disabled={!canSaveRecipe}
                    onPress={() =>
                      void saveRecipe(draftToRecipe(draft, activeProject.desktopRecipe, providers))
                    }
                    style={[
                      styles.button,
                      styles.primaryButton,
                      !canSaveRecipe ? styles.disabled : null,
                    ]}
                    testID="mobile-desktop-recipe-save"
                  >
                    <Text style={styles.primaryLabel}>
                      {activeProject.desktopRecipe === undefined
                        ? t("Set recipe")
                        : t("Save recipe")}
                    </Text>
                  </Pressable>
                  {activeProject.desktopRecipe === undefined ? null : (
                    <Pressable
                      accessibilityLabel={t("Remove recipe")}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: recipeBusy }}
                      disabled={recipeBusy}
                      onPress={() => void saveRecipe(null)}
                      style={[styles.button, recipeBusy ? styles.disabled : null]}
                      testID="mobile-desktop-recipe-remove"
                    >
                      <Text style={styles.buttonLabel}>{t("Remove recipe")}</Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}
          </>
        )}
      </View>
    </View>
  );
}
