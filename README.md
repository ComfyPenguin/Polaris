# Polaris

[![CI](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml)
[![Security](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml)

**Polaris** (`https://polaris.andypr.dev`) es una aplicación web inmersiva de astrofotografía con estética de observatorio cinematográfico, estudio privado de subida (`/admin`), almacenamiento y CDN en Cloudflare R2 (`cdn.polaris.andypr.dev`) y un pipeline automático de **Plate Solving** para identificar objetos celestes, coordenadas y metadatos de captura.

> **Estado actual:** `M1: Portfolio + R2` — `COM-5`, `COM-6`, `COM-11`, `COM-8` y `COM-9` completados (arquitectura, scaffolding Next.js/OpenNext, esquema D1 con OpenNGC, Cloudflare R2 con Presigned URLs y portada inmersiva en español); siguiente hito: `COM-10` (galería animada de capturas y visor de detalle con zoom y ficha técnica HUD).

---

## Arquitectura y stack técnico

Consulta la especificación completa, el diagrama de sistema, la estructura de carpetas y la matriz de skills en [`docs/architecture.md`](docs/architecture.md):

- **Frontend y API:** Next.js (App Router + TypeScript estricto) sobre `@opennextjs/cloudflare`, Tailwind CSS, `shadcn/ui`, Motion y fondo estelar WebGL/Canvas (interfaz pública en español).
- **Plataforma Cloudflare:** Workers, D1 (Drizzle ORM + catálogo OpenNGC), R2 (`polaris-dev` / `polaris-prod`), Cloudflare Workflows (`workers/plate-solver/`) y Cloudflare Access (Zero Trust JWT).
- **Procesamiento en navegador:** WebWorker dedicado para generar variantes WebP optimizadas y extraer cabeceras EXIF/FITS/XISF antes de subir directo a R2 vía Presigned URLs.
- **Plate Solving:** Cloudflare Workflow con Astrometry.net y enriquecimiento científico con OpenNGC + SIMBAD.
- **Estructura del repositorio:** código web y capas `server/`, `db/`, `lib/` y `workers/` bajo `src/`, Worker astrométrico dedicado en `workers/plate-solver/` y pruebas E2E en `e2e/` (consulta el árbol detallado en [`docs/architecture.md`](docs/architecture.md)).

---

## Seguridad y variables de entorno

Este repositorio es **público** y no contiene credenciales ni archivos de entorno reales.

- Consulta [`.env.example`](.env.example) para ver las variables necesarias en desarrollo local.
- Los workflows de GitHub Actions y GitHub Secret Scanning verifican cada cambio para impedir la subida accidental de secretos o archivos `.env` / `.dev.vars`.

---

## Workflow y desarrollo

Consulta [`AGENTS.md`](AGENTS.md) para ver:
- Las convenciones de idioma, commits y ramas.
- La integración del tablero Kanban en Linear (`ComfyLinear` / proyecto `Polaris`).
- El flujo obligatorio de Pull Requests, testing con Vitest/Playwright (`pnpm`), CI y revisión con CodeRabbit.
