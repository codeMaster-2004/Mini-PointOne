# Mini PointOne

A working sketch of the loop PointOne sells: **captured work → compliant time entries → firm intelligence**, built for one associate's day at a fictional firm.

PointOne's site describes four products: Time (entries that write themselves), Rules (Outside Counsel Guidelines enforced on every entry), Review (pre-bill markup with suggested fixes) and Intelligence (leakage, matter margin, AFAs). This project builds a thin, end-to-end slice through all four, so the parts have to agree on one data model.

```
npm install
npm start          # http://localhost:4310
npm test           # 12 engine tests, no network
```

AI mode (the **AI drafting** toggle) uses Claude (`claude-opus-5-5`) for rule extraction and narratives. It needs credentials: `ant auth login`, or set `ANTHROPIC_API_KEY`. Without them, every step falls back to the offline engine and the UI says so.

## What it does

| Stage | Problem it addresses | Where |
|---|---|---|
| **Capture hygiene** | Personal banking, health and email never leave the machine. Ethical-walled matters are dropped before drafting, analytics or the model, leaving only a count. | `src/engine/capture.js` |
| **Explainable attribution** | Each activity is scored against every matter (party names, keywords, client domains, a phone number matched to a contact) and keeps its reasons, which the UI shows as *Why this matter?* Low-confidence work goes to a **Needs a matter** queue instead of being guessed. | `capture.js` |
| **Drafting** | One entry per matter per day, as lawyers write them. Each entry is built from UTBMS-coded tasks, rounded up to 0.1h, and keeps its source activities (*Generated from*). | `src/engine/draft.js` |
| **OCG → rules** | Guideline prose becomes typed rules (`block_billing`, `research_cap {1.5h, matter-day}`, `vague_narrative {terms}`…). Each rule keeps the sentence it came from, so every flag cites the client's own words. Paste or edit guidelines on the **Rules** tab. | `src/engine/rules.js`, `src/ai/claude.js` |
| **Pre-bill check + fixes** | Block billing → split by task code. Intra-firm conference or clerical work → mark no charge. Research over the cap → trim and record the write-down. A call with no subject → add the subject from the same participant's meeting that day (*context stitching*). Each fix is one click and is recorded in the entry's history. | `src/engine/compliance.js` |
| **Intelligence** | Revenue leakage (captured time vs. what was entered from memory), write-down exposure, hourly budget burn, and a fixed-fee projection that shows the week cost passes the fee. | `src/engine/intelligence.js` |

### The seeded day, in numbers

- 18 activities captured: 13 attributed automatically, 1 sent to review, 3 personal (filtered), 1 walled.
- **7.0h captured vs. 5.2h entered from memory, so 26% leakage** ($945 at $525/h). PointOne's O'Hagan Meyer case study is titled after "the 25% of time they were missing".
- The Globex draft breaks 4 Globex rules. Accepting all fixes gives 6 clean entries, 0.5h no charge and 0.2h written down **before** the client sees the bill, not rejected after it.
- Acme's fixed fee is projected to run at **−31% margin**, with cost passing the fee in week 8 of 10.

## Design choices

- **The model drafts, rules verify.** Narratives written by Claude go through the same deterministic checker as offline ones. A test feeds in a deliberately vague "model" narrative and confirms it gets flagged. For a law firm, an LLM can't be the last check before a client bill.
- **Same output shape either way.** Model-extracted rules and parser-extracted rules both pass through `normalizeRules`. The model uses structured outputs (a Zod schema whose rule `type` is a closed enum), so it can't invent a rule type the checker can't enforce.
- **Privacy before intelligence.** Filtering and ethical walls run first, and the model only ever sees post-wall, post-filter activity. A test asserts that the walled document title appears nowhere in the pipeline output.
- **Uncertainty is surfaced, not hidden.** Attribution confidence is a combined score from its signals, and anything under 0.6 waits for a human.
- **Requests to Claude** use `fallbacks: "default"` (server-side refusal fallback, beta `server-side-fallback-2026-07-01`) and check `stop_reason` before reading output.

## Layout

```
server.js                 HTTP server + JSON API (/api/run, /api/check, /api/rules)
src/data/seed.js          fictional firm, matters, guidelines, captured day
src/engine/*.js           capture → draft → rules → compliance → intelligence
src/ai/claude.js          Claude rule extraction + narrative drafting
public/                   no-build UI (Time · Capture · Rules · Intelligence)
test/engine.test.js       node:test suite
```

## What I'd build next

1. **Learn from reviewer edits.** Feed dismissed flags and rewritten narratives back into each firm's rule weights and narrative style.
2. **Natural-language questions over the record** ("which matters are trending over budget?"), with ethical walls enforced in the query layer.
3. **Real connectors** (Clio, Aderant, Elite 3E) to post released entries and pull matter budgets, instead of seed data.
4. **Playbook drift:** compare a matter's captured steps with the firm's written playbook.

All names, firms, people and numbers here are invented. This is an independent project, not affiliated with PointOne.
