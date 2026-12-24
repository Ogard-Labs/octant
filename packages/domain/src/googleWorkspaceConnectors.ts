export type GoogleWorkspaceAccess = "read-only" | "read-write";

export interface GoogleWorkspaceService {
  readonly id:
    | "google-gmail"
    | "google-drive"
    | "google-calendar"
    | "google-docs"
    | "google-sheets"
    | "google-slides";
  readonly displayName: string;
  readonly resource: string;
  readonly description: string;
  readonly scopes: ReadonlyArray<string>;
  readonly writeScopes: ReadonlyArray<string>;
  readonly writeLabel: string;
  readonly api: string;
  readonly mcpApi: string;
  readonly setupGuide?: string;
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
  {
    id: "google-docs",
    displayName: "Google Docs",
    resource: "https://docsmcp.googleapis.com/mcp/v1",
    description:
      "Access covers all Google Docs documents available to this account. Saving requires separate file access and a supported edit.",
    scopes: ["https://www.googleapis.com/auth/documents.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/documents"],
    writeLabel: "Read and edit all Google Docs documents",
    api: "docs.googleapis.com",
    mcpApi: "docsmcp.googleapis.com",
    setupGuide: "https://developers.google.com/workspace/docs/api/guides/configure-mcp-server",
  },
  {
    id: "google-sheets",
    displayName: "Google Sheets",
    resource: "https://sheetsmcp.googleapis.com/mcp/v1",
    description:
      "Access covers all Google Sheets spreadsheets available to this account. Saving requires separate file access and a supported edit.",
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/spreadsheets"],
    writeLabel: "Read and edit all Google Sheets spreadsheets",
    api: "sheets.googleapis.com",
    mcpApi: "sheetsmcp.googleapis.com",
    setupGuide: "https://developers.google.com/workspace/sheets/api/guides/configure-mcp-server",
  },
  {
    id: "google-slides",
    displayName: "Google Slides",
    resource: "https://slidesmcp.googleapis.com/mcp/v1",
    description:
      "Access covers all Google Slides presentations available to this account. Saving requires separate file access and a supported edit.",
    scopes: ["https://www.googleapis.com/auth/presentations.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/presentations"],
    writeLabel: "Read and edit all Google Slides presentations",
    api: "slides.googleapis.com",
    mcpApi: "slidesmcp.googleapis.com",
    setupGuide: "https://developers.google.com/workspace/slides/api/guides/configure-mcp-server",
  },
];

/** Reject altered addresses at these hosts before falling back to generic MCP authorization. */
export function isGoogleWorkspaceMcpHost(resource: string | undefined): boolean {
  if (resource === undefined) return false;
  const host = URL.parse(resource)?.hostname.replace(/\.$/, "");
  return GOOGLE_WORKSPACE_SERVICES.some((service) => service.mcpApi === host);
}

export function googleWorkspaceServiceForResource(
  resource: string,
): GoogleWorkspaceService | undefined {
  return GOOGLE_WORKSPACE_SERVICES.find((service) => service.resource === resource);
}
