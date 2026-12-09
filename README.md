# agent-translate

Skill reutilizable para agentes de IA especializada en traducción, verificación y pulido de documentación Markdown (`*.md` y `*.mdx`) entre **Español (LatAm)** e **Inglés** (`en-US` neutro / `en-GB`), con soporte determinista vía **Bun**.

## Estructura del Skill

```text
agent-translate/
├── SKILL.md                              # Instrucciones principales del agente (v2.0)
├── scripts/
│   └── translate-tools.ts                # CLI Bun: check-gitignore, plan, fix-links, verify, update-manifest
├── references/
│   ├── GLOSSARY.template.md              # Plantilla de glosario terminológico para repos destino
│   ├── audience-and-style.md             # Reglas embebidas de variantes y pulido (Humano / LLM)
│   └── voice-profile.template.md         # Plantilla para calibrar voz personal (Modo C)
├── tests/
│   └── translate-tools.test.ts           # Suite de pruebas automatizadas con bun test
└── package.json
```

## Publicación e Instalación

1. Inicializa Git y sube este repositorio a GitHub:
   ```bash
   git init
   git add .
   git commit -m "feat: package agent-translate skill v2.0"
   ```
2. Instala la skill en cualquier repositorio destino usando Bun (sin `-g`):
   ```bash
   bunx skills add https://github.com/<tu-usuario>/agent-translate --skill agent-translate
   ```

## Modos de Uso

- **Modo A — Traducir:** Flujo incremental en 2 compuertas humanas (**Gate 1**: alcance, `.gitignore` y `GLOSSARY.md`; **Gate 2**: aprobación final por lote con soporte de aprobación parcial).
- **Modo B — Verificar:** Audita traducciones existentes en 5 dimensiones + `verify` sin sobrescribir hasta aprobación.
- **Modo C — Calibrar Voz:** Genera `voice-profile/SKILL.md` a partir de 3 a 5 muestras del autor.

## Pruebas del Script CLI

```bash
bun test
```
