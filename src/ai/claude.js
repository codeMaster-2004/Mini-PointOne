// Model-backed versions of two steps:
//   1. OCG text -> structured rules (with the sentence each rule came from)
//   2. Captured evidence -> billing narratives that follow those rules
// Both return the same shapes as the offline engine, and their output is
// re-checked by src/engine/compliance.js. The model drafts; rules verify.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { RULE_TYPES, normalizeRules, describeRule } from "../engine/rules.js";

const MODEL = process.env.MINI_POINTONE_MODEL ?? "claude-opus-5-5";

let client = null;
function getClient() {
  client ??= new Anthropic();
  return client;
}

/** Best-effort check so the UI can say whether AI mode is likely to work. */
export function credentialsLikelyPresent() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  return fs.existsSync(path.join(os.homedir(), ".config", "anthropic"));
}

async function parse({ system, user, schema, effort }) {
  const response = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // a declined request is retried server-side on the recommended model
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (response.stop_reason === "refusal") throw new Error("The model declined this request.");
  if (response.stop_reason === "max_tokens") throw new Error("The model ran out of output tokens.");
  if (!response.parsed_output) throw new Error("The model returned output that did not match the schema.");
  return { data: response.parsed_output, model: response.model, usage: response.usage };
}

/** Turn SDK errors into one short line for the UI. Most specific first. */
export function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "No valid Anthropic credentials (run `ant auth login` or set ANTHROPIC_API_KEY).";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Anthropic API.";
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ""}: ${err.message}`;
  // The client throws a plain Error at request time when no credential source is configured.
  if (!credentialsLikelyPresent()) return "No Anthropic credentials found (run `ant auth login` or set ANTHROPIC_API_KEY).";
  return err?.message ?? String(err);
}

const RuleSchema = z.object({
  rules: z.array(
    z.object({
      type: z.enum(RULE_TYPES),
      hours: z.number().nullable().describe("Hours limit for increment, research_cap or max_daily_hours; else null"),
      percent: z.number().nullable().describe("Percent of standard rate for travel_rate; else null"),
      scope: z.enum(["day", "matter-day"]).nullable().describe("For research_cap: per day or per matter per day; else null"),
      terms: z.array(z.string()).nullable().describe("For vague_narrative: phrases the client rejects, lowercase; else null"),
      source: z.string().describe("The guideline sentence this rule comes from, quoted exactly"),
    }),
  ),
});

const RULES_SYSTEM = `You turn law-firm client billing guidelines (Outside Counsel Guidelines) into checkable rules.
Only use these rule types:
- increment: time must be recorded in fixed increments (hours = increment size)
- block_billing: several tasks may not share one entry
- task_codes_required: UTBMS task/activity codes required
- vague_narrative: entries must say what the work was about (terms = rejected phrases)
- internal_conference: conferences among firm personnel are not billable
- clerical: clerical/administrative work is not billable
- research_cap: research over a number of hours needs approval (hours, scope)
- max_daily_hours: a timekeeper may not bill more than N hours in a day (hours)
- travel_rate: travel billed at a percentage of the standard rate (percent)
Emit a rule only when the text states it. Quote the source sentence exactly. Guidelines that fit none of these types are ignored.`;

export async function extractRulesAI(ocgText) {
  const { data, model } = await parse({
    system: RULES_SYSTEM,
    user: `<guidelines>\n${ocgText}\n</guidelines>`,
    schema: RuleSchema,
    effort: "low",
  });
  const rules = data.rules.map((r) => ({
    type: r.type,
    source: r.source,
    params: Object.fromEntries(
      Object.entries({ hours: r.hours, percent: r.percent, scope: r.scope, terms: r.terms }).filter(([, v]) => v !== null),
    ),
  }));
  return { rules: normalizeRules(rules), model };
}

const NarrativeSchema = z.object({
  lines: z.array(
    z.object({
      activityId: z.string(),
      narrative: z.string().describe("One billing narrative clause, lowercase first word, no trailing period"),
    }),
  ),
});

const NARRATIVE_SYSTEM = `You write time-entry narratives for a law firm associate from captured work activity.
Each activity becomes one clause that a client's billing reviewer will accept:
- Start with an action verb (draft, revise, review, research, confer, correspond, attend).
- Name the specific subject, using "re:" for communications.
- Use only facts present in the activity evidence. Do not invent outcomes, names or documents.
- If the evidence has no subject, use the subject of related activity the same day (same participant first), and keep it factual.
- At most 25 words. No hours, no rates, no client confidential detail beyond what the evidence shows.
- Follow the client's rules listed with each matter.`;

/** Rewrite every captured line in the given entries. Returns { activityId -> narrative }. */
export async function draftNarrativesAI(entries, { matters, clients, rulesByClient }) {
  const payload = entries.map((e) => {
    const matter = matters.find((m) => m.id === e.matterId);
    const client = clients.find((c) => c.id === matter.clientId);
    return {
      matter: `${matter.id} ${matter.name}`,
      client: client.name,
      clientRules: (rulesByClient[client.id] ?? []).map(describeRule),
      activities: e.tasks.flatMap((t) =>
        t.lines.map((l) => ({
          activityId: l.activityId,
          time: l.start,
          minutes: l.minutes,
          app: l.app,
          windowTitle: l.title,
          capturedSummary: l.text,
          participants: l.participants,
        })),
      ),
    };
  });
  const { data, model } = await parse({
    system: NARRATIVE_SYSTEM,
    user: `Write one narrative per activity.\n<matters>\n${JSON.stringify(payload, null, 2)}\n</matters>`,
    schema: NarrativeSchema,
    effort: "medium",
  });
  return { narratives: Object.fromEntries(data.lines.map((l) => [l.activityId, l.narrative])), model };
}
