// Stage 1: capture hygiene and matter attribution.
// Runs before anything is drafted or sent to a model, so personal activity
// and walled matters never leave this stage.

const NEIGHBOR_WINDOW_MIN = 45;
const AUTO_ATTRIBUTE_THRESHOLD = 0.6;

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function fromMinutes(total) {
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/** Combine independent signal weights: 1 - Π(1 - w). */
function combine(weights) {
  return 1 - weights.reduce((acc, w) => acc * (1 - w), 1);
}

function clientForParticipant(email, people, clients) {
  const person = people[email];
  if (person?.org?.startsWith("client:")) return person.org.slice("client:".length);
  const domain = email.split("@")[1];
  return clients.find((c) => c.domains.includes(domain))?.id ?? null;
}

/**
 * Score every matter for one activity and explain each signal.
 * Returns [{ matterId, score, reasons[] }] sorted best first.
 */
export function scoreMatters(activity, { matters, clients, people }) {
  const text = `${activity.title} ${activity.summary ?? ""}`.toLowerCase();
  const scored = matters.map((matter) => {
    const signals = [];
    const client = clients.find((c) => c.id === matter.clientId);

    if (activity.matterHint === matter.id) {
      signals.push([0.95, activity.hintReason ?? `Tagged to ${matter.id} by an earlier entry in this thread`]);
    }

    const party = (matter.parties ?? []).find((p) => text.includes(p));
    if (party) signals.push([0.65, `Names party "${party}" in ${matter.name}`]);

    const hits = matter.keywords.filter((k) => text.includes(k));
    if (hits.length) {
      signals.push([Math.min(0.35 * hits.length, 0.8), `Mentions ${hits.map((h) => `"${h}"`).join(", ")}`]);
    }

    if (client && text.includes(client.id)) {
      signals.push([0.45, `Client name "${client.name.split(" ")[0]}" in title`]);
    }

    for (const email of activity.participants ?? []) {
      if (clientForParticipant(email, people, clients) !== matter.clientId) continue;
      const person = people[email];
      const who = person ? `${person.name}${person.role ? ` (${person.role})` : ""}` : email;
      const how = activity.app === "Phone" ? "Phone number matches" : "Participant";
      signals.push([0.65, `${how} ${who} at ${client.name}`]);
    }

    return { matterId: matter.id, score: combine(signals.map((s) => s[0])), reasons: signals.map((s) => s[1]) };
  });
  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Filter, wall and attribute a day of activity.
 * @returns {{ attributed, needsReview, filtered, walledCount }}
 */
export function processCapture(activities, ctx) {
  const { privacyFilters, matters, timekeeper } = ctx;
  const filtered = [];
  const candidates = [];

  for (const a of activities) {
    const hay = `${a.title} ${a.summary ?? ""}`;
    const rule = privacyFilters.find((f) => f.pattern.test(hay));
    if (rule) {
      // Keep only what is needed to show that something was dropped.
      filtered.push({ id: a.id, start: a.start, minutes: a.minutes, reason: rule.reason });
      continue;
    }
    candidates.push({ ...a, scores: scoreMatters(a, ctx) });
  }

  // Ethical walls: drop walled matters entirely. Only a count survives.
  let walledCount = 0;
  const visible = candidates.filter((a) => {
    const top = a.scores[0];
    const matter = matters.find((m) => m.id === top.matterId);
    const walled = top.score >= AUTO_ATTRIBUTE_THRESHOLD && matter?.ethicalWall?.screened.includes(timekeeper.id);
    if (walled) walledCount += 1;
    return !walled;
  });
  // Remove walled matters from every remaining candidate list too.
  const walledIds = new Set(matters.filter((m) => m.ethicalWall?.screened.includes(timekeeper.id)).map((m) => m.id));
  for (const a of visible) a.scores = a.scores.filter((s) => !walledIds.has(s.matterId));

  const attributed = [];
  const needsReview = [];
  for (const a of visible) {
    const top = a.scores[0];
    if (top && top.score >= AUTO_ATTRIBUTE_THRESHOLD) {
      attributed.push({ ...a, matterId: top.matterId, confidence: round2(top.score), reasons: top.reasons });
    } else {
      needsReview.push(a);
    }
  }

  // Weak signal for the leftovers: the nearest attributed activity in time.
  for (const a of needsReview) {
    const start = toMinutes(a.start);
    let best = null;
    for (const b of attributed) {
      const end = toMinutes(b.start) + b.minutes;
      const gap = start >= end ? start - end : toMinutes(b.start) - (start + a.minutes);
      if (gap >= 0 && gap <= NEIGHBOR_WINDOW_MIN && (!best || gap < best.gap)) best = { gap, matterId: b.matterId };
    }
    a.suggestion = best
      ? { matterId: best.matterId, confidence: 0.3, reason: `Worked ${best.gap} min after other ${best.matterId} activity; no direct signal` }
      : null;
  }

  return { attributed, needsReview, filtered, walledCount };
}

const round2 = (n) => Math.round(n * 100) / 100;
