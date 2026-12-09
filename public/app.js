// Mini PointOne front end. No framework: state lives here, each render
// function rebuilds its panel from state.

const state = {
  run: null, // last /api/run result
  entries: [],
  checks: [],
  exposure: null,
  matterEconomics: [],
  dismissed: new Set(), // "entryId|ruleId|message"
  assignments: {},
  ocgOverrides: {},
  useAI: false,
  busy: false,
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const hrs = (n) => `${Number(n).toFixed(1)}h`;
const matterOf = (id) => state.run.meta.matters.find((m) => m.id === id);
const clientOf = (matterId) => state.run.meta.clients.find((c) => c.id === matterOf(matterId)?.clientId);
const rulesFor = (matterId) => state.run.rulesByClient[clientOf(matterId)?.id] ?? [];
const vKey = (entryId, v) => `${entryId}|${v.ruleId}|${v.message}`;

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

// ---------- data flow ----------

async function run() {
  setBusy(true, state.useAI ? "Claude is extracting rules and drafting narratives…" : "Capturing and drafting…");
  try {
    const result = await api("/api/run", { useAI: state.useAI, assignments: state.assignments, ocgOverrides: state.ocgOverrides });
    state.run = result;
    state.dismissed.clear();
    adopt(result);
    renderAll();
  } catch (err) {
    showNote(`Run failed: ${err.message}`);
  } finally {
    setBusy(false);
  }
}

function adopt({ entries, checks, exposure, matterEconomics }) {
  Object.assign(state, { entries, checks, exposure, matterEconomics });
}

async function recheck() {
  const result = await api("/api/check", { entries: state.entries, rulesByClient: state.run.rulesByClient });
  adopt(result);
  renderAll();
}

async function applyFix(entryId, violation) {
  const i = state.entries.findIndex((e) => e.id === entryId);
  if (i < 0 || !violation.fix) return;
  state.entries.splice(i, 1, ...violation.fix.entries);
  await recheck();
}

/** Accept every proposed fix until none are left (splits first, since they create new entries). */
async function applyAll() {
  setBusy(true, "Applying fixes…");
  try {
    for (let guard = 0; guard < 40; guard += 1) {
      const next = openViolations().filter(({ v }) => v.fix).sort((a, b) => (a.v.fix.kind === "split" ? -1 : 0) - (b.v.fix.kind === "split" ? -1 : 0))[0];
      if (!next) break;
      const i = state.entries.findIndex((e) => e.id === next.entryId);
      state.entries.splice(i, 1, ...next.v.fix.entries);
      adopt(await api("/api/check", { entries: state.entries, rulesByClient: state.run.rulesByClient }));
    }
  } finally {
    setBusy(false);
    renderAll();
  }
}

function openViolations() {
  return state.checks.flatMap((c) => c.violations.filter((v) => !state.dismissed.has(vKey(c.entryId, v))).map((v) => ({ entryId: c.entryId, v })));
}

// ---------- rendering ----------

function renderAll() {
  if (!state.run) return;
  const { meta, engine } = state.run;
  $("#who").textContent = `${meta.timekeeper.name}, ${meta.timekeeper.title} · ${new Date(`${meta.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`;
  const notes = [...engine.notes];
  if (engine.narratives !== "offline") notes.unshift(`Rules extracted and narratives drafted by ${engine.narratives}. Every narrative was re-checked against the client's rules.`);
  showNote(notes.join(" "));
  renderKpis();
  renderTime();
  renderCapture();
  renderRules();
  renderIntel();
}

function renderKpis() {
  const { leakage } = state.run;
  const open = openViolations();
  const atRisk = new Set(open.filter(({ v }) => v.severity === "error").map((x) => x.entryId));
  const riskHours = state.entries.filter((e) => atRisk.has(e.id)).reduce((s, e) => s + e.hours, 0);
  const fixed = state.matterEconomics.find((m) => m.fixed)?.fixed;
  const fixedMatter = state.matterEconomics.find((m) => m.fixed);
  const billable = state.entries.reduce((s, e) => s + e.hours, 0);
  $("#kpis").innerHTML = `
    <div class="kpi"><div class="label">Captured today</div><div class="value">${hrs(leakage.captured)}</div>
      <div class="detail">vs. ${hrs(leakage.entered)} entered from memory · ${hrs(billable)} billable after review</div></div>
    <div class="kpi"><div class="label">Leakage recovered</div><div class="value">${money(leakage.value)}</div>
      <div class="detail">${hrs(leakage.missed)} worked but never entered (${leakage.missedPct}% of the day)</div></div>
    <div class="kpi"><div class="label">At risk on the bill</div><div class="value">${money(riskHours * state.run.meta.timekeeper.rate)}</div>
      <div class="detail">${atRisk.size ? `${atRisk.size} entr${atRisk.size === 1 ? "y breaks" : "ies break"} client rules` : `<span class="dot good"></span> All entries pass client rules`}${state.exposure.resolvedHours ? ` · ${hrs(state.exposure.resolvedHours)} written off before the client saw it` : ""}</div></div>
    <div class="kpi"><div class="label">Fixed-fee outlook · ${esc(fixedMatter?.matterId ?? "")}</div><div class="value">${fixed ? `${fixed.projectedMarginPct}%` : "–"}</div>
      <div class="detail">${fixed ? (fixed.overFeeWeek ? `Projected margin; cost passes the fee in week ${fixed.overFeeWeek} of ${fixed.expectedWeeks}` : "Projected margin at close") : ""}</div></div>`;
}

function statusPill(violations) {
  const errors = violations.filter((v) => v.severity === "error").length;
  const warnings = violations.length - errors;
  if (!violations.length) return `<span class="status good"><span class="dot good"></span>Ready to release</span>`;
  const cls = errors ? "critical" : "warning";
  const parts = [errors && `${errors} rule break${errors > 1 ? "s" : ""}`, warnings && `${warnings} warning${warnings > 1 ? "s" : ""}`].filter(Boolean);
  return `<span class="status ${cls}"><span class="dot ${cls}"></span>${parts.join(", ")}</span>`;
}

function renderTime() {
  const panel = $("#tab-time");
  const open = openViolations();
  const fixable = open.filter(({ v }) => v.fix).length;
  const review = state.run.capture.needsReview;

  const reviewHtml = review.length ? `
    <div class="card">
      <div class="card-head"><div><h3>Needs a matter</h3><p class="muted" style="margin:2px 0 0">Captured work with no reliable matter signal. Nothing is billed until you assign it.</p></div></div>
      <table><thead><tr><th>Time</th><th>Activity</th><th>Suggestion</th><th></th></tr></thead><tbody>
      ${review.map((a) => `<tr>
        <td class="mono">${esc(a.start)} · ${a.minutes}m</td>
        <td><strong>${esc(a.title)}</strong><div class="muted">${esc(a.summary)}</div></td>
        <td>${a.suggestion ? `${esc(a.suggestion.matterId)} <span class="muted">(${Math.round(a.suggestion.confidence * 100)}%) ${esc(a.suggestion.reason)}</span>` : `<span class="muted">No suggestion</span>`}</td>
        <td><select data-assign="${esc(a.id)}"><option value="">Assign to…</option>${state.run.meta.matters.map((m) => `<option value="${esc(m.id)}">${esc(m.id)} · ${esc(m.name)}</option>`).join("")}<option value="__skip">Not billable</option></select></td>
      </tr>`).join("")}
      </tbody></table>
    </div>` : "";

  panel.innerHTML = `
    <div class="toolbar">
      <div><h2>Draft time entries</h2><p class="muted" style="margin:2px 0 0">Written from what was captured, then checked against each client's billing guidelines.</p></div>
      <button class="btn primary" id="apply-all" ${fixable ? "" : "disabled"}>Accept all ${fixable || ""} suggested fix${fixable === 1 ? "" : "es"}</button>
    </div>
    ${reviewHtml}
    ${state.entries.map(renderEntry).join("") || `<div class="empty">No entries.</div>`}`;

  $("#apply-all")?.addEventListener("click", applyAll);
  panel.querySelectorAll("select[data-assign]").forEach((sel) => sel.addEventListener("change", () => {
    if (!sel.value) return;
    if (sel.value !== "__skip") state.assignments[sel.dataset.assign] = sel.value;
    else state.run.capture.needsReview = state.run.capture.needsReview.filter((a) => a.id !== sel.dataset.assign);
    if (sel.value === "__skip") renderAll(); else run();
  }));
  panel.querySelectorAll("[data-fix]").forEach((btn) => btn.addEventListener("click", () => {
    const { entryId, v } = open[Number(btn.dataset.fix)];
    applyFix(entryId, v);
  }));
  panel.querySelectorAll("[data-dismiss]").forEach((btn) => btn.addEventListener("click", () => {
    const { entryId, v } = open[Number(btn.dataset.dismiss)];
    state.dismissed.add(vKey(entryId, v));
    renderAll();
  }));
}

function renderEntry(entry) {
  const matter = matterOf(entry.matterId);
  const client = clientOf(entry.matterId);
  const all = state.checks.find((c) => c.entryId === entry.id)?.violations ?? [];
  const open = openViolations();
  const visible = all.filter((v) => !state.dismissed.has(vKey(entry.id, v)));
  const dismissed = all.filter((v) => state.dismissed.has(vKey(entry.id, v)));
  const lines = entry.tasks.flatMap((t) => t.lines.map((l) => ({ ...l, task: t })));

  return `<article class="card">
    <div class="card-head">
      <div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <h3>${esc(matter.name)}</h3>${statusPill(visible)}
        </div>
        <div class="muted">${esc(matter.id)} · ${esc(client.name)} · ${matter.billingType === "fixed" ? "Fixed fee" : "Hourly"}</div>
      </div>
      <div class="hours">${hrs(entry.hours)}<small>${entry.noChargeHours ? `+ ${hrs(entry.noChargeHours)} no charge` : ""}${entry.writtenDownHours ? ` ${hrs(entry.writtenDownHours)} written down` : ""}</small></div>
    </div>
    <p class="narrative">${esc(entry.narrative)}</p>
    <table>
      <thead><tr><th>Task</th><th>Activity</th><th>Work</th><th class="num">Time</th></tr></thead>
      <tbody>${entry.tasks.map((t) => `<tr class="${t.noCharge ? "nc" : ""}">
        <td><span class="tag mono">${esc(t.taskCode ?? "–")}</span></td>
        <td><span class="tag mono">${esc(t.activityCode)}</span></td>
        <td>${t.lines.map((l) => esc(l.text)).join("; ")}</td>
        <td class="num keep">${hrs(t.hours)}${t.noCharge ? " <span class='tag'>N/C</span>" : ""}${t.writtenDown ? ` <span class='tag'>−${hrs(t.writtenDown)}</span>` : ""}</td>
      </tr>`).join("")}</tbody>
    </table>
    ${visible.length ? `<ul class="violations">${visible.map((v) => {
      const idx = open.findIndex((o) => vKey(o.entryId, o.v) === vKey(entry.id, v));
      return `<li class="violation ${v.severity}">
        <span class="dot ${v.severity === "error" ? "critical" : "warning"}" style="margin-top:6px"></span>
        <div><span class="rule">${esc(client.name.split(" ")[0])} ${esc(v.ruleId)} · ${esc(rulesFor(entry.matterId).find((r) => r.id === v.ruleId)?.label ?? v.type)}</span>
          <div>${esc(v.message)}${v.fix?.detail ? ` <span class="muted">(${esc(v.fix.detail)})</span>` : ""}</div>
          <q>${esc(v.source)}</q></div>
        <div class="actions">${v.fix ? `<button class="btn small primary" data-fix="${idx}">${esc(v.fix.label)}</button>` : ""}<button class="btn small" data-dismiss="${idx}">Dismiss</button></div>
      </li>`;
    }).join("")}</ul>` : ""}
    ${dismissed.length ? `<p class="muted" style="margin:8px 0 0">${dismissed.length} warning${dismissed.length > 1 ? "s" : ""} dismissed by reviewer.</p>` : ""}
    <details><summary>Generated from ${lines.length} captured activit${lines.length === 1 ? "y" : "ies"}</summary>
      <ul class="sources">${lines.map((l) => `<li>
        <div><span class="mono">${esc(l.start)} · ${l.minutes}m · ${esc(l.app)}</span> <strong>${esc(l.title)}</strong></div>
        <div class="why">Why ${esc(entry.matterId)}? ${Math.round((l.confidence ?? 0) * 100)}% · ${(l.reasons ?? []).map(esc).join(" · ")}</div>
      </li>`).join("")}</ul>
    </details>
    ${entry.history.filter(Boolean).length ? `<ul class="history">${entry.history.filter(Boolean).map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
  </article>`;
}

function renderCapture() {
  const { capture } = state.run;
  const max = Math.max(...capture.timeline.map((t) => t.minutes));
  const label = (t) => {
    if (t.status === "filtered") return `<span class="muted">Personal · ${esc(t.reason)} · never left the device</span>`;
    if (t.status === "walled") return `<span class="muted">Ethical wall · hidden from drafts, analytics and AI</span>`;
    return `<strong>${esc(t.title)}</strong> <span class="muted">· ${esc(t.app)}</span>`;
  };
  const chip = (t) => ({
    attributed: `<span class="tag">${esc(t.matterId)} · ${Math.round(t.confidence * 100)}%</span>`,
    review: `<span class="status warning"><span class="dot warning"></span>Needs matter</span>`,
    filtered: `<span class="tag">Filtered</span>`,
    walled: `<span class="tag">Walled</span>`,
  })[t.status];

  $("#tab-capture").innerHTML = `
    <div class="toolbar"><div><h2>Captured day</h2>
      <p class="muted" style="margin:2px 0 0">${capture.total} activities · ${capture.attributed} attributed automatically · ${capture.needsReview.length} need a matter · ${capture.filtered.length} personal (filtered on device) · ${capture.walledCount} behind an ethical wall</p></div></div>
    <div class="timeline">${capture.timeline.map((t) => `
      <div class="tl-row ${t.status}">
        <span class="mono">${esc(t.start)}</span>
        <div><div>${label(t)}</div><div class="tl-bar" style="width:${Math.max(4, (t.minutes / max) * 100)}%" title="${t.minutes} min"></div></div>
        <div style="text-align:right">${chip(t)}<div class="muted mono">${t.minutes} min</div></div>
      </div>`).join("")}
    </div>`;
}

function renderRules() {
  const { meta, rulesByClient, engine } = state.run;
  const withOcg = meta.clients.filter((c) => c.ocg);
  const selected = $("#ocg-client")?.value ?? withOcg[0]?.id;
  const text = state.ocgOverrides[selected] ?? withOcg.find((c) => c.id === selected)?.ocg ?? "";
  $("#tab-rules").innerHTML = `
    <div class="toolbar"><div><h2>Client billing rules</h2>
      <p class="muted" style="margin:2px 0 0">Extracted from each client's Outside Counsel Guidelines (${engine.rules === "offline" ? "offline parser" : esc(engine.rules)}). Each rule keeps the sentence it came from.</p></div></div>
    <div class="grid-2">
      ${withOcg.map((c) => `<div class="card"><h3>${esc(c.name)}</h3>
        <ul class="rule-list">${(rulesByClient[c.id] ?? []).map((r) => `<li><span class="mono">${esc(r.id)}</span> <strong>${esc(r.label)}</strong><q>${esc(r.source)}</q></li>`).join("") || `<li class="muted">No checkable rules found.</li>`}</ul>
      </div>`).join("")}
    </div>
    <div class="card">
      <div class="toolbar"><h3>Edit or paste guidelines</h3>
        <div style="display:flex;gap:8px;align-items:center">
          <select id="ocg-client">${withOcg.map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
          <button class="btn" id="ocg-preview">Preview rules</button>
          <button class="btn primary" id="ocg-apply">Apply and re-draft</button>
        </div></div>
      <p class="muted">Try adding: "Travel time is billed at 50% of standard rates." or deleting the block-billing paragraph, then apply. Applying re-drafts the day, so accepted fixes reset.</p>
      <textarea id="ocg-text" spellcheck="false">${esc(text)}</textarea>
      <div id="ocg-out"></div>
    </div>`;

  $("#ocg-client").addEventListener("change", renderRules);
  $("#ocg-preview").addEventListener("click", async () => {
    $("#ocg-out").innerHTML = `<p><span class="spinner"></span> Extracting…</p>`;
    const out = await api("/api/rules", { text: $("#ocg-text").value, useAI: state.useAI });
    $("#ocg-out").innerHTML = `<p class="muted">${out.rules.length} rules (${esc(out.engine)})${out.note ? ` · ${esc(out.note)}` : ""}</p>
      <ul class="rule-list">${out.rules.map((r) => `<li><span class="mono">${esc(r.id)}</span> <strong>${esc(r.label)}</strong><q>${esc(r.source)}</q></li>`).join("")}</ul>`;
  });
  $("#ocg-apply").addEventListener("click", () => {
    state.ocgOverrides[$("#ocg-client").value] = $("#ocg-text").value;
    run();
  });
}

function renderIntel() {
  const { leakage, meta } = state.run;
  const fixedEcon = state.matterEconomics.find((m) => m.fixed);
  const hourly = state.matterEconomics.filter((m) => m.hourly);

  $("#tab-intel").innerHTML = `
    <div class="toolbar"><div><h2>Firm intelligence</h2><p class="muted" style="margin:2px 0 0">The same record of work, read as margin, leakage and budget.</p></div></div>
    <div class="grid-2">
      <div class="card"><h3>Revenue leakage</h3>
        <p class="muted">Captured time vs. what ${esc(meta.timekeeper.name.split(" ")[0])} would have entered from memory at month end, at ${money(meta.timekeeper.rate)}/h.</p>
        <table><thead><tr><th>Matter</th><th class="num">Captured</th><th class="num">From memory</th><th class="num">Missed</th><th class="num">Value</th></tr></thead>
        <tbody>${leakage.rows.map((r) => `<tr><td>${esc(r.matterId)}</td><td class="num">${hrs(r.captured)}</td><td class="num">${hrs(r.entered)}</td><td class="num">${hrs(r.missed)}</td><td class="num">${money(r.value)}</td></tr>`).join("")}
        <tr><td><strong>Day</strong></td><td class="num"><strong>${hrs(leakage.captured)}</strong></td><td class="num">${hrs(leakage.entered)}</td><td class="num"><strong>${hrs(leakage.missed)}</strong></td><td class="num"><strong>${money(leakage.value)}</strong></td></tr></tbody></table>
        <p class="muted" style="margin-bottom:0">Over 220 working days that is about <strong>${money(leakage.value * 220)}</strong> for one timekeeper. Memory entries: ${meta.manualEntries.map((m) => `“${esc(m.narrative)}”`).join(" ")}</p>
      </div>
      <div class="card"><h3>Hourly matter budgets</h3>
        ${hourly.map((m) => {
          const b = m.hourly;
          const prior = (b.billedToDate / b.budget) * 100;
          const today = (b.todayValue / b.budget) * 100;
          return `<p style="margin:10px 0 4px"><strong>${esc(matterOf(m.matterId).name)}</strong></p>
            <div class="bar" role="img" aria-label="${b.usedPct}% of budget used"><span style="width:${prior}%"></span><span style="width:${today}%"></span></div>
            <p class="muted" style="margin:4px 0 0">${money(b.used)} of ${money(b.budget)} (${b.usedPct}%) · billed ${money(b.billedToDate)} + today ${money(b.todayValue)}</p>`;
        }).join("")}
        <h3 style="margin-top:18px">Write-down exposure</h3>
        <p class="muted" style="margin:4px 0 0">${state.exposure.entriesAtRisk ? `${state.exposure.entriesAtRisk} entr${state.exposure.entriesAtRisk === 1 ? "y" : "ies"} (${hrs(state.exposure.hours)}, ${money(state.exposure.value)}) would likely be cut by the client's bill review as drafted.` : "No open rule breaks."} ${state.exposure.resolvedHours ? `${hrs(state.exposure.resolvedHours)} were written off before release instead of rejected after.` : ""}</p>
      </div>
    </div>
    ${fixedEcon ? renderFixedFee(fixedEcon) : ""}`;
  if (fixedEcon) wireChart(fixedEcon.fixed);
}

function renderFixedFee({ matterId, fixed }) {
  return `<div class="card"><div class="card-head"><div><h3>Fixed-fee margin · ${esc(matterOf(matterId).name)}</h3>
      <p class="muted" style="margin:2px 0 0">Cumulative team cost vs. the ${money(fixed.fee)} fee. Solid = actual, dashed = projected at the last-3-week run rate (${money(fixed.runRate)}/week).</p></div>
      <div class="hours">${fixed.projectedMarginPct}%<small>projected margin</small></div></div>
    <div class="chart" id="ff-chart"></div>
    <details><summary>Table view</summary><table><thead><tr><th>Week</th><th class="num">Cumulative cost</th><th>Basis</th></tr></thead>
      <tbody>${fixed.projection.map((p) => `<tr><td>${p.week}</td><td class="num">${money(p.cumulative)}</td><td>${p.projected ? "Projected" : "Actual"}</td></tr>`).join("")}</tbody></table></details>
    <p class="muted" style="margin-bottom:0">${fixed.overFeeWeek ? `At this pace cost passes the fee in <strong>week ${fixed.overFeeWeek}</strong>, ${fixed.expectedWeeks - fixed.overFeeWeek + 1} week(s) before expected close. Worth a scope conversation with the client now, not at closing.` : "On pace to close within the fee."} Today's captured ${hrs(fixed.current.hours)} adds ${money(fixed.current.cost)} of cost to week ${fixed.current.week}.</p>
  </div>`;
}

function wireChart(fixed) {
  const W = 760, H = 260, m = { t: 16, r: 120, b: 28, l: 56 };
  const pts = fixed.projection;
  const yMax = Math.ceil(Math.max(fixed.fee, ...pts.map((p) => p.cumulative)) / 10000) * 10000;
  const x = (wk) => m.l + ((wk - 1) / (pts.length - 1)) * (W - m.l - m.r);
  const y = (v) => H - m.b - (v / yMax) * (H - m.t - m.b);
  const ticks = Array.from({ length: yMax / 10000 + 1 }, (_, i) => i * 10000);
  const actual = pts.filter((p) => !p.projected);
  const projected = [actual[actual.length - 1], ...pts.filter((p) => p.projected)];
  const path = (arr) => arr.map((p, i) => `${i ? "L" : "M"}${x(p.week).toFixed(1)},${y(p.cumulative).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];

  $("#ff-chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative cost by week against the fixed fee">
    ${ticks.map((t) => `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/><text class="axis-label" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">$${t / 1000}k</text>`).join("")}
    ${pts.map((p) => `<text class="axis-label" x="${x(p.week)}" y="${H - 8}" text-anchor="middle">W${p.week}</text>`).join("")}
    <line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${y(fixed.fee)}" y2="${y(fixed.fee)}"/>
    <text class="ref-label" x="${W - m.r + 8}" y="${y(fixed.fee) + 4}">Fee ${money(fixed.fee)}</text>
    <path class="series" d="${path(actual)}"/>
    <path class="series projected" d="${path(projected)}"/>
    <text class="ref-label" x="${W - m.r + 8}" y="${y(last.cumulative) + 4}">Cost ${money(last.cumulative)}</text>
    ${fixed.overFeeWeek ? `<circle class="marker" cx="${x(fixed.overFeeWeek)}" cy="${y(pts[fixed.overFeeWeek - 1].cumulative)}" r="5"/>` : ""}
    <line class="crosshair" id="ff-cross" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/>
    <rect id="ff-hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>
  </svg>`;

  const svg = $("#ff-chart svg");
  const tip = $("#tooltip");
  const cross = $("#ff-cross");
  $("#ff-hit").addEventListener("pointermove", (ev) => {
    const box = svg.getBoundingClientRect();
    const sx = ((ev.clientX - box.left) / box.width) * W;
    const p = pts.reduce((best, q) => (Math.abs(x(q.week) - sx) < Math.abs(x(best.week) - sx) ? q : best), pts[0]);
    cross.setAttribute("x1", x(p.week)); cross.setAttribute("x2", x(p.week)); cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.innerHTML = `<strong>Week ${p.week}</strong> · ${p.projected ? "projected" : "actual"}<br>Cumulative cost ${money(p.cumulative)}<br>${p.cumulative > fixed.fee ? `Over fee by ${money(p.cumulative - fixed.fee)}` : `${money(fixed.fee - p.cumulative)} under fee`}`;
    tip.style.left = `${Math.min(ev.clientX + 14, window.innerWidth - 270)}px`;
    tip.style.top = `${ev.clientY + 14}px`;
  });
  $("#ff-hit").addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
}

// ---------- chrome ----------

function showNote(text) {
  const el = $("#engine-note");
  el.hidden = !text;
  el.textContent = text ?? "";
}

function setBusy(busy, message) {
  state.busy = busy;
  $("#rerun").disabled = busy;
  $("#ai-toggle").disabled = busy;
  $("#rerun").innerHTML = busy ? `<span class="spinner"></span> Working` : "Re-capture day";
  if (busy && message) showNote(message);
}

document.querySelectorAll(".tabs button").forEach((btn) => btn.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
  document.querySelectorAll(".tab").forEach((t) => { t.hidden = t.id !== `tab-${btn.dataset.tab}`; });
}));
$("#rerun").addEventListener("click", run);
$("#ai-toggle").addEventListener("change", (e) => { state.useAI = e.target.checked; run(); });

api("/api/status").then((s) => {
  if (!s.aiAvailable) $("#ai-toggle").closest("label").title += " No Anthropic credentials found, so AI mode will fall back to the offline engine.";
});
run();
