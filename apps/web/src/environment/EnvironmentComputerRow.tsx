import { Monitor } from "../ui/icons";
import { EnvironmentItem, EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentPathButton } from "./EnvironmentPathButton";
import { OpenInButtons, type OpenInState } from "./OpenInMenu";

/**
 * Environment's first row: the computer the thread runs on, by name, or the
 * server that holds its folder. Only the desktop app on that computer can open
 * the folder there, so only it gets the application buttons; a browser, another
 * computer's thread and a folder on a server get Copy path, once the path is
 * known, and never a button that could open a local folder that happens to have
 * the same path.
 */
export function EnvironmentComputerRow(props: {
  /** The host's name as the window lists it. */
  readonly hostName: string;
  /** Whether that host is the computer this window runs on. */
  readonly isThisComputer: boolean;
  /** A server the thread's computer reaches, which runs no Octant of its own. */
  readonly isServer?: boolean;
  readonly openIn?: OpenInState | undefined;
  readonly path?: string | undefined;
}) {
  const { hostName, openIn, path } = props;
  const kind =
    props.isServer === true && hostName !== "Server"
      ? "a server"
      : props.isThisComputer && hostName !== "This computer"
        ? "this computer"
        : undefined;
  return (
    <EnvironmentItem>
      <EnvironmentRow
        icon={Monitor}
        label={hostName}
        spoken={kind === undefined ? undefined : `, ${kind}`}
        title={kind === undefined ? hostName : `${hostName}, ${kind}`}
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
