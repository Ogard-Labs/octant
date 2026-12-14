/** One block of setup text the person copies. */
export interface SetupBlock {
  readonly label: string;
  readonly text: string;
}

export interface ClientSetup {
  readonly id: string;
  readonly label: string;
  /** What to do after the blocks, in one plain sentence. */
  readonly then: string;
  readonly blocks: (endpoint: string) => ReadonlyArray<SetupBlock>;
  /** The bridge needs no address: it signs in with a key, not OAuth. */
  readonly usesAddress: boolean;
}

const SIGN_IN_THEN =
  "The app opens Octant's sign-in page. Type a sign-in code from Sign in an app on a grant, or approve from a browser paired to Octant.";

/**
 * Each client's own way to add a remote MCP server over Streamable HTTP with
 * OAuth sign-in, as its documentation gives it.
 */
export const CLIENT_SETUPS: ReadonlyArray<ClientSetup> = [
  {
    id: "claude-code",
    label: "Claude Code",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [
      { label: "Add the server", text: `claude mcp add --transport http octant ${endpoint}` },
      { label: "Sign in", text: "claude mcp login octant" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [
      { label: "Add the server", text: `codex mcp add octant --url ${endpoint}` },
      { label: "Sign in", text: "codex mcp login octant" },
    ],
  },
  {
    id: "opencode",
    label: "OpenCode",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [
      {
        label: "Add to opencode.jsonc",
        text: [
          "{",
          '  "mcp": {',
          '    "servers": {',
          '      "octant": {',
          '        "type": "remote",',
          `        "url": "${endpoint}"`,
          "      }",
          "    }",
          "  }",
          "}",
        ].join("\n"),
      },
      { label: "Sign in", text: "opencode mcp auth octant" },
    ],
  },
  {
    id: "hermes",
    label: "Hermes Agent",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [
      { label: "Add the server", text: `hermes mcp add octant --url ${endpoint} --auth oauth` },
      { label: "Sign in", text: "hermes mcp login octant" },
    ],
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [
      {
        label: "Add the server",
        text: `openclaw mcp set octant '${JSON.stringify({ url: endpoint, transport: "streamable-http", auth: "oauth" })}'`,
      },
      { label: "Sign in", text: "openclaw mcp login octant" },
    ],
  },
  {
    id: "other",
    label: "Other MCP client",
    usesAddress: true,
    then: SIGN_IN_THEN,
    blocks: (endpoint) => [{ label: "Address, with sign in with OAuth", text: endpoint }],
  },
  {
    id: "bridge",
    label: "Bridge (no OAuth)",
    usesAddress: false,
    then: "Confirm the key it sends in Agent access. Use --local on the computer running Octant.",
    blocks: () => [
      {
        label: "On the agent's computer, with a connection code",
        text: "octant agent-access join <connection code>",
      },
      {
        label: "Add to the MCP client",
        text: "octant agent mcp --connection octant-agent.json",
      },
    ],
  },
];
