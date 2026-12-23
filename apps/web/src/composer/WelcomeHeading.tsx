import { useContext } from "react";
import { ComposerOnHomeContext } from "../home/homeComposerSlot";
import { WELCOME_QUESTION } from "./welcomeQuestion";
import "./welcome-heading.css";

/** The start screen's question when a Project is chosen; the name follows. */
const PROJECT_INTRO = "What should we ";
const PROJECT_ACTION = "build in ";

/**
 * New thread's hero header: Octant's slanted aperture mark above a single
 * editorial display question. It names no time of day and counts nothing:
 * what waits and what works is the line at the sheet's foot.
 * Renders as a single element into the caller's heading grid. On Home the
 * page's own title asks the question, so the composer brings none.
 */
export function WelcomeHeading(props: {
  /** The chosen Project's display name; the question then names it. */
  readonly projectName?: string;
}) {
  const onHome = useContext(ComposerOnHomeContext);
  const projectName = props.projectName?.trim();
  if (onHome) return null;
  return (
    <div className="welcome__hero">
      <svg
        aria-hidden="true"
        className="welcome__emblem"
        focusable="false"
        height={36}
        viewBox="0 0 100 100"
        width={36}
      >
        <use href="./icons.svg#aperture" />
      </svg>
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
          <span className="welcome__project" title={projectName}>
            {projectName}
          </span>
          <span className="welcome__question-tail">?</span>
        </h1>
      )}
    </div>
  );
}
