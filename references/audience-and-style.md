# Reglas de Audiencia, Variantes y Pulido

Estas reglas reemplazan la dependencia de skills externos. Aplícalas respetando siempre la jerarquía de precedencia: `GLOSSARY.md` > Zonas protegidas > `voice-profile/SKILL.md` > esta guía.

---

## 1. Variantes Lingüísticas

### `en-US` Neutro (por defecto en `ES → EN`)
- **Ortografía US consistente:** `color`, `behavior`, `organize`, `analyze`, `center`, `program`, `catalog`, `labeled`, `canceled`.
- **Léxico deslocalizado:** evita modismos regionales estadounidenses o jerga cultural opaca para lectores internacionales.
- **Fechas sin ambigüedad:** `December 9, 2026` o ISO `2026-12-09` (nunca `12/09/2026`).
- **Comillas:** estilo US (`"..."`, puntuación dentro cuando corresponda).

### `en-GB` (solo bajo solicitud explícita)
- **Ortografía UK consistente:** `colour`, `behaviour`, `organise`, `analyse`, `centre`, `programme` (salvo código/computación `program`), `catalogue`, `labelled`, `cancelled`.
- **Fechas sin ambigüedad:** `9 December 2026` o `2026-12-09`.
- **Puntuación lógica en comillas:** puntuación fuera de las comillas salvo que forme parte de la cita literal.

### `es-419` — Español Latinoamericano Neutro (en `EN → ES`)
- Evita voseo marcado o localismos de un solo país salvo que `voice-profile/SKILL.md` indique lo contrario.
- Evita calcos sintácticos del inglés (abuso de voz pasiva con "ser", gerundios de posterioridad, "aplicar por", "soportar" en lugar de "admitir/ser compatible con", "asumir" por "suponer", "actualmente" por "en realidad").
- Encabezados con mayúscula solo en la primera palabra y nombres propios.

---

## 2. Pulido para Lector Humano (Anti-"AI Slop")

1. **Elimina muletillas robóticas de IA:**
   - En inglés: evita *delve*, *tapestry*, *testament*, *landscape* (metafórico), *moreover*, *furthermore*, *it's worth noting*, *in today's fast-paced world*, *harness*, *seamless*, *unlock*, *elevate*, *game-changer*.
   - En español: evita *cabe destacar*, *es importante señalar*, *en el panorama actual*, *sumergirse en*, *aprovechar al máximo*, *sin fisuras*, *potenciar*, *en conclusión*.
2. **Ritmo y claridad:**
   - Alterna oraciones cortas y directas con explicaciones concretas.
   - Usa voz activa y verbos específicos en lugar de nominalizaciones pesadas (*"implementar la validación"* en vez de *"realizar la implementación de la validación"*).
   - Corta preámbulos vacíos; ve directo a la tesis o instrucción.
3. **Copy-editing (solo si el propósito es marketing o conversión):**
   - Prioriza beneficio concreto sobre características abstractas, verbos de acción en llamados a la acción y cero hipérboles vacías.

---

## 3. Pulido para Lector LLM (Prompts, `SKILL.md`, Contexto de Agentes)

Cuando la audiencia sea `LLM`:
1. **Imperativo directo y sin ambigüedad:** usa instrucciones verificables (*"Run `bun test`"*, *"Do not modify files outside..."*) en lugar de sugerencias vagas.
2. **Estructura escaneable:** listas numeradas para pasos secuenciales, encabezados claros, tablas para matrices de decisión y delimitadores explícitos.
3. **Cero relleno conversacional:** elimina cortesías, introducciones narrativas o redundancias que consuman tokens sin aportar restricciones o criterios de éxito.
4. **Preservación exacta de identificadores:** nombres de herramientas, flags, rutas, variables y etiquetas XML/Markdown deben permanecer idénticos.
