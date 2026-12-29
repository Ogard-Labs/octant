import type { McpServerConnectionState } from "@octant/contracts/extension-rpc";
import { useId, type ReactNode } from "react";
import { SettingsStateWord, type SettingsStateTone } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { ChevronRight } from "../ui/icons";

/** The word a row's state takes, in the mark every Settings row uses. */
export const SERVER_STATE_TONE: Readonly<Record<McpServerConnectionState, SettingsStateTone>> = {
  connected: "ok",
  connecting: "off",
  ready: "off",
  "needs-sign-in": "attention",
  failed: "failed",
  off: "off",
  blocked: "attention",
};

export interface McpServerRowProps {
  /** Marks the row, so focus can follow a server that changed group. */
  readonly rowKey: string;
  readonly name: string;
  /** Where it runs and where it comes from, in one quiet line. */
  readonly line: string;
  readonly state?: { readonly word: string; readonly tone: SettingsStateTone };
  /** What it needs, or why it is not running: one plain sentence under the line. */
  readonly reason?: string | undefined;
  /** The one thing to do about the state, such as Reconnect. */
  readonly action?: ReactNode;
  /** Absent where this window may only read. */
  readonly power?: {
    readonly on: boolean;
    readonly busy: boolean;
    readonly held?: string | undefined;
    readonly onChange: (on: boolean) => void;
  };
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}

/**
 * One MCP server: its name opens the details, its state is one word, and its
 * switch is always the last thing on the line, so a column of them reads down.
 */
export function McpServerRow(props: McpServerRowProps) {
  const detailId = useId();
  const reasonId = useId();
  return (
    <li className="mcp-server-row" data-server={props.rowKey}>
      <div className="mcp-server-row__line">
        <div className="mcp-server-row__text">
          <OctantButton
            aria-controls={props.open ? detailId : undefined}
            aria-expanded={props.open}
            className="crow__toggle mcp-server-row__toggle"
            onClick={() => props.onOpenChange(!props.open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <ChevronRight aria-hidden="true" className="crow__chevron" size={12} />
            <span className="crow__name">{props.name}</span>
          </OctantButton>
          <span className="mcp-server-row__meta">{props.line}</span>
          {props.reason === undefined ? null : (
            <span className="mcp-server-row__reason" id={reasonId}>
              {props.reason}
            </span>
          )}
        </div>
        <div className="mcp-server-row__end">
          {props.state === undefined ? null : (
            <SettingsStateWord tone={props.state.tone}>{props.state.word}</SettingsStateWord>
          )}
          {props.action}
          {props.power === undefined ? null : (
            <OctantSwitch
              checked={props.power.on}
              {...(props.reason === undefined ? {} : { describedBy: reasonId })}
              disabled={props.power.busy || props.power.held !== undefined}
              {...(props.power.held === undefined ? {} : { disabledReason: props.power.held })}
              label={`Turn on ${props.name}`}
              onCheckedChange={props.power.onChange}
            />
          )}
        </div>
      </div>
      {props.open ? (
        <div className="mcp-server-row__detail" id={detailId}>
          {props.children}
        </div>
      ) : null}
    </li>
  );
}
