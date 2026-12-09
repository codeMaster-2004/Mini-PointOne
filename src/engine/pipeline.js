// Wires the stages together: capture -> draft -> rules -> check -> intelligence.

import * as seed from "../data/seed.js";
import { processCapture } from "./capture.js";
import { draftEntries } from "./draft.js";
import { extractRulesHeuristic } from "./rules.js";
import { checkEntries, rewriteLine } from "./compliance.js";
import { revenueLeakage, writeDownExposure, fixedFeeOutlook, hourlyBudget } from "./intelligence.js";

export function context(data = seed) {
  return {
    firm: data.FIRM,
    timekeeper: data.TIMEKEEPER,
    people: data.PEOPLE,
    clients: data.CLIENTS,
    matters: data.MATTERS,
    privacyFilters: data.PRIVACY_FILTERS,
    date: data.DAY,
  };
}

/**
 * @param {object} opts
 * @param {object} [opts.ai] optional { extractRules(text), draftNarratives(entries, ctx) }
 * @param {object} [opts.ocgOverrides] clientId -> guideline text
 * @param {object} [opts.assignments] activityId -> matterId, set by a reviewer
 */
export async function runPipeline({ ai = null, ocgOverrides = {}, assignments = {}, data = seed } = {}) {
  const ctx = context(data);
  const engine = { rules: "offline", narratives: "offline", notes: [] };

  const activities = data.ACTIVITIES.map((a) =>
    assignments[a.id] ? { ...a, matterHint: assignments[a.id], hintReason: "Assigned by reviewer" } : a,
  );
  const capture = processCapture(activities, ctx);

  const rulesByClient = {};
  let aiOk = Boolean(ai); // after one failure, stop calling the model for this run
  for (const client of ctx.clients) {
    const text = ocgOverrides[client.id] ?? client.ocg;
    if (!text) { rulesByClient[client.id] = []; continue; }
    if (aiOk) {
      try {
        const { rules, model } = await ai.extractRules(text);
        rulesByClient[client.id] = rules;
        engine.rules = model;
        continue;
      } catch (err) {
        aiOk = false;
        engine.notes.push(`Rule extraction fell back to offline parser: ${ai.describeError(err)}`);
      }
    }
    rulesByClient[client.id] = extractRulesHeuristic(text);
  }

  let entries = draftEntries(capture.attributed, ctx);
  const baseline = entries.map((e) => ({ matterId: e.matterId, hours: e.hours }));

  if (aiOk) {
    try {
      const { narratives, model } = await ai.draftNarratives(entries, { ...ctx, rulesByClient });
      entries = entries.map((entry) => {
        let next = entry;
        for (const line of entry.tasks.flatMap((t) => t.lines)) {
          const text = narratives[line.activityId];
          if (text && text !== line.text) next = rewriteLine(next, line.activityId, text, null);
        }
        return { ...next, history: [`Narratives drafted by ${model}`] };
      });
      engine.narratives = model;
    } catch (err) {
      engine.notes.push(`Narratives fell back to captured summaries: ${ai.describeError(err)}`);
    }
  }

  const leakage = revenueLeakage(baseline, data.MANUAL_ENTRIES, ctx.timekeeper.rate);
  return {
    meta: publicMeta(ctx, data),
    engine,
    capture: {
      total: activities.length,
      timeline: timeline(activities, capture),
      attributed: capture.attributed.length,
      filtered: capture.filtered,
      walledCount: capture.walledCount,
      needsReview: capture.needsReview.map(({ id, start, minutes, title, summary, app, suggestion, scores }) => ({
        id, start, minutes, title, summary, app, suggestion, candidates: scores.slice(0, 2),
      })),
    },
    rulesByClient,
    leakage,
    ...evaluate(entries, rulesByClient, data),
  };
}

/** Re-run checks and matter economics after the reviewer accepts fixes. */
export function evaluate(entries, rulesByClient, data = seed) {
  const ctx = context(data);
  const checks = checkEntries(entries, (clientId) => rulesByClient[clientId] ?? [], ctx.matters);
  const { rate, costRate } = ctx.timekeeper;
  const hoursOn = (matterId) => entries.filter((e) => e.matterId === matterId).reduce((s, e) => s + e.hours + (e.noChargeHours ?? 0) + (e.writtenDownHours ?? 0), 0);
  const matterEconomics = ctx.matters
    .filter((m) => !m.ethicalWall?.screened.includes(ctx.timekeeper.id))
    .map((m) => ({
      matterId: m.id,
      type: m.billing.type,
      fixed: m.billing.type === "fixed" ? fixedFeeOutlook(m, hoursOn(m.id), costRate) : null,
      hourly: m.billing.type === "hourly"
        ? hourlyBudget(m, Math.round(entries.filter((e) => e.matterId === m.id).reduce((s, e) => s + e.hours, 0) * rate))
        : null,
    }));
  return {
    entries,
    checks,
    exposure: writeDownExposure(entries, checks, rate),
    matterEconomics,
  };
}

function publicMeta(ctx, data) {
  return {
    firm: ctx.firm,
    timekeeper: ctx.timekeeper,
    date: ctx.date,
    clients: ctx.clients.map(({ id, name, ocg }) => ({ id, name, ocg })),
    matters: ctx.matters
      .filter((m) => !m.ethicalWall?.screened.includes(ctx.timekeeper.id))
      .map(({ id, clientId, name, billing }) => ({ id, clientId, name, billingType: billing.type })),
    manualEntries: data.MANUAL_ENTRIES,
  };
}

/** Every captured activity with its outcome, for the capture view. Filtered and walled items keep no content. */
function timeline(activities, capture) {
  const attributed = new Map(capture.attributed.map((a) => [a.id, a]));
  const filtered = new Map(capture.filtered.map((a) => [a.id, a]));
  const review = new Set(capture.needsReview.map((a) => a.id));
  return activities.map((a) => {
    if (filtered.has(a.id)) return { id: a.id, start: a.start, minutes: a.minutes, status: "filtered", reason: filtered.get(a.id).reason };
    if (attributed.has(a.id)) {
      const x = attributed.get(a.id);
      return { id: a.id, start: a.start, minutes: a.minutes, status: "attributed", app: a.app, source: a.source, title: a.title, matterId: x.matterId, confidence: x.confidence };
    }
    if (review.has(a.id)) return { id: a.id, start: a.start, minutes: a.minutes, status: "review", app: a.app, source: a.source, title: a.title };
    return { id: a.id, start: a.start, minutes: a.minutes, status: "walled" };
  });
}
