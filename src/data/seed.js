// Seed data for one associate's day at a fictional firm.
// Everything here is invented. The shape mirrors what a desktop capture agent
// would see: app, window/document title, participants, and a short summary of
// on-screen text. It is not a real time entry.

export const FIRM = {
  name: "Hart & Calloway LLP",
  domain: "hartcalloway.com",
  timezone: "America/New_York",
};

export const TIMEKEEPER = {
  id: "tk-pn",
  name: "Priya Nair",
  title: "Senior Associate",
  email: "pnair@hartcalloway.com",
  rate: 525, // standard hourly rate, USD
  costRate: 190, // fully loaded cost per hour, USD
};

export const PEOPLE = {
  "dokafor@hartcalloway.com": { name: "Dan Okafor", org: "firm", role: "Partner" },
  "pnair@hartcalloway.com": { name: "Priya Nair", org: "firm", role: "Senior Associate" },
  "claims@globexins.com": { name: "Globex Claims (M. Torres)", org: "client:globex" },
  "mtorres@globexins.com": { name: "Maria Torres", org: "client:globex", role: "Claims Counsel" },
  "cfo@acmelogistics.com": { name: "Leah Brandt", org: "client:acme", role: "CFO" },
  "jpark@acmelogistics.com": { name: "Jae Park", org: "client:acme", role: "General Counsel", phone: "+1 212 555 0148" },
  "rkline@lakeshorelaw.com": { name: "Rachel Kline", org: "outside-counsel", role: "Investors' counsel" },
  "bookings@empirereporting.com": { name: "Empire Court Reporting", org: "vendor" },
};

export const CLIENTS = [
  {
    id: "globex",
    name: "Globex Insurance Co.",
    domains: ["globexins.com"],
    ocg: `GLOBEX INSURANCE CO. — OUTSIDE COUNSEL BILLING GUIDELINES (rev. 2026)

1. Time must be recorded in increments of one-tenth of an hour (0.1).
2. Block billing is not permitted. Each task must be recorded as a separate entry with the time spent on that task.
3. All entries must carry the applicable UTBMS task and activity codes.
4. Time entries must describe the specific work performed. Non-descriptive entries such as "review file", "attention to matter", "work on brief" or "telephone call" will be rejected.
5. Intra-firm conferences between attorneys or staff of the firm are not billable to Globex.
6. Clerical or administrative tasks (scheduling, calendaring, copying, filing, arranging court reporters) are considered firm overhead and will not be paid.
7. Legal research in excess of 1.5 hours per day on a single matter requires prior written approval from Globex Claims Counsel.
8. No timekeeper may bill more than 10 hours in a single day without prior approval.`,
  },
  {
    id: "acme",
    name: "Acme Logistics, Inc.",
    domains: ["acmelogistics.com"],
    ocg: `ACME LOGISTICS — OUTSIDE COUNSEL EXPECTATIONS

Acme engages the firm on a fixed fee for the Series B financing. We still require detailed time records so we can understand the work.
- Record time in 0.1 hour increments.
- Narratives must identify the subject matter of each task. Entries such as "telephone call" or "emails" without a subject are not acceptable.
- Travel time is billed at 50% of standard rates.
- Please do not bill for clerical work such as scheduling or document formatting.`,
  },
  {
    id: "initech",
    name: "Initech Holdings",
    domains: ["initech.com"],
    ocg: "",
  },
];

export const MATTERS = [
  {
    id: "M-1042",
    clientId: "globex",
    name: "Globex adv. Rivera (coverage dispute)",
    parties: ["rivera"],
    keywords: ["coverage", "exclusion", "summary judgment", "msj", "anti-concurrent", "causation", "proximate cause", "water damage"],
    billing: { type: "hourly", budget: 85000, billedToDate: 61200 },
  },
  {
    id: "M-2210",
    clientId: "acme",
    name: "Acme Logistics: Series B financing",
    parties: [],
    keywords: ["series b", "spa", "stock purchase", "cap table", "investors' rights", "investors rights", "term sheet"],
    billing: {
      type: "fixed",
      fee: 40000,
      expectedWeeks: 10,
      // Weekly team hours and cost to date (partner + associate + paralegal), from prior capture.
      history: [
        { week: 1, hours: 14.2, cost: 3120 },
        { week: 2, hours: 21.6, cost: 4710 },
        { week: 3, hours: 26.1, cost: 5640 },
        { week: 4, hours: 22.9, cost: 4980 },
        { week: 5, hours: 27.4, cost: 6030 },
        { week: 6, hours: 25.8, cost: 5590 },
      ],
    },
  },
  {
    id: "M-4400",
    clientId: "initech",
    name: "Initech: confidential acquisition",
    parties: [],
    keywords: ["initech", "loi"],
    billing: { type: "hourly" },
    // Priya is screened from this matter. Anything captured for it is dropped
    // before it reaches drafts, analytics or the AI.
    ethicalWall: { screened: ["tk-pn"], reason: "Conflict screen (former employer of opposing party)" },
  },
];

// Personal-site filter, as described on PointOne's Intelligence page:
// personal email, banking and health portals never leave the machine.
export const PRIVACY_FILTERS = [
  { pattern: /chase\.com|bankofamerica\.com|wellsfargo\.com|banking/i, reason: "Banking" },
  { pattern: /mychart|healthportal|patient portal/i, reason: "Health portal" },
  { pattern: /mail\.google\.com|gmail\.com|personal inbox/i, reason: "Personal email" },
];

export const DAY = "2026-12-08";

// The captured day. `summary` is what the capture agent read on screen.
// `topic` is the subject, when one was visible.
export const ACTIVITIES = [
  { id: "a01", start: "08:30", minutes: 5, source: "browser", app: "Chrome", title: "Chase Online - Account summary", summary: "Personal banking" },
  { id: "a02", start: "08:35", minutes: 6, source: "email", app: "Outlook", direction: "in", participants: ["mtorres@globexins.com"], title: "RE: Rivera - adjuster notes on water damage exclusion", summary: "review adjuster notes from Globex Claims on the water damage exclusion", topic: "adjuster notes on water damage exclusion" },
  { id: "a03", start: "08:42", minutes: 73, source: "document", app: "Word", mode: "edit", title: "Globex_Rivera_MSJ_Brief_v3.docx", summary: "draft and revise motion for summary judgment, Section III (anti-concurrent causation clause, exclusion 4(b))", topic: "motion for summary judgment" },
  { id: "a04", start: "09:58", minutes: 47, source: "research", app: "Lexis+ AI", title: "Lexis+ AI - anti-concurrent causation water damage New York", summary: "research New York authority on enforceability of anti-concurrent causation clauses in water damage claims", topic: "anti-concurrent causation authority" },
  { id: "a05", start: "10:48", minutes: 17, source: "call", app: "Teams", participants: ["dokafor@hartcalloway.com"], title: "Teams call - Dan Okafor - Rivera MSJ strategy", summary: "confer with D. Okafor re: Rivera MSJ strategy and argument order", topic: "MSJ strategy" },
  { id: "a06", start: "11:07", minutes: 9, source: "email", app: "Outlook", direction: "out", participants: ["mtorres@globexins.com"], title: "Rivera - draft MSJ outline for your review", summary: "correspond with M. Torres re: draft MSJ outline and open factual questions", topic: "draft MSJ outline" },
  { id: "a07", start: "11:20", minutes: 11, source: "email", app: "Outlook", direction: "in", participants: ["cfo@acmelogistics.com"], title: "Series B - updated cap table (post-money)", summary: "review updated post-money cap table from L. Brandt", topic: "updated post-money cap table" },
  { id: "a08", start: "11:32", minutes: 58, source: "document", app: "Word", mode: "edit", title: "Acme_SeriesB_SPA_redline_v5.docx", summary: "revise stock purchase agreement redline, indemnification cap and survival periods", topic: "SPA indemnification cap" },
  { id: "a09", start: "12:30", minutes: 6, source: "browser", app: "Chrome", title: "MyChart - Test results", summary: "Health portal" },
  { id: "a10", start: "13:30", minutes: 44, source: "meeting", app: "Zoom", participants: ["jpark@acmelogistics.com", "rkline@lakeshorelaw.com"], title: "Acme / investors' counsel - SPA issues list", summary: "conference with J. Park and investors' counsel (R. Kline) re: SPA issues list, indemnification cap and closing conditions", topic: "SPA issues list" },
  { id: "a11", start: "14:20", minutes: 36, source: "document", app: "Acrobat", mode: "view", title: "Rivera_Deposition_Transcript_2026-11-20.pdf", summary: "review and annotate R. Rivera deposition transcript for testimony on timing of pipe failure", topic: "Rivera deposition testimony" },
  { id: "a12", start: "15:00", minutes: 8, source: "email", app: "Outlook", direction: "out", participants: ["bookings@empirereporting.com"], title: "Rivera - scheduling continued deposition, court reporter", summary: "schedule continued Rivera deposition and arrange court reporter", topic: "deposition scheduling", matterHint: "M-1042" },
  { id: "a13", start: "15:10", minutes: 12, source: "call", app: "Phone", participants: ["jpark@acmelogistics.com"], title: "Call - +1 212 555 0148", summary: "telephone conference with J. Park" },
  { id: "a14", start: "15:25", minutes: 41, source: "document", app: "Word", mode: "edit", title: "Acme_Investors_Rights_Agreement.docx", summary: "revise investors' rights agreement, information rights and registration rights", topic: "investors' rights agreement" },
  { id: "a15", start: "16:10", minutes: 22, source: "document", app: "Word", mode: "edit", title: "Initech_Acquisition_LOI.docx", summary: "LOI markup" },
  { id: "a16", start: "16:35", minutes: 4, source: "browser", app: "Chrome", title: "Gmail - personal inbox", summary: "Personal email" },
  { id: "a17", start: "16:40", minutes: 14, source: "document", app: "Word", mode: "edit", title: "Document3.docx", summary: "untitled draft: notes on 'preferred return' and 'drag-along' provisions" },
  { id: "a18", start: "17:00", minutes: 53, source: "research", app: "Westlaw", title: "Westlaw - concurrent causation efficient proximate cause NY", summary: "research efficient proximate cause doctrine under New York law for reply arguments", topic: "efficient proximate cause doctrine" },
];

// What Priya would have typed from memory at month end, without capture.
// Used to measure leakage: captured vs. entered.
export const MANUAL_ENTRIES = [
  { matterId: "M-1042", hours: 3.4, narrative: "Work on MSJ; research; emails with client." },
  { matterId: "M-2210", hours: 1.8, narrative: "Review SPA; call with client." },
];
