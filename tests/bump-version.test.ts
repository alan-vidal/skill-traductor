import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bumpSemver, parseBumpCliArgs } from "../scripts/bump-version.ts";

const PROJECT_ROOT = resolve(import.meta.dir, "..");
const BUMP_SCRIPT_PATH = resolve(PROJECT_ROOT, "scripts/bump-version.ts");
const tempDirs: string[] = [];

function createTempSkillRepo(version = "1.0.0", lineEnding = "\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "skill-traductor-bump-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "scripts"), { recursive: true });

  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "skill-traductor",
        version,
        private: true,
        type: "module",
        scripts: {
          test: "bun test",
          bump: "bun run scripts/bump-version.ts",
        },
      },
      null,
      2,
    ) + "\n",
  );

  writeFileSync(
    join(dir, "SKILL.md"),
    [
      "---",
      "name: skill-traductor",
      "---",
      "",
      `# skill-traductor — Agente de Traducción y Verificación (v${version})`,
      "",
      "Contenido de prueba con ejemplo v9.9.9 que no debe cambiar.",
      "",
    ].join(lineEnding),
  );

  writeFileSync(
    join(dir, "README.md"),
    [
      "# skill-traductor",
      "",
      "```text",
      "skill-traductor/",
      `├── SKILL.md                              # Flujo principal y reglas no negociables del agente (v${version})`,
      "└── package.json",
      "```",
      "",
      "Ejemplo de release v9.9.9 sin cambios.",
      "",
    ].join(lineEnding),
  );

  writeFileSync(
    join(dir, "scripts/translate-tools.ts"),
    [
      "#!/usr/bin/env bun",
      "/**",
      ` * scripts/translate-tools.ts (v${version})`,
      " * Utilidad CLI.",
      " */",
      "export const VERSION_NOTE = 'v9.9.9';",
      "",
    ].join(lineEnding),
  );

  return dir;
}

function runBumpScript(args: string[], cwd = PROJECT_ROOT) {
  const proc = Bun.spawnSync(["bun", "run", BUMP_SCRIPT_PATH, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };
}

function runPackageBump(args: string[]) {
  const proc = Bun.spawnSync(["bun", "run", "bump", ...args], {
    cwd: PROJECT_ROOT,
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

describe("bump-version", () => {
  test("bumpSemver increments patch, minor, and major correctly", () => {
    expect(bumpSemver("1.0.0", "patch")).toBe("1.0.1");
    expect(bumpSemver("1.0.9", "minor")).toBe("1.1.0");
    expect(bumpSemver("1.4.9", "major")).toBe("2.0.0");
    expect(() => bumpSemver("v1.0.0", "patch")).toThrow();
    expect(() => bumpSemver("1.0", "patch")).toThrow();
    expect(() => bumpSemver("1.0.0-beta.1", "patch")).toThrow();
  });

  test("parseBumpCliArgs parses positional bump type, --dry-run, and --repo", () => {
    const parsed = parseBumpCliArgs(["minor", "--dry-run", "--repo", "/tmp/demo"]);
    expect(parsed.bumpType).toBe("minor");
    expect(parsed.dryRun).toBe(true);
    expect(parsed.repoRoot).toBe(resolve("/tmp/demo"));
    expect(parsed.help).toBe(false);
  });

  test("bun run bump updates package.json, SKILL.md, README.md, and scripts/translate-tools.ts sequentially", () => {
    const repo = createTempSkillRepo("1.0.0");

    const patchRes = runPackageBump(["patch", "--repo", repo]);
    expect(patchRes.exitCode).toBe(0);
    const patchJson = JSON.parse(patchRes.stdout);
    expect(patchJson.previousVersion).toBe("1.0.0");
    expect(patchJson.nextVersion).toBe("1.0.1");
    expect(patchJson.dryRun).toBe(false);
    expect(patchJson.updatedFiles).toEqual([
      "package.json",
      "SKILL.md",
      "README.md",
      "scripts/translate-tools.ts",
    ]);

    const minorRes = runPackageBump(["minor", "--repo", repo]);
    expect(minorRes.exitCode).toBe(0);
    expect(JSON.parse(minorRes.stdout).nextVersion).toBe("1.1.0");

    const majorRes = runPackageBump(["major", "--repo", repo]);
    expect(majorRes.exitCode).toBe(0);
    const majorJson = JSON.parse(majorRes.stdout);
    expect(majorJson.previousVersion).toBe("1.1.0");
    expect(majorJson.nextVersion).toBe("2.0.0");
    expect(majorJson.nextSteps).toContain("git tag v2.0.0");

    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
    const skillMd = readFileSync(join(repo, "SKILL.md"), "utf8");
    const readmeMd = readFileSync(join(repo, "README.md"), "utf8");
    const toolsTs = readFileSync(join(repo, "scripts/translate-tools.ts"), "utf8");

    expect(pkg.version).toBe("2.0.0");
    expect(skillMd).toContain(
      "# skill-traductor — Agente de Traducción y Verificación (v2.0.0)",
    );
    expect(skillMd).toContain("v9.9.9");
    expect(readmeMd).toContain(
      "├── SKILL.md                              # Flujo principal y reglas no negociables del agente (v2.0.0)",
    );
    expect(readmeMd).toContain("v9.9.9");
    expect(toolsTs).toContain(" * scripts/translate-tools.ts (v2.0.0)");
    expect(toolsTs).toContain("v9.9.9");
  });

  test("--dry-run previews changes without modifying files on disk", () => {
    const repo = createTempSkillRepo("1.2.3");

    const res = runBumpScript(["patch", "--dry-run", "--repo", repo]);
    expect(res.exitCode).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json.previousVersion).toBe("1.2.3");
    expect(json.nextVersion).toBe("1.2.4");
    expect(json.dryRun).toBe(true);

    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
    const skillMd = readFileSync(join(repo, "SKILL.md"), "utf8");
    expect(pkg.version).toBe("1.2.3");
    expect(skillMd).toContain("(v1.2.3)");
  });

  test("preserves CRLF line endings when present", () => {
    const repo = createTempSkillRepo("1.0.0", "\r\n");
    const res = runBumpScript(["patch", "--repo", repo]);
    expect(res.exitCode).toBe(0);

    const skillMd = readFileSync(join(repo, "SKILL.md"), "utf8");
    expect(skillMd).toContain("(v1.0.1)\r\n");
  });

  test("fails atomically without partial writes if a target version marker is missing", () => {
    const repo = createTempSkillRepo("1.0.0");
    writeFileSync(
      join(repo, "scripts/translate-tools.ts"),
      "#!/usr/bin/env bun\n// sin marcador de versión\n",
    );

    const res = runBumpScript(["minor", "--repo", repo]);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("scripts/translate-tools.ts");

    // package.json, SKILL.md, and README.md must remain untouched at 1.0.0
    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
    const skillMd = readFileSync(join(repo, "SKILL.md"), "utf8");
    const readmeMd = readFileSync(join(repo, "README.md"), "utf8");
    expect(pkg.version).toBe("1.0.0");
    expect(skillMd).toContain("(v1.0.0)");
    expect(readmeMd).toContain("(v1.0.0)");
  });

  test("rejects missing or invalid bump type", () => {
    const missing = runPackageBump([]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("patch | minor | major");

    const invalid = runPackageBump(["prerelease"]);
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stderr).toContain("prerelease");
  });
});
