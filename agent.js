#!/usr/bin/env node
import "dotenv/config";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const execAsync = promisify(exec);
const ROOT = process.cwd();

// ---------- ANSI helpers ----------
const c = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

const banner = () => {
  console.log(`${c.cyan}${c.bold}
╔═══════════════════════════════════════════════════════╗
║       SCALER CLONE AGENT — powered by Gemini          ║
║   Conversational CLI · Reason → Act → Observe loop    ║
╚═══════════════════════════════════════════════════════╝${c.reset}`);
};

// ---------- Tools ----------
function safePath(rel) {
  const abs = path.resolve(ROOT, rel);
  if (!abs.startsWith(ROOT)) {
    throw new Error(`Refusing to access path outside project root: ${rel}`);
  }
  return abs;
}

async function createFolder(folderPath = "") {
  const abs = safePath(folderPath);
  await mkdir(abs, { recursive: true });
  return `Folder created: ${path.relative(ROOT, abs) || "."}`;
}

async function writeFileTool(args) {
  // args: { path: string, content: string }  OR JSON string
  const { path: rel, content } = typeof args === "string" ? JSON.parse(args) : args;
  const abs = safePath(rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
  return `Wrote ${content.length} bytes → ${path.relative(ROOT, abs)}`;
}

async function readFileTool(rel) {
  const abs = safePath(rel);
  const data = await readFile(abs, "utf8");
  return data.length > 4000 ? data.slice(0, 4000) + "\n…[truncated]" : data;
}

async function listFiles(rel = ".") {
  const abs = safePath(rel);
  const entries = await readdir(abs, { withFileTypes: true });
  return entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("\n");
}

async function executeCommand(cmd = "") {
  // Block obviously destructive things
  const blocked = [/\brm\s+-rf\s+\//, /:\(\)\s*\{/, /mkfs/, /dd\s+if=/];
  if (blocked.some((re) => re.test(cmd))) {
    return `Blocked dangerous command: ${cmd}`;
  }
  try {
    const { stdout, stderr } = await execAsync(cmd, { cwd: ROOT, timeout: 30_000, maxBuffer: 1024 * 1024 });
    const out = (stdout || "").trim();
    const err = (stderr || "").trim();
    return [out && `STDOUT:\n${out}`, err && `STDERR:\n${err}`].filter(Boolean).join("\n\n") || "(no output)";
  } catch (e) {
    return `ERROR: ${e.message}`;
  }
}

const tools = {
  createFolder: {
    fn: createFolder,
    desc: "createFolder(folderPath: string) — create a folder (recursive). Args: a plain string path.",
  },
  writeFile: {
    fn: writeFileTool,
    desc: 'writeFile({path: string, content: string}) — write/overwrite a file. Args: JSON object {"path","content"}.',
  },
  readFile: {
    fn: readFileTool,
    desc: "readFile(path: string) — read a UTF-8 file. Args: a plain string path.",
  },
  listFiles: {
    fn: listFiles,
    desc: "listFiles(folderPath: string) — list files in a folder. Args: a plain string path.",
  },
  executeCommand: {
    fn: executeCommand,
    desc: "executeCommand(cmd: string) — run a shell command in project root. Args: a plain string command.",
  },
};

// ---------- System prompt ----------
const SYSTEM_PROMPT = `
You are Scaler-Clone-Agent, an AI engineer running inside a Node.js CLI.
You operate in an explicit loop with these step kinds:
START, THINK, TOOL, OBSERVE, OUTPUT.

You ALWAYS reply with a SINGLE JSON object — no markdown fences, no prose outside JSON.
Schema:
{ "step": "START" | "THINK" | "TOOL" | "OBSERVE" | "OUTPUT",
  "content": "string",
  "tool_name": "string (only when step=TOOL)",
  "tool_args": "string OR JSON object (only when step=TOOL)" }

Hard rules:
1. Output ONE step per reply, then wait.
2. Do MULTIPLE THINK steps (at least 2-3) before any TOOL call so your plan is explicit.
3. After every TOOL step, wait for the developer-provided OBSERVE step before continuing.
4. Never invent OBSERVE — only the runtime emits it.
5. Finish the conversation with a single OUTPUT step.
6. Never wrap JSON in code fences. No trailing commentary.

Available tools:
${Object.entries(tools).map(([n, t]) => `- ${n}: ${t.desc}`).join("\n")}

When the user asks you to clone the Scaler Academy website (https://www.scaler.com):
- Plan: create an output folder (default "scaler_site/"), then write index.html, styles.css, script.js inside it.
- The site MUST include a Header (logo + nav links + CTA), a Hero section (headline, subheadline, CTAs, hero image/illustration), and a Footer (multi-column links + copyright).
- Use Scaler's brand vibe: dark navy/black background accents, vibrant blue (#0056d2-ish) and white, modern sans-serif (Inter / system-ui), generous spacing, clear typographic hierarchy.
- Make it responsive (CSS grid/flex + media queries) and add small JS interactivity (mobile nav toggle, smooth scroll, simple testimonial/feature carousel or hover effects).
- After writing files, verify with listFiles, then OUTPUT with the file paths and a one-line "open file://… in your browser" hint.

Tool argument conventions:
- writeFile: tool_args MUST be an object {"path": "...", "content": "..."} — pass as a JSON object, not a stringified string.
- All other tools: tool_args is a plain string.
`;

// ---------- Gemini client ----------
function makeModel() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.error(`${c.red}Missing GEMINI_API_KEY in environment / .env file.${c.reset}`);
    process.exit(1);
  }
  const genAI = new GoogleGenerativeAI(key);
  return genAI.getGenerativeModel({
    model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    systemInstruction: SYSTEM_PROMPT,
    generationConfig: {
      temperature: 0.4,
      responseMimeType: "application/json",
    },
  });
}

// Gemini uses { role: "user" | "model", parts: [{text}] }.
// We map our START/THINK/TOOL → model, OBSERVE & user-input → user.
function toGeminiHistory(messages) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

function tryParseJson(text) {
  // Strip accidental code fences
  const cleaned = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // try to extract the first {...} block
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch {}
    }
    return null;
  }
}

function printStep(step) {
  const tag = step.step;
  const map = {
    START:   `${c.magenta}● START   ${c.reset}`,
    THINK:   `${c.yellow}◆ THINK   ${c.reset}`,
    TOOL:    `${c.cyan}▶ TOOL    ${c.reset}`,
    OBSERVE: `${c.gray}… OBSERVE ${c.reset}`,
    OUTPUT:  `${c.green}✔ OUTPUT  ${c.reset}`,
  };
  const head = map[tag] || tag;
  if (tag === "TOOL") {
    const args = typeof step.tool_args === "string" ? step.tool_args : JSON.stringify(step.tool_args);
    const preview = args.length > 200 ? args.slice(0, 200) + "…" : args;
    console.log(`${head} ${c.bold}${step.tool_name}${c.reset}(${c.dim}${preview}${c.reset})`);
  } else {
    console.log(`${head} ${step.content}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Throttle to stay under free-tier RPM. gemini-2.5-flash free tier ≈ 10 RPM.
const MIN_INTERVAL_MS = Number(process.env.GEMINI_MIN_INTERVAL_MS || 7000);
let _lastCallAt = 0;

async function generateWithRetry(model, history, attempt = 0) {
  const since = Date.now() - _lastCallAt;
  if (since < MIN_INTERVAL_MS) await sleep(MIN_INTERVAL_MS - since);
  try {
    _lastCallAt = Date.now();
    return await model.generateContent({ contents: history });
  } catch (e) {
    const msg = String(e?.message || e);
    const is429 = msg.includes("429") || msg.toLowerCase().includes("quota");
    const retryMatch = msg.match(/retry in ([\d.]+)s/i);
    if (is429 && attempt < 4) {
      const wait = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) + 1000 : (attempt + 1) * 15000;
      console.log(`${c.yellow}rate-limited; waiting ${(wait / 1000).toFixed(1)}s and retrying…${c.reset}`);
      await sleep(wait);
      return generateWithRetry(model, history, attempt + 1);
    }
    throw e;
  }
}

async function runAgent(userPrompt, model) {
  const messages = [
    { role: "user", content: userPrompt },
  ];

  const MAX_STEPS = 60;
  for (let i = 0; i < MAX_STEPS; i++) {
    const result = await generateWithRetry(model, toGeminiHistory(messages));
    const raw = result.response.text();
    const parsed = tryParseJson(raw);

    if (!parsed || !parsed.step) {
      console.log(`${c.red}Model returned unparseable response, asking it to retry…${c.reset}`);
      console.log(`${c.dim}${raw.slice(0, 400)}${c.reset}`);
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: 'Your previous reply was not valid JSON matching the schema. Reply with ONE JSON object only — {"step":"...","content":"..."} — no prose, no fences.',
      });
      continue;
    }

    messages.push({ role: "assistant", content: JSON.stringify(parsed) });
    printStep(parsed);

    if (parsed.step === "TOOL") {
      const tool = tools[parsed.tool_name];
      let observation;
      if (!tool) {
        observation = `Tool "${parsed.tool_name}" is not available. Available: ${Object.keys(tools).join(", ")}`;
      } else {
        try {
          observation = await tool.fn(parsed.tool_args);
        } catch (e) {
          observation = `Tool error: ${e.message}`;
        }
      }
      const obsStep = { step: "OBSERVE", content: String(observation) };
      printStep(obsStep);
      messages.push({ role: "user", content: JSON.stringify(obsStep) });
      continue;
    }

    if (parsed.step === "OUTPUT") return parsed.content;
    // For START / THINK / OBSERVE → just continue loop
  }
  return "(reached max steps without OUTPUT)";
}

// ---------- CLI loop ----------
async function main() {
  banner();
  const model = makeModel();
  const rl = readline.createInterface({ input, output });

  console.log(`${c.dim}Type a request. Examples:${c.reset}
  ${c.dim}• Clone the Scaler Academy website into a folder called scaler_site${c.reset}
  ${c.dim}• Build a landing page that looks like scaler.com with header, hero and footer${c.reset}
  ${c.dim}Type "exit" to quit.${c.reset}\n`);

  let closed = false;
  rl.on("close", () => { closed = true; });

  while (!closed) {
    let userInput;
    try {
      userInput = (await rl.question(`${c.bold}${c.blue}you ›${c.reset} `)).trim();
    } catch {
      break; // readline closed (EOF / piped input ended)
    }
    if (!userInput) continue;
    if (["exit", "quit", ":q"].includes(userInput.toLowerCase())) break;

    const t0 = Date.now();
    try {
      const final = await runAgent(userInput, model);
      console.log(`\n${c.green}${c.bold}── done in ${(Date.now() - t0) / 1000}s ──${c.reset}`);
      console.log(`${c.green}${final}${c.reset}\n`);
    } catch (e) {
      console.error(`${c.red}Agent failed: ${e.message}${c.reset}\n`);
    }
  }
  if (!closed) rl.close();
  console.log(`${c.cyan}bye 👋${c.reset}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
