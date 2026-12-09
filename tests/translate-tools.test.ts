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
});
