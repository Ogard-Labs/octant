import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback } from "react";
import type { MobileStackParams } from "../navigation/routes";
import { AutomationDetailScreen } from "./AutomationDetail";
import { AutomationEditorScreen } from "./AutomationEditorScreen";
import { AutomationsScreen } from "./AutomationsScreen";
import type { AutomationTarget } from "./automationsPresentation";

type RouteProps<Name extends keyof MobileStackParams> = NativeStackScreenProps<
  MobileStackParams,
  Name
>;

/** The place itself, on its own tab, over a phone's list or on the workbench's stage. */
export function AutomationsRoute({
  navigation,
  route,
}: RouteProps<"automations"> | RouteProps<"automationsRoot">) {
  const open = useCallback(
    (target: AutomationTarget) => navigation.push("automation", target),
    [navigation],
  );
  // Kept with the page, so folding a phone or opening it finds the same one.
  const select = useCallback(
    (target: AutomationTarget | undefined) => navigation.setParams({ open: target }),
    [navigation],
  );
  return (
    <AutomationsScreen
      onEdit={(target) => navigation.push("automationEditor", target)}
      onNew={(hostId) => navigation.push("automationEditor", { hostId })}
      onOpen={open}
      onOpenThread={(row) => navigation.push("thread", { row })}
      onSelect={select}
      selected={route.params?.open}
    />
  );
}

export function AutomationRoute({ navigation, route }: RouteProps<"automation">) {
  const { automationId, hostId } = route.params;
  return (
    <AutomationDetailScreen
      key={`${hostId}:${automationId}`}
      onArchived={() => navigation.goBack()}
      onEdit={() => navigation.push("automationEditor", { hostId, automationId })}
      onOpenThread={(row) => navigation.push("thread", { row })}
      target={route.params}
    />
  );
}

export function AutomationEditorRoute({ navigation, route }: RouteProps<"automationEditor">) {
  const { automationId, hostId } = route.params;
  const saved = useCallback(
    (target: AutomationTarget) => {
      // A changed one is on the page below; a new one has none yet.
      if (automationId === undefined) navigation.replace("automation", target);
      else navigation.goBack();
    },
    [automationId, navigation],
  );
  return <AutomationEditorScreen automationId={automationId} hostId={hostId} onSaved={saved} />;
}
