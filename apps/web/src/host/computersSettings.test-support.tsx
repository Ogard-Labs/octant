import { decodeUserProfile } from "@octant/contracts/user-profile";
import ComputersSettings, { type ComputersSettingsProps } from "./ComputersSettings";

const NONE: ReadonlyMap<string, string> = new Map();

/** Settings › Computers & devices with only the parts a test or a scene is about. */
export function ComputersSettingsWith(props: Partial<ComputersSettingsProps>) {
  return (
    <ComputersSettings
      agentAccess={null}
      connectOptions={{}}
      guide={null}
      onOpenExperimental={() => undefined}
      onSettingsChange={() => undefined}
      servers={{ projectNames: NONE, projects: undefined, servers: undefined }}
      settings={{
        pairedDeviceLifetime: "90-days",
        userProfile: decodeUserProfile({ accent: "indigo", avatar: { kind: "initials" } }),
      }}
      sync={null}
      {...props}
    />
  );
}
