# Installing auregistre in an MCP client

auregistre is a hosted, read-only MCP server on French companies. No key, no account, nothing to build.

## Preferred: Streamable HTTP

Add this to the MCP settings of the client:

```json
{
  "mcpServers": {
    "auregistre": { "type": "streamableHttp", "url": "https://auregistre.fr/mcp" }
  }
}
```

## If the client only speaks stdio

```json
{
  "mcpServers": {
    "auregistre": { "command": "npx", "args": ["-y", "auregistre", "mcp"] }
  }
}
```

Requires Node.js 18 or newer. No environment variable.

## Check

Call `get_french_company_siren` with `name: "Doctolib"`. The answer lists companies with their SIREN, such as 794598813.
Limit without a key: 30 calls per minute per IP address.
