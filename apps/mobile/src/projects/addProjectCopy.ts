import { t, tShared } from "../language/translate";
/** The words of adding a Project from the phone, as the computer says them. */
export const ADD_PROJECT_COPY = {
  addProject: t("Add project"),
  adding: t("Adding…"),
  computer: t("Computer"),
  kinds: { code: t("General"), work: t("Folder"), chat: t("Text") },
  aboutGeneral: t("Agents can read and change files in this folder and use Git when available."),
  aboutFolder: t("Agents in this Project read and change files in this folder."),
  aboutChat: t("Threads can share memory in this Project. They cannot open files or run commands."),
  name: t("Project name"),
  namePlaceholder: t("Untitled Project"),
  nameMissing: t("Add a name first."),
  nameTooLong: (most: number): string => t`A Project name is at most ${String(most)} characters.`,
  folder: t("Folder"),
  chooseFolder: t("Choose a folder"),
  changeFolder: t("Change"),
  /** After a failure: the computer lets a chosen folder be used once. */
  chooseAgain: (failure: string): string =>
    t`${tShared(failure)} Choose the folder again to retry.`,
  initializeGit: t("Initialize as a Git repository when needed"),
  outdated: t("Octant on this computer needs an update before this phone can add this Project."),
  done: t("Done"),
  openProject: t("Open project"),
  alreadyAdded: (folder: string, project: string, computer: string): string =>
    t`${folder} already is the Project “${project}” on ${computer}. Nothing was added.`,
  chatAdded: (project: string, computer: string): string =>
    t`“${project}” is added on ${computer}. Start threads for this Project on that computer.`,
  added: (project: string): string => t`${project} added`,
} as const;

/** The words of the computer's own folder browser. */
export const FOLDER_BROWSER_COPY = {
  title: (computer: string): string => t`Choose folder on ${computer}`,
  search: t("Search folders"),
  searchPlaceholder: t("Search folders…"),
  clearSearch: t("Clear search"),
  loading: t("Loading folders"),
  retry: t("Retry"),
  select: t("Select"),
  selectNamed: (folder: string): string => t`Select ${folder}`,
  selectThis: t("Select this folder"),
  open: (folder: string): string => t`Open ${folder}`,
  notGit: t("Not a git repo"),
  gitRepository: t("Git repository"),
  nothingHere: t("No subfolders here."),
  nothingFound: t("No folders found."),
  more: t("Only the first folders are listed. Search to find another."),
  cloneHint: t("Tap a folder to open it, or tap Select to clone repositories into it."),
  projectHint: t("Tap a folder to open it, or tap Select to use it for the Project."),
} as const;
