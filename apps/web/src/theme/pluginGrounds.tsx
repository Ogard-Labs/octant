import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { groundContributions, type ContributedGround } from "@octant/plugin-host/grounds";
import {
  homeWidgetContributions,
  homeWidgetsOff,
  type HomeWidget,
} from "@octant/plugin-host/home-widgets";
import type { ThemePreset } from "@octant/theme";
import { createContext, useContext, type ReactNode } from "react";
import { useHostExtensionSnapshotReading } from "../shell/firstPartyPluginsEffective";
import { PluginThemesContext } from "./pluginThemes";

const NO_PLUGIN_GROUNDS: ReadonlyArray<ContributedGround> = [];

/**
 * The character grounds installed, trusted and enabled plugins offer, as data.
 * Anything rendered outside the shell sees none.
 */
export const PluginGroundsContext =
  createContext<ReadonlyArray<ContributedGround>>(NO_PLUGIN_GROUNDS);

export function usePluginGrounds(): ReadonlyArray<ContributedGround> {
  return useContext(PluginGroundsContext);
}

/**
 * The Home widgets installed, trusted and enabled plugins offer. `unread`
 * until the host first answers, so a plugin widget already on the board waits
 * for that answer rather than reading as switched off.
 */
export type PluginHomeWidgets =
  | { readonly status: "unread" }
  | {
      readonly status: "read";
      readonly widgets: ReadonlyArray<HomeWidget>;
      /** Widgets of installed plugins that are not on offer now; absent when there are none. */
      readonly off?: ReadonlyArray<HomeWidget>;
    };

const UNREAD_HOME_WIDGETS: PluginHomeWidgets = { status: "unread" };

/** Anything rendered outside the shell sees none. */
export const PluginHomeWidgetsContext = createContext<PluginHomeWidgets>({
  status: "read",
  widgets: [],
});

export function usePluginHomeWidgets(): PluginHomeWidgets {
  return useContext(PluginHomeWidgetsContext);
}

export interface PluginContributions {
  readonly grounds: ReadonlyArray<ContributedGround>;
  readonly homeWidgets: PluginHomeWidgets;
}

const NO_PLUGIN_CONTRIBUTIONS: PluginContributions = {
  grounds: NO_PLUGIN_GROUNDS,
  homeWidgets: UNREAD_HOME_WIDGETS,
};

function readPluginContributions(snapshot: ExtensionSnapshot): PluginContributions {
  const grounds = groundContributions(snapshot.packages);
  const off = homeWidgetsOff(snapshot.packages);
  return {
    grounds: grounds.length === 0 ? NO_PLUGIN_GROUNDS : grounds,
    homeWidgets: {
      status: "read",
      widgets: homeWidgetContributions(snapshot.packages),
      ...(off.length === 0 ? {} : { off }),
    },
  };
}

// Each part is kept apart: a plugin widget switched on or off is a new
// reading, and the grounds menu would draw again for it if the grounds it
// holds were replaced by an equal copy.
function settlePluginContributions(
  current: PluginContributions,
  next: PluginContributions,
): PluginContributions {
  const grounds =
    JSON.stringify(current.grounds) === JSON.stringify(next.grounds)
      ? current.grounds
      : next.grounds;
  const homeWidgets =
    JSON.stringify(current.homeWidgets) === JSON.stringify(next.homeWidgets)
      ? current.homeWidgets
      : next.homeWidgets;
  return grounds === current.grounds && homeWidgets === current.homeWidgets
    ? current
    : { grounds, homeWidgets };
}

/**
 * Reads the contributed grounds and Home widgets from one request for the
 * host's extension snapshot, again whenever an extension changes, so switching
 * a plugin off takes its grounds out of the menu and its widgets out of the
 * gallery at once. A ground the person already picked is their own copy and is
 * unaffected.
 */
export function useHostPluginContributions(
  client: ExtensionClient,
  changeRevision: number,
): PluginContributions {
  return useHostExtensionSnapshotReading(
    client,
    changeRevision,
    NO_PLUGIN_CONTRIBUTIONS,
    readPluginContributions,
    settlePluginContributions,
  );
}

/** What installed, trusted and enabled plugins contribute: themes, grounds and Home widgets. */
export function PluginContributionsProvider(props: {
  readonly themes: ReadonlyArray<ThemePreset>;
  readonly grounds: ReadonlyArray<ContributedGround>;
  readonly homeWidgets: PluginHomeWidgets;
  readonly children: ReactNode;
}) {
  return (
    <PluginThemesContext.Provider value={props.themes}>
      <PluginGroundsContext.Provider value={props.grounds}>
        <PluginHomeWidgetsContext.Provider value={props.homeWidgets}>
          {props.children}
        </PluginHomeWidgetsContext.Provider>
      </PluginGroundsContext.Provider>
    </PluginThemesContext.Provider>
  );
}
