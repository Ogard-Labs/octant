import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_IDS,
  type BotAvatarColor,
  type BotAvatarId,
} from "@octant/contracts";
import { useId, useState, type KeyboardEvent } from "react";
import { BotAvatar } from "../bots/BotAvatar";
import { BotAvatarArt } from "../bots/BotAvatarArt";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { OctantPopover } from "../ui/base/OctantPopover";
import { Check, ChevronDown } from "../ui/icons";
import { scrollFadeRef } from "../ui/scrollFade";

const robot = { id: null, name: "Robot" };
const choices = [
  robot,
  ...BOT_AVATAR_IDS.map((id) => ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
  })),
];
const colors = ["automatic", ...BOT_AVATAR_COLORS] as const;

// The listbox handles horizontal movement and typeahead. Follow the column
// actually drawn in the available space when moving between rows.
function moveAvatarRow(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const current = event.target;
  if (!(current instanceof HTMLElement)) return;
  const column = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'),
  ).filter((item) => item.offsetLeft === current.offsetLeft);
  event.preventDefault();
  column[column.indexOf(current) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}

export function BotAvatarPicker(props: {
  readonly avatar: BotAvatarId | null;
  readonly avatarColor: BotAvatarColor | null;
  readonly onColorChange: (color: BotAvatarColor | null) => void;
  readonly onChoose: (avatar: BotAvatarId | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selectedId = useId();
  const color = props.avatarColor ?? "automatic";
  const selected = choices.find((choice) => choice.id === props.avatar) ?? robot;
  return (
    <OctantPopover
      align="end"
      className="bot-avatar-picker"
      modal
      onOpenChange={setOpen}
      open={open}
      title="Choose a Navigator avatar"
      trigger={
        <>
          <BotAvatar artwork={BotAvatarArt} avatar={selected.id} avatarColor={props.avatarColor} />
          <span className="min-w-0 flex-1 truncate text-start">{selected.name}</span>
          <ChevronDown className="text-muted-foreground" size={12} />
        </>
      }
      triggerClassName="settings-view__select oct-field max-w-full shrink px-2"
      triggerLabel={`Navigator avatar, ${selected.name}${props.avatarColor ? `, ${props.avatarColor}` : ""}`}
      triggerVariant="secondary"
    >
      {/* Touch opens on the popup itself. Reveal the saved avatar even when
          focus does not land on its option. */}
      <OctantListbox
        activeDescendantId={open ? selectedId : undefined}
        aria-label="Navigator avatar"
        className="bot-avatar-picker__grid scroll-fade"
        navigation="roving"
        onKeyDown={moveAvatarRow}
        orientation="horizontal"
        ref={scrollFadeRef}
      >
        {choices.map(({ id, name }) => (
          <OctantListboxOption
            className="relative h-auto flex-col gap-1 px-0 py-2 text-xs font-normal aria-selected:border-primary"
            id={id === selected.id ? selectedId : undefined}
            key={name}
            onClick={() => {
              if (id !== selected.id) props.onChoose(id);
            }}
            selected={id === selected.id}
            variant="ghost"
          >
            <BotAvatar artwork={BotAvatarArt} avatar={id} avatarColor={props.avatarColor} large />
            {name}
            {id === selected.id ? (
              <Check className="absolute top-1 right-1 text-primary" size={12} />
            ) : null}
          </OctantListboxOption>
        ))}
      </OctantListbox>
      <div className="bot-avatar-picker__footer">
        <OctantRadioGroup<(typeof colors)[number]>
          aria-label="Avatar color"
          className="bot-avatar-picker__colors"
          onValueChange={(next) => props.onColorChange(next === "automatic" ? null : next)}
          value={color}
        >
          {colors.map((value) => {
            const label = value.charAt(0).toUpperCase() + value.slice(1);
            return (
              <OctantRadioGroupItem
                aria-label={label}
                className="bot-avatar-picker__color"
                key={value}
                title={label}
                value={value}
              >
                <span
                  aria-hidden="true"
                  className="bot-avatar-picker__swatch"
                  data-view-color={value}
                />
              </OctantRadioGroupItem>
            );
          })}
        </OctantRadioGroup>
        <OctantButton onClick={() => setOpen(false)} size="sm" type="button" variant="secondary">
          Done
        </OctantButton>
      </div>
    </OctantPopover>
  );
}
