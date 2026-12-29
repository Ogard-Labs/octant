import type { PermissionPersistence } from "@octant/contracts";
import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  SettingRow,
  SettingsFold,
  SettingsOutlineRegistration,
  SettingsSection,
} from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { AddedAcpAgentsSection } from "./AddedAcpAgentsSection";
import { OpenCodeManagedUpdate } from "./OpenCodeManagedUpdate";
import type { ProviderSettingsViewProps } from "./ProviderSettingsView";
import { isModelEndpointDriverKind } from "./providerSettingsPresentation";

export type ProviderAdvancedSettingsProps = Pick<
  ProviderSettingsViewProps,
  | "busy"
  | "defaults"
  | "hostBridge"
  | "instances"
  | "onAcpAgentStep"
  | "onChangeBinary"
  | "onPermissionPersistenceChange"
  | "showManagedOpenCodeUpdate"
> & {
  /** Opens the add flow on the endpoint choices, while there is no endpoint. */
  readonly onAddEndpoint?: () => void;
  /** More sections of the page that belong here, after its own. */
  readonly children?: ReactNode;
  /** The provider catalog, last. It stays when one of its entries is open. */
  readonly catalog?: ReactNode;
  /** One catalog entry is the page: only it shows. */
  readonly catalogEntryOpen?: boolean;
};

/**
 * What a person who has connected a provider seldom opens, in one closed fold
 * at the end of Providers & Models: the first model endpoint, other ACP agents,
 * how long an approval lasts, Octant's own OpenCode copy and the catalog. Each
 * standing on the page, they said five times that something was not set up yet.
 */
export function ProviderAdvancedSettings(props: ProviderAdvancedSettingsProps) {
  const registerSection = useContext(SettingsOutlineRegistration);
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (registerSection === undefined || root.current === null) return;
    return registerSection({
      id: "settings-provider-advanced",
      title: "Advanced",
      element: root.current,
    });
  }, [registerSection]);
  const catalogEntryOpen = props.catalogEntryOpen === true;
  const { onAddEndpoint } = props;
  const hasEndpoint = props.instances.some((instance) =>
    isModelEndpointDriverKind(instance.driverKind),
  );
  return (
    <section
      aria-label="Advanced"
      className="setgroup provider-advanced"
      id="settings-provider-advanced"
      ref={root}
    >
      <SettingsFold
        // An opened catalog entry is a page of its own, so it stands without
        // the rows that lead to it.
        {...(catalogEntryOpen ? { className: "provider-catalog--setup-open" } : {})}
        title="Advanced"
      >
        {/* On this page names the fold once, never what it holds closed. */}
        <SettingsOutlineRegistration.Provider value={undefined}>
          <div className="settings-section-stack" hidden={catalogEntryOpen}>
            <SettingsSection title="Defaults">
              <div className="setgroup">
                <SettingRow
                  description="Whether you can approve something for the rest of a session or one action at a time."
                  more="With Up to the whole session, cards in folder threads and the cards of agents can also offer Allow for this session. General threads and Octant's own agent can offer that with either choice. With One action at a time, OpenCode running as itself still saves to its own settings what you approve in folder threads, and the card says so. What an agent on Google Antigravity asks for is then refused, as under Strict, because it takes no answer for one action."
                  label="How long approvals last"
                  scope="host"
                  settingId="provider-permission-persistence"
                >
                  <OctantSelectField
                    aria-label="How long approvals last"
                    className="settings-view__select window-no-drag"
                    disabled={props.busy}
                    onValueChange={(value) =>
                      void props.onPermissionPersistenceChange(value as PermissionPersistence)
                    }
                    options={[
                      { id: "current-session", label: "Up to the whole session" },
                      { id: "project-default", label: "One action at a time" },
                    ]}
                    value={props.defaults.permissionPersistence}
                  />
                </SettingRow>
              </div>
            </SettingsSection>
            {onAddEndpoint === undefined || hasEndpoint ? null : (
              <SettingsSection title="Model endpoints">
                <div className="setgroup">
                  <SettingRow
                    description="Add an API provider or a model service you run yourself to use Octant's own agent."
                    label="None added"
                    scope="host"
                    settingId="model-endpoints"
                  >
                    <OctantButton
                      disabled={props.busy}
                      onClick={onAddEndpoint}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Add endpoint
                    </OctantButton>
                  </SettingRow>
                </div>
              </SettingsSection>
            )}
            {props.onAcpAgentStep === undefined ? null : (
              <AddedAcpAgentsSection
                busy={props.busy}
                instances={props.instances}
                onStep={props.onAcpAgentStep}
              />
            )}
            {props.children}
            {props.showManagedOpenCodeUpdate === false ? null : (
              <OpenCodeManagedUpdate
                instances={props.instances
                  .filter(
                    (instance) =>
                      instance.driverKind === "opencode" &&
                      instance.configuration.serverUrl === undefined,
                  )
                  .map((instance) => ({
                    id: instance.id,
                    displayName: instance.displayName,
                    binaryPath:
                      "binaryPath" in instance.configuration
                        ? instance.configuration.binaryPath
                        : "",
                  }))}
                {...(props.hostBridge === undefined || props.hostBridge === null
                  ? {}
                  : { bridge: props.hostBridge })}
                onChangeBinary={props.onChangeBinary}
              />
            )}
          </div>
          {props.catalog}
        </SettingsOutlineRegistration.Provider>
      </SettingsFold>
    </section>
  );
}
