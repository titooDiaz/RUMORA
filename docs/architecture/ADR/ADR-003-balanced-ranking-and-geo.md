# ADR-003: Motor de Ranking Equilibrado y Recomendaciones Geográficas

- **Estado:** Aceptada
- **Fecha:** 2026-12-08

## Contexto
El feed de RUMORA no puede ser monopolizado por cuentas populares, comunidades gigantes ni únicamente por contenido nuevo o antiguo. Además, el GPS es opcional y no se deben guardar coordenadas precisas.

## Decisión
Implementar un motor determinista y medible en `recommendations.service.ts`:
1. **Relevancia geográfica ($S_{\text{geo}} \in [0, 1]$):**
   - Mismo barrio/sector: `1.0`
   - Misma universidad: `0.95`
   - Mismo municipio (ej. Bucaramanga): `0.65`
   - Mismo departamento / área metropolitana (Santander): `0.35`
   - General / fallback: `0.15`
2. **Relevancia temática y social ($S_{\text{topic}}, S_{\text{follow}}$):** coincidencia con comunidades seguidas, etiquetas de interés del usuario y autores seguidos.
3. **Popularidad equilibrada:** $\ln(1 + \text{reacciones\_únicas} + 1.5 \cdot \text{comentarios\_únicos} + 0.8 \cdot \text{votos\_encuesta})$, evitando explosiones virales artificiales.
4. **Actualidad (decaimiento suave):** $\frac{1}{(1 + \text{horas}/18)^{1.25}}$ que mantiene vigente contenido de calidad durante el día sin enterrar publicaciones recientes.
5. **Diversidad:** penalización progresiva cuando un mismo autor o una misma comunidad aparece más de 2 veces en una página de 20 elementos.
6. **Explicabilidad:** cada ítem recomendado expone `recommendation_reason` legible (*"Popular en tu sector"*, *"Relacionado con UIS"*, *"De una comunidad que sigues"*, *"Tendencia en Bucaramanga"*).

## Consecuencias
- Fácil de probar con pruebas unitarias deterministas verificando que el orden cambia al modificar ubicación o preferencias.
- Totalmente funcional sin permisos GPS usando la selección manual de barrio/sector/universidad.
