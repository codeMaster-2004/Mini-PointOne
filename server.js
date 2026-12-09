// Minimal HTTP server: static UI from public/ and a small JSON API.
//   POST /api/run    { useAI, assignments, ocgOverrides } -> full pipeline result
//   POST /api/check  { entries, rulesByClient }  -> checks + economics after fixes
//   POST /api/rules  { text, useAI }             -> rules extracted from pasted guidelines

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runPipeline, evaluate } from "./src/engine/pipeline.js";
import { extractRulesHeuristic, describeRule } from "./src/engine/rules.js";
import * as ai from "./src/ai/claude.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
const PORT = Number(process.env.PORT ?? 4310);
const MAX_BODY = 1_000_000;

const aiAdapter = {
  extractRules: ai.extractRulesAI,
  draftNarratives: ai.draftNarrativesAI,
  describeError: ai.describeError,
};

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const withDescriptions = (rulesByClient) =>
  Object.fromEntries(Object.entries(rulesByClient).map(([k, rules]) => [k, rules.map((r) => ({ ...r, label: describeRule(r) }))]));

const routes = {
  "GET /api/status": async () => ({ aiAvailable: ai.credentialsLikelyPresent() }),
  "POST /api/run": async (body) => {
    const result = await runPipeline({ ai: body.useAI ? aiAdapter : null, ocgOverrides: body.ocgOverrides ?? {}, assignments: body.assignments ?? {} });
    return { ...result, rulesByClient: withDescriptions(result.rulesByClient) };
  },
  "POST /api/check": async (body) => evaluate(body.entries ?? [], body.rulesByClient ?? {}),
  "POST /api/rules": async (body) => {
    if (body.useAI) {
      try {
        const { rules, model } = await ai.extractRulesAI(body.text ?? "");
        return { rules: withDescriptions({ x: rules }).x, engine: model };
      } catch (err) {
        return { rules: withDescriptions({ x: extractRulesHeuristic(body.text) }).x, engine: "offline", note: ai.describeError(err) };
      }
    }
    return { rules: withDescriptions({ x: extractRulesHeuristic(body.text) }).x, engine: "offline" };
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const handler = routes[`${req.method} ${url.pathname}`];
  try {
    if (handler) return send(res, 200, await handler(req.method === "POST" ? await readJson(req) : {}));
    if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" });

    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: "Forbidden" });
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    res.end(data);
  } catch (err) {
    if (err.code === "ENOENT") return send(res, 404, { error: "Not found" });
    if (err instanceof SyntaxError) return send(res, 400, { error: "Invalid JSON" });
    console.error(err);
    send(res, err.status ?? 500, { error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`Mini PointOne running at http://localhost:${PORT}`);
  console.log(ai.credentialsLikelyPresent() ? "Anthropic credentials found: AI mode available." : "No Anthropic credentials found: running offline (AI toggle will fall back).");
});
