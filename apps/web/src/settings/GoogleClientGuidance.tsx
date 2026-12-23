import { getInjectedHostBridge } from "../shell/hostBridge";
import { SettingsSetupLink } from "./SettingsSetupLink";

export function GoogleClientGuidance() {
  const host = getInjectedHostBridge();
  return (
    <>
      Google requires a Cloud project. In Personal mode only the project creator can sign in. You
      can keep an existing Internal or External client if your organization allows it.{" "}
      <SettingsSetupLink host={host} href="https://support.google.com/cloud/answer/15549945?hl=en">
        Personal mode guide
      </SettingsSetupLink>
      .
    </>
  );
}
