import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { botStatus, type BotActivity } from "./botStatus";

/**
 * The dot at a bot's face: the accent, a step larger than the rest, while it
 * waits on the person, breathing while it replies, the danger tone after a
 * failed reply, and the accent for a reply not yet seen. The dot is decoration;
 * the face's accessible name says the status, and how many wait, in words.
 */
export function BotStatusMark(props: { readonly activity: BotActivity }) {
  switch (botStatus(props.activity)) {
    case "working":
      return <OctantStatusDot className="bot-status-mark" live small tone="active" />;
    case "failed":
      return <OctantStatusDot className="bot-status-mark" small tone="danger" />;
    case "unread":
      return <OctantStatusDot className="bot-status-mark" small tone="accent" />;
    case "needs-you":
      return <OctantStatusDot className="bot-status-mark" tone="accent" />;
    case "idle":
      return null;
  }
}
