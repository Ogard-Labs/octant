import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createDesktopPaneClient,
  type DesktopPaneClient,
} from "@octant/client-runtime/desktop-pane-client";
import type { RemoteSessionBridge } from "@octant/client-runtime";
import {
  createBrowserAutomationClient,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  createFolderBrowseClient,
  type FolderBrowseClient,
} from "@octant/client-runtime/folder-browse-client";
import { createGithubClient, type GithubClient } from "@octant/client-runtime/github-client";
import {
  createGithubCloneClient,
  type GithubCloneClient,
} from "@octant/client-runtime/github-clone-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import { createProviderClient, type ProviderClient } from "@octant/client-runtime/provider-client";
import {
  createThreadVideoResults,
  type ThreadVideoResults,
} from "@octant/client-runtime/video-generation-client";
import type { PairedThreadSecretsPort } from "@octant/client-runtime/paired-thread-secrets-client";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import {
  createCommandCredentialsClient,
  type CommandCredentialsClient,
} from "@octant/client-runtime/command-credentials-client";
import { pairedComputerNavigation } from "./pairedComputerNavigation";

export interface PairedComputerCheckoutThreadClients {
  readonly browserAutomation: BrowserAutomationClient;
  readonly desktop: DesktopPaneClient;
  readonly [THREAD_ROUTE.checkout]: CheckoutThreadClient;
  readonly project: ProjectClient;
  readonly provider: ProviderClient;
  readonly videoResults: ThreadVideoResults;
  /** That computer's folders, for a new checkout Project there; it admits only its own person. */
  readonly folderBrowse: FolderBrowseClient;
  /**
   * That computer's GitHub accounts and clone queue, for cloning repositories
   * there; it admits only its own person and runs the clones itself.
   */
  readonly github: GithubClient;
  readonly githubClone: GithubCloneClient;
  /**
   * The session's port for a thread's secret cards on that computer, answered
   * from here; it admits only its own person. The client is built where it is
   * used, so a first load carries none.
   */
  readonly threadSecrets: PairedThreadSecretsPort;
  readonly credentialRequests: PairedCredentialRequestsPort;
  readonly commandCredentials: CommandCredentialsClient;
}

/**
 * The clients a desktop window uses to start and follow checkout threads on a
 * computer it paired, carried over that computer's session. In the desktop
 * window that session reaches the computer through Electron main's bounded
 * request channel. Only the Browser's watch and control streams hold a read
 * open. Thread events are still read without waiting.
 */
export function createPairedComputerCheckoutThreadClients(
  bridge: RemoteSessionBridge,
): PairedComputerCheckoutThreadClients {
  const {
    port,
    [THREAD_ROUTE.checkout]: checkoutClient,
    project,
  } = pairedComputerNavigation(bridge);
  return {
    browserAutomation: createBrowserAutomationClient(port),
    [THREAD_ROUTE.checkout]: {
      ...checkoutClient,
      // The surface outlives a reconnect. Resolve the current reader on each call.
      navigation: () => pairedComputerNavigation(bridge).refresh(),
    },
    desktop: createDesktopPaneClient(port),
    project,
    provider: createProviderClient({ ...port, probeViaCommand: true }),
    videoResults: createThreadVideoResults(port),
    folderBrowse: createFolderBrowseClient(port),
    github: createGithubClient(port),
    githubClone: createGithubCloneClient(port),
    threadSecrets: port,
    credentialRequests: port,
    commandCredentials: createCommandCredentialsClient(port),
  };
}
