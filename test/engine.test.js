import { test } from "node:test";
import assert from "node:assert/strict";
import * as seed from "../src/data/seed.js";
import { context, runPipeline, evaluate } from "../src/engine/pipeline.js";
import { processCapture } from "../src/engine/capture.js";
import { toTenths } from "../src/engine/draft.js";
import { extractRulesHeuristic } from "../src/engine/rules.js";
import { isVagueClause } from "../src/engine/compliance.js";
import { fixedFeeOutlook } from "../src/engine/intelligence.js";

const ctx = context();

test("rounds up to 6-minute increments", () => {
  assert.equal(toTenths(1), 0.1);
  assert.equal(toTenths(6), 0.1);
  assert.equal(toTenths(7), 0.2);
  assert.equal(toTenths(73), 1.3);
});

test("personal activity is filtered and keeps no content", () => {
  const { filtered } = processCapture(seed.ACTIVITIES, ctx);
  assert.deepEqual(filtered.map((f) => f.reason).sort(), ["Banking", "Health portal", "Personal email"]);
  for (const f of filtered) assert.equal(f.title, undefined);
});

test("ethical wall removes the matter from drafts, review and suggestions", async () => {
  const r = await runPipeline();
  assert.equal(r.capture.walledCount, 1);
  assert.ok(!r.entries.some((e) => e.matterId === "M-4400"));
  assert.ok(!JSON.stringify(r).includes("Initech_Acquisition_LOI"));
  assert.ok(!r.meta.matters.some((m) => m.id === "M-4400"));
});

test("phone call is attributed through the contact directory, with reasons", () => {
  const { attributed } = processCapture(seed.ACTIVITIES, ctx);
  const call = attributed.find((a) => a.id === "a13");
  assert.equal(call.matterId, "M-2210");
  assert.match(call.reasons.join(" "), /Phone number matches Jae Park/);
});

test("unclear work goes to review instead of being guessed", () => {
  const { needsReview } = processCapture(seed.ACTIVITIES, ctx);
  assert.deepEqual(needsReview.map((a) => a.id), ["a17"]);
});

test("extracts Globex guideline rules with their source sentences", () => {
  const rules = extractRulesHeuristic(seed.CLIENTS[0].ocg);
  const types = rules.map((r) => r.type);
  for (const t of ["block_billing", "task_codes_required", "vague_narrative", "internal_conference", "clerical", "research_cap", "max_daily_hours", "increment"]) {
    assert.ok(types.includes(t), `missing ${t}`);
  }
  const cap = rules.find((r) => r.type === "research_cap");
  assert.deepEqual(cap.params, { hours: 1.5, scope: "matter-day" });
  assert.match(cap.source, /prior written approval/);
  assert.equal(rules.find((r) => r.type === "max_daily_hours").params.hours, 10);
});

test("vague clause detection", () => {
  assert.ok(isVagueClause("telephone conference with J. Park"));
  assert.ok(isVagueClause("review file", ["review file"]));
  assert.ok(!isVagueClause("telephone conference with J. Park re: SPA issues list"));
  assert.ok(!isVagueClause("draft and revise motion for summary judgment"));
});

test("draft flags the expected rule breaks", async () => {
  const r = await runPipeline();
  const types = r.checks.flatMap((c) => c.violations.map((v) => `${c.entryId.split("/")[0]}:${v.type}`)).sort();
  assert.deepEqual(types, [
    "M-1042:block_billing",
    "M-1042:clerical",
    "M-1042:internal_conference",
    "M-1042:research_cap",
    "M-2210:vague_narrative",
  ]);
});

test("accepting every fix leaves no open violations and keeps all captured time accounted for", async () => {
  const r = await runPipeline();
  let { entries, checks } = r;
  for (let i = 0; i < 40; i += 1) {
    const next = checks.flatMap((c) => c.violations.filter((v) => v.fix).map((v) => ({ id: c.entryId, v })))[0];
    if (!next) break;
    const idx = entries.findIndex((e) => e.id === next.id);
    entries = [...entries.slice(0, idx), ...next.v.fix.entries, ...entries.slice(idx + 1)];
    ({ checks } = evaluate(entries, r.rulesByClient));
  }
  assert.equal(checks.flatMap((c) => c.violations).length, 0);

  const globex = entries.filter((e) => e.matterId === "M-1042");
  assert.equal(globex.length, 6, "block-billed entry split into one entry per task");
  const nc = globex.reduce((s, e) => s + e.noChargeHours, 0);
  const wd = globex.reduce((s, e) => s + e.writtenDownHours, 0);
  assert.equal(Math.round(nc * 10) / 10, 0.5, "internal conference + clerical marked no charge");
  assert.equal(Math.round(wd * 10) / 10, 0.2, "research trimmed to the 1.5h cap");
  const park = entries.flatMap((e) => e.tasks.flatMap((t) => t.lines)).find((l) => l.activityId === "a13");
  assert.match(park.text, /re: SPA issues list/);
});

test("leakage compares captured time to memory entries", async () => {
  const { leakage } = await runPipeline();
  assert.equal(leakage.captured, 7);
  assert.equal(leakage.entered, 5.2);
  assert.equal(leakage.missed, 1.8);
});

test("fixed-fee outlook finds the week cost passes the fee", () => {
  const acme = seed.MATTERS.find((m) => m.id === "M-2210");
  const out = fixedFeeOutlook(acme, 2.8, 190);
  assert.equal(out.overFeeWeek, 8);
  assert.ok(out.projectedMargin < 0);
});

test("AI output still goes through the rule checker; AI failure falls back offline", async () => {
  const failing = {
    extractRules: async () => { throw new Error("no credentials"); },
    draftNarratives: async () => { throw new Error("unused"); },
    describeError: (e) => e.message,
  };
  const r = await runPipeline({ ai: failing });
  assert.equal(r.engine.rules, "offline");
  assert.ok(r.engine.notes.length >= 1);

  const vagueAI = {
    extractRules: async (text) => ({ rules: extractRulesHeuristic(text), model: "fake-model" }),
    draftNarratives: async (entries) => ({
      model: "fake-model",
      narratives: Object.fromEntries(entries.flatMap((e) => e.tasks.flatMap((t) => t.lines)).map((l) => [l.activityId, "work on matter"])),
    }),
    describeError: (e) => e.message,
  };
  const r2 = await runPipeline({ ai: vagueAI });
  assert.equal(r2.engine.narratives, "fake-model");
  assert.ok(r2.checks.some((c) => c.violations.some((v) => v.type === "vague_narrative")), "a bad model narrative is caught");
});
