# Polaris

[![CI](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/ci.yml)
[![Security](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml/badge.svg)](https://github.com/ComfyPenguin/Polaris/actions/workflows/security.yml)

**Polaris** es un portfolio web de astrofotografía con estudio privado de subida (`/admin`), almacenamiento y CDN en Cloudflare R2 y un pipeline automático de **Plate Solving** para identificar objetos celestes, coordenadas y metadatos de captura.

> **Estado actual:** Fase inicial (`M0: Gestión & Setup`). Configuración del repositorio, seguridad, CI/CD, revisión automática con CodeRabbit y flujo de trabajo con Linear/IA.

---

## Objetivos del proyecto

- **Portfolio público:** galería rápida de capturas de cielo profundo y planetaria con visor de detalle, ficha técnica y anotaciones astronómicas.
- **Acceso único (`/admin`):** panel privado exclusivo para gestionar subidas, borradores y publicación.
- **Cloudflare R2 + CDN:** subida directa mediante URLs firmadas, variantes optimizadas y separación estricta de buckets (`polaris-dev` / `polaris-prod`).
- **Plate Solving automático:** detección de astros, coordenadas RA/Dec, campo de visión (FOV) y enriquecimiento con catálogos astronómicos.

---

## Seguridad y variables de entorno

Este repositorio es **público** y no contiene credenciales ni archivos de entorno reales.

- Consulta [`.env.example`](.env.example) para ver las variables necesarias en desarrollo local.
- Los workflows de GitHub Actions y GitHub Secret Scanning verifican cada cambio para impedir la subida accidental de secretos o archivos `.env`.

---

## Workflow y desarrollo

Consulta [`AGENTS.md`](AGENTS.md) para ver:
- Las convenciones de idioma, commits y ramas.
- La integración del tablero Kanban en Linear (`ComfyLinear` / proyecto `Polaris`).
- El flujo obligatorio de Pull Requests, testing con Vitest/Playwright, CI y revisión con CodeRabbit.
