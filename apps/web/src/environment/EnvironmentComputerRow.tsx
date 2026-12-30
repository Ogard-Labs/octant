import { Monitor } from "../ui/icons";
import { EnvironmentItem, EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentPathButton } from "./EnvironmentPathButton";
import { OpenInButtons, type OpenInState } from "./OpenInMenu";

/**
 * Environment's first row: the computer the thread runs on, by name. Only the
 * desktop app on that computer can open the folder there, so only it gets the
 * application buttons; a browser and another computer's thread get Copy path,
 * once the path is known, and never a button that could open a local folder
 * that happens to have the same path.
 */
export function EnvironmentComputerRow(props: {
  /** The host's name as the window lists it. */
  readonly hostName: string;
  /** Whether that host is the computer this window runs on. */
  readonly isThisComputer: boolean;
  readonly openIn?: OpenInState | undefined;
  readonly path?: string | undefined;
}) {
  const { hostName, openIn, path } = props;
  const here = props.isThisComputer && hostName !== "This computer";
  return (
    <EnvironmentItem>
      <EnvironmentRow
        icon={Monitor}
        label={hostName}
        spoken={here ? ", this computer" : undefined}
        title={here ? `${hostName}, this computer` : hostName}
      />
      {openIn?.choices !== undefined ? (
        <OpenInButtons choices={openIn.choices} />
      ) : openIn?.reading === true || path === undefined ? null : (
        <div className="environment-item__actions">
          <EnvironmentPathButton key={path} label="Copy path" path={path} worded />
        </div>
      )}
    </EnvironmentItem>
  );
}
