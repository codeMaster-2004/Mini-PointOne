// Stage 3a: Outside Counsel Guidelines -> structured, checkable rules.
// This is the offline extractor. src/ai/claude.js produces the same shape with
// a model; both outputs go through normalizeRules so the checker sees one schema.

export const RULE_TYPES = [
  "increment",
  "block_billing",
  "task_codes_required",
  "vague_narrative",
  "internal_conference",
  "clerical",
  "research_cap",
  "max_daily_hours",
  "travel_rate",
];

const DEFAULT_VAGUE_TERMS = ["review file", "attention to", "work on", "telephone call", "emails", "conference"];

function sentences(text) {
  return text
    .split(/\n+|(?<=\.)\s+(?=[A-Z0-9])/)
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+\.)\s*/, "").trim())
    .filter((s) => s.length > 8);
}

const num = (s) => Number.parseFloat(s);

/** Pattern table: each entry turns one guideline sentence into one rule. */
const EXTRACTORS = [
  {
    type: "block_billing",
    test: /block[- ]bill/i,
    params: () => ({}),
  },
  {
    type: "increment",
    test: /(one-tenth|0\.1|tenth of an hour)/i,
    params: () => ({ hours: 0.1 }),
  },
  {
    type: "task_codes_required",
    test: /(UTBMS|task (and|&) activity codes|task codes?)/i,
    params: () => ({}),
  },
  {
    type: "vague_narrative",
    test: /(non-descriptive|vague|subject matter of each task|without a subject|specific work performed)/i,
    params: (s) => {
      const quoted = [...s.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1].toLowerCase());
      return { terms: quoted.length ? quoted : DEFAULT_VAGUE_TERMS };
    },
  },
  {
    type: "internal_conference",
    test: /(intra-?firm|internal) (conference|meeting|communication)s?/i,
    params: () => ({}),
  },
  {
    type: "clerical",
    test: /(clerical|administrative|secretarial)/i,
    params: () => ({}),
  },
  {
    type: "research_cap",
    test: /research[^.]*?(\d+(?:\.\d+)?) hours?/i,
    params: (s, m) => ({ hours: num(m[1]), scope: /single matter|per matter|on a matter/i.test(s) ? "matter-day" : "day" }),
  },
  {
    type: "max_daily_hours",
    test: /(?:more than|exceed(?:ing)?)\s+(\d+(?:\.\d+)?) hours? (?:in|per) (?:a |any |one )?(?:single )?day/i,
    params: (_s, m) => ({ hours: num(m[1]) }),
  },
  {
    type: "travel_rate",
    test: /travel[^.]*?(\d{1,3})\s?%/i,
    params: (_s, m) => ({ percent: num(m[1]) }),
  },
];

/** Offline extraction: one rule per matching sentence, quoting its source. */
export function extractRulesHeuristic(ocgText) {
  const rules = [];
  for (const sentence of sentences(ocgText ?? "")) {
    for (const ex of EXTRACTORS) {
      // research_cap wins over max_daily_hours for research sentences.
      if (ex.type === "max_daily_hours" && /research/i.test(sentence)) continue;
      const m = sentence.match(ex.test);
      if (!m) continue;
      rules.push({ type: ex.type, params: ex.params(sentence, m), source: sentence });
    }
  }
  return normalizeRules(rules);
}

/** De-duplicate by type, keep the first source quote, assign stable ids. */
export function normalizeRules(rules) {
  const byType = new Map();
  for (const r of rules) {
    if (!RULE_TYPES.includes(r.type)) continue;
    if (!byType.has(r.type)) byType.set(r.type, { type: r.type, params: { ...(r.params ?? {}) }, source: r.source ?? "" });
    else if (r.type === "vague_narrative") {
      const existing = byType.get(r.type);
      existing.params.terms = [...new Set([...(existing.params.terms ?? []), ...(r.params?.terms ?? [])])];
    }
  }
  return [...byType.values()]
    .sort((a, b) => RULE_TYPES.indexOf(a.type) - RULE_TYPES.indexOf(b.type))
    .map((r, i) => ({ id: `R${i + 1}`, ...r }));
}

export function describeRule(rule) {
  const p = rule.params ?? {};
  switch (rule.type) {
    case "increment": return `Bill in ${p.hours ?? 0.1}-hour increments`;
    case "block_billing": return "No block billing: one task per entry";
    case "task_codes_required": return "UTBMS task and activity codes required";
    case "vague_narrative": return `Narratives must name the subject (rejects: ${(p.terms ?? []).join(", ")})`;
    case "internal_conference": return "Intra-firm conferences not billable";
    case "clerical": return "Clerical / administrative work not billable";
    case "research_cap": return `Research over ${p.hours}h/${p.scope === "matter-day" ? "matter/day" : "day"} needs approval`;
    case "max_daily_hours": return `Max ${p.hours}h per timekeeper per day`;
    case "travel_rate": return `Travel billed at ${p.percent}%`;
    default: return rule.type;
  }
}
