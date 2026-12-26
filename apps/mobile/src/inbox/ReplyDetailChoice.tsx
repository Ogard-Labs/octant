import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import {
  readMobileReplyDetail,
  saveMobileReplyDetail,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ReplyDetailLevel } from "@octant/contracts";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  REPLY_DETAIL_LEVELS,
} from "@octant/domain/reply-detail-policy";
import { ChoiceRow } from "../ui/ChoiceRow";
import { ListRow, ListSection } from "../ui/NativeChrome";
import type { ThreadReplyDetail } from "./thread/useThreadReplyDetail";
import { t, tShared } from "../language/translate";

const TITLE = t("Reply detail");
const LEVELS = REPLY_DETAIL_LEVELS.map((id) => ({ id, label: tShared(REPLY_DETAIL_LABELS[id]) }));

function sayNotSaved() {
  Alert.alert(
    t("Couldn’t change Reply detail"),
    t("Check your connection and access to this computer, then try again."),
  );
}

/** How much of its work one thread shows, in the thread's own details. */
export function ThreadReplyDetailChoice(props: { readonly replyDetail: ThreadReplyDetail }) {
  const { choose, defaultLevel, level, own } = props.replyDetail;
  if (defaultLevel === undefined) return null;
  return (
    <ListSection footer={tShared(REPLY_DETAIL_DESCRIPTIONS[level])}>
      <ChoiceRow<ReplyDetailLevel | "default">
        label={TITLE}
        onSelect={(id) => {
          void choose(id === "default" ? undefined : id).then((taken) => {
            if (!taken) sayNotSaved();
          });
        }}
        options={[
          { id: "default", label: t`Default (${tShared(REPLY_DETAIL_LABELS[defaultLevel])})` },
          ...LEVELS,
        ]}
        selected={own ?? "default"}
        testID="mobile-thread-reply-detail"
        title={TITLE}
      />
    </ListSection>
  );
}

interface Computer {
  readonly transport: MobileRemoteTransport;
  readonly label: string;
}

/** Where every thread on a computer starts; each computer keeps its own. */
export function ReplyDetailDefaults(props: { readonly computers: ReadonlyArray<Computer> }) {
  const { computers } = props;
  if (computers.length === 0) return null;
  return (
    <ListSection
      title={computers.length > 1 ? TITLE : t("Replies")}
      footer={t(
        "How much of an agent’s thinking and tool calls a thread shows. Saved on the computer for all your devices. A thread can set its own under Thread details.",
      )}
    >
      {computers.map((computer, index) => (
        <DefaultRow
          computer={computer}
          key={computer.transport.hostId}
          label={computers.length > 1 ? computer.label : TITLE}
          last={index === computers.length - 1}
        />
      ))}
    </ListSection>
  );
}

function DefaultRow(props: {
  readonly computer: Computer;
  readonly label: string;
  readonly last: boolean;
}) {
  const { transport } = props.computer;
  const [level, setLevel] = useState<ReplyDetailLevel | "unread">();
  // An answer to a question asked before the latest choice must not undo it.
  const latest = useRef(0);
  useEffect(() => {
    const turn = ++latest.current;
    void readMobileReplyDetail({ transport }).then((reading) => {
      if (turn === latest.current) setLevel(reading?.defaultLevel ?? "unread");
    });
    return () => {
      latest.current += 1;
    };
  }, [transport]);
  if (level === undefined || level === "unread") {
    return (
      <ListRow
        label={props.label}
        last={props.last}
        value={level === undefined ? t("Checking…") : t("Not available")}
      />
    );
  }
  const choose = async (next: ReplyDetailLevel) => {
    const turn = ++latest.current;
    setLevel(next);
    const saved = await saveMobileReplyDetail({ transport, change: { defaultLevel: next } });
    if (saved === undefined) sayNotSaved();
    if (turn !== latest.current) return;
    // A refused save can mean another device changed the level first.
    const kept = saved ?? (await readMobileReplyDetail({ transport }));
    if (turn === latest.current) setLevel(kept?.defaultLevel ?? level);
  };
  return (
    <ChoiceRow
      divider={!props.last}
      label={props.label}
      onSelect={(next) => void choose(next)}
      options={LEVELS}
      selected={level}
      testID={`mobile-reply-detail-${transport.hostId}`}
      title={TITLE}
    />
  );
}
