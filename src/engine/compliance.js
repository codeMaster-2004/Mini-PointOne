// Stage 3b: check draft entries against a client's rules and propose fixes.
// Every violation cites the rule (and the guideline sentence it came from)
// and, where possible, carries a concrete fix the attorney can accept.
//
// Model-written narratives go through this same checker, so nothing reaches
// a pre-bill unchecked.

import { makeEntry } from "./draft.js";
import { toMinutes } from "./capture.js";

const SUBJECT_MARKER = /(\bre:|\b(regarding|concerning|about|on the|for)\b)/i;
const COMMUNICATION = /\b(call|conference|correspond\w*|emails?|meeting|confer)\b/i;

/** A narrative clause is vague if it is a banned phrase or a communication with no subject. */
export function isVagueClause(text, terms = []) {
  const t = text.trim().toLowerCase().replace(/[.;]+$/, "");
  if (terms.some((term) => t === term || t.startsWith(`${term} `) && t.split(" ").length <= term.split(" ").length + 1)) return true;
  if (COMMUNICATION.test(t) && !SUBJECT_MARKER.test(t)) return true;
  return false;
}

/** Find a subject for a vague line from the same day's context. */
export function stitchSubject(line, allLines) {
  const others = allLines.filter((l) => l.activityId !== line.activityId && l.topic);
  const shared = others.filter((l) => l.participants.some((p) => line.participants.includes(p)));
  if (shared.length) {
    const pick = shared[shared.length - 1];
    return { topic: pick.topic, why: `Same participant at ${pick.start} (${pick.title})` };
  }
  const t = toMinutes(line.start);
  const near = others
    .map((l) => ({ l, gap: Math.abs(toMinutes(l.start) - t) }))
    .filter((x) => x.gap <= 60)
    .sort((a, b) => a.gap - b.gap)[0];
  return near ? { topic: near.l.topic, why: `Adjacent work at ${near.l.start} (${near.l.title})` } : null;
}

function cloneTask(t, patch = {}) {
  return { ...t, lines: t.lines.map((l) => ({ ...l })), flags: { ...t.flags }, ...patch };
}

/**
 * Check every entry for one timekeeper-day.
 * @param entries draft entries
 * @param rulesFor (clientId) => rules[]
 * @param matters list, to map matter -> client
 * @returns [{ entryId, violations: [{ ruleId, type, severity, message, source, fix? }] }]
 */
export function checkEntries(entries, rulesFor, matters) {
  const clientOf = (matterId) => matters.find((m) => m.id === matterId)?.clientId;
  const dayHours = entries.filter((e) => !e.noCharge).reduce((s, e) => s + e.hours, 0);

  return entries.map((entry) => {
    const rules = rulesFor(clientOf(entry.matterId));
    const violations = [];
    const add = (rule, severity, message, fix) => violations.push({ ruleId: rule.id, type: rule.type, severity, message, source: rule.source, fix });
    const billable = entry.tasks.filter((t) => !t.noCharge);

    for (const rule of rules) {
      switch (rule.type) {
        case "block_billing": {
          if (billable.length > 1) {
            add(rule, "error", `${billable.length} distinct tasks are billed as one ${entry.hours}h entry.`, {
              kind: "split",
              label: `Split into ${entry.tasks.length} entries by task code`,
              entries: entry.tasks.map((t) => makeEntry({
                id: `${entry.id}/${t.key}`,
                matterId: entry.matterId,
                date: entry.date,
                tasks: [cloneTask(t)],
                history: [...entry.history, `Split from ${entry.id} (${rule.id} block billing)`],
              })),
            });
          }
          break;
        }
        case "task_codes_required": {
          const missing = billable.filter((t) => !t.taskCode || !t.activityCode);
          if (missing.length) add(rule, "warning", `Missing UTBMS task code on ${missing.length} task(s).`);
          break;
        }
        case "vague_narrative": {
          for (const t of billable) {
            for (const line of t.lines) {
              if (!isVagueClause(line.text, rule.params.terms)) continue;
              const stitched = stitchSubject(line, entry.tasks.flatMap((x) => x.lines));
              add(rule, "error", `"${line.text}" does not say what the work was about.`, stitched && {
                kind: "rewrite",
                label: `Add subject: "re: ${stitched.topic}"`,
                detail: stitched.why,
                entries: [rewriteLine(entry, line.activityId, `${line.text} re: ${stitched.topic}`, `${rule.id}: subject added from context (${stitched.why})`)],
              });
            }
          }
          break;
        }
        case "internal_conference":
        case "clerical": {
          const flag = rule.type === "internal_conference" ? "internal" : "clerical";
          for (const t of billable.filter((x) => x.flags[flag])) {
            const label = flag === "internal" ? "Intra-firm conference" : "Clerical task";
            add(rule, "error", `${label} billed: "${t.lines.map((l) => l.text).join("; ")}" (${t.hours}h).`, {
              kind: "no_charge",
              label: `Mark ${t.hours}h as no charge`,
              entries: [markNoCharge(entry, t.key, `${rule.id}: ${label.toLowerCase()} marked no charge`)],
            });
          }
          break;
        }
        case "research_cap": {
          const research = billable.filter((t) => t.flags.research);
          const hours = research.reduce((s, t) => s + t.hours, 0);
          if (hours > rule.params.hours) {
            add(rule, "warning", `${hours.toFixed(1)}h of research exceeds the ${rule.params.hours}h cap without approval.`, {
              kind: "trim",
              label: `Trim research to ${rule.params.hours}h (write down ${(hours - rule.params.hours).toFixed(1)}h)`,
              entries: [trimResearch(entry, rule.params.hours, `${rule.id}: research trimmed to ${rule.params.hours}h cap`)],
            });
          }
          break;
        }
        case "max_daily_hours": {
          if (dayHours > rule.params.hours) add(rule, "warning", `Timekeeper bills ${dayHours.toFixed(1)}h today; limit is ${rule.params.hours}h.`);
          break;
        }
        case "increment": {
          const bad = Math.abs(entry.hours * 10 - Math.round(entry.hours * 10)) > 1e-9;
          if (bad) add(rule, "error", `${entry.hours}h is not a multiple of 0.1h.`);
          break;
        }
        default:
          break;
      }
    }
    return { entryId: entry.id, violations };
  });
}

function rebuild(entry, tasks, note) {
  return makeEntry({ id: entry.id, matterId: entry.matterId, date: entry.date, tasks, status: entry.status, history: [...entry.history, note] });
}

export function rewriteLine(entry, activityId, text, note) {
  const tasks = entry.tasks.map((t) => cloneTask(t, { lines: t.lines.map((l) => (l.activityId === activityId ? { ...l, text } : { ...l })) }));
  return rebuild(entry, tasks, note);
}

export function markNoCharge(entry, taskKey, note) {
  const tasks = entry.tasks.map((t) => (t.key === taskKey ? cloneTask(t, { noCharge: true }) : cloneTask(t)));
  // No-charge time stays on the bill so the client sees it, at zero.
  return rebuild(entry, tasks, note);
}

export function trimResearch(entry, capHours, note) {
  let remaining = capHours;
  const tasks = entry.tasks.map((t) => {
    if (!t.flags.research || t.noCharge) return cloneTask(t);
    const hours = Math.min(t.hours, remaining);
    remaining -= hours;
    return cloneTask(t, { hours: Math.round(hours * 10) / 10, writtenDown: Math.round((t.hours - hours) * 10) / 10 });
  });
  return rebuild(entry, tasks, note);
}

