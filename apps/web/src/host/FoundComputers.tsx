import { useCallback, useEffect, useRef, useState } from "react";
import { SETTINGS_LISTENER_PORT, COMMAND_LINE_LISTENER_PORT } from "@octant/domain";
import { failureMessage } from "../lib/failureMessage";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import { SettingRow, SettingsEmptyRow, SettingsState } from "../settings/primitives";
import type {
  DiscoverComputersOutcome,
  PairedComputer,
  PairedComputersBridge,
} from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";

type FoundComputer = Extract<
  DiscoverComputersOutcome,
  { readonly status: "searched" }
>["computers"][number];

export interface ComputerSearch {
  readonly looking: boolean;
  readonly outcome: DiscoverComputersOutcome | undefined;
  readonly failure: string | undefined;
  readonly look: () => Promise<void>;
  /** What a found computer is called here, in its row and over the code field. */
  readonly nameOf: (computer: PairedComputer) => string;
}

/**
 * One look for the person's other computers on Tailscale. It looks only when
 * asked: from its own button, or once for each time `requests` goes up.
 */
export function useComputerSearch(
  discover: PairedComputersBridge["discoverComputers"],
  requests: number,
): ComputerSearch {
  const [looking, setLooking] = useState(false);
  const [outcome, setOutcome] = useState<DiscoverComputersOutcome>();
  const [failure, setFailure] = useState<string>();
  const running = useRef(false);

  const look = useCallback(async () => {
    if (discover === undefined || running.current) return;
    running.current = true;
    setLooking(true);
    setFailure(undefined);
    try {
      setOutcome(await discover());
    } catch (error) {
      setOutcome(undefined);
      setFailure(failureMessage(error, "Octant couldn't look for computers on Tailscale."));
    } finally {
      running.current = false;
      setLooking(false);
    }
  }, [discover]);

  useEffect(() => {
    if (requests > 0) void look();
  }, [look, requests]);

  const foundName = useNumberedNames(
    outcome?.status === "searched" ? outcome.computers.map(({ origin }) => origin) : [],
    (number) => `Found computer ${number}`,
  );
  return {
    looking,
    outcome,
    failure,
    look,
    nameOf: ({ displayName, origin }) => foundName(origin, displayName),
  };
}

/**
 * The person's computers on Tailscale that answered as Octant. Finding one
 * gives it nothing and pairs nothing: Pair… only names it over the code field,
 * and the code still comes from that computer.
 */
export function FoundComputers({
  search,
  paired,
  disabled,
  onChoose,
}: {
  readonly search: ComputerSearch;
  /** The computers paired by now; one found earlier leaves the list once it is among them. */
  readonly paired: ReadonlyArray<PairedComputer>;
  /** A code is being checked or claimed, so no other computer can be chosen. */
  readonly disabled: boolean;
  readonly onChoose: (computer: FoundComputer) => void;
}) {
  const display = useSettingsDisplay();
  const { failure, look, looking, nameOf, outcome } = search;
  const line = outcome === undefined ? undefined : searchLine(outcome);
  const found =
    outcome?.status !== "searched"
      ? []
      : outcome.computers.filter(
          ({ origin }) =>
            !paired.some(
              (computer) =>
                computer.origin === origin || computer.routeOrder?.includes(origin) === true,
            ),
        );
  return (
    <>
      <SettingRow
        description="Lists your online computers on Tailscale that run Octant."
        label="Find computers on Tailscale"
        more={
          <>
            Octant asks Tailscale on this computer which of yours are online, tagged ones included,
            then asks each one for the name it shows before pairing. It sends nothing about you or
            this computer. Finding a computer gives no access either way: you still pair with its
            own code and approve there. It answers when remote access is on, on port{" "}
            {SETTINGS_LISTENER_PORT} or {COMMAND_LINE_LISTENER_PORT}.
          </>
        }
        scope="app"
        settingId="paired-computers-find"
      >
        <OctantButton
          disabled={looking}
          onClick={() => void look()}
          size="sm"
          type="button"
          variant="secondary"
        >
          {looking ? "Looking…" : "Find computers"}
        </OctantButton>
        <span className="sr-only" role="status">
          {looking || found.length === 0 ? "" : `Found ${countComputers(found.length)}.`}
        </span>
      </SettingRow>
      {looking || line === undefined ? null : <SettingsEmptyRow>{line}</SettingsEmptyRow>}
      {failure === undefined ? null : (
        <SettingsState kind="error">{display.text(failure)}</SettingsState>
      )}
      {found.map((computer) => (
        <SettingRow
          description={`Found on Tailscale · ${display.text(computer.origin, "host")}`}
          key={computer.origin}
          label={nameOf(computer)}
          scope="app"
          settingId={`found-computer-${computer.origin}`}
        >
          <OctantButton
            aria-label={`Pair with ${nameOf(computer)}…`}
            disabled={disabled}
            onClick={() => onChoose(computer)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Pair…
          </OctantButton>
        </SettingRow>
      ))}
    </>
  );
}

/** What a look came to, in one line; nothing where the rows under it already say it all. */
function searchLine(outcome: DiscoverComputersOutcome): string | undefined {
  if (outcome.status === "unavailable") {
    switch (outcome.reason) {
      case "no-tailscale":
        return "Tailscale isn't installed on this computer. You can still pair with a code.";
      case "not-connected":
        return "Tailscale isn't connected on this computer. Connect it, then look again.";
      case "unreadable":
        return "Octant couldn't read what Tailscale answered. Update Tailscale, then look again.";
    }
  }
  const { alreadyPaired, asked, computers, leftOut } = outcome;
  const lines: string[] = [];
  if (computers.length === 0) {
    if (alreadyPaired > 0) {
      lines.push(`No new computers. Already paired: ${countComputers(alreadyPaired)}.`);
    } else if (asked === 0) {
      lines.push("No other computers of yours are online on Tailscale.");
    } else {
      lines.push(
        `Octant asked ${countComputers(asked)} and none answered. Turn on remote access on the one you want, then look again.`,
      );
    }
  }
  if (leftOut > 0)
    lines.push(`Not asked, past the limit for one look: ${countComputers(leftOut)}.`);
  return lines.length === 0 ? undefined : lines.join(" ");
}

function countComputers(count: number): string {
  return count === 1 ? "1 computer" : `${count} computers`;
}
