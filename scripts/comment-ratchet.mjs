import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RATCHET_PATH = path.join(ROOT, ".comment-ratchet.json");

const EXCLUDED_DIRS = new Set([".git", "node_modules", "dist", "data"]);

const JS_DIRECTIVES = [
  /^\s*eslint-(?:disable|enable|env)\b/,
  /^\s*(?:global|exported)\b/,
  /^\s*@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^\/\s*<reference\b/,
  /^\s*deno-(?:lint-ignore|fmt-ignore)\b/,
  /@jest-environment\b/,
  /^\s*(?:istanbul|c8|v8)\s+ignore\b/,
  /^\s*prettier-ignore\b/,
  /^\s*(?:webpackChunkName|webpackIgnore|@vite-ignore|vite-ignore|turbopack)\b/,
  /@jsx(?:ImportSource|Frag|Runtime)?\b/,
  /(?:^|\W)(?:SPDX-License-Identifier|Copyright\s+\(c\)|MIT License|Apache License)/i,
];

const CSS_DIRECTIVES = [
  /^\s*stylelint-(?:disable|enable)\b/i,
  /^\s*prettier-ignore\b/i,
  /(?:^|\W)(?:SPDX-License-Identifier|Copyright\s+\(c\)|MIT License|Apache License)/i,
];

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return", "case", "throw", "in", "instanceof", "typeof", "void", "delete",
  "new", "do", "else", "of", "yield", "await",
]);

function isJsDirective(type, value) {
  if (type === "Shebang") return true;
  return JS_DIRECTIVES.some((p) => p.test(value));
}

function isCssDirective(value) {
  return CSS_DIRECTIVES.some((p) => p.test(value));
}

function scanJsComments(source, isJsx = false) {
  const comments = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let col = 0;
  let lastToken = { kind: "start", value: "" };
  const templateBraceDepths = [];

  function advance() {
    const ch = source[i++];
    if (ch === "\n") {
      line++;
      col = 0;
    } else {
      col++;
    }
    return ch;
  }

  function regexAllowed() {
    if (isJsx && source[i + 1] === ">") return false;
    if (lastToken.kind === "start") return true;
    if (lastToken.kind === "keyword") return REGEX_PRECEDING_KEYWORDS.has(lastToken.value);
    if (lastToken.kind === "punct") {
      if (isJsx && lastToken.value === "<") return false;
      return !["]", ")", "++", "--"].includes(lastToken.value);
    }
    return false;
  }

  function readTemplatePart() {
    while (i < len) {
      const ch = source[i];
      if (ch === "\\") {
        advance();
        if (i < len) advance();
      } else if (ch === "`") {
        advance();
        lastToken = { kind: "literal", value: "`" };
        return;
      } else if (ch === "$" && source[i + 1] === "{") {
        advance();
        advance();
        templateBraceDepths.push(1);
        lastToken = { kind: "punct", value: "${" };
        return;
      } else {
        advance();
      }
    }
  }

  if (source.startsWith("#!")) {
    const startLine = line;
    const startCol = col;
    let value = "";
    while (i < len && source[i] !== "\n") value += advance();
    comments.push({ type: "Shebang", value, startLine, endLine: startLine, startCol });
  }

  while (i < len) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      advance();
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const startLine = line;
      const startCol = col;
      advance();
      advance();
      let value = "";
      while (i < len && source[i] !== "\n") value += advance();
      comments.push({ type: "Line", value, startLine, endLine: startLine, startCol });
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const startLine = line;
      const startCol = col;
      advance();
      advance();
      let value = "";
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        value += advance();
      }
      if (i < len) {
        advance();
        advance();
      }
      comments.push({ type: "Block", value, startLine, endLine: line, startCol });
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = advance();
      while (i < len) {
        const c = advance();
        if (c === "\\" && i < len) advance();
        else if (c === quote) break;
      }
      lastToken = { kind: "literal", value: quote };
      continue;
    }
    if (ch === "`") {
      advance();
      readTemplatePart();
      continue;
    }
    if (ch === "/" && regexAllowed()) {
      advance();
      let inClass = false;
      while (i < len && source[i] !== "\n") {
        const c = advance();
        if (c === "\\" && i < len && source[i] !== "\n") advance();
        else if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
      }
      while (i < len && /[a-z]/i.test(source[i])) advance();
      lastToken = { kind: "literal", value: "/" };
      continue;
    }
    if (ch === "{") {
      advance();
      if (templateBraceDepths.length > 0) templateBraceDepths[templateBraceDepths.length - 1]++;
      lastToken = { kind: "punct", value: "{" };
      continue;
    }
    if (ch === "}") {
      advance();
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]--;
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          readTemplatePart();
          continue;
        }
      }
      lastToken = { kind: "punct", value: "}" };
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = "";
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) ident += advance();
      const kind = REGEX_PRECEDING_KEYWORDS.has(ident) ? "keyword" : "ident";
      lastToken = { kind, value: ident };
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = "";
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(source[i])) num += advance();
      lastToken = { kind: "literal", value: num };
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "++" || two === "--") {
      advance();
      advance();
      lastToken = { kind: "punct", value: two };
      continue;
    }
    advance();
    lastToken = { kind: "punct", value: ch };
  }

  const nonDir = comments.filter((c) => !isJsDirective(c.type, c.value));
  if (nonDir.length === 0) return { comments: 0, lines: 0 };
  let groups = 0;
  let lines = 0;
  let prev = null;
  for (const c of nonDir) {
    lines += c.endLine - c.startLine + 1;
    if (
      prev &&
      prev.type === "Line" &&
      c.type === "Line" &&
      c.startLine === prev.endLine + 1 &&
      c.startCol === prev.startCol
    ) {
      prev = c;
      continue;
    }
    groups++;
    prev = c;
  }
  return { comments: groups, lines };
}

function scanCssComments(source) {
  let i = 0;
  const len = source.length;
  let line = 1;
  let inStr = null;
  let comments = 0;
  let lines = 0;
  while (i < len) {
    const ch = source[i];
    if (inStr) {
      if (ch === "\\" && i + 1 < len) {
        if (source[i + 1] === "\n") line++;
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
      else if (ch === "\n") line++;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inStr = ch;
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const startLine = line;
      i += 2;
      const innerStart = i;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      const inner = source.slice(innerStart, i);
      if (i < len) i += 2;
      if (!isCssDirective(inner)) {
        comments++;
        lines += line - startLine + 1;
      }
      continue;
    }
    if (ch === "\n") line++;
    i++;
  }
  return { comments, lines };
}

function scanHtmlComments(source) {
  let comments = 0;
  let lines = 0;
  for (const m of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const r = scanJsComments(m[1], false);
    comments += r.comments;
    lines += r.lines;
  }
  for (const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const r = scanCssComments(m[1]);
    comments += r.comments;
    lines += r.lines;
  }
  const stripped = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  for (const m of stripped.matchAll(/<!--([\s\S]*?)-->/g)) {
    comments++;
    lines += m[1].split("\n").length;
  }
  return { comments, lines };
}

export function parseRatchetLimit(entry) {
  if (typeof entry === "number" && Number.isInteger(entry) && entry >= 0) {
    return { maxComments: entry, maxLines: entry };
  }
  if (Array.isArray(entry) && entry.length === 2 && entry.every((v) => Number.isInteger(v) && v >= 0)) {
    return { maxComments: entry[0], maxLines: entry[1] };
  }
  if (entry && typeof entry === "object") {
    const maxComments = Number(entry.comments ?? 0);
    const maxLines = Number(entry.lines ?? maxComments);
    return { maxComments, maxLines };
  }
  return { maxComments: 0, maxLines: 0 };
}

export function countNonDirectiveComments(relPath, source) {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === ".css") return scanCssComments(source);
  if (ext === ".html") return scanHtmlComments(source);
  if ([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"].includes(ext)) {
    return scanJsComments(source, ext === ".tsx" || ext === ".jsx");
  }
  return { comments: 0, lines: 0 };
}

export function checkSourceAgainstRatchet(relPath, source, ratchetFiles) {
  const { comments, lines } = countNonDirectiveComments(relPath, source);
  if (comments === 0 && lines === 0) return [];
  const { maxComments, maxLines } = parseRatchetLimit(ratchetFiles[relPath] ?? 0);
  const errors = [];
  if (comments > maxComments) {
    errors.push(`${relPath}: ${comments} non-directive comments exceed ratchet limit ${maxComments}`);
  }
  if (lines > maxLines) {
    errors.push(`${relPath}: ${lines} non-directive comment lines exceed ratchet limit ${maxLines}`);
  }
  return errors;
}

const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".html"]);

function walkFiles(dir, rootDir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(rootDir, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      walkFiles(full, rootDir, out);
    } else if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(rel);
    }
  }
}

export function repoCodeFiles(repoRoot = ROOT) {
  try {
    const out = execFileSync(
      "git",
      [
        "-C", repoRoot, "ls-files", "--cached", "--others", "--exclude-standard",
        "*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs", "*.css", "*.html",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return out
      .split("\n")
      .filter((rel) => rel && fs.existsSync(path.join(repoRoot, rel)))
      .sort();
  } catch {
    const files = [];
    walkFiles(repoRoot, repoRoot, files);
    return files.sort();
  }
}

export function checkRepo(repoRoot = ROOT, ratchetPath = RATCHET_PATH) {
  const raw = JSON.parse(fs.readFileSync(ratchetPath, "utf8"));
  const files = raw.files ?? raw;
  const errors = [];
  for (const rel of repoCodeFiles(repoRoot)) {
    const source = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    errors.push(...checkSourceAgainstRatchet(rel, source, files));
  }
  return errors;
}

export function tightenRatchet(repoRoot = ROOT, ratchetPath = RATCHET_PATH) {
  const files = {};
  for (const rel of repoCodeFiles(repoRoot)) {
    const source = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    const { comments, lines } = countNonDirectiveComments(rel, source);
    if (comments === 0 && lines === 0) continue;
    files[rel] = comments === lines ? comments : [comments, lines];
  }
  fs.writeFileSync(ratchetPath, JSON.stringify({ files }, null, 2) + "\n", "utf8");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--tighten")) {
    tightenRatchet();
  } else {
    const errors = checkRepo();
    if (errors.length) {
      console.error(errors.join("\n"));
      process.exit(1);
    }
  }
}
