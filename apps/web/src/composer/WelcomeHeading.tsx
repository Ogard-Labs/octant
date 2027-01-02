import type { ReactNode } from "react";
import { WELCOME_QUESTION } from "./welcomeQuestion";
import "./welcome-heading.css";

/** The start screen's question when a Project is chosen; the name follows. */
const PROJECT_INTRO = "What should we ";
const PROJECT_ACTION = "build in ";

/**
 * New thread's one question, with nothing over it and at most one line under
 * it. It names no time of day and counts nothing. A chosen Project stands in
 * the question, so the page says where the thread will start once: the name is
 * the Project's own picker wherever a surface lends it.
 */
export function WelcomeHeading(props: {
  /** The chosen Project's display name; the question then names it. */
  readonly projectName?: string | undefined;
  /** The Project's picker, which reads as the name it stands in for. */
  readonly project?: ReactNode;
  /** What the thread will be, when it is not an ordinary one. */
  readonly note?: string | undefined;
}) {
  const projectName = props.projectName?.trim();
  return (
    <>
      {projectName === undefined || projectName === "" ? (
        <h1 className="oct-title oct-title--hero welcome__question">{WELCOME_QUESTION}</h1>
      ) : (
        // One line always, so choosing another Project changes the words in
        // place and nothing below the heading moves. A long name gives way
        // to an ellipsis; the full name stays in the title.
        <h1
          aria-label={`${PROJECT_INTRO}${PROJECT_ACTION}${projectName}?`}
          className="oct-title oct-title--hero welcome__question welcome__question--project"
        >
          <span className="welcome__question-lead">
            <span className="welcome__question-intro">{PROJECT_INTRO}</span>
            {PROJECT_ACTION}
          </span>
          {props.project ?? (
            <span className="welcome__project" title={projectName}>
              {projectName}
            </span>
          )}
          <span className="welcome__question-tail">?</span>
        </h1>
      )}
      {props.note === undefined ? null : (
        <p className="oct-row-detail welcome__status" title={props.note}>
          {props.note}
        </p>
      )}
    </>
  );
}
