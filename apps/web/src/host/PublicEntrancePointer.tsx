import { useEffect, useState } from "react";
import { SettingRow, SettingsSection } from "../settings/primitives";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { field } from "./hubEntranceAction";
import { PUBLIC_ENTRANCE_INTRO, readPublicEntrance } from "./HubPublicEntranceSection";

/**
 * The public entrance among the ways to reach this computer: whether it is on,
 * and where it is set. Its switch stays with the experiments.
 */
export function PublicEntrancePointer(props: {
  readonly hub: HubAdministrationBridge | undefined;
  readonly onOpen: () => void;
}) {
  const request = props.hub?.hubAdministrationRequest;
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    let closed = false;
    void request?.("status").then(
      ({ body, status }) => {
        const entrance =
          status === 200 ? readPublicEntrance(field(body, "publicEntrance")) : undefined;
        if (!closed) setOn(entrance?.enabled);
      },
      () => undefined,
    );
    return () => {
      closed = true;
    };
  }, [request]);
  return (
    <SettingsSection description={PUBLIC_ENTRANCE_INTRO} title="Public entrance">
      <div className="setgroup">
        <SettingRow
          description="It is an experiment, so its switch is on that page."
          label={on === undefined ? "Public entrance" : `Public entrance is ${on ? "on" : "off"}`}
          scope="host"
          settingId="public-entrance-set-up"
        >
          <OctantButton onClick={props.onOpen} size="sm" type="button" variant="secondary">
            Open Experimental
          </OctantButton>
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
