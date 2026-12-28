import type { CodeCheckTarget } from "@octant/contracts/checkout-threads";
import { useEffect, useEffectEvent, useState } from "react";
import type { CodeCheckChoice } from "../checkout/checkoutThreadCommands";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenuItem, OctantContextMenuSeparator } from "../ui/base/OctantContextMenu";
import { checkRequestReference } from "./threadRowShortAge";
import type { SnoozeCheckChoices } from "./ThreadSnooze";

function requestDetail(target: CodeCheckTarget) {
  const publicSite = target.forge === "gitlab" ? "gitlab.com" : "github.com";
  const site = target.host === publicSite ? "" : ` · ${target.host}`;
  return `${checkRequestReference(target)} · ${target.repositoryOwner}/${target.repositoryName}${site}`;
}

// Mount only in an open chooser, keyed by its captured thread. Read once
// even when a new sidebar snapshot replaces the callbacks while it is open.
export function ThreadSnoozeChecks({
  choices,
  menu,
}: {
  readonly choices: SnoozeCheckChoices;
  readonly menu?: boolean;
}) {
  const [pending, setPending] = useState<readonly CodeCheckChoice[]>([]);
  const load = useEffectEvent(async () => choices.load(choices.threadId));
  useEffect(() => {
    let live = true;
    // No evidence of pending checks on failure. The ordinary choices still work.
    void load()
      .catch(() => [])
      .then((requests) => {
        if (live) setPending(requests);
      });
    return () => {
      live = false;
    };
  }, []);

  if (pending.length === 0) return null;
  return (
    <>
      {menu ? <OctantContextMenuSeparator /> : <div className="thread-snooze__divider" />}
      {pending.map((choice) => {
        const detail = requestDetail(choice.target);
        const label = `Until checks finish ${detail}`;
        const content = (
          <span className="thread-snooze__request">
            <span>Until checks finish</span>
            <span className="oct-menu-detail">{detail}</span>
          </span>
        );
        function choose() {
          choices.choose(choices.threadId, choice);
        }
        return menu ? (
          <OctantContextMenuItem
            className="thread-snooze__choice"
            key={detail}
            aria-label={label}
            label={label}
            onClick={choose}
          >
            {content}
          </OctantContextMenuItem>
        ) : (
          <OctantButton
            className="thread-snooze__choice"
            key={detail}
            aria-label={label}
            variant="ghost"
            type="button"
            onClick={choose}
          >
            {content}
          </OctantButton>
        );
      })}
    </>
  );
}
