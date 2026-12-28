import { useSyncExternalStore } from "react";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { filesClosePromptSnapshot, subscribeFilesClosePrompt } from "./filesCloseGuard";
import { UnsavedFileDialog } from "./UnsavedFileDialog";

/**
 * The close question the files-close registry is asking, mounted at the
 * application root so it stands whether the dock that owned the file is
 * hidden, inert, or already gone.
 */
export function FilesClosePrompt() {
  const prompt = useSyncExternalStore(subscribeFilesClosePrompt, filesClosePromptSnapshot);
  return (
    <OctantDialogPresence>
      {prompt === undefined ? null : (
        <UnsavedFileDialog
          {...(prompt.failure === undefined ? {} : { failure: prompt.failure })}
          name={prompt.name}
          onChoose={prompt.answer}
        />
      )}
    </OctantDialogPresence>
  );
}
