// Stage 2: turn attributed activity into draft time entries.
// Lawyers usually write one entry per matter per day, so that is the default
// draft. Each entry keeps its tasks and their source activities, so a rule can
// later split it, and a reviewer can see "Generated from".

export const ACTIVITY_CODES = {
  A101: "Plan and prepare for",
  A102: "Research",
  A103: "Draft/revise",
  A104: "Review/analyze",
  A105: "Communicate (in firm)",
  A106: "Communicate (with client)",
  A107: "Communicate (other outside counsel)",
  A108: "Communicate (other external)",
  A110: "Manage data/files",
};

// UTBMS litigation task codes, chosen from what the activity is about.
const TASK_CODE_RULES = [
  { pattern: /deposition/i, code: "L330", label: "Depositions" },
  { pattern: /summary judgment|msj|causation|proximate cause|exclusion/i, code: "L240", label: "Dispositive Motions" },
];
const DEFAULT_LITIGATION_TASK = { code: "L120", label: "Analysis/Strategy" };

const CLERICAL = /\b(schedul\w*|calendar\w*|court reporter|copying|filing|format(ting)?)\b/i;

/** Round minutes up to the next 0.1 hour (6-minute increment). */
export function toTenths(minutes) {
  return Math.ceil(minutes / 6) / 10;
}

function orgsOf(activity, people) {
  return (activity.participants ?? []).map((e) => people[e]?.org ?? "external");
}

export function classify(activity, { people }) {
  let code;
  if (activity.source === "research") code = "A102";
  else if (activity.source === "document") code = activity.mode === "view" ? "A104" : "A103";
  else {
    const orgs = orgsOf(activity, people);
    if (orgs.length && orgs.every((o) => o === "firm")) code = "A105";
    else if (orgs.some((o) => o.startsWith("client:"))) code = "A106";
    else if (orgs.includes("outside-counsel")) code = "A107";
    else code = "A108";
  }
  const text = `${activity.title} ${activity.summary}`;
  return {
    activityCode: code,
    flags: {
      clerical: CLERICAL.test(text),
      internal: code === "A105",
      research: code === "A102",
    },
  };
}

function taskCodeFor(activity, matter) {
  if (matter.billing.type === "fixed") return null; // transactional matter, activity codes only
  const text = `${activity.title} ${activity.summary}`;
  const hit = TASK_CODE_RULES.find((r) => r.pattern.test(text)) ?? DEFAULT_LITIGATION_TASK;
  return hit.code;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function narrativeOf(lines) {
  return cap(lines.map((l) => l.text).join("; ")) + ".";
}

/**
 * Build one draft entry per matter for the day.
 * @returns entries: [{ id, matterId, date, hours, minutes, narrative, tasks[] }]
 */
export function draftEntries(attributed, ctx) {
  const { matters, date } = ctx;
  const byMatter = new Map();
  for (const a of attributed) {
    if (!byMatter.has(a.matterId)) byMatter.set(a.matterId, []);
    byMatter.get(a.matterId).push(a);
  }

  const entries = [];
  for (const [matterId, acts] of byMatter) {
    const matter = matters.find((m) => m.id === matterId);
    const tasks = new Map();
    for (const a of acts) {
      const { activityCode, flags } = classify(a, ctx);
      const taskCode = taskCodeFor(a, matter);
      const key = `${taskCode ?? "-"}/${activityCode}`;
      if (!tasks.has(key)) {
        tasks.set(key, { key, activityCode, taskCode, minutes: 0, lines: [], flags: { clerical: false, internal: false, research: false } });
      }
      const t = tasks.get(key);
      t.minutes += a.minutes;
      t.lines.push({ activityId: a.id, text: a.summary, start: a.start, minutes: a.minutes, title: a.title, app: a.app, source: a.source, topic: a.topic ?? null, participants: a.participants ?? [], confidence: a.confidence, reasons: a.reasons });
      for (const f of Object.keys(t.flags)) t.flags[f] ||= flags[f];
    }
    const taskList = [...tasks.values()].sort((x, y) => x.lines[0].start.localeCompare(y.lines[0].start));
    for (const t of taskList) t.hours = toTenths(t.minutes);
    entries.push(makeEntry({ matterId, date, tasks: taskList, id: `${matterId}/${date}` }));
  }
  return entries.sort((a, b) => a.matterId.localeCompare(b.matterId));
}

export function makeEntry({ id, matterId, date, tasks, status = "draft", history = [] }) {
  const billable = tasks.filter((t) => !t.noCharge);
  const minutes = tasks.reduce((s, t) => s + t.minutes, 0);
  const writtenDown = billable.reduce((s, t) => s + (t.writtenDown ?? 0), 0);
  // One task bills its own rounded time. Several tasks round their combined
  // minutes once, which is what a block-billed entry looks like.
  const gross = billable.length === 1 ? billable[0].hours + (billable[0].writtenDown ?? 0) : toTenths(billable.reduce((s, t) => s + t.minutes, 0));
  return {
    id,
    matterId,
    date,
    minutes,
    hours: round1(Math.max(gross - writtenDown, 0)),
    noChargeHours: round1(tasks.filter((t) => t.noCharge).reduce((s, t) => s + t.hours, 0)),
    writtenDownHours: round1(writtenDown),
    narrative: narrativeOf(tasks.flatMap((t) => t.lines)),
    tasks,
    noCharge: billable.length === 0,
    status,
    history,
  };
}

const round1 = (n) => Math.round(n * 10) / 10;
