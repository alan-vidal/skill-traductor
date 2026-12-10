#!/usr/bin/env bun
/**
 * scripts/translate-tools.ts (v1.0.0)
 * Utilidad CLI exclusiva para Bun que apoya a skill-traductor (SKILL.md):
 *   1. check-gitignore -> Verifica que .gitignore excluya carpetas locales de skills/locks
 *   2. init-glossary   -> Crea GLOSSARY.md en el repo destino desde la plantilla base
 *   3. plan            -> Detecta archivos nuevos/modificados/destino, framework i18n y cambios en GLOSSARY.md
 *   4. fix-links       -> Repara rutas relativas (inline, referencia, HTML img/source/a e imports/exports MDX)
 *   5. verify          -> Verifica código ejecutable, imports MDX, frontmatter, DNT, términos prohibidos y rutas (--all para lotes)
 *   6. update-manifest -> Registra hashes SHA-256 ordenados y glossaryHash tras aprobación final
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
const PROTECTED_FRONTMATTER_KEYS = new Set([
  "id",
  "slug",
  "tags",
  "sidebar_position",
  "permalink",
]);
const DEFAULT_TRANSLATION_OUTPUT_DIRS = ["en", "es"];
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
  const [first, ...restRaw] = argv;
  let command = first;
  let rest = restRaw;
  if (first && first.startsWith("-")) {
    command = undefined;
    rest = argv;
  }
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
    } else if (token === "-v" || token === "--version") {
      flags.version = true;
    } else if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("-")) {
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

function walkMarkdown(
  targetPath: string,
  results: string[] = [],
  excludedAbsDirs: Set<string> = new Set(),
): string[] {
  const abs = normalize(resolve(targetPath));
  if (!existsSync(abs)) return results;
  if (excludedAbsDirs.has(abs)) return results;
  const stat = statSync(abs);
  if (stat.isFile()) {
    if (MARKDOWN_EXTS.has(extname(abs).toLowerCase())) results.push(abs);
    return results;
  }
  for (const entry of readdirSync(abs)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    walkMarkdown(join(abs, entry), results, excludedAbsDirs);
  }
  return results;
}

function toPosix(p: string): string {
  return p.split("\\").join("/");
}

function detectI18nMarkers(repoRoot: string): string[] {
  return I18N_MARKERS.filter((marker) => existsSync(join(repoRoot, marker)));
}

function suggestI18nTargetPatterns(markers: string[]): Record<string, string> {
  const suggestions: Record<string, string> = {};
  for (const marker of markers) {
    if (marker.startsWith("docusaurus.config")) {
      suggestions[marker] = "i18n/<lang>/docusaurus-plugin-content-docs/current/<ruta>";
    } else if (marker.startsWith("astro.config")) {
      suggestions[marker] = "src/content/docs/<lang>/<ruta> (o <lang>/<ruta>)";
    } else if (marker.startsWith(".vitepress/")) {
      suggestions[marker] = "<lang>/<ruta>";
    } else if (marker.startsWith("next.config")) {
      suggestions[marker] = "<ruta>.<lang>.mdx (Nextra) o <lang>/<ruta>";
    } else if (marker.startsWith("hugo.")) {
      suggestions[marker] = "content/<lang>/<ruta> (o <ruta>.<lang>.md)";
    } else if (marker === "i18n" || marker === "locales") {
      suggestions[marker] = `${marker}/<lang>/<ruta>`;
    }
  }
  return suggestions;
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

export function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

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

export function extractFrontmatterProtectedValues(
  content: string,
): Record<string, string> {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const result: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const keyMatch = lines[i].match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!keyMatch) continue;
    const [, key, rawVal] = keyMatch;
    if (!PROTECTED_FRONTMATTER_KEYS.has(key)) continue;

    let val = rawVal.trim();
    if (!val) {
      const listItems: string[] = [];
      let j = i + 1;
      while (j < lines.length && /^\s+-\s+/.test(lines[j])) {
        listItems.push(lines[j].trim());
        j++;
      }
      if (listItems.length > 0) {
        val = listItems.join(" | ");
        i = j - 1;
      }
    }
    result[key] = val;
  }
  return result;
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

export function extractExecutableSignature(
  block: CodeBlock,
  allowTitleDiff = false,
): {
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

  const normalizedOpenLine = allowTitleDiff
    ? block.openLine
        .trim()
        .replace(/\s+title=(?:"[^"]*"|'[^']*')/g, "")
        .trim()
    : block.openLine.trim();

  return {
    style,
    signature: [
      normalizedOpenLine,
      ...executableLines,
      block.closeLine.trim(),
    ].join("\n"),
  };
}

function normalizeMdxImportExport(statement: string, baseDir: string): string {
  const collapsed = statement.replace(/\s+/g, " ").trim();
  const match = collapsed.match(
    /^((?:import|export)\s+[\s\S]*?\s+from\s+)(["'])(\.\.?\/[^"']+)\2(.*)$/,
  );
  if (!match) return collapsed;
  const [, prefix, quote, relPath, suffix] = match;
  const resolved = toPosix(resolve(baseDir, relPath));
  return `${prefix}${quote}${resolved}${quote}${suffix}`;
}

function extractMdxImportsExports(
  content: string,
  baseDir: string,
): { normalized: string[]; relativePaths: string[] } {
  const stripped = stripFencedCode(stripFrontmatter(content));
  const normalized: string[] = [];
  const relativePaths: string[] = [];
  const lines = stripped.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!/^(import|export)\s+/.test(trimmed)) continue;

    let stmt = trimmed;
    const isSingleLineSideEffect = /^import\s+["'][^"']+["'];?$/.test(stmt);
    const hasFromClause = /\sfrom\s+["'][^"']+["']/.test(stmt);

    if (!isSingleLineSideEffect && !hasFromClause && !stmt.endsWith(";")) {
      while (i + 1 < lines.length) {
        i++;
        const nextLine = lines[i].trim();
        stmt += " " + nextLine;
        if (/\sfrom\s+["'][^"']+["']/.test(stmt) || nextLine.endsWith(";")) {
          break;
        }
      }
    }

    normalized.push(normalizeMdxImportExport(stmt, baseDir));
    const relMatch = stmt.match(/\sfrom\s+["'](\.\.?\/[^"']+)["']/);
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
    /##\s*(?:1\.\s*)?Términos DNT[\s\S]*?(?=\n##\s|$)/i,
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
    /##\s*(?:2\.\s*)?Mapeo Terminológico[\s\S]*?(?=\n##\s|$)/i,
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
        for (const candidate of avoidCell.split(/[,;]/).map((s) => s.trim())) {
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
    /##\s*(?:3\.\s*)?Falsos Amigos[\s\S]*?(?=\n##\s|$)/i,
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
        for (const candidate of avoidCell.split(/[,;]/).map((s) => s.trim())) {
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
  const withoutFences = stripFencedCode(stripFrontmatter(content));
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

function stripDntSearchSurface(content: string): string {
  return stripFencedCode(stripFrontmatter(content)).replace(
    /https?:\/\/[^\s)>\]"']+/gi,
    " ",
  );
}

function containsTerm(
  haystack: string,
  term: string,
  caseInsensitive = false,
): boolean {
  const flags = caseInsensitive ? "i" : "";
  if (/^[A-Za-z0-9_.-]+$/.test(term)) {
    return new RegExp(
      `(?<![A-Za-z0-9_.-])${escapeRegExp(term)}(?![A-Za-z0-9_.-])`,
      flags,
    ).test(haystack);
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

// --- Subcomando 2: init-glossary ---

async function cmdInitGlossary(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const targetPath = resolveInRepo(
    repoRoot,
    String(flags.glossary || DEFAULT_GLOSSARY),
  );
  const force = Boolean(flags.force);
  const templatePath = resolve(
    import.meta.dir,
    "../references/GLOSSARY.template.md",
  );

  if (!existsSync(templatePath)) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          error: `No se encontró la plantilla en ${templatePath}`,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  if (existsSync(targetPath) && !force) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          skipped: true,
          glossary: toPosix(relative(repoRoot, targetPath)),
          error: "GLOSSARY.md ya existe. Usa --force para sobrescribir.",
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const templateContent = await Bun.file(templatePath).text();
  await Bun.write(targetPath, templateContent);

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: force ? "OVERWRITTEN" : "CREATED",
        glossary: toPosix(relative(repoRoot, targetPath)),
      },
      null,
      2,
    ),
  );
}

// --- Subcomando 3: plan (detección incremental + destino + i18n + glossaryHash) ---

async function cmdPlan(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const rootsRaw = String(flags.roots || "");
  if (!rootsRaw) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts plan --roots docs,prompts [--repo .] [--glossary GLOSSARY.md] [--manifest .translate-manifest.json] [--exclude dir1,dir2] [--force]",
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
    .map((r) => normalize(resolveInRepo(repoRoot, r)));

  const excludedAbsDirs = new Set<string>();
  for (const outDir of DEFAULT_TRANSLATION_OUTPUT_DIRS) {
    const absOut = normalize(resolve(repoRoot, outDir));
    const explicitlyRequested = roots.some(
      (r) => r === absOut || r.startsWith(absOut + "/") || r.startsWith(absOut + "\\"),
    );
    if (!explicitlyRequested) {
      excludedAbsDirs.add(absOut);
    }
  }
  if (flags.exclude) {
    for (const ex of String(flags.exclude)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      excludedAbsDirs.add(normalize(resolveInRepo(repoRoot, ex)));
    }
  }

  const files = [
    ...new Set(roots.flatMap((r) => walkMarkdown(r, [], excludedAbsDirs))),
  ].sort();
  const summary: Array<{ file: string; status: string; detail?: string }> = [];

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
      const targetChecks: Array<{ path?: string; hash?: string }> = [];
      if (prev.enPath) targetChecks.push({ path: prev.enPath, hash: prev.enHash });
      if (prev.esPath) targetChecks.push({ path: prev.esPath, hash: prev.esHash });

      let targetIssue: { status: string; detail: string } | null = null;
      for (const tc of targetChecks) {
        if (!tc.path) continue;
        const absTgt = resolveInRepo(repoRoot, tc.path);
        if (!existsSync(absTgt)) {
          targetIssue = {
            status: "TARGET_MISSING",
            detail: `Falta traducción registrada en ${tc.path}`,
          };
          break;
        }
        if (tc.hash && (await sha256File(absTgt)) !== tc.hash) {
          targetIssue = {
            status: "TARGET_MODIFIED",
            detail: `Traducción editada manualmente en ${tc.path}`,
          };
          break;
        }
      }

      if (targetIssue) {
        summary.push({
          file: rel,
          status: targetIssue.status,
          detail: targetIssue.detail,
        });
      } else {
        summary.push({ file: rel, status: "SKIPPED (unchanged)" });
      }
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
  const i18nSuggestions = suggestI18nTargetPatterns(i18nDetected);

  console.log(
    JSON.stringify(
      {
        repo: repoRoot,
        i18nDetected,
        ...(Object.keys(i18nSuggestions).length > 0 ? { i18nSuggestions } : {}),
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
  if (!existsSync(absTarget)) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          target,
          error: `No se encontró el archivo destino: ${target}`,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }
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
  let inMdxImportExport = false;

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

    const trimmed = line.trim();
    if (/^(?:import|export)\s+/.test(trimmed)) {
      inMdxImportExport = true;
    }

    if (inMdxImportExport) {
      const mdxFromMatch = line.match(
        /^(.*?\bfrom\s+)(["'])(\.\.?\/[^"']+)\2(.*)$/,
      );
      if (mdxFromMatch) {
        inMdxImportExport = false;
        const [, prefix, quote, rawPath, suffix] = mdxFromMatch;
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
        return line;
      }
      if (trimmed.endsWith(";") || /^import\s+["'][^"']+["'];?$/.test(trimmed)) {
        inMdxImportExport = false;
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

// --- Subcomando 5: verify (código ejecutable + MDX + frontmatter + DNT + Evitar + rutas batch-aware) ---

async function verifyPair(params: {
  repoRoot: string;
  source: string;
  target: string;
  glossary: string;
  allowCommentDiff: boolean;
  strictGlossary: boolean;
  rootsRaw: string;
}): Promise<{
  ok: boolean;
  source: string;
  target: string;
  errors: string[];
  warnings: string[];
}> {
  const {
    repoRoot,
    source,
    target,
    glossary,
    allowCommentDiff,
    strictGlossary,
    rootsRaw,
  } = params;

  const absSource = resolveInRepo(repoRoot, source);
  const absTarget = resolveInRepo(repoRoot, target);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!existsSync(absSource)) {
    errors.push(`No se encontró el archivo origen: ${source}`);
  }
  if (!existsSync(absTarget)) {
    errors.push(`No se encontró el archivo destino: ${target}`);
  }
  if (errors.length > 0) {
    return { ok: false, source, target, errors, warnings };
  }

  const sourceDir = dirname(absSource);
  const targetDir = dirname(absTarget);
  const authorizedAbsRoots = rootsRaw
    ? rootsRaw
        .split(",")
        .map((r) => normalize(resolveInRepo(repoRoot, r.trim())))
    : [normalize(sourceDir)];

  const srcText = await Bun.file(absSource).text();
  const tgtText = await Bun.file(absTarget).text();

  // 1. Bloques de código
  const srcFenced = extractFencedCodeBlocks(srcText);
  const tgtFenced = extractFencedCodeBlocks(tgtText);
  if (srcFenced.unclosedFence) {
    errors.push("El archivo origen tiene un bloque de código cercado sin cerrar.");
  }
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

      const srcExec = extractExecutableSignature(srcBlock, true);
      const tgtExec = extractExecutableSignature(tgtBlock, true);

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

  // 3. Claves y valores protegidos de frontmatter
  const srcKeys = extractFrontmatterKeys(srcText);
  const tgtKeys = extractFrontmatterKeys(tgtText);
  if (JSON.stringify(srcKeys) !== JSON.stringify(tgtKeys)) {
    errors.push(
      `Claves de frontmatter distintas: origen=[${srcKeys.join(", ")}] vs destino=[${tgtKeys.join(", ")}]`,
    );
  }
  const srcProtected = extractFrontmatterProtectedValues(srcText);
  const tgtProtected = extractFrontmatterProtectedValues(tgtText);
  for (const [k, srcVal] of Object.entries(srcProtected)) {
    if (k in tgtProtected && tgtProtected[k] !== srcVal) {
      errors.push(
        `Valor protegido de frontmatter "${k}" alterado: origen="${srcVal}" vs destino="${tgtProtected[k]}"`,
      );
    }
  }

  // 4. Reglas de GLOSSARY.md (DNT y términos prohibidos "Evitar")
  const { dntTerms, forbiddenTerms } = await extractGlossaryRules(glossary);
  const srcDntSurface = stripDntSearchSurface(srcText);
  const tgtDntSurface = stripDntSearchSurface(tgtText);
  for (const term of dntTerms) {
    if (
      containsTerm(srcDntSurface, term) &&
      !containsTerm(tgtDntSurface, term)
    ) {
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

  return { ok: errors.length === 0, source, target, errors, warnings };
}

async function cmdVerify(flags: Record<string, string | boolean>) {
  const repoRoot = resolve(String(flags.repo || process.cwd()));
  const source = String(flags.source || "");
  const target = String(flags.target || "");
  const all = Boolean(flags.all);
  const glossary = resolveInRepo(
    repoRoot,
    String(flags.glossary || DEFAULT_GLOSSARY),
  );
  const manifestPath = resolveInRepo(
    repoRoot,
    String(flags.manifest || MANIFEST_FILE),
  );
  const allowCommentDiff = Boolean(flags["allow-comment-diff"]);
  const strictGlossary = Boolean(flags["strict-glossary"]);
  const rootsRaw = String(flags.roots || "");

  if (all) {
    const manifest = await loadManifest(manifestPath);
    const pairs: Array<{ source: string; target: string }> = [];
    for (const [srcRel, entry] of Object.entries(manifest.files)) {
      if (entry.enPath) pairs.push({ source: srcRel, target: entry.enPath });
      if (entry.esPath) pairs.push({ source: srcRel, target: entry.esPath });
    }
    const results = [];
    for (const pair of pairs) {
      results.push(
        await verifyPair({
          repoRoot,
          source: pair.source,
          target: pair.target,
          glossary,
          allowCommentDiff,
          strictGlossary,
          rootsRaw,
        }),
      );
    }
    const failed = results.filter((r) => !r.ok).length;
    const ok = failed === 0;
    console.log(
      JSON.stringify(
        {
          ok,
          mode: "BATCH",
          total: results.length,
          passed: results.length - failed,
          failed,
          results,
        },
        null,
        2,
      ),
    );
    if (!ok) process.exit(2);
    return;
  }

  if (!source || !target) {
    console.error(
      "Uso: bun run scripts/translate-tools.ts verify --source docs/a.md --target en/docs/a.md [--repo .] [--glossary GLOSSARY.md] [--roots docs] [--allow-comment-diff] [--strict-glossary]\n       bun run scripts/translate-tools.ts verify --all [--repo .] [--manifest .translate-manifest.json] [--glossary GLOSSARY.md] [--roots docs]",
    );
    process.exit(1);
  }

  const result = await verifyPair({
    repoRoot,
    source,
    target,
    glossary,
    allowCommentDiff,
    strictGlossary,
    rootsRaw,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(2);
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
  if (!existsSync(absSource)) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          source,
          error: `No se encontró el archivo origen: ${source}`,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }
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

function printCliHelp() {
  console.log(
    [
      "Uso: bun run scripts/translate-tools.ts <comando> [opciones]",
      "",
      "Comandos:",
      "  check-gitignore   Verifica o escribe exclusiones en .gitignore",
      "  init-glossary     Crea GLOSSARY.md desde la plantilla base",
      "  plan              Detecta i18n, cambios en GLOSSARY.md y archivos pendientes",
      "  fix-links         Recalcula rutas relativas en el archivo destino",
      "  verify            Valida código, MDX, frontmatter, glosario y enlaces (--all para lote)",
      "  update-manifest   Registra hashes SHA-256 en .translate-manifest.json",
      "",
      "Opciones globales:",
      "  -h, --help        Muestra esta ayuda",
      "  -v, --version     Muestra la versión del CLI",
    ].join("\n"),
  );
}

async function getCliVersion(): Promise<string> {
  const pkgPath = resolve(import.meta.dir, "../package.json");
  if (existsSync(pkgPath)) {
    const pkg = (await Bun.file(pkgPath).json()) as { version?: string };
    if (pkg.version) return pkg.version;
  }
  return "1.0.0";
}

if (import.meta.main) {
  const { command, flags } = parseArgs(Bun.argv.slice(2));

  if (flags.version) {
    console.log(await getCliVersion());
    process.exit(0);
  }

  if (flags.help || (!command && Object.keys(flags).length === 0)) {
    printCliHelp();
    process.exit(0);
  }

  switch (command) {
    case "check-gitignore":
      await cmdCheckGitignore(flags);
      break;
    case "init-glossary":
      await cmdInitGlossary(flags);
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
        "Comandos disponibles: check-gitignore | init-glossary | plan | fix-links | verify | update-manifest",
      );
      process.exit(1);
  }
}
