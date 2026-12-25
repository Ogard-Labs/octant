import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";

/**
 * The Save of one provider form, off until a field of its form differs from
 * what was there when it opened. It reads the form it stands in, so a form
 * adds no state for it; a saved form is drawn anew and starts over.
 */
export function ConfigurationSaveButton(props: {
  readonly label: string;
  readonly disabled: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const form = button.current?.form;
    if (form === null || form === undefined) return;
    const opened = fieldsOf(form);
    const read = () => setChanged(fieldsOf(form) !== opened);
    // Typing and ticking say so themselves. A select writes its hidden field
    // from its own popup, and a choice can add or take away a field.
    const observer = new MutationObserver(read);
    observer.observe(form, {
      attributeFilter: ["value"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => {
      observer.disconnect();
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
    };
  }, []);
  return (
    <OctantButton
      aria-label={props.label}
      disabled={props.disabled || !changed}
      ref={button}
      type="submit"
      variant="secondary"
    >
      Save
    </OctantButton>
  );
}

/** Every field and what it holds, as one text. A key counts only as typed. */
function fieldsOf(form: HTMLFormElement): string {
  return JSON.stringify(
    [...form.elements].flatMap((field) => {
      if (field instanceof HTMLInputElement) {
        const held =
          field.type === "checkbox" || field.type === "radio"
            ? field.checked
            : field.type === "password"
              ? field.value !== ""
              : field.value;
        return [[field.name, held]];
      }
      return field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement
        ? [[field.name, field.value]]
        : [];
    }),
  );
}
