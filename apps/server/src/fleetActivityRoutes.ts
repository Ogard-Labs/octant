import {
  FLEET_OFFER_WINDOWS_MEDIA_TYPE,
  FLEET_WAIT_KIND_HEADER,
  decodeFleetActivity,
  decodeFleetActivityFailure,
  type FleetActivity,
  type WindowId,
} from "@octant/contracts";
import { createLocalWindowReadRoute } from "./localWindowReadRoute";
import type { PrincipalKind } from "@octant/domain/remote-access-policy";
import type { ClientPrincipal } from "./clientPrincipal";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

export const FLEET_ACTIVITY_PATH = "/api/fleet-activity";

export interface FleetActivityRouteDependencies {
  readonly service: {
    readonly list: (
      windowId: WindowId,
      reader: PrincipalKind,
      principal?: ClientPrincipal,
      includeOfferWindows?: boolean,
    ) => Promise<FleetActivity>;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * `GET /api/fleet-activity`: which threads need the person and which are
 * running, for the desktop menu bar and person-paired devices.
 */
export function createFleetActivityRouteHandler(dependencies: FleetActivityRouteDependencies) {
  return createLocalWindowReadRoute({
    path: FLEET_ACTIVITY_PATH,
    noun: "Fleet activity",
    plural: "Fleet states",
    read: async (windowId, reader, request, principal) => {
      const menuBar =
        reader === "local-window" &&
        request.headers.get("accept") === FLEET_OFFER_WINDOWS_MEDIA_TYPE;
      const activity = await dependencies.service.list(windowId, reader, principal, menuBar);
      if (menuBar && request.headers.get(FLEET_WAIT_KIND_HEADER) === "1") {
        return decodeFleetActivity(activity);
      }
      // Earlier desktops strictly decode the entire roster, including each thread.
      return decodeFleetActivity({
        ...activity,
        threads: activity.threads.map(({ waitKind: _kind, ...thread }) => thread),
      });
    },
    decodeFailure: decodeFleetActivityFailure,
    windowAuthorityStore: dependencies.windowAuthorityStore,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  });
}
