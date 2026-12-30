# Installing auregistre in an MCP client

auregistre is a read-only MCP server on French companies, with ten tools. No key, no account, nothing to build.

Installing means writing one of the two blocks below in the MCP settings file of the client, next to the servers already there. Running the command alone installs nothing: it waits for a client.

| Client | Settings file |
| --- | --- |
| Cline CLI | `~/.cline/data/settings/cline_mcp_settings.json` |
| Cline in VS Code | `cline_mcp_settings.json`, opened from MCP Servers, Configure |

## Run it locally: stdio

```json
{
  "mcpServers": {
    "auregistre": { "command": "npx", "args": ["-y", "auregistre", "mcp"] }
  }
}
```

Requires Node.js 18 or newer. No environment variable. The package runs every tool itself: it reads the REST API `https://auregistre.fr/api` and the French state register `recherche-entreprises.api.gouv.fr`.

## Or the hosted server: Streamable HTTP

Add this to the MCP settings of the client:

```json
{
  "mcpServers": {
    "auregistre": { "type": "streamableHttp", "url": "https://auregistre.fr/mcp" }
  }
}
```

## Check

Call `get_french_company_siren` with `name: "Doctolib"`. The answer lists companies with their SIREN, such as 794598813.
Limit without a key on auregistre.fr: 30 calls per minute per IP address.
