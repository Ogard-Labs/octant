import type { KeyboardEvent } from "react";

/** Only a number picks an option. In Inbox the person can read each option
 * with the keyboard before choosing, without changing the pending reply. */
export function choiceIndexForKey(event: KeyboardEvent<HTMLDivElement>, inbox: boolean) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
    return;
  if (event.target instanceof HTMLTextAreaElement) return;
  const digit = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : undefined;
  if (!inbox) return digit;
  if (
    !(event.target instanceof HTMLButtonElement) ||
    !event.currentTarget.contains(event.target) ||
    event.target.getAttribute("role") === "combobox"
  )
    return;
  const choices = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(".pending-request__choice"),
  ];
  if (digit !== undefined) {
    choices[digit]?.focus();
    return digit;
  }
  const current = choices.indexOf(event.target);
  if (current < 0) return;
  let next: number | undefined;
  if (event.key === "ArrowDown") next = current + 1;
  if (event.key === "ArrowUp") next = current - 1;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = choices.length - 1;
  if (next === undefined) return;
  event.preventDefault();
  choices[next]?.focus();
}
