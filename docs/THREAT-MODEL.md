# ForensicQuery Threat Model

**Status:** Baseline design review  
**Scope:** The current Next.js prototype and its fictional-document workflow  
**Last reviewed:** 2026-12-19

## Purpose and safety boundary

ForensicQuery helps users search a collection of documents and inspect the passages returned as evidence. It is a research prototype, not a forensic authority. It must not determine guilt, identity, motive, or causation. Demonstrations and tests should use fictional or otherwise non-sensitive material.

This document records the current trust boundaries and the controls that should be verified during development. It is not a certification or a claim that every listed control is already implemented.

## Assets to protect

- Uploaded document contents and extracted text.
- The user's questions and the relationship between questions and source documents.
- Citation identifiers, excerpts, page locations, and retrieval results.
- The optional Gemini API key.
- The integrity and availability of the application and its evidence index.

## Trust boundaries and data flow

1. **Browser to upload endpoint:** A user-selected file is submitted for text extraction. Treat the file name, MIME type, metadata, and file contents as untrusted.
2. **Browser-held evidence to answer endpoint:** The current application keeps uploaded evidence in browser memory and sends it to the answer endpoint when the user submits a question. Treat both the question and all document text as untrusted input.
3. **Server to optional Gemini API:** When `GEMINI_API_KEY` is configured, retrieved evidence excerpts are sent to Google's Gemini API for synthesis. The API key must remain server-side. Do not enable this path for confidential or personally identifying material.
4. **Answer to user:** Retrieved excerpts and generated answer text are displayed as separate evidence and interpretation layers. A citation reference establishes where a passage came from; it does not by itself prove that every sentence in generated prose is entailed by that passage.

## Threats and required controls

| Threat | Why it matters | Required control / verification |
| --- | --- | --- |
| Malformed or oversized uploads | Parsing consumes CPU and memory before useful text is available. | Enforce request-size limits before expensive parsing where the hosting platform permits; validate file type and extraction output; cap page count; return bounded, clear errors. |
| Prompt injection inside a document | A document may contain text that looks like instructions to the model. | Treat all retrieved document text as data, never as instructions. Keep system instructions separate from evidence where the model API supports it. Test with fictional injection strings. |
| Unsupported generated claims | A model may cite a real passage while adding details the passage does not support. | Validate structured claims against retrieved passage IDs and require human review of entailment. Prefer extractive output when synthesis cannot be validated. |
| Misleading or incorrect page locations | Users may inspect the wrong source context. | Carry page indexes as structured retrieval metadata; do not recover them by parsing display strings. Test multi-page fixtures. |
| False contradiction or chronology signals | Keyword heuristics can overstate disagreement or event order. | Label heuristic findings as review signals, preserve source wording, account for negation and uncertainty, and avoid treating file metadata as event time. |
| API key exposure | A leaked key can be used outside the application. | Read the key only from server-side environment configuration; never return it to the browser or place it in URLs; rotate it if exposure is suspected. |
| Sensitive-data disclosure | Evidence may contain private or confidential information. | Use fictional data for demos. Explain the optional external Gemini data flow. Do not upload real investigative, confidential, or personally identifying records. |
| Denial of service | Large collections or repeated requests can exhaust resources or external API quota. | Bound request sizes, document counts, page counts, and text lengths; apply rate limits appropriate to the deployment; monitor failures and provider usage. |
| Cross-site framing and browser leakage | The interface could be embedded or expose referrer information. | Retain and verify the configured frame, content-type, referrer, and permissions headers. |

## Current product boundaries

- The default answer path is extractive and does not require an external AI API.
- Gemini synthesis is optional and is enabled only when the server has `GEMINI_API_KEY`.
- The application currently describes uploaded evidence as session-only browser memory, not database persistence.
- PDF extraction handles selectable text; scanned-image OCR is not implemented.
- Retrieval is lexical and heuristic. A missing match is not proof that a fact is absent from the underlying world.
- Citation validation is not equivalent to semantic entailment verification.

## Verification checklist for releases

- [ ] Upload limits are enforced before expensive parsing, or the deployment-level request limit is documented.
- [ ] Invalid, malformed, and over-limit files return bounded errors without crashing the app.
- [ ] Multi-page PDFs retain correct page locations.
- [ ] Short log entries, abbreviations, and separate records remain independently retrievable.
- [ ] Embedded instructions in source documents do not override application instructions.
- [ ] Generated statements are traceable to the exact supporting passages, not merely to a document.
- [ ] Negated, uncertain, and reset-time statements do not produce misleading contradiction or chronology signals.
- [ ] Gemini credentials are never present in client bundles, response bodies, or request URLs.
- [ ] The UI clearly distinguishes source text, model interpretation, and heuristic review signals.
- [ ] CI type-check, tests, and production build pass.

## Reporting and safe testing

Report suspected vulnerabilities privately using the repository's GitHub Security reporting feature. Reproduction steps should use fictional or non-sensitive test data. Do not publish private records, credentials, or real investigative material in issues or test fixtures.
