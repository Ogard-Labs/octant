import type { ReactNode } from "react";
import { hasLiveComposerDrafts } from "../composer/liveComposerDrafts";
import { QuestionnaireDraftsProvider } from "./questionnaireDrafts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskStack } from "../ui/base/OctantApprovalCard";
import { QuestionnaireCard, QuestionnaireSummary } from "./QuestionnaireCard";
const draftIdentity = { scope: "chat:thread", requestId: "request" };
const wrap = (content: ReactNode, windowId = "window") => (
  <QuestionnaireDraftsProvider serverUrl="local" windowId={windowId}>
    {content}
  </QuestionnaireDraftsProvider>
);
const formatsQuestion = {
  id: "formats",
  prompt: "Which formats?",
  selection: "multiple" as const,
  maxSelections: 2,
  options: [
    { id: "pdf", label: "PDF", recommended: true },
    { id: "md", label: "Markdown" },
    { id: "html", label: "HTML" },
  ],
};
const openQuestion = {
  id: "open",
  prompt: "After exporting?",
  selection: "single" as const,
  options: [
    { id: "save", label: "Save only" },
    { id: "open", label: "Open the file" },
  ],
};
const questionnaire = { questions: [formatsQuestion, openQuestion] };
const venueQuestion = {
  id: "venue",
  header: "Venue",
  prompt: "Where?",
  selection: "single" as const,
  options: [
    { id: "hall", label: "The hall" },
    { id: "roof", label: "The rooftop" },
  ],
};
const threeQuestions = {
  allowComment: false,
  questions: [
    { ...formatsQuestion, header: "Formats" },
    { ...openQuestion, header: "After" },
    venueQuestion,
  ],
};

/** A written answer and the comment wait behind a row until the person opens them. */
async function openOther(user: ReturnType<typeof userEvent.setup>, scope: HTMLElement) {
  await user.click(within(scope).getByRole("button", { name: "Other…" }));
  return within(scope).getByRole("textbox", { name: "Your own answer" });
}
async function openComment(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Anything to add?" }));
  return screen.getByRole("textbox", { name: "Anything to add?" });
}

afterEach(() => {
  globalThis.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("inline questionnaires", () => {
  it("keeps picked and pasted files with their own answers until the host accepts the set", async () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL = vi.fn(() => "blob:preview");
        static override revokeObjectURL = vi.fn();
      },
    );
    const user = userEvent.setup();
    const submit = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue({
        acceptedFiles: [
          { questionId: "formats", displayName: "approved.png" },
          { questionId: "open", displayName: "steps.txt" },
        ],
      });
    const card = (
      <QuestionnaireCard
        draftIdentity={{ scope: "harness:thread", requestId: "request" }}
        fileTarget={{ threadId: "thread", kinds: ["image", "text"] }}
        prompt="Choices"
        questionnaire={questionnaire}
        onAnswer={submit}
      />
    );
    const { rerender } = render(wrap(card));
    await user.click(screen.getByRole("button", { name: "One at a time" }));
    const first = await openOther(user, screen.getByRole("form"));
    await user.type(first, "Match this");
    fireEvent.paste(first, {
      clipboardData: { files: [new File(["png"], "chart.png", { type: "image/png" })] },
    });
    expect(screen.getByRole("button", { name: "Remove chart.png" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByText("chart.png")).not.toBeInTheDocument();
    await user.type(await openOther(user, screen.getByRole("form")), "Follow these steps");
    await user.upload(
      screen.getByLabelText("Files for After exporting?"),
      new File(["save"], "steps.txt", { type: "text/plain" }),
    );
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/not accepted/);
    rerender(wrap(null));
    rerender(wrap(card));
    expect(screen.getByText("chart.png")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("steps.txt")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    await user.click(await screen.findByText("Answers sent · Choices"));
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[0]).toEqual(submit.mock.calls[1]);
    expect(submit).toHaveBeenLastCalledWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: [], customAnswer: "Match this" },
          { questionId: "open", selectedOptionIds: [], customAnswer: "Follow these steps" },
        ],
      }),
      [
        {
          threadId: "thread",
          requestId: "request",
          questionId: "formats",
          displayName: "chart.png",
          mediaType: "image/png",
          data: "cG5n",
        },
        {
          threadId: "thread",
          requestId: "request",
          questionId: "open",
          displayName: "steps.txt",
          mediaType: "text/plain",
          data: "c2F2ZQ==",
        },
      ],
    );
    expect(screen.getByText("Match this").parentElement).toHaveTextContent(/approved.png/);
    expect(screen.getByText("Follow these steps").parentElement).toHaveTextContent(/steps.txt/);
    rerender(wrap(null));
    rerender(wrap(card));
    expect(screen.queryByText("chart.png")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Other…" })).toBeVisible();
  });

  it("allows explicit text-only recovery and keeps older hosts text-only", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    const card = (
      <QuestionnaireCard
        draftIdentity={draftIdentity}
        prompt="Choices"
        questionnaire={{ questions: [openQuestion] }}
        onAnswer={submit}
      />
    );
    const { rerender } = render(wrap(card));
    expect(screen.queryByRole("button", { name: /Attach/ })).not.toBeInTheDocument();
    rerender(
      wrap(
        <QuestionnaireCard {...card.props} fileTarget={{ threadId: "thread", kinds: ["text"] }} />,
      ),
    );
    const answer = await openOther(user, screen.getByRole("form"));
    await user.type(answer, "Ask me first");
    const input = screen.getByLabelText("Files for After exporting?");
    await user.upload(input, new File([" ".repeat(32769)], "large.txt", { type: "text/plain" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/large.txt/);
    await user.upload(input, new File(["save"], "steps.txt", { type: "text/plain" }));
    await user.click(screen.getByRole("button", { name: "Remove steps.txt" }));
    expect(screen.queryByText("steps.txt")).not.toBeInTheDocument();
    await user.upload(input, new File(["save"], "steps.txt", { type: "text/plain" }));
    await user.click(screen.getByRole("button", { name: "Send text only" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(expect.any(String));
    await user.click(screen.getByText("Answers sent · Choices"));
    expect(screen.getByText("Ask me first")).toBeVisible();
    expect(screen.queryByText("steps.txt")).not.toBeInTheDocument();
  });

  it("keeps a disconnected answer and its files unchanged until the card reconnects", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    const card = (disabled: boolean) =>
      wrap(
        <QuestionnaireCard
          draftIdentity={draftIdentity}
          disabled={disabled}
          fileTarget={{ threadId: "thread", kinds: ["text"] }}
          prompt="Choices"
          questionnaire={{ questions: [openQuestion] }}
          onAnswer={submit}
        />,
      );
    const { rerender } = render(card(false));
    await user.type(await openOther(user, screen.getByRole("form")), "Use the instructions");
    await user.upload(
      screen.getByLabelText("Files for After exporting?"),
      new File(["save"], "steps.txt", { type: "text/plain" }),
    );
    rerender(card(true));
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send text only" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove steps.txt" })).toBeDisabled();
    fireEvent.drop(screen.getByRole("group", { name: /After exporting/ }), {
      dataTransfer: { files: [new File(["no"], "extra.txt", { type: "text/plain" })] },
    });
    fireEvent.submit(screen.getByRole("form"));
    expect(submit).not.toHaveBeenCalled();
    rerender(card(false));
    expect(screen.queryByText("extra.txt")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledExactlyOnceWith(expect.any(String), [
        expect.objectContaining({ displayName: "steps.txt", questionId: "open" }),
      ]),
    );
  });

  it("leaves the answer alone when a disabled option's number is pressed", async () => {
    const user = userEvent.setup();
    render(
      <QuestionnaireCard
        prompt="Provider form"
        questionnaire={{
          allowComment: false,
          questions: [
            {
              id: "formats",
              prompt: "Which formats?",
              selection: "multiple",
              maxSelections: 1,
              options: [
                { id: "pdf", label: "PDF" },
                { id: "md", label: "Markdown" },
                { id: "html", label: "HTML" },
              ],
            },
          ],
        }}
        onAnswer={vi.fn(async () => true)}
      />,
    );
    await user.click(screen.getByRole("checkbox", { name: /PDF/ }));
    expect(screen.getByRole("checkbox", { name: "Markdown" })).toBeDisabled();
    await user.keyboard("2");
    expect(screen.getByRole("checkbox", { name: /PDF/ })).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Your own answer" })).not.toBeInTheDocument();
  });

  it("picks options by number within the question that has focus", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    render(
      <QuestionnaireCard
        prompt="Provider form"
        questionnaire={{ ...questionnaire, allowComment: false }}
        onAnswer={submit}
      />,
    );
    screen.getByRole("checkbox", { name: "Markdown" }).focus();
    await user.keyboard("2");
    screen.getByRole("radio", { name: "Save only" }).focus();
    await user.keyboard("2");
    expect(screen.getByRole("checkbox", { name: "Markdown" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Open the file" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: ["md"] },
          { questionId: "open", selectedOptionIds: ["open"] },
        ],
      }),
    );
  });

  it("answers every question with one send, a written answer standing in for that question's choices", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    render(
      <QuestionnaireCard
        prompt="Formats · After"
        questionnaire={{
          allowComment: false,
          questions: [
            { ...formatsQuestion, header: "Formats" },
            { ...openQuestion, header: "After" },
          ],
        }}
        onAnswer={submit}
      />,
    );
    expect(screen.getByText("2 questions")).toBeVisible();
    expect(screen.getByText("0 of 2 answered")).toBeVisible();
    // The second can lie below the edge of the list, so each says how many there are.
    expect(screen.getByText("1 of 2")).toBeVisible();
    expect(screen.getByText("2 of 2")).toBeVisible();
    expect(screen.queryByText("Formats · After")).not.toBeInTheDocument();
    expect(screen.getByText("Formats", { selector: ".questionnaire__header" })).toBeVisible();
    expect(screen.getByText("Recommended")).toBeVisible();
    const formats = screen.getByRole("group", { name: "Formats Which formats?" });
    const after = screen.getByRole("group", { name: "After After exporting?" });
    await user.click(within(formats).getByRole("checkbox", { name: "Markdown" }));
    await user.type(await openOther(user, formats), "Plain text");
    expect(within(formats).getByRole("checkbox", { name: "Markdown" })).not.toBeChecked();
    await user.click(within(formats).getByRole("checkbox", { name: "HTML" }));
    expect(
      within(formats).queryByRole("textbox", { name: "Your own answer" }),
    ).not.toBeInTheDocument();
    await user.click(within(after).getByRole("radio", { name: "Save only" }));
    await user.type(await openOther(user, after), "Ask first");
    expect(within(after).getByRole("radio", { name: "Save only" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getAllByRole("button", { name: "Send answers" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: ["html"] },
          { questionId: "open", selectedOptionIds: [], customAnswer: "Ask first" },
        ],
      }),
    );
  });

  it("says a lone question that is the card's title once", () => {
    render(
      <QuestionnaireCard
        prompt="After exporting?"
        questionnaire={{ questions: [{ ...openQuestion, header: "Opening" }] }}
        onAnswer={vi.fn()}
      />,
    );
    // The head names the kind of ask; the question's short header stands
    // beside the title for the eye, and its legend says both aloud.
    const card = screen.getByRole("form", { name: "Questionnaire" });
    expect(card).toHaveTextContent(/^QuestionAfter exporting\?Opening/);
    expect(
      screen.getByText("After exporting?", { selector: "legend span" }).closest("legend"),
    ).toHaveClass("visually-hidden");
    expect(screen.getByRole("group", { name: "Opening After exporting?" })).toBeInTheDocument();
  });

  it("omits the global comment input when the form cannot receive a comment", async () => {
    const submit = vi.fn(async () => true);
    render(
      <QuestionnaireCard
        prompt="Provider form"
        questionnaire={{ ...questionnaire, allowComment: false }}
        onAnswer={submit}
      />,
    );
    expect(screen.queryByRole("textbox", { name: /Anything to add/ })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "Markdown" }));
    await userEvent.setup().click(screen.getByRole("radio", { name: "Save only" }));
    await userEvent.setup().click(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: ["md"] },
          { questionId: "open", selectedOptionIds: ["save"] },
        ],
      }),
    );
  });
  it("keeps choices unselected, submits one complete set with a comment, and shows the submitted summary", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    render(
      wrap(
        <QuestionnaireCard
          draftIdentity={draftIdentity}
          prompt="Before I implement"
          questionnaire={questionnaire}
          onAnswer={submit}
        />,
      ),
    );
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    await user.click(screen.getByRole("checkbox", { name: "Markdown" }));
    expect(screen.getByRole("checkbox", { name: "HTML" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Save only" }));
    await user.type(await openComment(user), "After the build");
    expect(submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: ["pdf", "md"] },
          { questionId: "open", selectedOptionIds: ["save"] },
        ],
        comment: "After the build",
      }),
    );
    await user.click(screen.getByText("Answers sent · Before I implement"));
    expect(screen.getByText("PDF, Markdown")).toBeVisible();
    expect(screen.getByText("After the build")).toBeVisible();
  });
  it("keeps unsent choices, written answers and comments when the same request is reopened", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    const card = (
      <QuestionnaireCard
        draftIdentity={draftIdentity}
        prompt="Choices"
        questionnaire={questionnaire}
        onAnswer={submit}
      />
    );
    const { rerender } = render(wrap(card));
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    const group = screen.getByRole("group", { name: "After exporting?" });
    await user.type(await openOther(user, group), "Ask after saving");
    await user.type(await openComment(user), "Keep originals");
    rerender(wrap(<p>Inbox</p>));
    rerender(wrap(card));
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).toBeChecked();
    expect(
      within(screen.getByRole("group", { name: "After exporting?" })).getByRole("textbox", {
        name: "Your own answer",
      }),
    ).toHaveValue("Ask after saving");
    expect(screen.getByRole("textbox", { name: /Anything to add/ })).toHaveValue("Keep originals");
    expect(submit).not.toHaveBeenCalled();
  });
  it("keeps each window's answers private without letting another window erase the source draft", async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const card = (
      <QuestionnaireCard
        draftIdentity={draftIdentity}
        prompt="Choices"
        questionnaire={questionnaire}
        onAnswer={submit}
      />
    );
    const source = render(wrap(card, "source"));
    await user.click(within(source.container).getByRole("checkbox", { name: "PDF Recommended" }));
    await user.click(within(source.container).getByRole("button", { name: "Anything to add?" }));
    await user.type(
      within(source.container).getByRole("textbox", { name: /Anything to add/ }),
      "Source note",
    );
    source.rerender(wrap(<p>Inbox</p>, "source"));
    const other = render(wrap(card, "other"));
    expect(
      within(other.container).getByRole("checkbox", { name: "PDF Recommended" }),
    ).not.toBeChecked();
    expect(
      within(other.container).queryByRole("textbox", { name: /Anything to add/ }),
    ).not.toBeInTheDocument();
    await user.click(within(other.container).getByRole("checkbox", { name: "Markdown" }));
    other.unmount();
    source.rerender(wrap(card, "source"));
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Markdown" })).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: /Anything to add/ })).toHaveValue("Source note");
    expect(submit).not.toHaveBeenCalled();
  });
  it("discards answers when the request or questionnaire definition changes", async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    const card = (
      <QuestionnaireCard
        draftIdentity={draftIdentity}
        prompt="Choices"
        questionnaire={questionnaire}
        onAnswer={submit}
      />
    );
    const { rerender } = render(wrap(card));
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    await user.type(await openComment(user), "Old note");
    rerender(
      wrap(
        <QuestionnaireCard
          draftIdentity={draftIdentity}
          prompt="Changed choices"
          questionnaire={questionnaire}
          onAnswer={submit}
        />,
      ),
    );
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).not.toBeChecked();
    expect(screen.queryByRole("textbox", { name: /Anything to add/ })).not.toBeInTheDocument();
    rerender(wrap(card));
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    rerender(
      wrap(
        <QuestionnaireCard
          draftIdentity={{ ...draftIdentity, requestId: "replacement" }}
          prompt="Choices"
          questionnaire={questionnaire}
          onAnswer={submit}
        />,
      ),
    );
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).not.toBeChecked();
    expect(submit).not.toHaveBeenCalled();
  });
  it("clears an accepted draft while keeping its submitted summary readable", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    const card = (
      <QuestionnaireCard
        draftIdentity={draftIdentity}
        prompt="Choices"
        questionnaire={questionnaire}
        onAnswer={submit}
      />
    );
    const { rerender } = render(wrap(card));
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    await user.click(screen.getByRole("radio", { name: "Save only" }));
    await user.type(await openComment(user), "Submitted note");
    expect(hasLiveComposerDrafts()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    await user.click(await screen.findByText("Answers sent · Choices"));
    expect(screen.getByText("Submitted note")).toBeVisible();
    expect(hasLiveComposerDrafts()).toBe(false);
    rerender(wrap(<p>Inbox</p>));
    rerender(wrap(card));
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).not.toBeChecked();
    expect(screen.queryByRole("textbox", { name: /Anything to add/ })).not.toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("keeps the draft after a refused answer and supports a written alternative", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => false);
    render(<QuestionnaireCard prompt="Choices" questionnaire={questionnaire} onAnswer={submit} />);
    await user.click(screen.getByRole("checkbox", { name: "PDF Recommended" }));
    const group = screen.getByRole("group", { name: "After exporting?" });
    await user.type(await openOther(user, group), "Ask after saving");
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not accepted");
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).toBeChecked();
    expect(within(group).getByRole("textbox", { name: "Your own answer" })).toHaveValue(
      "Ask after saving",
    );
  });
  it("disables submission while the answer is in flight", async () => {
    const user = userEvent.setup();
    let finish: (value: boolean) => void = () => undefined;
    const submit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <QuestionnaireCard
        prompt="Choice"
        questionnaire={{
          questions: questionnaire.questions.filter((question) => question.id === "open"),
        }}
        onAnswer={submit}
      />,
    );
    await user.click(screen.getByRole("radio", { name: "Save only" }));
    await user.dblClick(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sending answers…" })).toBeDisabled();
    expect(hasLiveComposerDrafts()).toBe(true);
    finish(true);
    expect(await screen.findByText("Answers sent · Choice")).toBeVisible();
    expect(hasLiveComposerDrafts()).toBe(false);
  });
  it("reconstructs readable labels and comments from the saved response", async () => {
    const user = userEvent.setup();
    render(
      <QuestionnaireSummary
        prompt="Saved questionnaire"
        questionnaire={questionnaire}
        answer={JSON.stringify({
          version: 1,
          answers: [
            { questionId: "formats", selectedOptionIds: ["md"] },
            { questionId: "open", selectedOptionIds: [], customAnswer: "Ask first" },
          ],
          comment: "Keep originals",
        })}
      />,
    );
    await user.click(screen.getByText("Answers sent · Saved questionnaire"));
    expect(screen.getByText("Markdown")).toBeVisible();
    expect(screen.getByText("Ask first")).toBeVisible();
    expect(screen.getByText("Keep originals")).toBeVisible();
  });

  it("says where it stands among the cards that wait, and stops counting itself once its answers are sent", async () => {
    const user = userEvent.setup();
    render(
      <AskStack>
        <QuestionnaireCard
          prompt="After exporting?"
          questionnaire={{ allowComment: false, questions: [openQuestion] }}
          onAnswer={vi.fn(async () => true)}
        />
        <QuestionnaireCard
          prompt="Where?"
          questionnaire={{ allowComment: false, questions: [venueQuestion] }}
          onAnswer={vi.fn(async () => true)}
        />
      </AskStack>,
    );
    const card = (title: string) => {
      const form = screen.getByText(title, { selector: ".ask-card__title" }).closest("form");
      if (form === null) throw new Error(`No card asks ${title}`);
      return within(form);
    };
    const place = (title: string) => card(title).queryByText(/^\d+ of \d+$/)?.textContent;
    await waitFor(() => expect(place("After exporting?")).toBe("1 of 2"));
    expect(place("Where?")).toBe("2 of 2");
    await user.click(card("After exporting?").getByRole("radio", { name: "Save only" }));
    await user.click(card("After exporting?").getByRole("button", { name: "Send answers" }));
    expect(await screen.findByText("Answers sent · After exporting?")).toBeVisible();
    await waitFor(() => expect(place("Where?")).toBeUndefined());
  });
});

describe("one question at a time or all at once", () => {
  const card = (props: Partial<Parameters<typeof QuestionnaireCard>[0]> = {}) => (
    <QuestionnaireCard
      prompt="Formats · After · Venue"
      questionnaire={threeQuestions}
      onAnswer={vi.fn(async () => true)}
      onDismiss={vi.fn()}
      {...props}
    />
  );
  const layoutToggle = (name: "One at a time" | "All at once") =>
    within(screen.getByRole("group", { name: "Show questions" })).getByRole("button", { name });

  it("shows three questions one at a time and two that fit all at once", () => {
    const { unmount } = render(card());
    expect(document.querySelector(".questionnaire__count")).toHaveTextContent("Question 1 of 3");
    expect(screen.getByRole("group", { name: "Formats Which formats?" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "After After exporting?" })).not.toBeInTheDocument();
    expect(layoutToggle("One at a time")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Send answers" })).not.toBeInTheDocument();
    unmount();
    render(
      card({
        prompt: "Formats · After",
        questionnaire: { allowComment: false, questions: [formatsQuestion, openQuestion] },
      }),
    );
    expect(screen.getByRole("checkbox", { name: "Markdown" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "Save only" })).toBeVisible();
    expect(layoutToggle("All at once")).toHaveAttribute("aria-pressed", "true");
  });

  it("steps one at a time when two stacked questions would take most of a short window", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600);
    vi.stubGlobal("innerHeight", 800);
    render(
      card({ questionnaire: { allowComment: false, questions: [formatsQuestion, openQuestion] } }),
    );
    expect(document.querySelector(".questionnaire__count")).toHaveTextContent("Question 1 of 2");
    expect(screen.queryByRole("group", { name: "After exporting?" })).not.toBeInTheDocument();
  });

  it("steps one at a time on a phone-width screen", () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query.includes("max-width"),
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    render(
      card({ questionnaire: { allowComment: false, questions: [formatsQuestion, openQuestion] } }),
    );
    expect(document.querySelector(".questionnaire__count")).toHaveTextContent("Question 1 of 2");
  });

  it("remembers the chosen way to answer on this device", async () => {
    const user = userEvent.setup();
    const { unmount } = render(card());
    await user.click(layoutToggle("All at once"));
    expect(screen.getByRole("group", { name: "Venue Where?" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Which formats?" })).toBeVisible();
    unmount();
    render(card());
    expect(layoutToggle("All at once")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Venue Where?" })).toBeVisible();
    await user.click(layoutToggle("One at a time"));
    expect(screen.queryByRole("group", { name: "Venue Where?" })).not.toBeInTheDocument();
  });

  it("keeps answers across Back, Next and a change of layout, and sends from the last step", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    render(card({ onAnswer: submit }));
    await user.click(screen.getByRole("checkbox", { name: "Markdown" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Save only" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("checkbox", { name: "Markdown" })).toBeChecked();
    await user.click(layoutToggle("All at once"));
    expect(screen.getByRole("radio", { name: "Save only" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    await user.click(layoutToggle("One at a time"));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "The rooftop" }));
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        version: 1,
        answers: [
          { questionId: "formats", selectedOptionIds: ["md"] },
          { questionId: "open", selectedOptionIds: ["save"] },
          { questionId: "venue", selectedOptionIds: ["roof"] },
        ],
      }),
    );
  });

  it("sets its answers as every card does: Dismiss first and quietest, then Back, the one that moves on last in the accent", async () => {
    const user = userEvent.setup();
    render(card());
    await user.click(screen.getByRole("button", { name: "Next" }));
    const answers = () =>
      Array.from(
        screen.getByRole("form", { name: "Questionnaire" }).querySelectorAll(".ask-card__answer"),
      ).map((answer) => [answer.textContent, answer.getAttribute("data-variant")]);
    expect(answers()).toEqual([
      ["Dismiss", "secondary"],
      ["Back", "secondary"],
      ["Next", "ask"],
    ]);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(answers()).toEqual([
      ["Dismiss", "secondary"],
      ["Back", "secondary"],
      ["Send answers", "ask"],
    ]);
    expect(screen.getByRole("button", { name: "Send answers" })).toHaveAttribute("type", "submit");
  });

  it("picks by number on the question shown, even with focus on Next, and never sends", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    render(card({ onAnswer: submit }));
    screen.getByRole("button", { name: "Next" }).focus();
    await user.keyboard("2");
    expect(screen.getByRole("checkbox", { name: "Markdown" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    screen.getByRole("button", { name: "Back" }).focus();
    await user.keyboard("1");
    expect(screen.getByRole("radio", { name: "The hall" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{Enter}");
    expect(submit).not.toHaveBeenCalled();
  });

  it("moves focus to the new question's first option and announces the step", async () => {
    const user = userEvent.setup();
    render(card());
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("radio", { name: "Save only" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Save only" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Question 2 of 3");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("checkbox", { name: "PDF Recommended" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Question 1 of 3");
  });

  it("says where the set stands as a count and reaches every question with Back and Next", async () => {
    const user = userEvent.setup();
    const { container } = render(card());
    const count = () => container.querySelector(".questionnaire__count");
    expect(screen.queryByRole("group", { name: "Questions" })).not.toBeInTheDocument();
    expect(count()).toHaveTextContent("Question 1 of 3");
    // It stands among the answers, beside the buttons that step.
    expect(count()?.parentElement).toHaveClass("ask-card__answers");
    expect(count()?.nextElementSibling).toHaveTextContent("Next");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(count()).toHaveTextContent("Question 3 of 3");
    expect(screen.getByRole("group", { name: "Venue Where?" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(count()).toHaveTextContent("Question 1 of 3");
    expect(screen.getByRole("status")).toHaveTextContent("Question 1 of 3");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    await user.click(layoutToggle("All at once"));
    expect(count()).toBeNull();
  });

  it("moves one question for each quick press of Next and Back, and sends on none of them", () => {
    const onAnswer = vi.fn();
    const { container } = render(card({ onAnswer }));
    const count = () => container.querySelector(".questionnaire__count");
    const press = (name: string, detail: number) =>
      fireEvent.click(screen.getByRole("button", { name }), { detail });
    press("Next", 1);
    press("Next", 2);
    expect(count()).toHaveTextContent("Question 3 of 3");
    press("Send answers", 3);
    expect(onAnswer).not.toHaveBeenCalled();
    press("Back", 1);
    press("Back", 2);
    expect(count()).toHaveTextContent("Question 1 of 3");
  });

  it("opens Other… into a field and closes it again when it is left empty", async () => {
    const user = userEvent.setup();
    render(card());
    const field = await openOther(
      user,
      screen.getByRole("group", { name: "Formats Which formats?" }),
    );
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("checkbox", { name: "HTML" }));
    expect(screen.queryByRole("textbox", { name: "Your own answer" })).not.toBeInTheDocument();
    const again = await openOther(
      user,
      screen.getByRole("group", { name: "Formats Which formats?" }),
    );
    await user.type(again, "Plain text");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: "Your own answer" })).toHaveValue("Plain text");
    expect(screen.getByRole("checkbox", { name: "HTML" })).not.toBeChecked();
  });

  it("keeps a Canvas form's questions on one page with no layout switch", () => {
    render(card({ page: true }));
    expect(screen.queryByRole("group", { name: "Show questions" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Venue Where?" })).toBeVisible();
  });
});
