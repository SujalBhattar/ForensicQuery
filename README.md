# ForensicQuery

**Evidence, not assumptions.**

ForensicQuery is an evidence intelligence workspace for searching fictional case files, asking questions across multiple sources, and inspecting the exact passages behind every answer.

## Core workflow

1. Add fictional reports, statements, messages, and logs.
2. Extract PDF text while retaining page locations, or index text, Markdown, and CSV files.
3. Ask a question across the evidence collection.
4. Retrieve and rank source passages.
5. Inspect extracted excerpts, source IDs, and page locations behind the response. Whitespace may be normalized during text segmentation, so compare citations with the original file.
6. Abstain when the evidence does not meet the retrieval threshold.

## Trust and evidence rules

- Factual claims must be tied to retrieved source passages.
- Retrieved excerpts are displayed with their document and location. Passage segmentation may normalize whitespace; verify the excerpt against the original file before relying on exact formatting.
- An absence of documentation is not proof that an event did not happen.
- Conflicting accounts must remain distinguishable.
- The system must not infer identity, guilt, motive, or causation from association.
- Evidence workspaces are automatically saved in the browser's IndexedDB on the current device and browser profile; they are sent to the answer endpoint only when a question is submitted.
- The default answer mode is extractive and requires no external AI API.
- Optional Gemini synthesis is server-side and requires both `GEMINI_API_KEY` and explicit user opt-in. When enabled, the question, retrieved excerpts, and their source labels and locations are sent to Google Gemini. Without opt-in, the system uses evidence-only processing. Model-generated claims are restricted to retrieved source references; if synthesis fails, the system falls back to extractive evidence.

## Current implementation

- Next.js 15, React 19, TypeScript, Tailwind CSS.
- PDF text extraction using the `pdf-parse` 2.x API, with page-by-page processing, page-aware locations, parser cleanup, per-page/aggregate text limits, and detection of pages without selectable text. Scanned pages are rendered with PDF.js and OCR-processed locally in the browser with Tesseract.js (English); page provenance and recognition confidence are retained.
- TXT, Markdown, and CSV ingestion. Uploaded originals receive a SHA-256 fingerprint when the browser's Web Crypto API is available; the fingerprint helps identify later file changes but does not prove authenticity or establish chain of custody.
- Automatic local-only workspace persistence with bounded schema validation, versioned JSON backup export/import, per-source removal, and a confirmed reset to the fictional demo; no account sync or server-side evidence database.
- Passage-level retrieval with Unicode-aware term normalization and inverse-document-frequency weighting.
- Deterministic evidence sufficiency threshold and abstention. Evidence-review candidate analysis is bounded to keep large workspaces responsive; a truncation notice appears when the analysis cap is reached.
- Optional Gemini grounded synthesis with reference validation, a conservative lexical-anchor check between each generated claim and its cited excerpts, and explicit user opt-in. This check is not a semantic entailment proof; generated claims still require human review.
- Extractive fallback when external synthesis is not enabled, no API key is configured, or synthesis fails.
- Fictional Northbridge demonstration case.
- Vitest unit and API tests covering retrieval, a 148-document synthetic retrieval benchmark with unrelated and domain-adjacent decoys, chronology, evidence-review signals, request validation, PDF extraction, local workspace persistence, backup validation, and grounded synthesis.

## Local development

Requirements: Node.js 22.13 or newer and npm. Local development runs without the shared access gate unless you configure it.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

Run unit and API tests:

```bash
npm test
```

Run browser end-to-end tests (requires a production build and Chromium):

```bash
npm run build
npx playwright install chromium
npm run start
```

In a second terminal, run:

```bash
npm run test:e2e
```

CI runs the browser suite automatically after the production build.

Create a local `.env.local` only if you want to make optional Gemini synthesis available. It remains off until the user enables it in the workspace:

```env
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-2.5-flash
```

Never commit `.env.local` or expose the API key in client-side code. Without the key, ForensicQuery remains usable in extractive mode. For a production deployment on a Node.js host, run the custom `server.cjs` entry point behind an HTTPS reverse proxy, configure `BIND_HOST` if the container requires a specific interface, and set `TRUST_PROXY=true` only when the request reaches the app through your trusted reverse proxy. The server uses the rightmost proxy-added `X-Forwarded-For` address rather than the client-controlled leftmost entry. `TRUSTED_PROXY_HOPS` defaults to `1`; adjust it only to match the number of trusted proxy-added entries in the forwarded chain (valid values: 1–10). The proxy must append the actual connecting client address and must set/overwrite `X-Forwarded-Proto`. The Node server also applies a 20-second body-read deadline and a 30-second HTTP request timeout. Also set `APP_ACCESS_USER` plus a unique `APP_ACCESS_PASSWORD` of at least 16 characters in the host secret manager. The custom server is not a serverless/Vercel deployment target.

## Current limitations

- OCR is limited to 25 scanned pages per PDF. It runs in the browser; page images and recognized text are not uploaded for OCR, but the Tesseract worker/runtime and English language data are fetched from public asset hosts on first use. OCR confidence is a review aid, not a correctness guarantee. Verify every OCR-derived passage against the original PDF. Pages that remain unreadable stay explicitly flagged.
- Evidence is persisted in browser-local IndexedDB on the current device and browser profile. It is not uploaded for storage, synced to an account, or encrypted by the application. Clearing site data or losing the browser profile can delete it; users can export and import versioned JSON backups. Backup files contain full document text and must be stored privately.
- Production requires `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` (at least 16 characters) for a shared HTTP Basic access gate. If they are missing or invalid, the app fails closed with HTTP 503. Use HTTPS for every deployed environment and keep these credentials in the hosting provider secret store. This is a single shared gate, not per-user accounts, roles, or document-level authorization; use platform identity/access controls for multi-user deployments. The custom server applies per-process throttles to repeated failed Basic-auth attempts, PDF extraction (10 requests/minute/IP), and evidence queries (30 requests/minute/IP). Request bodies that stall beyond 20 seconds are cancelled, and the server request timeout is 30 seconds. Fingerprinted `/_next/static/` assets are left to Next.js immutable caching; HTML and API responses remain `no-store`. These limits are not distributed across multiple instances; add a shared-store or edge rate limiter before exposing a Gemini-enabled instance to untrusted public traffic. The Gemini opt-in is a user-interface consent signal, not an access-control mechanism; direct API callers can request synthesis once authenticated.
- Retrieval is lexical with lightweight term normalization, not a trained forensic model.
- Gemini citations are checked against retrieved source references, but generated prose still requires human review for entailment and context.
- The current demonstration dataset is fictional and must not be represented as a real investigation.

## Product principles

**Evidence-first. Traceability. Abstention. Neutrality. Privacy-aware.**

ForensicQuery is a research aid, not an authority on guilt, identity, or legal conclusions.
