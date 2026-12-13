import { createContext, useContext } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronDown } from "../ui/icons";
import "./welcome-heading.css";

/** The start screen's question, shared by every mode's welcome. */
export const WELCOME_QUESTION = "What are we building today?";

/** The start screen's question when a Project is chosen; the name follows. */
const PROJECT_INTRO = "What should we ";
const PROJECT_ACTION = "build in ";

/**
 * Opens the list of Projects from the question. A draft provides it, and the
 * Project's name in its question is then a picker of its own (maintainer
 * decision, 2026-12-05); elsewhere the name is plain words.
 */
export const WelcomeProjectPickerContext = createContext<(() => void) | undefined>(undefined);

/**
 * New thread's hero header: Octant's slanted aperture mark above a single
 * editorial display question. It names no time of day and counts nothing:
 * what waits and what works is the line at the sheet's foot.
 * Renders as a single element into the caller's heading grid.
 */
export function WelcomeHeading(props: {
  /** The chosen Project's display name; the question then names it. */
  readonly projectName?: string;
}) {
  const projectName = props.projectName?.trim();
  const pickProject = useContext(WelcomeProjectPickerContext);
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
          {pickProject === undefined ? (
            <span className="welcome__project" title={projectName}>
              {projectName}
            </span>
          ) : (
            <OctantButton
              aria-haspopup="dialog"
              aria-label={`Start in another Project, now ${projectName}`}
              className="welcome__project-picker"
              onClick={pickProject}
              title={projectName}
              type="button"
              variant="bare"
            >
              <span className="welcome__project">{projectName}</span>
              <ChevronDown aria-hidden="true" className="welcome__project-chevron" size={16} />
            </OctantButton>
          )}
          <span className="welcome__question-tail">?</span>
        </h1>
      )}
    </div>
  );
}
