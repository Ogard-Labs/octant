/** The words of adding a Project from the phone, as the computer says them. */
export const ADD_PROJECT_COPY = {
  addProject: "Add project",
  adding: "Adding…",
  computer: "Computer",
  kinds: { code: "Code", work: "Work", chat: "Chat" },
  aboutFolder: "Agents in this Project read and change files in this folder.",
  aboutChat: "A place for chats and what they remember. It cannot open files or run commands.",
  name: "Project name",
  namePlaceholder: "Untitled Project",
  nameMissing: "Add a name first.",
  nameTooLong: (most: number): string => `A Project name is at most ${String(most)} characters.`,
  folder: "Folder",
  chooseFolder: "Choose a folder",
  changeFolder: "Change",
  /** After a failure: the computer lets a chosen folder be used once. */
  chooseAgain: (failure: string): string => `${failure} Choose the folder again to retry.`,
  initializeGit: "Initialize as a Git repository when needed",
  outdated: "Octant on this computer needs an update before this phone can add this Project.",
  done: "Done",
  openProject: "Open project",
  alreadyAdded: (folder: string, project: string, computer: string): string =>
    `${folder} already is the Project “${project}” on ${computer}. Nothing was added.`,
  chatAdded: (project: string, computer: string): string =>
    `“${project}” is added on ${computer}. Start its chats there: this phone cannot start a chat in a Project yet.`,
  added: (project: string): string => `${project} added`,
} as const;

/** The words of the computer's own folder browser. */
export const FOLDER_BROWSER_COPY = {
  title: (computer: string): string => `Choose folder on ${computer}`,
  search: "Search folders",
  searchPlaceholder: "Search folders…",
  clearSearch: "Clear search",
  loading: "Loading folders",
  retry: "Retry",
  select: "Select",
  selectNamed: (folder: string): string => `Select ${folder}`,
  selectThis: "Select this folder",
  open: (folder: string): string => `Open ${folder}`,
  notGit: "Not a git repo",
  gitRepository: "Git repository",
  nothingHere: "No subfolders here.",
  nothingFound: "No folders found.",
  more: "Only the first folders are listed. Search to find another.",
  cloneHint: "Tap a folder to open it, or tap Select to clone repositories into it.",
  projectHint: "Tap a folder to open it, or tap Select to use it for the Project.",
} as const;
