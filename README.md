# Polaris

[![CI](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml)
[![Security](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml)

**Polaris** (`https://polaris.andypr.dev`) es una aplicación web inmersiva de astrofotografía con estética de observatorio cinematográfico, estudio privado de subida (`/admin`), almacenamiento y CDN en Cloudflare R2 (`cdn.polaris.andypr.dev`) y un pipeline automático de **Plate Solving** para identificar objetos celestes, coordenadas y metadatos de captura.

> **Estado actual:** `M0: Gestión & Setup` — especificación de arquitectura cerrada y roadmap inicial listo en Linear (`ComfyLinear / Polaris`) antes del scaffolding de la aplicación en `M1`.

---

## Arquitectura y stack técnico

Consulta la especificación completa y el diagrama de sistema en [`docs/architecture.md`](docs/architecture.md):

- **Frontend y API:** Next.js (App Router + TypeScript estricto) sobre `@opennextjs/cloudflare`, Tailwind CSS, `shadcn/ui`, Motion y fondo estelar WebGL/Canvas (interfaz pública en español).
- **Plataforma Cloudflare:** Workers, D1 (Drizzle ORM + catálogo OpenNGC), R2 (`polaris-dev` / `polaris-prod`), Cloudflare Workflows y Cloudflare Access (Zero Trust JWT).
- **Procesamiento en navegador:** WebWorker dedicado para generar variantes WebP optimizadas y extraer cabeceras EXIF/FITS/XISF antes de subir directo a R2 vía Presigned URLs.
- **Plate Solving:** Cloudflare Workflow con Astrometry.net y enriquecimiento científico con OpenNGC + SIMBAD.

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
