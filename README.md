# skill-traductor

Skill reutilizable para agentes de IA (Antigravity, Claude Code, Codex, Cursor, OpenCode, Windsurf) especializada en la traducción, verificación y pulido de documentación en Markdown (`*.md` y `*.mdx`) entre **Español Latinoamericano (`es-419`)** e **Inglés** (`en-US` neutro por defecto, `en-GB` bajo solicitud explícita), apoyada por una herramienta CLI determinista escrita para **Bun**.

---

## Requisitos

- **[Bun](https://bun.sh/)** (`v1.x` o superior). Todos los scripts e instalaciones de skills se ejecutan exclusivamente con `bun` / `bunx`.

---

## Instalación en tu Repositorio

Instala la skill **localmente** en el repositorio donde vas a traducir documentación (sin `-g` / `--global`):

```bash
bunx skills add https://github.com/alan-vidal/skill-traductor --skill skill-traductor
```

También puedes usar el identificador corto de GitHub:

```bash
bunx skills add alan-vidal/skill-traductor --skill skill-traductor
```

> **Nota sobre `.gitignore`:** Al iniciar el flujo, el agente ejecuta `check-gitignore` para verificar que las carpetas locales de skills (`.agents/`, `.claude/`, `.codex/`, `.cursor/`, `.opencode/`, `.skills/`, `.windsurf/`) y `skills-lock.json` estén ignoradas antes de instalar o modificar archivos.

### Actualizar la Skill

Cuando haya una nueva versión publicada en el repositorio origen, puedes revisar si tu repositorio destino tiene actualizaciones pendientes y aplicarlas desde su raíz con:

```bash
# 1. Verifica si hay actualizaciones disponibles para las skills instaladas
bunx skills check

# 2. Actualiza únicamente skill-traductor a la última versión
bunx skills update skill-traductor
```

- `bunx skills check` compara la versión registrada localmente (en `skills-lock.json`) contra el repositorio remoto sin modificar archivos.
- `bunx skills update skill-traductor` descarga e instala la versión más reciente de la skill en las carpetas de agentes configuradas. Si quieres actualizar todas las skills instaladas a la vez, ejecuta `bunx skills update`.

---

## Qué Incluye la Skill

```text
skill-traductor/
├── SKILL.md                              # Flujo principal y reglas no negociables del agente (v1.1.0)
├── scripts/
│   ├── bump-version.ts                   # CLI Bun para actualizar versión SemVer en los archivos del repo
│   └── translate-tools.ts                # CLI Bun: check-gitignore, plan, fix-links, verify, update-manifest
├── references/
│   ├── GLOSSARY.template.md              # Plantilla base de glosario terminológico para repos destino
│   ├── audience-and-style.md             # Reglas embebidas de variantes (en-US/en-GB/es-419) y pulido (Humano/LLM)
│   └── voice-profile.template.md         # Plantilla para generar voice-profile/SKILL.md (Modo C)
├── tests/
│   ├── bump-version.test.ts              # Suite de pruebas para el bump de versión
│   └── translate-tools.test.ts           # Suite de pruebas automatizadas con bun test
└── package.json
```

---

## Modos de Operación

Una vez instalada la skill, puedes pedirle al agente que trabaje en cualquiera de los 3 modos:

### 1. Modo A — Traducir (`ES ↔ EN`)
Flujo incremental controlado por **2 compuertas humanas (Gates)**:

- **Fase 0 (Inspección y Plan):**
  - Detecta si el repositorio usa un framework i18n (`docusaurus`, `astro`, `vitepress`, `nextra`, `hugo`, `i18n/`, `locales/`) y sugiere la estructura destino (`i18nSuggestions`).
  - Audita `.gitignore` y calcula archivos `NEW`, `MODIFIED`, `TARGET_MISSING`, `TARGET_MODIFIED` o `SKIPPED (unchanged)` usando hashes SHA-256 en `.translate-manifest.json` (excluyendo `en/` y `es/` automáticamente salvo que se pidan en `--roots`).
  - Si no existe `GLOSSARY.md` en la raíz del repo destino, propone crearlo con `init-glossary`.
- **Gate 1 (Alcance, Glosario y Git):**
  - El humano aprueba las carpetas/archivos exactos, audiencia por ruta (`Humano` vs. `LLM`), dirección/variante (`en-US` o `en-GB`), si se traducen comentarios en bloques de código (`false` por defecto), política de `.translate-manifest.json` y altas al glosario.
- **Fase 1 (Traducción, Pulido y QA por Lotes):**
  - Para 1–3 archivos: revisión individual. Para más de 3: lotes de 3–5 archivos.
  - Aplica [`references/audience-and-style.md`](references/audience-and-style.md) (y `voice-profile/SKILL.md` si existe para audiencia humana).
  - Repara rutas relativas con `fix-links` y valida integridad estructural con `verify`.
- **Gate 2 (Aprobación Final — admite aprobación parcial):**
  - Los archivos aprobados se escriben en `en/<ruta>` (o `es/<ruta>`, o el espejo i18n) y se registran en `.translate-manifest.json`.
  - Los archivos observados se reencolan en un micro-lote sin bloquear el resto.

### 2. Modo B — Verificar Traducción Existente
Audita pares origen/destino ya traducidos sin sobrescribir archivos hasta recibir aprobación:
- Ejecuta `verify` para validar bloques de código, imports MDX, claves de _frontmatter_, términos DNT, términos prohibidos (`Evitar`) y rutas relativas.
- Evalúa 5 dimensiones: **Fidelidad**, **Glosario**, **Variante**, **Audiencia** e **Integridad técnica**, entregando un informe por severidad (`Crítico`, `Moderado`, `Estilístico`).

### 3. Modo C — Calibrar Skill de Voz Personal
Analiza entre 3 y 5 muestras redactadas íntegramente por el autor para generar `.skills/voice-profile/SKILL.md` en el repositorio destino (usando [`references/voice-profile.template.md`](references/voice-profile.template.md)), capturando registro, persona gramatical, ritmo y léxico propio.

---

## Reglas Clave y Zonas Protegidas

- **Jerarquía de precedencia estilística:**
  1. `GLOSSARY.md` (DNT, mapeos aprobados y columna `Evitar`)
  2. Zonas protegidas de Markdown/MDX
  3. `voice-profile/SKILL.md` (si existe)
  4. Reglas de [`references/audience-and-style.md`](references/audience-and-style.md)
- **Zonas protegidas (no se alteran):** bloques de código cercados (salvo comentarios cuando `translate_code_comments: true` en lenguajes reconocidos), código en línea (`` `...` ``), `import`/`export` y JSX/props en MDX, claves de _frontmatter_ (`id`, `slug`, `tags`), URLs externas, anclas `#...`, `{{variables}}` y fórmulas LaTeX (`$...$`).
- **Sin framework i18n:** el archivo original permanece intacto y se escribe únicamente la traducción final en `en/` (para `ES → EN`) o `es/` (para `EN → ES`).

---

## CLI `scripts/translate-tools.ts`

Todos los subcomandos aceptan `--repo <ruta>` (por defecto `.`) para operar desde la carpeta donde resida la skill hacia el repositorio destino:

| Comando | Propósito | Ejemplo |
| --- | --- | --- |
| `check-gitignore` | Verifica/escribe exclusiones de carpetas de skills y opcionalmente `.translate-manifest.json` (`--ignore-manifest`). | `bun run scripts/translate-tools.ts check-gitignore --repo . [--write]` |
| `init-glossary` | Crea `GLOSSARY.md` en el repositorio destino a partir de `references/GLOSSARY.template.md`. | `bun run scripts/translate-tools.ts init-glossary --repo . [--force]` |
| `plan` | Detecta framework i18n, cambios en `GLOSSARY.md` y archivos `NEW`/`MODIFIED`/`TARGET_MISSING`/`TARGET_MODIFIED`/`SKIPPED`. | `bun run scripts/translate-tools.ts plan --repo . --roots docs [--exclude tmp] [--force]` |
| `fix-links` | Recalcula rutas relativas de assets, HTML `<img>`/`<source>`/`<a>`, referencias e imports/exports MDX (incluidos componentes multilínea) manteniendo enlaces espejo Markdown. | `bun run scripts/translate-tools.ts fix-links --repo . --source docs/a.md --target en/docs/a.md --roots docs --write` |
| `verify` | Valida bloques de código (`--allow-comment-diff`), imports MDX, claves y valores protegidos de _frontmatter_, DNT, términos `Evitar` (`--strict-glossary`) y rutas *batch-aware* (`--all` para auditar todo el manifiesto). | `bun run scripts/translate-tools.ts verify --repo . --source docs/a.md --target en/docs/a.md --roots docs` |
| `update-manifest` | Registra hashes SHA-256 ordenados alfabéticamente y `glossaryHash` en `.translate-manifest.json`. | `bun run scripts/translate-tools.ts update-manifest --repo . --source docs/a.md --en en/docs/a.md` |

---

## Desarrollo y Pruebas

Ejecuta la suite de pruebas del CLI con Bun:

```bash
bun test
```

### Versionado y Publicación (Release)

Para incrementar de forma sincronizada la versión SemVer en `package.json`, `SKILL.md`, `README.md` y `scripts/translate-tools.ts`, ejecuta:

```bash
# Vista previa sin modificar archivos
bun run bump patch --dry-run

# Aplicar bump (patch | minor | major)
bun run bump patch
```

Después de verificar los cambios y correr `bun test`, crea el commit y el tag (`vX.Y.Z`) para disparar el workflow de release en GitHub (`.github/workflows/release.yml`):

```bash
git add package.json SKILL.md README.md scripts/translate-tools.ts
git commit -m "chore(release): vX.Y.Z"
git tag vX.Y.Z
git push && git push --tags
```
