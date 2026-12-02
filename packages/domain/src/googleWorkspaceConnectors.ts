export type GoogleWorkspaceAccess = "read-only" | "read-write";

export interface GoogleWorkspaceService {
  readonly id: "google-gmail" | "google-drive" | "google-calendar";
  readonly displayName: string;
  readonly resource: string;
  readonly description: string;
  readonly scopes: ReadonlyArray<string>;
  readonly writeScopes: ReadonlyArray<string>;
  readonly writeLabel: string;
  readonly api: string;
  readonly mcpApi: string;
}

/**
 * Read workflows documented by Google's Workspace MCP reference. The resource
 * metadata advertises every possible scope, including writes and mail sending;
 * it is discovery data, not the person's permission selection.
 */
export const GOOGLE_WORKSPACE_SERVICES: ReadonlyArray<GoogleWorkspaceService> = [
  {
    id: "google-gmail",
    displayName: "Gmail",
    resource: "https://gmailmcp.googleapis.com/mcp/v1",
    description: "Search and read mail, with optional permission to create drafts and send.",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    writeScopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
    ],
    writeLabel: "Read mail, create drafts and send",
    api: "gmail.googleapis.com",
    mcpApi: "gmailmcp.googleapis.com",
  },
  {
    id: "google-drive",
    displayName: "Google Drive",
    resource: "https://drivemcp.googleapis.com/mcp/v1",
    description: "Search and read files, with optional edits to files authorized for this app.",
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    writeScopes: [
      "https://www.googleapis.com/auth/drive.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ],
    writeLabel: "Read Drive files and edit files authorized for this app",
    api: "drive.googleapis.com",
    mcpApi: "drivemcp.googleapis.com",
  },
  {
    id: "google-calendar",
    displayName: "Google Calendar",
    resource: "https://calendarmcp.googleapis.com/mcp/v1",
    description: "List calendars and read events, with optional permission to edit events.",
    scopes: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly",
    ],
    writeScopes: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events",
    ],
    writeLabel: "Read calendars and edit events",
    api: "calendar-json.googleapis.com",
    mcpApi: "calendarmcp.googleapis.com",
  },
];

export function googleWorkspaceServiceForResource(
  resource: string,
): GoogleWorkspaceService | undefined {
  return GOOGLE_WORKSPACE_SERVICES.find((service) => service.resource === resource);
}
