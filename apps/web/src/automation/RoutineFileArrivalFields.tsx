import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { RoutineScheduleFormState } from "@octant/domain/routine-schedule-form";
import { useId } from "react";
import { OctantInput } from "../ui/base/OctantInput";

/** The file-trigger variant of the existing routine schedule form. */
export function RoutineFileArrivalFields(props: {
  readonly mode?: FolderBoundRoute;
  readonly workflow?: boolean;
  readonly trigger: RoutineScheduleFormState;
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const ids = {
    directory: useId(),
    directoryHelp: useId(),
    extensions: useId(),
    extensionsHelp: useId(),
    exclusions: useId(),
    exclusionsHelp: useId(),
    settle: useId(),
    limit: useId(),
    preview: useId(),
  };
  const change = (
    field:
      | "fileDirectory"
      | "fileExtensions"
      | "fileExclusions"
      | "settleSeconds"
      | "automaticStartLimit",
    value: string,
  ) => props.onChange((previous) => ({ ...previous, [field]: value }));
  const { trigger } = props;
  return (
    <>
      <div className="automation-editor__field">
        <label htmlFor={ids.directory}>Input folder in this Project</label>
        <OctantInput
          className="input"
          id={ids.directory}
          aria-describedby={ids.directoryHelp}
          value={trigger.fileDirectory}
          onChange={(event) => change("fileDirectory", event.target.value)}
          placeholder="Inbox"
        />
        <p className="automation-editor__note" id={ids.directoryHelp}>
          Pick an existing folder inside the main Project folder. Use . for the Project root.
        </p>
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.extensions}>File suffixes</label>
        <OctantInput
          className="input"
          id={ids.extensions}
          aria-describedby={ids.extensionsHelp}
          value={trigger.fileExtensions}
          onChange={(event) => change("fileExtensions", event.target.value)}
          placeholder="pdf, txt"
        />
        <p className="automation-editor__note" id={ids.extensionsHelp}>
          Comma-separated suffixes, or leave blank for all permitted regular files.
        </p>
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.exclusions}>Excluded folders</label>
        <OctantInput
          className="input"
          id={ids.exclusions}
          aria-describedby={ids.exclusionsHelp}
          value={trigger.fileExclusions}
          onChange={(event) => change("fileExclusions", event.target.value)}
          placeholder="processed, output"
        />
        <p className="automation-editor__note" id={ids.exclusionsHelp}>
          Folders inside the input folder, separated by commas. Exclude the folder the runs write
          to, so their output starts nothing.
        </p>
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.settle}>Settling time (seconds)</label>
        <OctantInput
          className="input"
          id={ids.settle}
          type="number"
          min={2}
          max={60}
          value={trigger.settleSeconds}
          onChange={(event) => change("settleSeconds", event.target.value)}
        />
      </div>
      <div className="automation-editor__field">
        <label htmlFor={ids.limit}>Stop after this many runs</label>
        <OctantInput
          className="input"
          id={ids.limit}
          aria-describedby={ids.preview}
          type="number"
          min={1}
          max={32}
          value={trigger.automaticStartLimit}
          onChange={(event) => change("automaticStartLimit", event.target.value)}
        />
      </div>
      <section
        className="automation-editor__field"
        aria-label="File arrival preview"
        id={ids.preview}
      >
        <h4>Before enabling</h4>
        {props.workflow ? (
          <p>
            File names, sizes and digests are available to the workflow. The files stay in this
            Project.
          </p>
        ) : (
          <p>
            Set it up and turn it on again from a window on this computer. Runs the fixed task in a
            new thread, under the Project, profile and level you choose here.
          </p>
        )}
        <ul className="automation-file-preview">
          <li>The first check only notes what is there and starts nothing.</li>
          <li>
            It stops after {trigger.automaticStartLimit || "8"} runs until you review it and turn it
            on again. Quiet time or a restart does not reset the count.
          </li>
          <li>
            Files that change while the automation or its Project is busy wait for your review,
            because Octant cannot tell which program wrote them.
          </li>
          <li>
            Octant must be running on this computer. After a break, Missed runs covers only the
            files that changed and still exist.
          </li>
          <li>
            Hidden files and folders, links, excluded folders and protected files are ignored.
            Nothing starts while the folder is too large or cannot be read, and a replaced folder
            waits for you.
          </li>
          {props.mode === THREAD_ROUTE.checkout && !props.workflow ? (
            <>
              <li>
                Each run gets its own copies of the files in its checkout. Review them before you
                commit or push.
              </li>
              <li>
                A file that changed or is gone since the check stops the run. A different file
                already in the checkout is never overwritten.
              </li>
            </>
          ) : null}
        </ul>
      </section>
    </>
  );
}
