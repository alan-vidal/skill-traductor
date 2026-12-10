import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT_PATH = resolve(import.meta.dir, "../scripts/translate-tools.ts");
const tempDirs: string[] = [];

function createTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "skill-traductor-test-"));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[]) {
  const proc = Bun.spawnSync(["bun", "run", SCRIPT_PATH, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("translate-tools CLI", () => {
  test("check-gitignore reports missing patterns and writes them with --write", () => {
    const repo = createTempRepo();
    writeFileSync(join(repo, ".gitignore"), "node_modules/\n");

    const checkRes = runCli(["check-gitignore", "--repo", repo]);
    expect(checkRes.exitCode).toBe(2);
    const checkJson = JSON.parse(checkRes.stdout);
    expect(checkJson.ok).toBe(false);
    expect(checkJson.missing).toContain(".agents/");

    const writeRes = runCli([
      "check-gitignore",
      "--repo",
      repo,
      "--write",
      "--ignore-manifest",
    ]);
    expect(writeRes.exitCode).toBe(0);
    const writeJson = JSON.parse(writeRes.stdout);
    expect(writeJson.ok).toBe(true);
    expect(writeJson.added).toContain(".translate-manifest.json");

    const recheckRes = runCli(["check-gitignore", "--repo", repo]);
    expect(recheckRes.exitCode).toBe(0);
  });

  test("plan detects i18n, NEW, SKIPPED, MODIFIED, and glossary changes", () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(repo, "docusaurus.config.ts"), "export default {};\n");
    writeFileSync(join(repo, "docs/intro.md"), "# Hola\n");
    writeFileSync(
      join(repo, "GLOSSARY.md"),
      "## 1. Términos DNT\n| `Bun` | Herramienta | CLI |\n## 2. Mapeo Terminológico\n",
    );

    const plan1 = runCli(["plan", "--repo", repo, "--roots", "docs"]);
    expect(plan1.exitCode).toBe(0);
    const json1 = JSON.parse(plan1.stdout);
    expect(json1.i18nDetected).toContain("docusaurus.config.ts");
    expect(json1.pending).toEqual([{ file: "docs/intro.md", status: "NEW" }]);
    expect(json1.glossary.status).toBe("INITIAL");

    mkdirSync(join(repo, "en/docs"), { recursive: true });
    writeFileSync(join(repo, "en/docs/intro.md"), "# Hello\n");
    const upd = runCli([
      "update-manifest",
      "--repo",
      repo,
      "--source",
      "docs/intro.md",
      "--en",
      "en/docs/intro.md",
    ]);
    expect(upd.exitCode).toBe(0);

    const plan2 = runCli(["plan", "--repo", repo, "--roots", "docs"]);
    const json2 = JSON.parse(plan2.stdout);
    expect(json2.pending).toEqual([]);
    expect(json2.skipped).toEqual([
      { file: "docs/intro.md", status: "SKIPPED (unchanged)" },
    ]);
    expect(json2.glossary.status).toBe("UNCHANGED");

    writeFileSync(
      join(repo, "GLOSSARY.md"),
      "## 1. Términos DNT\n| `Bun` | Herramienta | CLI updated |\n## 2. Mapeo Terminológico\n",
    );
    const plan3 = runCli(["plan", "--repo", repo, "--roots", "docs"]);
    const json3 = JSON.parse(plan3.stdout);
    expect(json3.glossary.status).toBe("CHANGED");
    expect(json3.glossary.notice).toContain("Modo B");
  });

  test("fix-links recalculates asset paths while preserving mirror markdown links", () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    mkdirSync(join(repo, "assets"), { recursive: true });
    mkdirSync(join(repo, "en/docs"), { recursive: true });

    writeFileSync(join(repo, "assets/logo.png"), "png");
    writeFileSync(join(repo, "docs/other.md"), "# Other\n");
    writeFileSync(join(repo, "docs/guide.md"), "# Guide\n");

    const targetContent = [
      "import logo from '../assets/logo.png';",
      "",
      "See [other](./other.md) and [extless](./other).",
      "![Logo](../assets/logo.png)",
      "`../assets/logo.png`",
      "```md",
      "![Ignore](../assets/logo.png)",
      "```",
    ].join("\r\n");
    writeFileSync(join(repo, "en/docs/guide.md"), targetContent);

    const res = runCli([
      "fix-links",
      "--repo",
      repo,
      "--source",
      "docs/guide.md",
      "--target",
      "en/docs/guide.md",
      "--roots",
      "docs",
      "--write",
    ]);
    expect(res.exitCode).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json.mode).toBe("WRITTEN");
    expect(json.changesCount).toBe(2);

    const updated = Bun.file(join(repo, "en/docs/guide.md")).text();
    return updated.then((text) => {
      expect(text).toContain("import logo from '../../assets/logo.png';");
      expect(text).toContain("![Logo](../../assets/logo.png)");
      expect(text).toContain("[other](./other.md)");
      expect(text).toContain("[extless](./other)");
      expect(text).toContain("`../assets/logo.png`");
      expect(text).toContain("![Ignore](../assets/logo.png)");
      expect(text).toContain("\r\n");
    });
  });

  test("verify validates code blocks, comments, DNT, Evitar terms, and batch-aware links", () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    mkdirSync(join(repo, "en/docs"), { recursive: true });

    writeFileSync(
      join(repo, "GLOSSARY.md"),
      [
        "## 1. Términos DNT",
        "| Término exacto | Categoría | Notas |",
        "| --- | --- | --- |",
        "| `Bun` | CLI | Exacto |",
        "",
        "## 2. Mapeo Terminológico",
        "| Español | en-US | en-GB | Evitar | Notas |",
        "| --- | --- | --- | --- | --- |",
        "| soporte | support | support | `seamless` | Evitar buzzword |",
        "",
        "## 3. Falsos Amigos",
      ].join("\n"),
    );

    writeFileSync(join(repo, "docs/pending.md"), "# Pending\n");
    writeFileSync(
      join(repo, "docs/a.md"),
      [
        "---",
        "id: doc-a",
        "title: Hola",
        "---",
        "Usa `Bun` con [siguiente](./pending.md).",
        "",
        "```ts",
        "// comentario original",
        "const x = 1;",
        "```",
      ].join("\n"),
    );

    writeFileSync(
      join(repo, "en/docs/a.md"),
      [
        "---",
        "id: doc-a",
        "title: Hello",
        "---",
        "Use `Bun` for a seamless flow with [next](./pending.md).",
        "",
        "```ts",
        "// translated comment",
        "const x = 1;",
        "```",
      ].join("\n"),
    );

    // Without --allow-comment-diff -> fails
    const failNoComment = runCli([
      "verify",
      "--repo",
      repo,
      "--source",
      "docs/a.md",
      "--target",
      "en/docs/a.md",
      "--roots",
      "docs",
    ]);
    expect(failNoComment.exitCode).toBe(2);

    // With --allow-comment-diff -> passes with warnings (comment diff + Evitar + pending batch link)
    const passWithWarnings = runCli([
      "verify",
      "--repo",
      repo,
      "--source",
      "docs/a.md",
      "--target",
      "en/docs/a.md",
      "--roots",
      "docs",
      "--allow-comment-diff",
    ]);
    expect(passWithWarnings.exitCode).toBe(0);
    const jsonPass = JSON.parse(passWithWarnings.stdout);
    expect(jsonPass.warnings.length).toBe(3);

    // With --strict-glossary -> fails due to 'seamless'
    const failStrict = runCli([
      "verify",
      "--repo",
      repo,
      "--source",
      "docs/a.md",
      "--target",
      "en/docs/a.md",
      "--roots",
      "docs",
      "--allow-comment-diff",
      "--strict-glossary",
    ]);
    expect(failStrict.exitCode).toBe(2);
    const jsonStrict = JSON.parse(failStrict.stdout);
    expect(jsonStrict.errors.some((e: string) => e.includes("seamless"))).toBe(
      true,
    );
  });

  test("supports --help, --version, init-glossary, and structured JSON errors", () => {
    const helpRes = runCli(["--help"]);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain("init-glossary");

    const verRes = runCli(["--version"]);
    expect(verRes.exitCode).toBe(0);
    expect(verRes.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);

    const repo = createTempRepo();
    const init1 = runCli(["init-glossary", "--repo", repo]);
    expect(init1.exitCode).toBe(0);
    expect(JSON.parse(init1.stdout).mode).toBe("CREATED");

    const init2 = runCli(["init-glossary", "--repo", repo]);
    expect(init2.exitCode).toBe(2);
    expect(JSON.parse(init2.stdout).skipped).toBe(true);

    const init3 = runCli(["init-glossary", "--repo", repo, "--force"]);
    expect(init3.exitCode).toBe(0);
    expect(JSON.parse(init3.stdout).mode).toBe("OVERWRITTEN");

    const missingTarget = runCli([
      "fix-links",
      "--repo",
      repo,
      "--source",
      "docs/missing.md",
      "--target",
      "en/docs/missing.md",
    ]);
    expect(missingTarget.exitCode).toBe(1);
    expect(JSON.parse(missingTarget.stdout).ok).toBe(false);
  });

  test("plan excludes en/es on root scan and detects TARGET_MODIFIED and TARGET_MISSING", () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    mkdirSync(join(repo, "en/docs"), { recursive: true });
    writeFileSync(join(repo, "astro.config.mjs"), "export default {};\n");
    writeFileSync(join(repo, "docs/guide.md"), "# Guía\n");
    writeFileSync(join(repo, "en/docs/guide.md"), "# Guide\n");

    runCli([
      "update-manifest",
      "--repo",
      repo,
      "--source",
      "docs/guide.md",
      "--en",
      "en/docs/guide.md",
    ]);

    // Scanning "." should NOT treat en/docs/guide.md as NEW
    const planOk = runCli(["plan", "--repo", repo, "--roots", "."]);
    expect(planOk.exitCode).toBe(0);
    const jsonOk = JSON.parse(planOk.stdout);
    expect(jsonOk.total).toBe(1);
    expect(jsonOk.pending).toEqual([]);
    expect(jsonOk.i18nSuggestions["astro.config.mjs"]).toBeDefined();

    // Manual edit to target -> TARGET_MODIFIED
    writeFileSync(join(repo, "en/docs/guide.md"), "# Guide edited\n");
    const planMod = runCli(["plan", "--repo", repo, "--roots", "docs"]);
    expect(JSON.parse(planMod.stdout).pending).toEqual([
      {
        file: "docs/guide.md",
        status: "TARGET_MODIFIED",
        detail: "Traducción editada manualmente en en/docs/guide.md",
      },
    ]);

    // Deleted target -> TARGET_MISSING
    rmSync(join(repo, "en/docs/guide.md"));
    const planMissing = runCli(["plan", "--repo", repo, "--roots", "docs"]);
    expect(JSON.parse(planMissing.stdout).pending).toEqual([
      {
        file: "docs/guide.md",
        status: "TARGET_MISSING",
        detail: "Falta traducción registrada en en/docs/guide.md",
      },
    ]);
  });

  test("fix-links recalculates multiline MDX component imports and assets with query/hash", async () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    mkdirSync(join(repo, "components"), { recursive: true });
    mkdirSync(join(repo, "assets"), { recursive: true });
    mkdirSync(join(repo, "en/docs"), { recursive: true });

    writeFileSync(join(repo, "components/Card.tsx"), "export const Card = () => null;\n");
    writeFileSync(join(repo, "assets/diagram.svg"), "<svg/>\n");
    writeFileSync(join(repo, "docs/page.mdx"), "# Page\n");
    writeFileSync(
      join(repo, "en/docs/page.mdx"),
      [
        "import {",
        "  Card,",
        "  Badge",
        "} from '../components/Card.tsx';",
        "",
        "![Diagram](../assets/diagram.svg?v=2#top)",
      ].join("\n"),
    );

    const res = runCli([
      "fix-links",
      "--repo",
      repo,
      "--source",
      "docs/page.mdx",
      "--target",
      "en/docs/page.mdx",
      "--roots",
      "docs",
      "--write",
    ]);
    expect(res.exitCode).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json.changesCount).toBe(2);

    const updated = await Bun.file(join(repo, "en/docs/page.mdx")).text();
    expect(updated).toContain("} from '../../components/Card.tsx';");
    expect(updated).toContain("![Diagram](../../assets/diagram.svg?v=2#top)");
  });

  test("verify checks protected frontmatter values, fence title, DNT with dots, Evitar with slash, unclosedFence, and --all batch", () => {
    const repo = createTempRepo();
    mkdirSync(join(repo, "docs"), { recursive: true });
    mkdirSync(join(repo, "en/docs"), { recursive: true });

    writeFileSync(
      join(repo, "GLOSSARY.md"),
      [
        "## Términos DNT",
        "| Término | Categoría |",
        "| --- | --- |",
        "| `Next.js` | Framework |",
        "",
        "## Mapeo Terminológico",
        "| Español | en-US | en-GB | Evitar | Notas |",
        "| --- | --- | --- | --- | --- |",
        "| entrada/salida | I/O | I/O | `input/output` | Usar I/O |",
      ].join("\n"),
    );

    writeFileSync(
      join(repo, "docs/doc.md"),
      [
        "---",
        "id: my-doc",
        "slug: /my-doc",
        "title: Guía",
        "---",
        "Usa Next.js para entrada/salida.",
        "",
        '```sql title="Consulta"',
        "-- comentario",
        "SELECT 1;",
        "```",
      ].join("\n"),
    );

    // Valid translation with translated fence title & SQL comment
    writeFileSync(
      join(repo, "en/docs/doc.md"),
      [
        "---",
        "id: my-doc",
        "slug: /my-doc",
        "title: Guide",
        "---",
        "Use Next.js for I/O.",
        "",
        '```sql title="Query"',
        "-- comment",
        "SELECT 1;",
        "```",
      ].join("\n"),
    );

    const okRes = runCli([
      "verify",
      "--repo",
      repo,
      "--source",
      "docs/doc.md",
      "--target",
      "en/docs/doc.md",
      "--roots",
      "docs",
      "--allow-comment-diff",
    ]);
    expect(okRes.exitCode).toBe(0);

    // Update manifest and test verify --all
    runCli([
      "update-manifest",
      "--repo",
      repo,
      "--source",
      "docs/doc.md",
      "--en",
      "en/docs/doc.md",
    ]);
    const batchOk = runCli([
      "verify",
      "--repo",
      repo,
      "--all",
      "--roots",
      "docs",
      "--allow-comment-diff",
    ]);
    expect(batchOk.exitCode).toBe(0);
    expect(JSON.parse(batchOk.stdout).passed).toBe(1);

    // Alter protected frontmatter + use forbidden 'input/output' + unclosed fence
    writeFileSync(
      join(repo, "en/docs/doc.md"),
      [
        "---",
        "id: altered-id",
        "slug: /my-doc",
        "title: Guide",
        "---",
        "Use Next.js for input/output.",
        "",
        "```sql",
        "SELECT 1;",
      ].join("\n"),
    );

    const failRes = runCli([
      "verify",
      "--repo",
      repo,
      "--source",
      "docs/doc.md",
      "--target",
      "en/docs/doc.md",
      "--roots",
      "docs",
      "--strict-glossary",
    ]);
    expect(failRes.exitCode).toBe(2);
    const failJson = JSON.parse(failRes.stdout);
    expect(failJson.errors.some((e: string) => e.includes('frontmatter "id"'))).toBe(true);
    expect(failJson.errors.some((e: string) => e.includes("sin cerrar"))).toBe(true);
    expect(failJson.errors.some((e: string) => e.includes("input/output"))).toBe(true);
  });
});
