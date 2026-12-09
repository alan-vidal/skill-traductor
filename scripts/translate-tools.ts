#!/usr/bin/env bun
/**
 * scripts/translate-tools.ts (v1.0.0)
 * Utilidad CLI exclusiva para Bun que apoya a skill-traductor (SKILL.md):
 *   1. check-gitignore -> Verifica que .gitignore excluya carpetas locales de skills/locks
 *   2. plan            -> Detecta archivos nuevos/modificados, framework i18n y cambios en GLOSSARY.md
 *   3. fix-links       -> Repara rutas relativas (inline, referencia, HTML img/source/a e imports MDX)
 *   4. verify          -> Verifica código ejecutable, imports MDX, frontmatter, DNT, términos prohibidos y rutas
 *   5. update-manifest -> Registra hashes SHA-256 ordenados y glossaryHash tras aprobación final
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
} from "node:path";

const MANIFEST_FILE = ".translate-manifest.json";
const DEFAULT_GLOSSARY = "GLOSSARY.md";
const MARKDOWN_EXTS = new Set([".md", ".mdx"]);
const ASSET_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".avif",
  ".ico",
  ".pdf",
  ".mp4",
  ".webm",
  ".mp3",
  ".wav",
  ".csv",
  ".zip",
]);
const REQUIRED_GITIGNORE_PATTERNS = [
  ".agents/",
  ".claude/",
  ".codex/",
  ".cursor/",
  ".opencode/",
  ".skills/",
  ".windsurf/",
  "skills-lock.json",
];

const I18N_MARKERS = [
  "docusaurus.config.js",
  "docusaurus.config.ts",
  "docusaurus.config.mjs",
  "astro.config.mjs",
  "astro.config.ts",
  "astro.config.js",
  ".vitepress/config.ts",
  ".vitepress/config.mts",
  ".vitepress/config.js",
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
  "hugo.toml",
  "hugo.yaml",
  "i18n",
  "locales",
];

export interface ManifestEntry {
  sourceHash: string;
  esPath?: string;
  esHash?: string;
  enPath?: string;
  enHash?: string;
  updatedAt: string;
}

export interface Manifest {
  version: number;
  glossaryPath?: string;
  glossaryHash?: string;
  files: Record<string, ManifestEntry>;
}

export interface CodeBlock {
  lang: string;
  openLine: string;
  closeLine: string;
  bodyLines: string[];
  raw: string;
}

// --- Utilidades generales ---

export function parseArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return { command, flags };
}

function resolveInRepo(repoRoot: string, targetPath: string): string {
  return isAbsolute(targetPath) ? normalize(targetPath) : resolve(repoRoot, targetPath);
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await Bun.file(filePath).arrayBuffer();
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex");
}

export function sha256Text(text: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(text);
  return hasher.digest("hex");
}

async function loadManifest(manifestPath: string): Promise<Manifest> {
  if (!existsSync(manifestPath)) {
    return { version: 2, files: {} };
  }
  try {
    const parsed = (await Bun.file(manifestPath).json()) as Partial<Manifest>;
    return {
      version: typeof parsed.version === "number" ? parsed.version : 2,
      glossaryPath: parsed.glossaryPath,
      glossaryHash: parsed.glossaryHash,
      files: parsed.files && typeof parsed.files === "object" ? parsed.files : {},
    };
  } catch (err) {
    throw new Error(
      `Manifiesto inválido en ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function sortManifestFiles(
  files: Record<string, ManifestEntry>,
): Record<string, ManifestEntry> {
  const sorted: Record<string, ManifestEntry> = {};
  for (const key of Object.keys(files).sort()) {
    sorted[key] = files[key];
  }
  return sorted;
}

function walkMarkdown(targetPath: string, results: string[] = []): string[] {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) return results;
  const stat = statSync(abs);
  if (stat.isFile()) {
    if (MARKDOWN_EXTS.has(extname(abs).toLowerCase())) results.push(abs);
    return results;
  }
  for (const entry of readdirSync(abs)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    walkMarkdown(join(abs, entry), results);
  }
  return results;
}

function toPosix(p: string): string {
  return p.split("\\").join("/");
}

function detectI18nMarkers(repoRoot: string): string[] {
  return I18N_MARKERS.filter((marker) => existsSync(join(repoRoot, marker)));
}

function isExternalOrRootHref(href: string): boolean {
  return (
    /^(https?:|mailto:|tel:|data:|javascript:|#|\/)/i.test(href) ||
    isAbsolute(href)
  );
}

function splitHrefParts(rawHref: string): {
  pathPart: string;
  suffixPart: string;
} {
  const match = rawHref.match(/^([^?#]+)([?#][\s\S]*)?$/);
  if (!match) return { pathPart: "", suffixPart: rawHref };
  return { pathPart: match[1], suffixPart: match[2] ?? "" };
}

function splitInlineCode(
  line: string,
): Array<{ text: string; isCode: boolean }> {
  const parts: Array<{ text: string; isCode: boolean }> = [];
  const regex = /(`+[^`]*?`+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: line.slice(lastIndex, match.index), isCode: false });
    }
    parts.push({ text: match[0], isCode: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < line.length) {
    parts.push({ text: line.slice(lastIndex), isCode: false });
  }
  return parts;
}

function isInsideAuthorizedRoots(
  absPath: string,
  authorizedAbsRoots: string[],
): boolean {
  const norm = normalize(absPath);
  return authorizedAbsRoots.some(
    (root) =>
      norm === root ||
      norm.startsWith(root + "/") ||
      norm.startsWith(root + "\\"),
  );
}

function resolveMarkdownTarget(baseDir: string, pathPart: string): string | null {
  const candidate = resolve(baseDir, pathPart);
  if (existsSync(candidate)) return candidate;
  if (!extname(candidate)) {
    for (const ext of [".md", ".mdx"]) {
      if (existsSync(candidate + ext)) return candidate + ext;
      const idxCandidate = join(candidate, `index${ext}`);
      if (existsSync(idxCandidate)) return idxCandidate;
    }
  }
  return null;
}

function isMarkdownTarget(
  resolvedFromSource: string,
  authorizedAbsRoots: string[],
): boolean {
  if (!isInsideAuthorizedRoots(resolvedFromSource, authorizedAbsRoots)) {
    return false;
  }
  const ext = extname(resolvedFromSource).toLowerCase();
  if (MARKDOWN_EXTS.has(ext)) return true;
  if (!ext) {
    return (
      existsSync(resolvedFromSource + ".md") ||
      existsSync(resolvedFromSource + ".mdx") ||
      existsSync(join(resolvedFromSource, "index.md")) ||
      existsSync(join(resolvedFromSource, "index.mdx"))
    );
  }
  return false;
}

function recalculateHref(
  rawHref: string,
  sourceDir: string,
  targetDir: string,
  authorizedAbsRoots: string[],
): string {
  if (isExternalOrRootHref(rawHref)) return rawHref;
  const { pathPart, suffixPart } = splitHrefParts(rawHref);
  if (!pathPart) return rawHref;

  const resolvedFromSource = resolve(sourceDir, pathPart);

  // Enlaces entre archivos Markdown dentro de las carpetas autorizadas conservan su ruta espejo
  if (isMarkdownTarget(resolvedFromSource, authorizedAbsRoots)) {
    return rawHref;
  }

  let newRel = toPosix(relative(targetDir, resolvedFromSource));
  if (!newRel.startsWith(".") && !newRel.startsWith("/")) {
    newRel = "./" + newRel;
  }
  return `${newRel}${suffixPart}`;
}

// --- Parsers de Markdown / MDX y comentarios en bloques de código ---

export function extractFrontmatterKeys(content: string): string[] {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return [];
  const keys: string[] = [];
  for (const line of match[1].split(/\r?\n/)) {
    const keyMatch = line.match(/^([A-Za-z0-9_-]+)\s*:/);
    if (keyMatch) keys.push(keyMatch[1]);
  }
  return keys.sort();
}

export function extractFencedCodeBlocks(content: string): {
  blocks: CodeBlock[];
  unclosedFence: boolean;
} {
  const blocks: CodeBlock[] = [];
  const lines = content.split(/\r?\n/);
  let inFence = false;
  let fenceMarker = "";
  let openLine = "";
  let lang = "";
  let bodyLines: string[] = [];

  for (const line of lines) {
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    if (!inFence && fenceMatch) {
      inFence = true;
      fenceMarker = fenceMatch[2][0].repeat(fenceMatch[2].length);
      openLine = line;
      lang = (fenceMatch[3].trim().split(/\s+/)[0] || "").toLowerCase();
      bodyLines = [];
    } else if (inFence) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith(fenceMarker) &&
        trimmed.length >= fenceMarker.length &&
        /^[`~]+$/.test(trimmed)
      ) {
        blocks.push({
          lang,
          openLine,
          closeLine: line,
          bodyLines,
          raw: [openLine, ...bodyLines, line].join("\n"),
        });
        inFence = false;
        fenceMarker = "";
        openLine = "";
        lang = "";
        bodyLines = [];
      } else {
        bodyLines.push(line);
      }
    }
  }
  return { blocks, unclosedFence: inFence };
}

export function stripFencedCode(content: string): string {
  const lines = content.split(/\r?\n/);
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const match = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (!inFence && match) {
      inFence = true;
      fenceChar = match[2][0];
      fenceLen = match[2].length;
    } else if (inFence) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        /^[`~]+$/.test(trimmed)
      ) {
        inFence = false;
      }
    } else {
      out.push(line);
    }
  }
  return out.join("\n");
}

type CommentStyle = "hash" | "slash" | "dash" | "html" | "unknown";

function detectCommentStyle(lang: string): CommentStyle {
  const hashLangs = new Set([
    "bash",
    "sh",
    "zsh",
    "shell",
    "py",
    "python",
    "yaml",
    "yml",
    "toml",
    "rb",
    "ruby",
    "r",
    "perl",
    "dockerfile",
    "makefile",
    "ini",
    "conf",
    "env",
    "ps1",
    "powershell",
  ]);
  const slashLangs = new Set([
    "js",
    "javascript",
    "ts",
    "typescript",
    "jsx",
    "tsx",
    "jsonc",
    "c",
    "cpp",
    "cc",
    "h",
    "hpp",
    "cs",
    "csharp",
    "java",
    "go",
    "rust",
    "rs",
    "css",
    "scss",
    "less",
    "php",
    "swift",
    "kt",
    "kotlin",
    "dart",
    "scala",
    "zig",
  ]);
  const dashLangs = new Set(["sql", "lua", "hs", "haskell", "ada", "elm"]);
  const htmlLangs = new Set(["html", "xml", "svg", "vue", "svelte"]);

  if (hashLangs.has(lang)) return "hash";
  if (slashLangs.has(lang)) return "slash";
  if (dashLangs.has(lang)) return "dash";
  if (htmlLangs.has(lang)) return "html";
  return "unknown";
}

export function extractExecutableSignature(block: CodeBlock): {
  style: CommentStyle;
  signature: string;
} {
  const style = detectCommentStyle(block.lang);
  if (style === "unknown") {
    return { style, signature: block.raw };
  }

  let inBlockComment = false;
  const executableLines: string[] = [];

  for (let lineIdx = 0; lineIdx < block.bodyLines.length; lineIdx++) {
    const line = block.bodyLines[lineIdx];

    if (style === "html") {
      let current = line;
      if (inBlockComment) {
        const end = current.indexOf("-->");
        if (end === -1) continue;
        current = current.slice(end + 3);
        inBlockComment = false;
      }
      current = current.replace(/<!--[\s\S]*?-->/g, "");
      const start = current.indexOf("<!--");
      if (start !== -1) {
        current = current.slice(0, start);
        inBlockComment = true;
      }
      if (current.trim().length > 0) executableLines.push(current.trimEnd());
      continue;
    }

    if (style === "hash" && lineIdx === 0 && line.startsWith("#!")) {
      executableLines.push(line.trimEnd());
      continue;
    }

    let out = "";
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1] ?? "";

      if (style === "slash" && inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }

      if (
        (inSingle || inDouble || inBacktick) &&
        ch === "\\" &&
        i + 1 < line.length
      ) {
        out += ch + next;
        i++;
        continue;
      }

      if (!inDouble && !inBacktick && ch === "'") {
        inSingle = !inSingle;
        out += ch;
        continue;
      }
      if (!inSingle && !inBacktick && ch === '"') {
        inDouble = !inDouble;
        out += ch;
        continue;
      }
      if (style === "slash" && !inSingle && !inDouble && ch === "`") {
        inBacktick = !inBacktick;
        out += ch;
        continue;
      }

      const inQuote = inSingle || inDouble || inBacktick;
      if (!inQuote) {
        if (
          style === "hash" &&
          ch === "#" &&
          (i === 0 || /\s/.test(line[i - 1]))
        ) {
          break;
        }
        if (style === "slash" && ch === "/" && next === "/") {
          break;
        }
        if (style === "slash" && ch === "/" && next === "*") {
          inBlockComment = true;
          i++;
          continue;
        }
        if (
          style === "dash" &&
          ch === "-" &&
          next === "-" &&
          (i === 0 || /\s/.test(line[i - 1]))
        ) {
          break;
        }
      }

      out += ch;
    }

    if (out.trim().length > 0) {
      executableLines.push(out.trimEnd());
    }
  }

  return {
    style,
    signature: [
      block.openLine.trim(),
      ...executableLines,
      block.closeLine.trim(),
    ].join("\n"),
  };
}

function normalizeMdxImportExport(line: string, baseDir: string): string {
  const trimmed = line.trim();
  const match = trimmed.match(
    /^((?:import|export)\s+[\s\S]*?\s+from\s+)(["'])(\.\.?\/[^"']+)\2(.*)$/,
  );
  if (!match) return trimmed;
  const [, prefix, quote, relPath, suffix] = match;
  const resolved = toPosix(resolve(baseDir, relPath));
  return `${prefix}${quote}${resolved}${quote}${suffix}`;
}

function extractMdxImportsExports(
  content: string,
  baseDir: string,
): { normalized: string[]; relativePaths: string[] } {
  const stripped = stripFencedCode(content);
  const normalized: string[] = [];
  const relativePaths: string[] = [];

  for (const rawLine of stripped.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!/^(import|export)\s+/.test(trimmed)) continue;
    normalized.push(normalizeMdxImportExport(trimmed, baseDir));
    const relMatch = trimmed.match(/\s+from\s+["'](\.\.?\/[^"']+)["']/);
    if (relMatch) relativePaths.push(relMatch[1]);
  }
  return { normalized, relativePaths };
}

function extractAllRelativeLinks(
  content: string,
): Array<{ kind: string; href: string }> {
  const stripped = stripFencedCode(content);
  const found: Array<{ kind: string; href: string }> = [];

  for (const line of stripped.split(/\r?\n/)) {
    const refMatch = line.match(/^\s*\[[^\]]+\]:\s*(?:<([^>]+)>|([^\s]+))/);
    if (refMatch) {
      const href = refMatch[1] || refMatch[2];
      if (href && !isExternalOrRootHref(href)) {
        found.push({ kind: "reference", href });
      }
      continue;
    }

    for (const seg of splitInlineCode(line)) {
      if (seg.isCode) continue;

      for (const m of seg.text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
        if (!isExternalOrRootHref(m[1])) {
          found.push({ kind: "inline", href: m[1] });
        }
      }

      for (const m of seg.text.matchAll(
        /<(?:img|source)\b[^>]*?\bsrc=(["'])([^"']+)\1/gi,
      )) {
        if (!isExternalOrRootHref(m[2])) {
          found.push({ kind: "html-src", href: m[2] });
        }
      }

      for (const m of seg.text.matchAll(
        /<a\b[^>]*?\bhref=(["'])([^"']+)\1/gi,
      )) {
        if (!isExternalOrRootHref(m[2])) {
          found.push({ kind: "html-href", href: m[2] });
        }
      }
    }
  }

  return found;
}

function parseMarkdownTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isPlaceholderCell(cell: string): boolean {
  return !cell || (cell.startsWith("[") && cell.endsWith("]")) || cell.includes("[Nombre");
}

function stripBackticks(cell: string): string[] {
  const backticks = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  if (backticks.length > 0) return backticks.filter(Boolean);
  return cell ? [cell] : [];
}

export async function extractGlossaryRules(glossaryPath: string): Promise<{
  dntTerms: string[];
  forbiddenTerms: string[];
}> {
  if (!existsSync(glossaryPath)) return { dntTerms: [], forbiddenTerms: [] };
  const text = await Bun.file(glossaryPath).text();

  const dntTerms: string[] = [];
  const dntMatch = text.match(
    /##\s*1\.\s*Términos DNT[\s\S]*?(?=\n##\s*2\.|$)/i,
  );
  if (dntMatch) {
    for (const line of dntMatch[0].split(/\r?\n/)) {
      if (!line.trim().startsWith("|")) continue;
      const cells = parseMarkdownTableCells(line);
      if (
        cells.length === 0 ||
        cells[0].startsWith("---") ||
        cells[0].toLowerCase().includes("término") ||
        isPlaceholderCell(cells[0])
      ) {
        continue;
      }
      for (const term of stripBackticks(cells[0])) {
        if (!isPlaceholderCell(term)) dntTerms.push(term);
      }
    }
  }

  const forbiddenTerms: string[] = [];
  const mappingMatch = text.match(
    /##\s*2\.\s*Mapeo Terminológico[\s\S]*?(?=\n##\s*3\.|$)/i,
  );
  if (mappingMatch) {
    for (const line of mappingMatch[0].split(/\r?\n/)) {
      if (!line.trim().startsWith("|")) continue;
      const cells = parseMarkdownTableCells(line);
      if (
        cells.length < 4 ||
        cells[0].startsWith("---") ||
        cells[0].toLowerCase().includes("español")
      ) {
        continue;
      }
      const avoidCell = cells[3];
      if (!isPlaceholderCell(avoidCell)) {
        for (const candidate of avoidCell.split(/[,;/]/).map((s) => s.trim())) {
          for (const term of stripBackticks(candidate)) {
            if (!isPlaceholderCell(term) && term.length >= 2) {
              forbiddenTerms.push(term);
            }
          }
        }
      }
    }
  }

  const falseFriendsMatch = text.match(
    /##\s*3\.\s*Falsos Amigos[\s\S]*?(?=\n##\s*4\.|$)/i,
  );
  if (falseFriendsMatch) {
    for (const line of falseFriendsMatch[0].split(/\r?\n/)) {
      if (!line.trim().startsWith("|")) continue;
      const cells = parseMarkdownTableCells(line);
      if (
        cells.length < 3 ||
        cells[0].startsWith("---") ||
        cells[0].toLowerCase().includes("término")
      ) {
        continue;
      }
      const avoidCell = cells[2];
      if (!isPlaceholderCell(avoidCell)) {
        for (const candidate of avoidCell.split(/[,;/]/).map((s) => s.trim())) {
          for (const term of stripBackticks(candidate)) {
            if (!isPlaceholderCell(term) && term.length >= 2) {
              forbiddenTerms.push(term);
            }
          }
        }
      }
    }
  }

  return {
    dntTerms: [...new Set(dntTerms)],
    forbiddenTerms: [...new Set(forbiddenTerms)],
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripProseOnly(content: string): string {
  const withoutFences = stripFencedCode(content);
  return withoutFences
    .split(/\r?\n/)
    .map((line) =>
      splitInlineCode(line)
        .filter((s) => !s.isCode)
        .map((s) => s.text)
        .join(" "),
    )
    .join("\n");
}

function containsTerm(haystack: string, term: string, caseInsensitive = false): boolean {
  const flags = caseInsensitive ? "i" : "";
  const isWord = /^[A-Za-z0-9_]+$/.test(term);
  if (isWord) {
    return new RegExp(`\\b${escapeRegExp(term)}\\b`, flags).test(haystack);
  }
  return caseInsensitive
    ? haystack.toLowerCase().includes(term.toLowerCase())
    : haystack.includes(term);
}

// --- Subcomando 1: check-gitignore ---

function normalizeIgnoreEntry(entry: string): string {
  return entry.trim().replace(/^\/+/, "").replace(/\/+$/, "");
}

async function cmdCheckGitignore(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const filePath = resolveInRepo(repoRoot, String(flags.file || ".gitignore"));
  const write = Boolean(flags.write);
  const ignoreManifest = Boolean(flags["ignore-manifest"]);
  const exists = existsSync(filePath);
  const rawContent = exists ? await Bun.file(filePath).text() : "";

  const required = [...REQUIRED_GITIGNORE_PATTERNS];
  if (ignoreManifest) required.push(MANIFEST_FILE);

  const existingNormalized = new Set(
    rawContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"))
      .map(normalizeIgnoreEntry),
  );

  const missing = required.filter(
    (pattern) => !existingNormalized.has(normalizeIgnoreEntry(pattern)),
  );

  if (write && missing.length > 0) {
    const separator =
      rawContent.length > 0 && !rawContent.endsWith("\n")
        ? "\n\n"
        : rawContent.length > 0
          ? "\n"
          : "";
    const block = `${separator}# Local AI skills & lockfiles (skill-traductor)\n${missing.join("\n")}\n`;
    await Bun.write(filePath, rawContent + block);
  }

  const ok = missing.length === 0 || write;
  console.log(
    JSON.stringify(
      {
        ok,
        repo: repoRoot,
        file: toPosix(relative(repoRoot, filePath)),
        existed: exists,
        mode: write ? "WRITTEN" : "CHECK_ONLY",
        missing: write ? [] : missing,
        added: write ? missing : [],
      },
      null,
      2,
    ),
  );

  if (!ok) process.exit(2);
}

// --- Subcomando 2: plan (detección incremental + i18n + glossaryHash) ---

async function cmdPlan(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const rootsRaw = String(flags.roots || "");
  if (!rootsRaw) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts plan --roots docs,prompts [--repo .] [--glossary GLOSSARY.md] [--manifest .translate-manifest.json] [--force]",
    );
    process.exit(1);
  }

  const force = Boolean(flags.force);
  const glossaryPath = resolveInRepo(
    repoRoot,
    String(flags.glossary || DEFAULT_GLOSSARY),
  );
  const manifestPath = resolveInRepo(
    repoRoot,
    String(flags.manifest || MANIFEST_FILE),
  );
  const manifest = await loadManifest(manifestPath);
  const roots = rootsRaw
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => resolveInRepo(repoRoot, r));

  const files = [...new Set(roots.flatMap((r) => walkMarkdown(r)))].sort();
  const summary: Array<{ file: string; status: string }> = [];

  for (const absFile of files) {
    const rel = toPosix(relative(repoRoot, absFile));
    const currentHash = await sha256File(absFile);
    const prev = manifest.files[rel];

    if (force) {
      summary.push({ file: rel, status: prev ? "FORCED_REWRITE" : "NEW" });
    } else if (!prev) {
      summary.push({ file: rel, status: "NEW" });
    } else if (prev.sourceHash !== currentHash) {
      summary.push({ file: rel, status: "MODIFIED" });
    } else {
      summary.push({ file: rel, status: "SKIPPED (unchanged)" });
    }
  }

  const pending = summary.filter((s) => !s.status.startsWith("SKIPPED"));
  const skipped = summary.filter((s) => s.status.startsWith("SKIPPED"));

  let glossaryStatus: "MISSING" | "INITIAL" | "UNCHANGED" | "CHANGED" =
    "MISSING";
  let currentGlossaryHash: string | null = null;
  let glossaryNotice: string | undefined;

  if (existsSync(glossaryPath)) {
    currentGlossaryHash = await sha256File(glossaryPath);
    if (!manifest.glossaryHash) {
      glossaryStatus = "INITIAL";
    } else if (manifest.glossaryHash === currentGlossaryHash) {
      glossaryStatus = "UNCHANGED";
    } else {
      glossaryStatus = "CHANGED";
      if (skipped.length > 0) {
        glossaryNotice = `${toPosix(relative(repoRoot, glossaryPath))} cambió desde la última corrida. Se mantienen ${skipped.length} archivo(s) antiguo(s) como SKIPPED; si deseas auditar consistencia terminológica, ejecuta Modo B (Verificar) sobre esos archivos.`;
      }
    }
  }

  const i18nDetected = detectI18nMarkers(repoRoot);

  console.log(
    JSON.stringify(
      {
        repo: repoRoot,
        i18nDetected,
        total: summary.length,
        pending,
        skipped,
        glossary: {
          path: toPosix(relative(repoRoot, glossaryPath)),
          status: glossaryStatus,
          previousHash: manifest.glossaryHash ?? null,
          currentHash: currentGlossaryHash,
          ...(glossaryNotice ? { notice: glossaryNotice } : {}),
        },
      },
      null,
      2,
    ),
  );
}

// --- Subcomando 3: fix-links (inline, referencia, HTML img/source/a e imports MDX) ---

async function cmdFixLinks(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const source = String(flags.source || "");
  const target = String(flags.target || "");
  const rootsRaw = String(flags.roots || "");
  const write = Boolean(flags.write);

  if (!source || !target) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts fix-links --source docs/a.md --target en/docs/a.md [--repo .] [--roots docs] [--write]",
    );
    process.exit(1);
  }

  const absSource = resolveInRepo(repoRoot, source);
  const absTarget = resolveInRepo(repoRoot, target);
  const sourceDir = dirname(absSource);
  const targetDir = dirname(absTarget);
  const authorizedAbsRoots = rootsRaw
    ? rootsRaw
        .split(",")
        .map((r) => normalize(resolveInRepo(repoRoot, r.trim())))
    : [normalize(sourceDir)];

  const content = await Bun.file(absTarget).text();
  const lineEnding = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const changes: Array<{
    line: number;
    kind: string;
    before: string;
    after: string;
  }> = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const updatedLines = lines.map((line, idx) => {
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (!inFence && fenceMatch) {
      inFence = true;
      fenceChar = fenceMatch[2][0];
      fenceLen = fenceMatch[2].length;
      return line;
    }
    if (inFence) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        /^[`~]+$/.test(trimmed)
      ) {
        inFence = false;
      }
      return line;
    }

    const mdxImportMatch = line.match(
      /^(\s*import\s+[\s\S]+?\s+from\s+)(["'])(\.\.?\/[^"']+)\2(.*)$/,
    );
    if (mdxImportMatch) {
      const [, prefix, quote, rawPath, suffix] = mdxImportMatch;
      const ext = extname(splitHrefParts(rawPath).pathPart).toLowerCase();
      if (ASSET_EXTS.has(ext)) {
        const finalHref = recalculateHref(
          rawPath,
          sourceDir,
          targetDir,
          authorizedAbsRoots,
        );
        if (finalHref !== rawPath) {
          changes.push({
            line: idx + 1,
            kind: "mdx-import",
            before: rawPath,
            after: finalHref,
          });
          return `${prefix}${quote}${finalHref}${quote}${suffix}`;
        }
      }
      return line;
    }

    const refMatch = line.match(
      /^(\s*\[[^\]]+\]:\s*)(<([^>]+)>|([^\s]+))(.*)$/,
    );
    if (refMatch) {
      const [, prefix, , angleHref, bareHref, suffix] = refMatch;
      const rawHref = angleHref ?? bareHref;
      const finalHref = recalculateHref(
        rawHref,
        sourceDir,
        targetDir,
        authorizedAbsRoots,
      );
      if (finalHref !== rawHref) {
        changes.push({
          line: idx + 1,
          kind: "reference",
          before: rawHref,
          after: finalHref,
        });
        const wrapped = angleHref ? `<${finalHref}>` : finalHref;
        return `${prefix}${wrapped}${suffix}`;
      }
      return line;
    }

    const segments = splitInlineCode(line);
    const rebuilt = segments
      .map((seg) => {
        if (seg.isCode) return seg.text;

        let text = seg.text;

        text = text.replace(
          /(!?\[[^\]]*\]\()([^)\s]+)([^)]*\))/g,
          (_full, prefix, rawHref, suffix) => {
            const finalHref = recalculateHref(
              rawHref,
              sourceDir,
              targetDir,
              authorizedAbsRoots,
            );
            if (finalHref !== rawHref) {
              changes.push({
                line: idx + 1,
                kind: "inline",
                before: rawHref,
                after: finalHref,
              });
            }
            return `${prefix}${finalHref}${suffix}`;
          },
        );

        text = text.replace(
          /(<(?:img|source)\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi,
          (_full, prefix, quote, rawHref) => {
            const finalHref = recalculateHref(
              rawHref,
              sourceDir,
              targetDir,
              authorizedAbsRoots,
            );
            if (finalHref !== rawHref) {
              changes.push({
                line: idx + 1,
                kind: "html-src",
                before: rawHref,
                after: finalHref,
              });
            }
            return `${prefix}${quote}${finalHref}${quote}`;
          },
        );

        text = text.replace(
          /(<a\b[^>]*?\bhref=)(["'])([^"']+)\2/gi,
          (_full, prefix, quote, rawHref) => {
            const finalHref = recalculateHref(
              rawHref,
              sourceDir,
              targetDir,
              authorizedAbsRoots,
            );
            if (finalHref !== rawHref) {
              changes.push({
                line: idx + 1,
                kind: "html-href",
                before: rawHref,
                after: finalHref,
              });
            }
            return `${prefix}${quote}${finalHref}${quote}`;
          },
        );

        return text;
      })
      .join("");

    return rebuilt;
  });

  if (write && changes.length > 0) {
    await Bun.write(absTarget, updatedLines.join(lineEnding));
  }

  console.log(
    JSON.stringify(
      {
        target,
        mode: write ? "WRITTEN" : "DRY_RUN",
        changesCount: changes.length,
        changes,
      },
      null,
      2,
    ),
  );
}

// --- Subcomando 4: verify (código ejecutable + MDX + DNT + Evitar + rutas batch-aware) ---

async function cmdVerify(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const source = String(flags.source || "");
  const target = String(flags.target || "");
  const glossary = resolveInRepo(
    repoRoot,
    String(flags.glossary || DEFAULT_GLOSSARY),
  );
  const allowCommentDiff = Boolean(flags["allow-comment-diff"]);
  const strictGlossary = Boolean(flags["strict-glossary"]);
  const rootsRaw = String(flags.roots || "");

  if (!source || !target) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts verify --source docs/a.md --target en/docs/a.md [--repo .] [--glossary GLOSSARY.md] [--roots docs] [--allow-comment-diff] [--strict-glossary]",
    );
    process.exit(1);
  }

  const absSource = resolveInRepo(repoRoot, source);
  const absTarget = resolveInRepo(repoRoot, target);
  const sourceDir = dirname(absSource);
  const targetDir = dirname(absTarget);
  const authorizedAbsRoots = rootsRaw
    ? rootsRaw
        .split(",")
        .map((r) => normalize(resolveInRepo(repoRoot, r.trim())))
    : [normalize(sourceDir)];

  const srcText = await Bun.file(absSource).text();
  const tgtText = await Bun.file(absTarget).text();
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Bloques de código
  const srcFenced = extractFencedCodeBlocks(srcText);
  const tgtFenced = extractFencedCodeBlocks(tgtText);
  if (tgtFenced.unclosedFence) {
    errors.push("El archivo destino tiene un bloque de código cercado sin cerrar.");
  }
  const srcBlocks = srcFenced.blocks;
  const tgtBlocks = tgtFenced.blocks;

  if (srcBlocks.length !== tgtBlocks.length) {
    errors.push(
      `Cantidad de bloques de código distinta: origen=${srcBlocks.length}, destino=${tgtBlocks.length}`,
    );
  } else {
    for (let i = 0; i < srcBlocks.length; i++) {
      const srcBlock = srcBlocks[i];
      const tgtBlock = tgtBlocks[i];

      if (sha256Text(srcBlock.raw) === sha256Text(tgtBlock.raw)) continue;

      if (!allowCommentDiff) {
        errors.push(
          `Bloque de código #${i + 1} (${srcBlock.lang || "sin lenguaje"}) difiere entre origen y destino.`,
        );
        continue;
      }

      const srcExec = extractExecutableSignature(srcBlock);
      const tgtExec = extractExecutableSignature(tgtBlock);

      if (srcExec.style === "unknown") {
        errors.push(
          `Bloque de código #${i + 1} (${srcBlock.lang || "sin lenguaje"}) cambió y no tiene sintaxis de comentarios reconocida; bloqueado por seguridad.`,
        );
      } else if (
        sha256Text(srcExec.signature) !== sha256Text(tgtExec.signature)
      ) {
        errors.push(
          `Bloque de código #${i + 1} (${srcBlock.lang}) alteró líneas ejecutables (no solo comentarios).`,
        );
      } else {
        warnings.push(
          `Bloque de código #${i + 1} (${srcBlock.lang}): solo cambiaron comentarios; líneas ejecutables verificadas idénticas.`,
        );
      }
    }
  }

  // 2. Imports / Exports MDX
  const srcMdx = extractMdxImportsExports(srcText, sourceDir);
  const tgtMdx = extractMdxImportsExports(tgtText, targetDir);
  if (JSON.stringify(srcMdx.normalized) !== JSON.stringify(tgtMdx.normalized)) {
    errors.push(
      `Sentencias import/export MDX no coinciden tras resolver rutas (origen=${srcMdx.normalized.length}, destino=${tgtMdx.normalized.length}).`,
    );
  }
  for (const relImport of tgtMdx.relativePaths) {
    const resolvedImport = resolve(
      targetDir,
      splitHrefParts(relImport).pathPart,
    );
    if (!existsSync(resolvedImport)) {
      errors.push(
        `Import MDX relativo roto en destino: "${relImport}" (resuelve a ${toPosix(relative(repoRoot, resolvedImport))})`,
      );
    }
  }

  // 3. Claves de frontmatter
  const srcKeys = extractFrontmatterKeys(srcText);
  const tgtKeys = extractFrontmatterKeys(tgtText);
  if (JSON.stringify(srcKeys) !== JSON.stringify(tgtKeys)) {
    errors.push(
      `Claves de frontmatter distintas: origen=[${srcKeys.join(", ")}] vs destino=[${tgtKeys.join(", ")}]`,
    );
  }

  // 4. Reglas de GLOSSARY.md (DNT y términos prohibidos "Evitar")
  const { dntTerms, forbiddenTerms } = await extractGlossaryRules(glossary);
  for (const term of dntTerms) {
    if (containsTerm(srcText, term) && !containsTerm(tgtText, term)) {
      errors.push(`Término DNT ausente o alterado en destino: "${term}"`);
    }
  }
  const tgtProse = stripProseOnly(tgtText);
  for (const term of forbiddenTerms) {
    if (containsTerm(tgtProse, term, true)) {
      const msg = `Término prohibido ("Evitar" en glosario) detectado en prosa destino: "${term}"`;
      if (strictGlossary) errors.push(msg);
      else warnings.push(msg);
    }
  }

  // 5. Existencia de rutas relativas en destino (con tolerancia batch-aware para Markdown pendiente)
  for (const link of extractAllRelativeLinks(tgtText)) {
    const { pathPart } = splitHrefParts(link.href);
    if (!pathPart) continue;
    const resolvedInTarget = resolveMarkdownTarget(targetDir, pathPart);
    if (resolvedInTarget) continue;

    const resolvedInSource = resolveMarkdownTarget(sourceDir, pathPart);
    if (
      resolvedInSource &&
      isMarkdownTarget(resolve(sourceDir, pathPart), authorizedAbsRoots)
    ) {
      warnings.push(
        `Enlace [${link.kind}] apunta a "${link.href}", cuyo origen existe pero su traducción aún no está en disco (posible archivo pendiente en otro lote).`,
      );
      continue;
    }

    errors.push(
      `Ruta relativa rota [${link.kind}] en destino: "${link.href}" (resuelve a ${toPosix(relative(repoRoot, resolve(targetDir, pathPart)))})`,
    );
  }

  const ok = errors.length === 0;
  console.log(
    JSON.stringify({ ok, source, target, errors, warnings }, null, 2),
  );
  if (!ok) process.exit(2);
}

// --- Subcomando 5: update-manifest ---

async function cmdUpdateManifest(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const source = String(flags.source || "");
  const glossaryPath = resolveInRepo(
    repoRoot,
    String(flags.glossary || DEFAULT_GLOSSARY),
  );
  const manifestPath = resolveInRepo(
    repoRoot,
    String(flags.manifest || MANIFEST_FILE),
  );

  if (!source) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts update-manifest --source docs/a.md [--repo .] [--es es/docs/a.md] [--en en/docs/a.md] [--glossary GLOSSARY.md] [--manifest .translate-manifest.json]",
    );
    process.exit(1);
  }

  const absSource = resolveInRepo(repoRoot, source);
  const relSource = toPosix(relative(repoRoot, absSource));
  const manifest = await loadManifest(manifestPath);

  const entry: ManifestEntry = {
    sourceHash: await sha256File(absSource),
    updatedAt: new Date().toISOString(),
  };
  if (flags.es) {
    const absEs = resolveInRepo(repoRoot, String(flags.es));
    if (existsSync(absEs)) {
      entry.esPath = toPosix(relative(repoRoot, absEs));
      entry.esHash = await sha256File(absEs);
    }
  }
  if (flags.en) {
    const absEn = resolveInRepo(repoRoot, String(flags.en));
    if (existsSync(absEn)) {
      entry.enPath = toPosix(relative(repoRoot, absEn));
      entry.enHash = await sha256File(absEn);
    }
  }

  manifest.version = 2;
  if (existsSync(glossaryPath)) {
    manifest.glossaryPath = toPosix(relative(repoRoot, glossaryPath));
    manifest.glossaryHash = await sha256File(glossaryPath);
  }
  manifest.files[relSource] = entry;
  manifest.files = sortManifestFiles(manifest.files);

  await Bun.write(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        updated: relSource,
        manifest: toPosix(relative(repoRoot, manifestPath)),
        glossaryHash: manifest.glossaryHash ?? null,
        entry,
      },
      null,
      2,
    ),
  );
}

// --- Entrypoint ---

if (import.meta.main) {
  const { command, flags } = parseArgs(Bun.argv.slice(2));

  switch (command) {
    case "check-gitignore":
      await cmdCheckGitignore(flags);
      break;
    case "plan":
      await cmdPlan(flags);
      break;
    case "fix-links":
      await cmdFixLinks(flags);
      break;
    case "verify":
      await cmdVerify(flags);
      break;
    case "update-manifest":
      await cmdUpdateManifest(flags);
      break;
    default:
      console.error(
        "Comandos disponibles: check-gitignore | plan | fix-links | verify | update-manifest",
      );
      process.exit(1);
  }
}
