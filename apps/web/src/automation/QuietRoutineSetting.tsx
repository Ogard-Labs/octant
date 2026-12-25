import { useId } from "react";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";

export function QuietRoutineSetting(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const note = useId();
  return (
    <>
      <div className="automation-editor__field automation-editor__confirmation">
        <OctantCheckbox
          aria-describedby={note}
          checked={props.checked}
          id={id}
          onChange={(event) => props.onChange(event.target.checked)}
        />
        <label htmlFor={id}>Stay quiet when there’s nothing to do</label>
      </div>
      <p className="automation-editor__note" id={note}>
        If a completed run reports nothing to do, Octant settles the thread without an alert only
        when it can confirm no files changed and no requests are open. The summary stays in run
        history.
      </p>
    </>
  );
}
