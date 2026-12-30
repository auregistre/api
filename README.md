# auregistre

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25330313.svg)](https://doi.org/10.5281/zenodo.25330313)

**What changed in a French company, and when.**

Most company-data services publish the name, the address and the share capital
of a company as of today. This API publishes its history. For every value the
French official gazette (BODACC) has recorded, it gives the date of publication
and a link to the announcement.

From that history it serves the timeline of a company with the insolvency
judgments against it, and its filed accounts fiscal year by fiscal year. It also
serves a watch over companies you already track, and the count of insolvency
openings over time.

Nothing is inferred, scored or estimated.

Anyone can call the API without a key or an account. Every figure here comes
from a public source, so republish it with that source named. Every answer
carries the sentence to do it with.

The API lives on the site, `https://auregistre.fr`. Its documentation for
humans is at https://auregistre.fr/api. The contract is
[`openapi.json`](openapi.json), also served live at
`https://auregistre.fr/api/openapi.json`.

## Install

```sh
npm install auregistre
```

```js
import { timeline, financials, changes, insolvencies, officers, grants, stateAid, certifications, ApiError } from 'auregistre';

const doctolib = await timeline('794 598 813');
const accounts = await financials('794 598 813');
```

The client has no dependency, ships as ESM and runs on Node 18 or newer. It only
builds the addresses, reads refusals as problem documents and follows pages, so
`curl` works just as well.

## MCP server

The same data answers AI agents as ten read-only MCP tools. The hosted server
is `https://auregistre.fr/mcp` (Streamable HTTP, no key). The package also
runs it on stdio:

```json
{
  "mcpServers": {
    "auregistre": { "command": "npx", "args": ["-y", "auregistre", "mcp"] }
  }
}
```

`auregistre mcp` runs each tool in this package. The code is
[`mcp/run.js`](mcp/run.js): it checks the arguments against the schema in
[`mcp/tools.json`](mcp/tools.json), calls the source, writes the answer and
adds the citation. Every answer carries `fait`, `source`, `date` and
`empreinte`, the SHA-256 of the canonical JSON of the first three.
`cite` is one citation ready to paste. A long timeline is cut and says so:
`field` returns one field whole; accounts give five fiscal years, `years` more.
A name finds a renamed company too: "Orpea" gives EMEIS, from the gazette. A
profile says the insolvency in force, which the state register does not.
Sole traders are never named: their legal form is read from the state register,
and a form that cannot be read withholds the name.

| Tool | Reads |
| --- | --- |
| `get_french_company_siren` | `recherche-entreprises.api.gouv.fr`, sole traders and persons left out |
| `get_french_company_profile` | `recherche-entreprises.api.gouv.fr`, sole traders and persons left out |
| `get_french_company_timeline` | `GET /api/company/{siren}/timeline` |
| `get_french_company_financials` | `GET /api/company/{siren}/financials` |
| `get_french_company_announcements` | `GET /api/changes` |
| `get_french_company_insolvency_trend` | `GET /api/insolvencies`, by department or trade |
| `get_french_company_ademe_grants` | `GET /api/company/{siren}/grants` |
| `get_french_company_state_aid` | `GET /api/company/{siren}/state-aid` |
| `get_french_company_certifications` | `GET /api/company/{siren}/certifications` |
| `get_french_company_officers_insolvencies` | `GET /api/company/{siren}` |

[`llms-install.md`](llms-install.md) gives the
setup for each kind of client. The server is listed in the official MCP
registry as `fr.auregistre/auregistre`, and on Glama:

[![auregistre MCP server](https://glama.ai/mcp/servers/auregistre/api/badges/card.svg)](https://glama.ai/mcp/servers/auregistre/api)

## Endpoints

| Address | Answers |
| --- | --- |
| `GET /api/company/{siren}/timeline` | Every recorded change for one company, and its insolvency judgments |
| `GET /api/company/{siren}/financials` | The accounts it filed, fiscal year by fiscal year: revenue, margins, net income, thirteen INPI ratios |
| `GET /api/company/{siren}` | Its officers, and the insolvencies of the other companies each runs |
| `GET /api/company/{siren}/grants` | The grants the ADEME awarded it |
| `GET /api/company/{siren}/state-aid` | The State aid the European Commission register lists for it |
| `GET /api/company/{siren}/certifications` | Its dated entries and exits in public certification registers |
| `GET /api/changes?siren={a,b,c}&since={date}` | What the gazette published on companies you already track |
| `GET /api/insolvencies` | Insolvency openings in France, twelve months against the twelve before |
| `GET /api/insolvencies/department/{code}` | The same barometer, for one department |
| `GET /api/insolvencies/trade/{slug}` | The same barometer, for one trade |
| `GET /api/openapi.json` | The contract, generated from the constants the code serves |
| `GET /api` | The human documentation, with one anchor per refusal code |

The API has no search endpoint, and never will. Article A.123-69 of the French
commercial code forbids four search criteria, all judicial. The only shape that
cannot expose them is one that takes no criterion at all.

`/api/changes` follows the same rule. It takes identifiers you already hold,
never criteria, so a caller who does not know a SIREN learns none from it. To
turn a name into a SIREN, the state's own API does it better, at
`recherche-entreprises.api.gouv.fr`.

The barometer serves only the departments and trades the website already
publishes as pages, never a filter built from what you send. An unknown
department or trade is a 404, and the refusal carries the list to choose from.

## Conventions shared by the three APIs

[auregistre](https://github.com/auregistre/api),
[titelia](https://github.com/titelia/api) and
[quivad](https://github.com/quivad/api) answer by the same rules.

- **No version in the address, and none in the body.** The contract states the
  promise that replaces it, in `x-stability`. A field may be added, but none is
  removed or renamed under a caller, and an address does not move.
- **Refusals are RFC 9457 problem documents**, served as
  `application/problem+json`. `type` points at the documentation of the
  refusal and opens in a browser. `title`, `status` and `detail` carry the rest.
  An error is never an HTML page, because a program that calls `.json()` on one
  gets a parse error and looks for the fault in the wrong place.
- **Long collections are cut by `limit` and `offset`**, never silently. The
  `page` block carries `total`, `more`, and the absolute addresses of the next
  and previous pages. The `Link` header carries the same two links. An
  unreadable parameter falls back to the default rather than refusing, and an
  offset past the end is an empty list, not an error.
- **Every address in an answer is absolute.** A response stored on somebody's
  disk has to say which host it came from.
- **`source` names who produced the figures, and `served_by` who answered.**
  Confusing the two is how a republished figure gets credited to the wrong
  party.
- **Every answer carries a weak `ETag`** and honours `If-None-Match`. Send it
  back and the answer is a `304` with no body.
- **Every answer carries discovery links** (RFC 8631). `service-desc` points at
  the contract and `service-doc` at the human documentation, so one answer in
  hand is enough to find the whole specification.
- **Rate limited by address**, on `/api` only, and a cached answer does not
  count. A `429` carries `retry-after` and says in the body how long to wait.

## What the data does not say

Miss one of these limits and you draw a wrong conclusion without any warning.

- **The earliest value is not the original value.** The gazette has been
  digitised since 2008. For an older company, `first_known` is the oldest value
  on record, not the value it was founded with.
- **The register publishes THAT something changed, not by how much.** A capital
  increase appears as a new figure on a date. Who came in, and on what terms, is
  not published.
- **Announcements that merely cite a SIREN are excluded.** On large franchised
  networks these are around 40% of what a naive search on the identifier
  returns, and they describe a different company.

Four more concern the accounts, the insolvency judgments, the watch and the
barometer.

- **Company-only and consolidated accounts never add up.** Every entry of the
  financials carries a `perimeter`. `legal_entity` is the one company under
  this SIREN, and `group` the consolidated accounts of its group. A holding files
  a revenue of zero beside a group revenue in the billions, and a figure quoted
  without its perimeter is a figure quoted wrong. Filings kept confidential are
  not listed, so a missing fiscal year is not a fiscal year at zero.
- **`insolvency` is served ready-made, and must not be recomputed.** Taking the
  most severe entry of `proceedings` would mark as liquidated a company that a
  court put back on its feet. A closure cancels a liquidation, a set-aside
  cancels the judgment it sets aside, and two judgments can share a date.
- **The watch filters on the PUBLICATION date, not on the date of the act.** The
  two differ by sixteen days at the median, and filtering on the act would miss
  precisely what a watch exists to catch. `complete: false` means the list is
  only a beginning. An empty list with `complete: true` means nothing happened,
  which is a different fact.
- **The three natures of insolvency do not add up to the total.** A judgment
  naming two procedures answers two filters, which overshoots by well under one
  percent. Closures are not counted at all, and the current month is always
  excluded because a month still running reads as a collapse.

## Examples

Runnable examples are in [`examples/`](examples), in three languages
([`curl.sh`](examples/curl.sh), [`node.mjs`](examples/node.mjs),
[`python.py`](examples/python.py)).

## Licence

The client code in this repository is MIT (see [LICENSE](LICENSE)).

**The data is not covered by that licence**: Licence Ouverte 2.0 (Etalab), BODACC. Cite the source
when you republish it - every answer carries the sentence to do it with.

## Reporting something wrong

Report a wrong line as an issue at <https://github.com/auregistre/api/issues>.
Name the address you called and what you expected. Quote the `served_by` field
of the answer, which shows whether the figure came from here or from the
register itself.
