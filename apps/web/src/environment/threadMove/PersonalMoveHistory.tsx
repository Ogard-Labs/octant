import "../../styles/thread-move-computer.css";
import { AttachmentStrip } from "../../composer/AttachmentStrip";
import type { PersonalMoveControl } from "./usePersonalMove";

export function PersonalMoveHistory({
  transfer,
}: {
  readonly transfer: PersonalMoveControl | undefined;
}) {
  return transfer?.history?.length || transfer?.note ? (
    <details className="personal-move-history">
      <summary>Earlier conversation on another computer</summary>
      {transfer.note ? (
        <section>
          <strong>Note for the agent</strong>
          <p>{transfer.note}</p>
        </section>
      ) : null}
      {transfer.history?.map((entry, index) => (
        <section key={index}>
          <strong>{entry.role === "user" ? "You" : "Assistant"}</strong>
          <p>{entry.text}</p>
          {entry.attachments?.length ? (
            <AttachmentStrip
              label="Moved attachments"
              placement="message"
              attachments={entry.attachments.map(({ index, name, mediaType, bytes }) => ({
                id: String(index),
                name,
                mediaType,
                bytes,
                read: () => transfer.readAttachment(index),
              }))}
            />
          ) : null}
        </section>
      ))}
    </details>
  ) : null;
}
