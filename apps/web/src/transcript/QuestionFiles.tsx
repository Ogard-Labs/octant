import {
  MAX_HARNESS_QUESTION_FILES,
  MAX_HARNESS_QUESTION_IMAGE_BYTES,
  MAX_HARNESS_QUESTION_TEXT_BYTES,
  type HarnessQuestionFile,
} from "@octant/contracts";
import { useMemo, useRef } from "react";
import { isTextContent } from "../folderless/composerAttachmentCapability";
import { pastedImageName } from "../folderless/composerImagePaste";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import { attachmentMediaType } from "../composer/attachmentMediaType";
import { useStagedFileAttachments } from "../composer/useStagedFileAttachments";
import { bytesToBase64 } from "../preview/renderedFileKind";
import { OctantButton } from "../ui/base/OctantButton";
import { Paperclip } from "../ui/icons";

export interface QuestionFileTarget {
  readonly threadId: string;
  /** Chat keeps its draft under a composite key but answers the original request. */
  readonly requestId?: string;
  readonly imageMediaTypes?: ReadonlyArray<string> | undefined;
  readonly kinds: ReadonlyArray<"image" | "text">;
}

export interface QuestionFileDraft {
  readonly id: string;
  readonly questionId: string;
  readonly file: File;
  readonly name: string;
}

export const QUESTION_IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const TEXT_TYPES = ["application/json", "application/xml", "application/octet-stream"];

export function fileRefusal(
  file: File,
  target: QuestionFileTarget | undefined,
): string | undefined {
  const mediaType = attachmentMediaType(file);
  if (file.size === 0) return "The file is empty.";
  if (
    QUESTION_IMAGES.includes(mediaType) &&
    target?.kinds.includes("image") &&
    (target.imageMediaTypes === undefined || target.imageMediaTypes.includes(mediaType))
  ) {
    return file.size > MAX_HARNESS_QUESTION_IMAGE_BYTES
      ? "Choose an image up to 1.5 MB."
      : undefined;
  }
  if (
    (mediaType.startsWith("text/") || TEXT_TYPES.includes(mediaType)) &&
    target?.kinds.includes("text")
  ) {
    return file.size > MAX_HARNESS_QUESTION_TEXT_BYTES
      ? "Choose a text file up to 32 KiB."
      : undefined;
  }
  return "This answer can’t include this file type. You can still send text.";
}

export function stageQuestionFiles(
  questionId: string,
  files: ReadonlyArray<File>,
  target: QuestionFileTarget,
  count: number,
): ReadonlyArray<QuestionFileDraft> | string {
  if (count + files.length > MAX_HARNESS_QUESTION_FILES)
    return `Attach up to ${MAX_HARNESS_QUESTION_FILES} files across all answers.`;
  const staged: QuestionFileDraft[] = [];
  for (const file of files) {
    const name = file.type.startsWith("image/") ? pastedImageName(file) : file.name.trim();
    const reason = fileRefusal(file, target);
    if (reason !== undefined) return `${name}: ${reason}`;
    staged.push({ id: crypto.randomUUID(), questionId, name, file });
  }
  return staged;
}

/** Only read file contents for an explicit submit. The draft keeps the original files for retry. */
export async function prepareQuestionFiles(
  drafts: ReadonlyArray<QuestionFileDraft>,
  threadId: string,
  requestId: string,
): Promise<ReadonlyArray<HarnessQuestionFile> | string> {
  const files: HarnessQuestionFile[] = [];
  for (const { file, name, questionId } of drafts) {
    const bytes = await new Promise<Uint8Array | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(reader.result instanceof ArrayBuffer ? new Uint8Array(reader.result) : undefined);
      reader.readAsArrayBuffer(file);
    });
    if (bytes === undefined) return `Couldn’t read ${name}. Choose it again or send text only.`;
    const mediaType = attachmentMediaType(file);
    if (!QUESTION_IMAGES.includes(mediaType) && !isTextContent(bytes))
      return `${name} isn’t UTF-8 text. Remove it or send text only.`;
    files.push({
      threadId,
      requestId,
      questionId,
      displayName: name,
      mediaType,
      data: bytesToBase64(bytes),
    });
  }
  return files;
}

export function QuestionFiles(props: {
  readonly target: QuestionFileTarget | undefined;
  readonly questionId: string;
  readonly prompt: string;
  readonly drafts: ReadonlyArray<QuestionFileDraft>;
  readonly busy: boolean;
  readonly onAdd: (files: ReadonlyArray<File>) => void;
  readonly onRemove: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const staged = useMemo(
    () => props.drafts.filter((entry) => entry.questionId === props.questionId),
    [props.drafts, props.questionId],
  );
  const attachments = useStagedFileAttachments(staged);
  const images = props.target?.kinds.includes("image");
  const text = props.target?.kinds.includes("text");
  return (
    <>
      {images || text ? (
        <>
          {/* ui-boundary-exception: native-file-input */}
          <input
            accept={[
              ...(images ? (props.target?.imageMediaTypes ?? QUESTION_IMAGES) : []),
              ...(text ? ["text/*", ".txt", ".md", ".csv", ".json", ".xml", ".log"] : []),
            ].join(",")}
            aria-label={`Files for ${props.prompt}`}
            disabled={props.busy}
            hidden
            multiple
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length > 0) props.onAdd(files);
            }}
            ref={input}
            type="file"
          />
          <OctantButton
            aria-label={`Attach a file to ${props.prompt}`}
            className="questionnaire__option questionnaire__opener"
            disabled={props.busy}
            onClick={() => input.current?.click()}
            size={null}
            type="button"
            variant="bare"
          >
            <Paperclip aria-hidden="true" size={16} />
            <span className="questionnaire__option-text">
              {images
                ? text
                  ? "Attach an image or text file"
                  : "Attach an image"
                : "Attach a text file"}
            </span>
          </OctantButton>
        </>
      ) : null}
      <AttachmentStrip
        attachments={attachments}
        label={`Attached to ${props.prompt}`}
        onRemove={props.onRemove}
        placement="composer"
        removeDisabled={props.busy}
      />
    </>
  );
}
