// Stage 4: firm intelligence from the same record of work.
// Revenue leakage (worked but never entered), write-down exposure (entered but
// likely rejected) and matter economics (fixed-fee margin, hourly budget burn).

const round1 = (n) => Math.round(n * 10) / 10;

/** Hours captured from activity vs. hours the timekeeper would have entered from memory. */
export function revenueLeakage(capturedEntries, manualEntries, rate) {
  const matterIds = [...new Set([...capturedEntries.map((e) => e.matterId), ...manualEntries.map((e) => e.matterId)])];
  const rows = matterIds.map((matterId) => {
    const captured = round1(capturedEntries.filter((e) => e.matterId === matterId).reduce((s, e) => s + e.hours, 0));
    const entered = round1(manualEntries.filter((e) => e.matterId === matterId).reduce((s, e) => s + e.hours, 0));
    const missed = round1(Math.max(captured - entered, 0));
    return { matterId, captured, entered, missed, value: Math.round(missed * rate) };
  });
  const captured = round1(rows.reduce((s, r) => s + r.captured, 0));
  const entered = round1(rows.reduce((s, r) => s + r.entered, 0));
  const missed = round1(rows.reduce((s, r) => s + r.missed, 0));
  return {
    rows,
    captured,
    entered,
    missed,
    value: Math.round(missed * rate),
    missedPct: captured ? Math.round((missed / captured) * 100) : 0,
  };
}

/** Hours on entries that still break a client rule, i.e. likely to be cut on the bill. */
export function writeDownExposure(entries, checks, rate) {
  const flagged = checks.filter((c) => c.violations.some((v) => v.severity === "error"));
  const hours = round1(flagged.reduce((s, c) => s + (entries.find((e) => e.id === c.entryId)?.hours ?? 0), 0));
  const resolvedHours = round1(entries.reduce((s, e) => s + (e.noChargeHours ?? 0) + (e.writtenDownHours ?? 0), 0));
  return { entriesAtRisk: flagged.length, hours, value: Math.round(hours * rate), resolvedHours };
}

/**
 * Fixed-fee projection: cost to date, run rate over the last 3 weeks, and the
 * week in which cost passes the fee if nothing changes.
 */
export function fixedFeeOutlook(matter, todayHours, costRate) {
  const { fee, expectedWeeks, history } = matter.billing;
  const weeks = history.map((w) => ({ ...w }));
  // Today's captured time lands in the current (7th) week.
  const current = { week: weeks.length + 1, hours: round1(todayHours), cost: Math.round(todayHours * costRate), partial: true };
  const costToDate = weeks.reduce((s, w) => s + w.cost, 0) + current.cost;
  const recent = weeks.slice(-3);
  const runRate = Math.round(recent.reduce((s, w) => s + w.cost, 0) / recent.length);

  let cumulative = weeks.reduce((s, w) => s + w.cost, 0);
  let overFeeWeek = null;
  const projection = [];
  for (let wk = 1; wk <= Math.max(expectedWeeks, weeks.length + 1); wk += 1) {
    if (wk <= weeks.length) {
      const c = weeks.slice(0, wk).reduce((s, w) => s + w.cost, 0);
      projection.push({ week: wk, cumulative: c, projected: false });
      continue;
    }
    cumulative += runRate;
    projection.push({ week: wk, cumulative, projected: true });
    if (overFeeWeek === null && cumulative > fee) overFeeWeek = wk;
  }
  const projectedCost = projection[projection.length - 1].cumulative;
  return {
    fee,
    expectedWeeks,
    costToDate,
    runRate,
    projectedCost,
    projectedMargin: fee - projectedCost,
    projectedMarginPct: Math.round(((fee - projectedCost) / fee) * 100),
    overFeeWeek,
    projection,
    current,
  };
}

export function hourlyBudget(matter, todayValue) {
  const { budget, billedToDate } = matter.billing;
  if (!budget) return null;
  const used = billedToDate + todayValue;
  return { budget, billedToDate, todayValue, used, usedPct: Math.round((used / budget) * 100) };
}
