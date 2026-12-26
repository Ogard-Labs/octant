import { useState } from "react";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import {
  formatHostConnectionReport,
  hostConnectionStoppedAt,
  type HostConnectionDiagnosis,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { useTheme } from "../../design-system";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { tShared } from "../language/translate";

/**
 * Under a computer that could not be reached: the stage that stopped the
 * attempt, what to try next, and **Copy connection report**. The report names
 * no address, host, pin, fingerprint or id, and goes only where the person
 * pastes it.
 */
export function ConnectionDiagnosisPanel(props: {
  readonly diagnosis: HostConnectionDiagnosis;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    const report = formatHostConnectionReport(props.diagnosis, {
      appVersion: Constants.expoConfig?.version ?? "unknown",
      at: new Date(),
    });
    void Clipboard.setStringAsync(report).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  return (
    <ListSection
      title={`${MOBILE_COPY.connectionStoppedAt}: ${tShared(hostConnectionStoppedAt(props.diagnosis))}`}
      {...(props.testID === undefined ? {} : { testID: props.testID })}
    >
      {props.diagnosis.nextSteps.map((step) => (
        <ListNote icon="information-circle-outline" key={step} text={step} />
      ))}
      <ListRow
        accessory="none"
        detail={copied ? MOBILE_COPY.connectionReportCopied : undefined}
        icon="copy-outline"
        iconTone={colors.paletteTeal}
        label={MOBILE_COPY.copyConnectionReport}
        labelTone={colors.accent}
        last
        onPress={copy}
        testID="mobile-copy-connection-report"
      />
    </ListSection>
  );
}
