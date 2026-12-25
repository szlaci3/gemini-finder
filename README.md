# Gemini Finder

## Project description
**_The human szlaci3 formulated this._**

Once this web app was complete, I visited aistudio, went to the usage table page, and did : select all and copy. Pasted into gemini-finder. 

An agent guess-identified all model id's in the past. These are built-in and added to the table. 

Once I know a model id is correct, I click verified and then republish. 

I exposed 4 endpoints that even agents can read:

| Endpoint | Purpose |
|---|---|
| [models.json](https://gemini-finder.netlify.app/models.json) | Structured, machine-readable data for programmatic consumption. |
| [models.md](https://gemini-finder.netlify.app/models.md) | Compact, token-efficient Markdown table optimized for LLM consumption. |
| [models.html](https://gemini-finder.netlify.app/models.html) | Semantic HTML table accessible without JavaScript execution. |
| [llms.txt](https://gemini-finder.netlify.app/llms.txt) | Lightweight discovery file directing AI agents to the available data resources. |


## Project description - Rewritten by ChatGPT

[GeminiFinder](https://gemini-finder.netlify.app/) is a lightweight web application I built to help developers and AI agents discover and compare Google AI models available on the free tier, including their API rate limits and model IDs.

### How it works

Once the application was complete, I visited the [Google AI Studio Rate Limits page](https://aistudio.google.com/rate-limit), selected the entire page (Ctrl+A), copied its contents (Ctrl+C), and pasted them directly into GeminiFinder.

The application automatically parses the raw clipboard content, extracts the relevant information, and presents it in a sortable table containing model names, categories and rate limits:

- **RPM** — Requests per minute
- **TPM** — Tokens per minute
- **RPD** — Requests per day

### Model ID identification and verification

Since Google AI Studio displays human-readable model names rather than necessarily providing their corresponding API identifiers, I previously tasked an AI agent with identifying the most likely model IDs.

These mappings are built into the application and automatically enrich the imported dataset.

Because AI-inferred identifiers are not guaranteed to be accurate, I introduced a manual verification mechanism. Whenever I confirm that a model ID is correct, I mark it as **Verified** and republish the dataset.

This allows the reliability of the dataset to improve progressively over time.

### AI-agent accessibility

The published dataset is stored centrally and is publicly accessible without authentication. Only authorized users can publish updates.

To make the information accessible not only to humans but also to AI agents, LLMs and automated tools, I exposed four dedicated endpoints:

| Endpoint | Purpose |
|---|---|
| [models.json](https://gemini-finder.netlify.app/models.json) | Structured, machine-readable data for programmatic consumption. |
| [models.md](https://gemini-finder.netlify.app/models.md) | Compact, token-efficient Markdown table optimized for LLM consumption. |
| [models.html](https://gemini-finder.netlify.app/models.html) | Semantic HTML table accessible without JavaScript execution. |
| [llms.txt](https://gemini-finder.netlify.app/llms.txt) | Lightweight discovery file directing AI agents to the available data resources. |

### Why I built it

My goal was to create a single, easily maintainable source of information that both humans and AI agents can consult when selecting Google AI models for development projects.

Instead of relying on potentially outdated model knowledge embedded in an LLM, coding agents can consult the latest published dataset, compare free-tier quotas, distinguish verified identifiers from inferred ones, and make better-informed model selection decisions.


## Use
Gemini Finder compares Google AI Studio rate limits for one owner-selected billing tier. The interactive site starts from the published dataset on Netlify. Visitors can filter and sort models and tools, copy identifiers, and independently prepare a local draft.

## Public dataset for agents

Append these paths to the Gemini Finder site's origin. The endpoints serve the same canonical dataset revision when read without an intervening publication. They support anonymous GET and HEAD and require no cookies, browser storage or JavaScript.

| Endpoint | Media type | Use |
| --- | --- | --- |
| /models.json | application/json | Canonical structured data for programs and agents |
| /models.md | text/markdown | Compact model and tool tables |
| /models.html | text/html | Static semantic HTML tables |
| /llms.txt | text/plain | Agent endpoint guide and current model and tool tables |

For example, set the shell variable `SITE` to the site's HTTPS origin and run:

```sh
curl -fsS "$SITE/models.json"
curl -fsS "$SITE/models.md"
curl -fsS "$SITE/models.html"
curl -fsS "$SITE/llms.txt"
```

All formats include the source, last publication timestamp, tier and both record collections. Responses are uncached, so agents can fetch a fresh revision directly. Publication time records when the owner published the snapshot, which can differ from when Google last changed its limits.

### JSON schema (version 1)

The response is a single object with these fields:

- `schemaVersion` is the integer 1.
- `source` is always "Google AI Studio rate limits".
- `publishedAt` is a server-generated UTC ISO timestamp.
- `tier` is one of `free`, `tier-1`, `tier-2` or `tier-3`.
- `models` and `tools` are arrays of model and grounding tool records.

Both record types have `name`, `id`, `verified`, `verifiedAt`, `supportedMethods`, `rpm`, `tpm` and `rpd`. Model records also have `category`; tool records have `tool` ("Map grounding" or "Search grounding"). Schema 1 supports the AI Studio categories Text-out models, Multi-modal generative models, Live API, Decisions API, Agents and Other models. New category labels require updating the schema's supported categories.

An example model record illustrating the field types (example only):

```json
{
  "name": "Example model",
  "category": "Text-out models",
  "id": null,
  "verified": false,
  "verifiedAt": null,
  "supportedMethods": null,
  "rpm": 0,
  "tpm": 65000,
  "rpd": "unlimited"
}
```

When optional server-side catalog checking is configured, model records in public responses also include `apiVerified` (boolean), `apiMatchedId` (string or null), and `apiMatchBasis` (`"id"`, `"displayName"`, or null). Exact ID matches take precedence (`"id"`); a unique exact display-name match sets `apiMatchBasis: "displayName"` and verifies only `apiMatchedId`, never a differing stored `id`. Stored `id`, `verified`, and `verifiedAt` remain unchanged and human-authoritative.

RPM is requests per minute, TPM is tokens per minute, and RPD is requests per day. Each is a nonnegative safe integer, null for an unknown limit (displayed as "-"), or the string "unlimited" (displayed as Unlimited). Zero is an exact zero limit. IDs and supported methods can be null when unknown, including explicit owner overrides. `supportedMethods` is otherwise an array of method identifiers. `verified` indicates owner verification of the ID; `verifiedAt` is the timestamp of the most recent verification toggle or null. Catalogue defaults begin unverified.

An unpublished site returns HTTP 200 on all four endpoints with this canonical empty state:

```json
{
  "schemaVersion": 1,
  "source": "Google AI Studio rate limits",
  "publishedAt": null,
  "tier": null,
  "models": [],
  "tools": []
}
```

There is no seeded publication. A storage outage returns an error instead of the empty state.

## Owner setup and publication

The existing Netlify project builds with Node 24, `npm run build`, and the `dist` publish directory. Netlify Functions route the four public paths and `POST /api/publish`. The current production deploy reads and writes one site-wide Netlify Blobs key, `gemini-finder-public/dataset-v1.json`. Every other deploy uses its own deploy-scoped store. A preview starts empty and preview publications do not affect production.

In the Netlify project's environment variables, configure `GEMINIFINDER_PUBLISH_TOKEN` for Functions. Generate a cryptographically random token of at least 32 characters (for example 32 random bytes encoded as hex) and keep it in the owner's password manager. Give Production and Deploy Previews different values, scoped to Functions where the account supports scoped variables. Keep it out of source, build commands, Vite-prefixed variables and URLs. Redeploy after configuring or rotating the secret. Publishing is disabled on the server when the secret is missing or shorter than 32 characters.

Optionally, configure `GEMINIFINDER_API_KEY` for Functions only (never Vite-prefixed or exposed to the browser) to enrich public responses with live Gemini API catalog verification (`apiVerified`, `apiMatchedId`, `apiMatchBasis`) without modifying the stored dataset.

1. Open the website and let it fetch the public dataset. If the browser already has a saved Gemini Finder snapshot, choose **Open saved local draft** to recover it. The draft's existing IDs, explicit null overrides, and notes are retained. The public dataset is displayed first even when a draft exists.
2. Copy the full AI Studio rate limits page for the intended billing tier and paste it into **Import rate limits**. This parses the limit side of usage/limit cells. The resulting local draft contains limits only; the raw clipboard and usage are discarded. Reimport while reviewing a saved draft to keep its metadata, including overrides for temporarily absent models.
3. Review both tables, IDs, verification, supported methods and the counts. Select the tier. Ensure public labels and identifiers contain only model and tool information. Local free-text comments remain in browser storage.
4. Enter the owner token in the masked field and choose **Publish dataset**. Confirm the counts, tier and any removed identities. The token is sent in an Authorization header and cleared after submission. The server validates exact public fields, checks the expected publication timestamp, requires explicit removal confirmation, and conditionally replaces the single canonical blob. Failed requests keep the draft. If another publication won the race, refresh the publication and review the draft before retrying.
5. The successful publication appears in the interactive tables and all endpoints. The saved local draft remains available for its notes and future edits. **Return to published data** leaves the draft saved; **Discard local draft** explicitly deletes the browser copy.

The publication API accepts only JSON with this shape:

```ts
{
  dataset: { schemaVersion: 1, source, tier, models, tools },
  expectedPublishedAt: string | null,
  confirmRemoval: boolean
}
```

Use the timestamp from a successfully fetched /models.json, or null for the unpublished state. Send the owner token as a Bearer credential. The server returns the canonical publication on success (200), rejects invalid data (400), unauthorized requests (401), stale revisions or unconfirmed removals (409), and unavailable publishing/storage (503). Unexpected methods return 405. A failed parse, incomplete schema, duplicate row identity or invalid credential cannot replace the publication. The schema rejects extra fields and obvious private identifiers, credentials and email addresses. Review model labels and metadata before publishing, because the resulting dataset is public.

## Local development

Use Node 24.

```sh
npm ci
npm test
npm run build
npm run dev
```

Vite alone serves the front end, so the public dataset fetch will show unavailable during static-only development. For end-to-end Netlify development, use Netlify Dev from a scratch checkout with its local isolated Blobs store and a disposable owner token. The automated endpoint tests use an isolated in-memory store and a local HTTP socket. No existing site credentials or production data are required for tests.

Platform references: [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/), [Functions API](https://docs.netlify.com/build/functions/api/), [Functions environment variables](https://docs.netlify.com/build/functions/environment-variables/).
