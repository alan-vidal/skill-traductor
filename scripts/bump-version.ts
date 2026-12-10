#!/usr/bin/env bun
/**
 * scripts/bump-version.ts
 * Actualiza de forma atómica y sincronizada la versión SemVer (patch | minor | major)
 * en todos los archivos de versión de skill-traductor:
 *   - package.json
 *   - SKILL.md
 *   - README.md
 *   - scripts/translate-tools.ts
 *
 * Uso:
 *   bun run bump patch|minor|major [--dry-run] [--repo <ruta>]
 *   bun run scripts/bump-version.ts patch|minor|major [--dry-run] [--repo <ruta>]
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

export type BumpType = "patch" | "minor" | "major";

export interface TextVersionTarget {
  relPath: string;
  pattern: RegExp;
}

export const TEXT_VERSION_TARGETS: TextVersionTarget[] = [
  {
    relPath: "SKILL.md",
    pattern: /^(# skill-traductor — [^\r\n]*?\()v\d+\.\d+\.\d+(\))(?=\r?$)/m,
  },
  {
    relPath: "README.md",
    pattern: /^(├── SKILL\.md\s+# [^\r\n]*?\()v\d+\.\d+\.\d+(\))(?=\r?$)/m,
  },
  {
    relPath: "scripts/translate-tools.ts",
    pattern: /^( \* scripts\/translate-tools\.ts \()v\d+\.\d+\.\d+(\))(?=\r?$)/m,
  },
];

export interface BumpOptions {
  bumpType: BumpType;
  repoRoot: string;
  dryRun?: boolean;
}

export interface BumpResult {
  previousVersion: string;
  nextVersion: string;
  dryRun: boolean;
  updatedFiles: string[];
  nextSteps: string[];
}

export function isBumpType(value: string | undefined): value is BumpType {
  return value === "patch" || value === "minor" || value === "major";
}

export function parseSemver(version: string): [number, number, number] {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(
      `Versión SemVer inválida "${version}". Se esperaba el formato MAJOR.MINOR.PATCH (ej. 1.0.0).`,
    );
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function bumpSemver(currentVersion: string, bumpType: BumpType): string {
  const [major, minor, patch] = parseSemver(currentVersion);
  switch (bumpType) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
  }
}

export function parseBumpCliArgs(
  argv: string[],
  defaultRepoRoot = resolve(import.meta.dir, ".."),
): {
  bumpType?: string;
  dryRun: boolean;
  repoRoot: string;
  help: boolean;
} {
  let bumpType: string | undefined;
  let dryRun = false;
  let repoRoot = defaultRepoRoot;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      help = true;
    } else if (token === "--dry-run") {
      dryRun = true;
    } else if (token === "--repo") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("La bandera --repo requiere una ruta válida.");
      }
      repoRoot = resolve(next);
      i++;
    } else if (token.startsWith("-")) {
      throw new Error(`Bandera desconocida: ${token}`);
    } else if (!bumpType) {
      bumpType = token;
    } else {
      throw new Error(`Argumento inesperado: ${token}`);
    }
  }

  return { bumpType, dryRun, repoRoot, help };
}

export async function bumpProjectVersion(
  options: BumpOptions,
): Promise<BumpResult> {
  const { bumpType, repoRoot, dryRun = false } = options;
  const packageJsonPath = resolve(repoRoot, "package.json");

  if (!existsSync(packageJsonPath)) {
    throw new Error(`No se encontró package.json en ${repoRoot}.`);
  }

  const pkg = (await Bun.file(packageJsonPath).json()) as {
    version?: unknown;
    [key: string]: unknown;
  };
  if (typeof pkg.version !== "string") {
    throw new Error("package.json no contiene un campo string 'version'.");
  }

  const previousVersion = pkg.version;
  const nextVersion = bumpSemver(previousVersion, bumpType);

  const pendingWrites: Array<{ absPath: string; relPath: string; content: string }> = [
    {
      absPath: packageJsonPath,
      relPath: "package.json",
      content: JSON.stringify({ ...pkg, version: nextVersion }, null, 2) + "\n",
    },
  ];

  for (const target of TEXT_VERSION_TARGETS) {
    const absPath = resolve(repoRoot, target.relPath);
    if (!existsSync(absPath)) {
      throw new Error(`No se encontró ${target.relPath} en ${repoRoot}.`);
    }
    const raw = await Bun.file(absPath).text();
    if (!target.pattern.test(raw)) {
      throw new Error(
        `No se encontró el marcador de versión esperado en ${target.relPath}.`,
      );
    }
    const updated = raw.replace(target.pattern, `$1v${nextVersion}$2`);
    pendingWrites.push({ absPath, relPath: target.relPath, content: updated });
  }

  if (!dryRun) {
    for (const item of pendingWrites) {
      await Bun.write(item.absPath, item.content);
    }
  }

  const tag = `v${nextVersion}`;
  return {
    previousVersion,
    nextVersion,
    dryRun,
    updatedFiles: pendingWrites.map((item) => item.relPath),
    nextSteps: [
      `git add ${pendingWrites.map((item) => item.relPath).join(" ")}`,
      `git commit -m "chore(release): ${tag}"`,
      `git tag ${tag}`,
      "git push && git push --tags",
    ],
  };
}

function printUsage() {
  console.log(
    [
      "Uso: bun run bump <patch|minor|major> [--dry-run] [--repo <ruta>]",
      "",
      "Opciones:",
      "  --dry-run       Muestra los cambios sin escribir en disco",
      "  --repo <ruta>   Directorio raíz del repositorio (por defecto, la raíz de la skill)",
      "  -h, --help      Muestra esta ayuda",
    ].join("\n"),
  );
}

if (import.meta.main) {
  try {
    const parsed = parseBumpCliArgs(Bun.argv.slice(2));
    if (parsed.help) {
      printUsage();
      process.exit(0);
    }
    if (!isBumpType(parsed.bumpType)) {
      console.error(
        `Tipo de bump inválido o faltante: "${parsed.bumpType ?? ""}". Usa: patch | minor | major.`,
      );
      printUsage();
      process.exit(1);
    }

    const result = await bumpProjectVersion({
      bumpType: parsed.bumpType,
      repoRoot: parsed.repoRoot,
      dryRun: parsed.dryRun,
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
