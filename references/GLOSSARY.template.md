# GLOSSARY.md — Glosario Terminológico del Repositorio

> **Repositorio / Proyecto:** `[Nombre del proyecto]`  
> **Dominio:** `[p. ej., ingeniería de software | educación | finanzas | salud | editorial]`  
> **Audiencia principal:** `[Humano | LLM | Mixta]`  
> **Variante por defecto:** `en-US neutro` (`en-GB` solo bajo solicitud explícita)

## Reglas de Gobernanza

1. **Aprobación humana obligatoria:** El agente puede proponer altas o cambios en Fase 0, pero solo modifica este archivo tras aprobación explícita en **Gate 1**.
2. **Precedencia:** Este archivo prevalece sobre `voice-profile/SKILL.md` y sobre las reglas generales de estilo.
3. **Integridad para `translate-tools.ts`:** No renombres los encabezados `## 1. Términos DNT`, `## 2. Mapeo Terminológico` ni `## 3. Falsos Amigos`, y encierra cada término DNT entre acentos graves (`` `...` ``) en la primera columna para su validación automática.

---

## 1. Términos DNT (_Do-Not-Translate_)

Términos propios, marcas, comandos, componentes o conceptos que deben conservarse idénticos entre origen y destino.

| Término exacto                          | Categoría   | Notas de uso                                    |
| --------------------------------------- | ----------- | ----------------------------------------------- |
| `[Nombre de marca / producto]`          | Marca       | `[Reemplazar o eliminar esta fila de ejemplo]`  |
| `` `[Comando o CLI]` ``                 | Herramienta | `[Respetar mayúsculas y minúsculas exactas]`    |
| `` `[Nombre de componente / módulo]` `` | Técnico     | `[No traducir en prosa ni encabezados]`         |
| `` `[Sigla o acrónimo]` ``              | Acrónimo    | `[Indicar si se expande en la primera mención]` |

---

## 2. Mapeo Terminológico Oficial (`ES ↔ EN`)

Equivalencias aprobadas para mantener consistencia entre archivos, capítulos y repositorios.

| Español (LatAm)          | Inglés US Neutro (Default) | Inglés UK (Bajo demanda) | Evitar                              | Contexto / Notas              |
| ------------------------ | -------------------------- | ------------------------ | ----------------------------------- | ----------------------------- |
| `[término en español]`   | `[equivalente en-US]`      | `[equivalente en-GB]`    | `[traducción literal o incorrecta]` | `[Cuándo usar esta acepción]` |
| `[concepto del dominio]` | `[término estándar]`       | `[término estándar]`     | `[sinónimo ambiguo]`                | `[Aclaración de alcance]`     |

---

## 3. Falsos Amigos y Calcos del Dominio (`ES → EN` / `EN → ES`)

Términos frecuentes en este repositorio donde los modelos suelen cometer calcos sintácticos o confusiones de significado.

| Término origen           | Traducción correcta    | Falso amigo / Calco (Evitar) | Nota                               |
| ------------------------ | ---------------------- | ---------------------------- | ---------------------------------- |
| `[palabra problemática]` | `[traducción precisa]` | `[falso amigo]`              | `[Diferencia de matiz o contexto]` |

---

## 4. Términos con Traducción Condicional (Polisemia)

Conceptos que cambian de traducción según aparezcan en documentación para humanos, interfaces o prompts para LLMs.

| Término origen         | Si el contexto es A | Si el contexto es B | Regla de desempate             |
| ---------------------- | ------------------- | ------------------- | ------------------------------ |
| `[término polisémico]` | `[traducción A]`    | `[traducción B]`    | `[Criterio breve para elegir]` |

---

## 5. Convenciones de Formato y Localización

Completa o ajusta las reglas específicas de este repositorio:

| Elemento                  | Inglés US Neutro (Default)        | Inglés UK (Bajo demanda)                      | Español (LatAm)                      |
| ------------------------- | --------------------------------- | --------------------------------------------- | ------------------------------------ |
| **Fechas**                | `December 9, 2026` o `2026-12-09` | `9 December 2026` o `2026-12-09`              | `9 de diciembre de 2026`             |
| **Números y moneda**      | `[p. ej., 1,250.50 · USD 50]`     | `[p. ej., 1,250.50 · £50]`                    | `[p. ej., 1.250,50 · CLP / USD]`     |
| **Encabezados**           | `[Sentence case / Title Case]`    | `[Sentence case]`                             | `Solo mayúscula inicial`             |
| **Comillas**              | `Dobles ("..."), estilo US`       | `[Simples o dobles], puntuación lógica fuera` | `[Dobles ("...") o latinas («...»)]` |
| **Tratamiento al lector** | `Directo ("you")`                 | `Directo ("you")`                             | `[tú / usted / impersonal]`          |

---

## 6. Registro de Decisiones

| Fecha        | Cambio realizado           | Aprobado por | Motivo                                             |
| ------------ | -------------------------- | ------------ | -------------------------------------------------- |
| `YYYY-MM-DD` | Creación del glosario base | `[Nombre]`   | Inicialización del repositorio con `agent-translate`. |
