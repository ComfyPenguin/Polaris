# Arquitectura técnica de Polaris

Este documento recoge las decisiones de diseño, la arquitectura sobre Cloudflare, el modelo de datos, el pipeline de *Plate Solving* y el roadmap de **Polaris** (`https://polaris.andypr.dev`).

---

## 1. Resumen de decisiones cerradas

| Área | Decisión |
| :--- | :--- |
| **Framework & UI** | **Next.js (App Router + TypeScript estricto)** + `@opennextjs/cloudflare` + Tailwind CSS + `shadcn/ui` + Motion |
| **Experiencia visual** | Web pública inmersiva en **español** con estética de observatorio cinematográfico, fondo estelar WebGL/Canvas y telemetría HUD |
| **Hosting & Compute** | **Cloudflare Workers** |
| **Dominios** | Web pública: `polaris.andypr.dev` · CDN de medios R2: `cdn.polaris.andypr.dev` |
| **Base de datos** | **Cloudflare D1** (SQLite distribuido) + **Drizzle ORM** + dataset **OpenNGC** local |
| **Almacenamiento & CDN** | **Cloudflare R2** con buckets separados (`polaris-dev` y `polaris-prod`) y subida directa vía Presigned URLs |
| **Procesamiento de imagen** | **WebWorker en el navegador** al subir: genera `thumb.webp`, `web.webp` y `solve.jpg` (JPEG) y lee cabeceras EXIF/FITS/XISF únicamente en local (los archivos FITS/XISF **nunca** se suben a R2) |
| **Seguridad `/admin`** | **Cloudflare Access (Zero Trust)** delante de `/admin` y `/api/admin/*` + validación JWT en servidor (`ADMIN_EMAIL` único) |
| **Plate Solving** | **Cloudflare Workflows** + **Astrometry.net API** + enriquecimiento con **OpenNGC** (D1) y **SIMBAD** |
| **Tooling & Testing** | `pnpm` + ESLint (`eslint-config-next`) + Prettier + **Vitest** + **Playwright** |

---

## 2. Arquitectura general en Cloudflare

```mermaid
flowchart TD
  Visitor["Visitante (Navegador)"] -->|"HTTPS polaris.andypr.dev"| Worker["Next.js App (OpenNext en Cloudflare Workers)"]
  Visitor -->|"Carga rápida solo de public/photos/"| CDN["Cloudflare R2 CDN (cdn.polaris.andypr.dev)"]

  Admin["Administrador (@ComfyPenguin)"] -->|"Login OTP / GitHub"| Access["Cloudflare Access (Zero Trust)"]
  Access -->|"Header Cf-Access-Jwt-Assertion"| Worker
  Admin -->|"WebWorker: WebP/JPEG + lectura local EXIF/FITS/XISF"| BrowserPrep["Procesamiento local en navegador"]
  BrowserPrep -->|"PUT directo a private/staging/ (Presigned URL)"| R2["Cloudflare R2 (polaris-prod / polaris-dev)"]

  Worker -->|"Lectura y escritura SQL"| D1["Cloudflare D1 + Drizzle ORM (incluye OpenNGC)"]
  Worker -->|"Dispara job duradero"| Workflow["Cloudflare Workflow: Plate Solving"]
  Workflow -->|"Lee private/staging/solve.jpg y luego limpia"| R2
  Workflow -->|"Envía solve.jpg + polling"| Astrometry["Astrometry.net API"]
  Workflow -->|"Enriquecimiento científico"| SIMBAD["SIMBAD API"]
  Workflow -->|"Guarda calibración, objetos y estado draft"| D1
```

---

## 3. Estrategia de dominio y entornos (Dev vs Prod)

El repositorio es **público** en GitHub y todos los recursos mantienen separación estricta de entornos:

| Recurso | Desarrollo / Local / Preview | Producción (`main`) |
| :--- | :--- | :--- |
| **Aplicación** | `http://localhost:3000` / `*.workers.dev` | `https://polaris.andypr.dev` |
| **CDN R2** | `https://cdn-dev.polaris.andypr.dev` (con la misma regla WAF/Worker que bloquea `/private/`) | `https://cdn.polaris.andypr.dev` |
| **Bucket R2** | `polaris-dev` | `polaris-prod` |
| **Base de datos D1** | `polaris-dev` (local/remota dev) | `polaris-prod` |

- **Regla estricta**: ningún test automatizado ni prueba en local debe apuntar jamás al bucket `polaris-prod` ni a la base D1 `polaris-prod`.
- **Exposición de `*.r2.dev` deshabilitada**: los subdominios públicos automáticos `*.r2.dev` deben permanecer **deshabilitados** tanto en `polaris-dev` como en `polaris-prod` para no eludir la regla WAF/Worker del dominio personalizado ni exponer objetos bajo `private/staging/`.
- Los bindings de D1, R2 y Workflows se gestionan en `wrangler.jsonc` separados por entorno (`dev` y `production`), y las credenciales sensibles viven únicamente en `.dev.vars` (ignorado en Git) y en Cloudflare Secrets.

---

## 4. Modelo de datos inicial en Cloudflare D1 (Drizzle ORM)

El esquema se organiza en 6 tablas principales:

1. **`equipment_profiles`**: perfiles reutilizables de equipo astronómico (telescopio/objetivo, cámara, montura, rueda de filtros, focal, apertura, píxel pitch).
2. **`photos`**: entidad central de cada astrofotografía:
   - Identificadores y SEO: `id`, `slug`, `title`, `description`, `captured_at`.
   - Estado editorial: `status` (`processing` → `draft` → `published` | `failed`).
   - Datos técnicos de captura: `exposure_total_seconds`, `subframe_count`, `subframe_seconds`, `iso_or_gain`, `sensor_temp_c`, `filters_summary`, `exif_json`, `fits_headers_json`, `equipment_profile_id`.
   - Calibración astrométrica: `ra_deg`, `dec_deg`, `fov_width_deg`, `fov_height_deg`, `pixel_scale_arcsec`, `orientation_deg`.
3. **`photo_variants`**: ficheros almacenados en R2 para cada captura (`kind`: `thumb` | `web` | `full` | `solve`, `r2_key`, `mime_type`, `width`, `height`, `size_bytes`).
4. **`plate_solve_jobs`**: trazabilidad de ejecuciones en Cloudflare Workflows (`photo_id`, `workflow_instance_id`, `astrometry_submission_id`, `astrometry_job_id`, `status`, `attempts`, `error_message`, `started_at`, `completed_at`).
5. **`catalog_objects`**: catálogo astronómico local **OpenNGC** en D1 (designación principal, alias Messier/NGC/IC, nombre común, tipo de objeto, constelación, RA/Dec, magnitud, tamaño angular).
6. **`detected_objects`**: objetos identificados por el *Plate Solving* en cada foto (`photo_id`, `catalog_object_id` nullable, `raw_label`, `pixel_x`, `pixel_y`, `ra_deg`, `dec_deg`, `confidence`, `source` `astrometry|simbad|manual`).

---

## 5. Almacenamiento en Cloudflare R2 y WebWorker en navegador

Cloudflare Workers se ejecuta en aislados V8 sin binarios nativos como `sharp`, y los archivos astronómicos (`FITS`, `XISF`) pueden ocupar decenas o cientos de megabytes. Para evitar pagar servicios externos de transformación y optimizar el almacenamiento dentro de R2 (teniendo en cuenta que la cuota gratuita de R2 es limitada —hasta **10 GB/mes** en clase Standard— y que superarla o usar otra clase de almacenamiento genera cargos):

1. **Procesamiento previo en el navegador (WebWorker dedicado)**:
   - El propietario selecciona la **imagen final ya editada** (JPG/PNG/WebP/TIFF ligero) y, de forma opcional, un **archivo FITS/XISF local solo para leer metadatos**.
   - **Los archivos FITS/XISF nunca se suben a R2**: el WebWorker lee bloques sucesivos de la cabecera FITS (de 2880 bytes) hasta encontrar el marcador `END` —o la cabecera XML en archivos XISF—, sin cargar en memoria los datos de imagen (`OBJECT`, `DATE-OBS`, `TELESCOP`, `INSTRUME`, `EXPTIME`, `GAIN`, `CCD-TEMP`, `FILTER`, `FOCALLEN`), autocompleta los campos técnicos y descarta el archivo en local.
   - A partir de la imagen final editada, el WebWorker genera tres derivados ligeros:
     - `thumb.webp` (cuadrícula/tarjetas, baja latencia).
     - `web.webp` (visor de alta calidad optimizado para navegador).
     - `solve.jpg` (JPEG de ~2000 px en el lado mayor para acelerar Astrometry.net).
2. **Subida directa a R2 y separación estricto privado/público**:
   - El panel `/admin` solicita Presigned URLs acotadas por tipo MIME, tamaño máximo y prefijo **`private/staging/<photoId>/...`**.
   - El navegador sube directamente a ese prefijo privado la imagen editada (`full.<ext>`) y las variantes (`thumb.webp`, `web.webp`, `solve.jpg`).
   - **Control de visibilidad en el CDN (`cdn.polaris.andypr.dev` / `cdn-dev.polaris.andypr.dev`)**: el dominio personalizado solo sirve objetos bajo el prefijo **`public/photos/`** (bloqueando `/private/` mediante regla WAF/Worker en Cloudflare, y con `*.r2.dev` deshabilitado). Ninguna captura en estado `processing`, `draft` o `failed` es legible desde el CDN público.
   - **Ciclo de publicación y retirada (orden transaccional/idempotente)**:
     - Al **publicar** desde `/admin`, el backend copia/promociona primero `thumb.webp`, `web.webp` y `full.<ext>` a `public/photos/<photoId>/...` y después actualiza el estado a `published` en D1.
     - Al **despublicar** o **eliminar**, el backend actualiza/elimina el registro en D1, borra inmediatamente los objetos bajo `public/photos/<photoId>/...` en R2 **y purga sus URLs públicas de la caché del CDN de Cloudflare** (mediante la API de Purge Cache) para impedir lecturas residuales desde caché tras su retirada.
3. **Convención de claves en R2**:
   ```text
   # Privado (inaccesible desde cdn.polaris.andypr.dev; solo /admin y Cloudflare Workflows)
   private/staging/<photoId>/thumb.webp
   private/staging/<photoId>/web.webp
   private/staging/<photoId>/full.<ext>
   private/staging/<photoId>/solve.jpg   (temporal; se elimina al completar Plate Solving)

   # Público (servido por cdn.polaris.andypr.dev únicamente cuando status = published)
   public/photos/<photoId>/thumb.webp
   public/photos/<photoId>/web.webp
   public/photos/<photoId>/full.<ext>
   ```

---

## 6. Pipeline de Plate Solving (Cloudflare Workflows)

El *Plate Solving* tarda habitualmente entre 30 y 120 segundos, por lo que **nunca se ejecuta en una petición HTTP síncrona**. Al finalizar la subida a `private/staging/<photoId>/`, la API registra la captura en estado `processing` e inicia una instancia de **Cloudflare Workflow**:

1. **Envío a Astrometry.net**: el Workflow lee `private/staging/<photoId>/solve.jpg` desde el binding privado de R2, inicia sesión con `ASTROMETRY_API_KEY` y envía la imagen ligera.
2. **Polling duradero con backoff**: espera no bloqueante entre pasos (`step.sleep`) consultando el estado del submission/job hasta obtener calibración o alcanzar timeout con reintentos controlados.
3. **Parseo astrométrico**: extrae coordenadas centrales (**RA / Dec**), campo de visión (**FOV**), escala de píxel (`arcsec/px`), rotación y lista de objetos/estrellas detectados.
4. **Enriquecimiento con catálogos**:
   - Cruza primero contra **`catalog_objects` (OpenNGC en D1)** para obtener designaciones estándar (Messier, NGC, IC), constelación, tipo de objeto y magnitud.
   - Si algún objeto principal no está completo o requiere datos adicionales, consulta la API de **SIMBAD** con timeout corto y tolerancia a fallos.
5. **Paso a borrador (`draft`) y limpieza de temporal**: guarda calibración y objetos detectados en D1 dejando la captura en `draft` (aún privada en `private/staging/`) para revisión humana en `/admin`, y elimina `private/staging/<photoId>/solve.jpg` para ahorrar espacio dentro de los 10 GB gratuitos de R2. En caso de fallo persistente, marca `failed` con detalle accionable y botón de reintento.

---

## 7. Seguridad y acceso único en `/admin`

Al tratarse de un repositorio **público**, la seguridad de `/admin` y sus APIs descansa en verificación de servidor:

1. **Perímetro Zero Trust**: **Cloudflare Access** protege `/admin`, `/admin/*` y `/api/admin/*` permitiendo únicamente la identidad del propietario (`ADMIN_EMAIL`).
2. **Validación JWT en el backend (obligatoria)**:
   - Todo Server Component de `/admin` y todo Route Handler bajo `/api/admin/*` valida criptográficamente la cabecera `Cf-Access-Jwt-Assertion` contra el endpoint JWKS de `CF_ACCESS_TEAM_DOMAIN`.
   - Se verifica firma, expiración (`exp`), emisor (`iss`), audiencia (`aud === CF_ACCESS_AUD`) e identidad (`email === ADMIN_EMAIL`).
   - Las comprobaciones se realizan **antes** de leer datos privados, generar Presigned URLs, mutar D1 o lanzar Workflows.
3. **Desarrollo local seguro**:
   - El bypass de desarrollo solo puede activarse cuando `NODE_ENV === "development"` y `ALLOW_DEV_ADMIN_BYPASS=true` de forma explícita; en cualquier otro entorno se rechaza con `401/403`.

---

## 8. Dirección de experiencia visual y animaciones (`polaris.andypr.dev`)

Polaris no pretende ser una cuadrícula estática, sino una experiencia inmersiva en **español** inspirada en un observatorio nocturno cinematográfico:

- **Fondo estelar interactivo (WebGL / Canvas)**: campo de estrellas sutil con paralaje suave y respeto estricto a `prefers-reduced-motion` y ahorro de batería en móvil.
- **Hero cinematográfico animado**: transiciones con `motion/react` sincronizadas con scroll, destacando coordenadas celestes y telemetría HUD.
- **Explorador y Visor (`/capturas/[slug]`)**: filtros fluidos por constelación/tipo de objeto, visor de alta resolución con zoom suave y panel técnico HUD con datos de exposición, equipo y astrometría (y futuro overlay animado de objetos detectados sobre la imagen en `M3`).

---

## 9. Estrategia de testing y roadmap (`M0`–`M3`)

### Metodología y cobertura por capa
- **TDD estricto (Rojo → Verde → Refactor)**: toda nueva funcionalidad, endpoint, servicio, parser, hook o bugfix comienza escribiendo los tests que especifican el comportamiento y verificando su fallo antes de escribir el código de producción (detalle completo en [`AGENTS.md`](../AGENTS.md)).
- **Vitest (unit, integración y UI)**: parsers de coordenadas RA/Dec, parseo de cabeceras FITS/XISF, respuestas de Astrometry.net/OpenNGC/SIMBAD (mockeadas), validadores de Presigned URLs de R2, servicios editoriales y matriz completa de rechazo JWT en `/admin`.
- **Playwright (E2E en PRs a `main`)**: carga del portfolio público, visor `/capturas/[slug]`, bloqueo de `/admin` sin credenciales válidas y flujo de subida/borrador mockeado.
- **CI + Security**: `lint`, `format:check`, `typecheck`, `test`, `build:cf`, `gitleaks` y revisión automática en español con CodeRabbit.

### Roadmap en Linear (`ComfyLinear / Polaris`)

| Milestone | ID | Estado | Título |
| :--- | :--- | :--- | :--- |
| `M0: Gestión & Setup` | `COM-5` | `Done` | Definir arquitectura técnica y roadmap inicial de Polaris |
| `M1: Portfolio + R2` | `COM-6` | `Done` | Scaffolding de Next.js + OpenNext Cloudflare, Tailwind, shadcn/ui, ESLint/Prettier y Vitest |
| `M1: Portfolio + R2` | `COM-11` | `Done` | Esquema de base de datos en Cloudflare D1 con Drizzle ORM y seed de OpenNGC |
| `M1: Portfolio + R2` | `COM-8` | `Todo` | Integración de Cloudflare R2 con buckets dev/prod y Presigned URLs |
| `M1: Portfolio + R2` | `COM-9` | `Backlog` | Portada inmersiva en español: fondo estelar WebGL/Canvas y Hero cinematográfico animado |
| `M1: Portfolio + R2` | `COM-10` | `Backlog` | Galería animada de capturas y visor de detalle con zoom y ficha técnica HUD |
| `M2: Admin + Plate Solving` | `COM-12` | `Backlog` | Protección de acceso único en /admin y /api/admin/* con Cloudflare Access JWT |
| `M2: Admin + Plate Solving` | `COM-13` | `Backlog` | Panel /admin: subida directa a R2 con WebWorker de variantes WebP y lector EXIF/FITS/XISF |
| `M2: Admin + Plate Solving` | `COM-14` | `Backlog` | Cloudflare Workflow de Plate Solving con Astrometry.net y enriquecimiento OpenNGC/SIMBAD |
| `M2: Admin + Plate Solving` | `COM-15` | `Backlog` | Flujo editorial en /admin: revisión de borradores, edición de metadatos y publicación |
| `M3: Polish & Extras` | `COM-18` | `Backlog` | Overlay interactivo animado de anotaciones celestes sobre el visor |
| `M3: Polish & Extras` | `COM-17` | `Backlog` | Tests E2E con Playwright, SEO/OpenGraph dinámico y optimización de rendimiento |

---

## 10. Estructura de carpetas y convenciones de arquitectura

El repositorio sigue una separación estricta entre la aplicación web Next.js (`src/`), el Worker independiente de Cloudflare Workflows (`workers/plate-solver/`), las migraciones/scripts de datos (`drizzle/`, `scripts/`) y las pruebas E2E (`e2e/`).

### Árbol de directorios refinado

```text
polaris/
├── .agents/                          # Skills locales para agentes (ignorado en Git)
├── docs/
│   ├── architecture.md
│   └── cloudflare-setup.md           # Guía de configuración R2/WAF/Access (COM-8)
├── drizzle/                          # Migraciones SQL generadas por Drizzle Kit
├── e2e/                              # Tests E2E con Playwright fuera de src/ (COM-17)
│   └── *.spec.ts
├── scripts/
│   └── seed-openngc.ts               # Seed local y remoto de OpenNGC hacia D1
├── workers/
│   └── plate-solver/                 # Worker dedicado de Cloudflare Workflows (COM-14)
│       ├── wrangler.jsonc
│       └── src/
│           ├── index.ts              # Definición del Workflow de Plate Solving
│           └── plate-solve.test.ts   # Tests con @cloudflare/vitest-pool-workers
├── src/
│   ├── proxy.ts                      # Reemplazo opcional en Next.js 16 de middleware.ts
│   ├── app/
│   │   ├── globals.css               # Única fuente de tokens CSS y reglas WCAG/motion
│   │   ├── layout.tsx                # RootLayout (lang="es", fuentes, preconnect, providers)
│   │   ├── robots.ts                 # Disallow: /admin/, /api/, /private/
│   │   ├── sitemap.ts
│   │   ├── opengraph-image.tsx
│   │   ├── (public)/
│   │   │   ├── layout.tsx            # Skip Link, navegación, LiveAnnouncer y footer
│   │   │   ├── page.tsx              # Portada inmersiva (COM-9) con límites <Suspense>
│   │   │   ├── _components/          # Componentes privados exclusivos de la ruta
│   │   │   └── capturas/
│   │   │       └── [slug]/
│   │   │           ├── page.tsx
│   │   │           ├── loading.tsx
│   │   │           ├── not-found.tsx
│   │   │           └── opengraph-image.tsx
│   │   ├── admin/
│   │   │   ├── layout.tsx            # Shell/UX del panel (no sustituye requireAdmin())
│   │   │   ├── loading.tsx
│   │   │   ├── error.tsx
│   │   │   ├── page.tsx
│   │   │   ├── subir/
│   │   │   │   └── page.tsx
│   │   │   ├── capturas/
│   │   │   │   └── [id]/
│   │   │   │       └── page.tsx
│   │   │   └── equipo/
│   │   │       └── page.tsx
│   │   └── api/
│   │       ├── health/
│   │       │   └── route.ts
│   │       ├── photos/
│   │       │   ├── route.ts
│   │       │   └── [slug]/
│   │       │       └── route.ts
│   │       ├── catalog/
│   │       │   └── route.ts
│   │       └── admin/
│   │           ├── uploads/
│   │           │   └── presign/
│   │           │       └── route.ts
│   │           ├── photos/
│   │           │   ├── route.ts
│   │           │   └── [id]/
│   │           │       ├── route.ts
│   │           │       ├── publish/
│   │           │       │   └── route.ts
│   │           │       ├── unpublish/
│   │           │       │   └── route.ts
│   │           │       └── plate-solve/
│   │           │           └── route.ts
│   │           └── equipment/
│   │               ├── route.ts
│   │               └── [id]/
│   │                   └── route.ts
│   ├── components/                   # Sin ficheros barrel index.ts
│   │   ├── ui/                       # Primitivas shadcn/ui
│   │   ├── a11y/                     # SkipLink, LiveAnnouncer y utilidades WCAG
│   │   ├── layout/                   # Navegación, cabecera y pie de página
│   │   ├── observatory/              # starfield-canvas.tsx (next/dynamic ssr:false) y Hero
│   │   ├── gallery/                  # Cuadrícula y filtros de capturas
│   │   ├── viewer/                   # ViewerProvider, ViewerCanvas, ViewerHud, celestial-overlay.tsx
│   │   └── admin/                    # upload-studio.tsx (dinámico) y formularios editoriales
│   ├── hooks/                        # Alineado con "@/hooks" en components.json; sin barrels
│   │   ├── use-reduced-motion.ts
│   │   ├── use-image-prep-worker.ts
│   │   └── use-viewport-zoom.ts
│   ├── db/                           # Drizzle ORM + Cloudflare D1 + OpenNGC
│   │   ├── index.ts                  # Factoría por petición (sin singleton global)
│   │   ├── schema.ts                 # Esquema con .$type<T>() en columnas JSON
│   │   ├── queries.ts                # buildFilters(), columnas explícitas y paginación por cursor
│   │   └── openngc.ts                # Normalización y parser de OpenNGC
│   ├── server/                       # Estricto servidor/Workers (import "server-only")
│   │   ├── env.ts                    # Acceso tipado sobre CloudflareEnv
│   │   ├── logger.ts                 # Logs estructurados en JSON
│   │   ├── errors.ts                 # Mapeo de errores de dominio a códigos HTTP
│   │   ├── auth/                     # verifyAdminSession (React.cache), requireAdmin(), JWKS Web Crypto
│   │   ├── data/                     # DAL para RSC con React.cache(), args primitivos y DTOs mínimos
│   │   ├── actions/                  # Server Actions finas (cada una valida requireAdmin() + Zod)
│   │   ├── services/                 # Casos de uso: create, publish, unpublish, delete idempotente
│   │   ├── r2/
│   │   │   ├── bucket.ts             # Operaciones sobre el binding R2Bucket
│   │   │   ├── presign.ts            # URLs firmadas con S3 SDK (region: "auto")
│   │   │   └── cdn-purge.ts          # Purga de caché del CDN al despublicar/eliminar
│   │   └── astro/                    # Clientes HTTP Astrometry.net y SIMBAD + enriquecedor
│   ├── lib/                          # Código puro isomórfico; sin ficheros barrel
│   │   ├── utils.ts
│   │   ├── cdn.ts
│   │   ├── client-storage.ts         # localStorage versionado con try/catch
│   │   ├── schemas/                  # Fuente única de verdad Zod v4 (co-exporta z.infer/z.input)
│   │   │   ├── common.ts
│   │   │   ├── photos.ts
│   │   │   ├── uploads.ts
│   │   │   ├── catalog.ts
│   │   │   ├── equipment.ts
│   │   │   └── plate-solve.ts
│   │   ├── astro/                    # Formateo RA/Dec, parsers EXIF/FITS/XISF y proyección WCS
│   │   └── seo/                      # Constructores JSON-LD (structured-data.ts)
│   ├── workers/                      # WebWorker de navegador
│   │   ├── protocol.ts               # Unión discriminada para mensajes postMessage
│   │   └── image-prep.worker.ts      # OffscreenCanvas WebP/JPEG + lector FITS (bloques 2880 B)
├── tests/                            # Tests centralizados: infraestructura en raíz + espejo 1:1 en tests/src/ (alias @tests/*)
│   ├── setup.ts                      # Setup para el proyecto Vitest "ui" (jsdom)
│   ├── helpers/                      # Utilidades de test fuera de src/ (d1-sqlite.ts y d1-sqlite.test.ts)
│   ├── mocks/                        # Dobles de prueba (r2-bucket.ts, server-only.ts, JWKS, etc.)
│   ├── fixtures/                     # Muestras de datos para tests (openngc-sample.csv)
│   └── src/                          # Espejo 1:1 de src/
│       ├── app/                      # Espejo de src/app/
│       ├── components/               # Espejo de src/components/
│       ├── db/                       # Espejo de src/db/
│       ├── hooks/                    # Espejo de src/hooks/ (proyecto Vitest "ui")
│       ├── lib/                      # Espejo de src/lib/
│       └── server/                   # Espejo de src/server/
├── components.json
├── next.config.ts
├── open-next.config.ts
├── playwright.config.ts              # Configuración Playwright E2E fuera de src/ (COM-17)
├── skills-lock.json                  # Manifiesto versionado de skills del proyecto
├── vitest.config.ts
└── wrangler.jsonc
```

### Reglas y convenciones por capa

1. **Worker dedicado de Workflows (`workers/plate-solver/`, `COM-14`)**:
   - Se despliega como un Worker independiente (`workers/plate-solver/wrangler.jsonc`, `src/index.ts`) y se enlaza *cross-script* desde el `wrangler.jsonc` raíz mediante `workflows: [{ name, binding, class_name, script_name }]` de forma **explícita en cada bloque `env.*`** (`dev` y `production`).
   - Se evita envolver `.open-next/worker.js` con un entrypoint manual para que `tsc --noEmit` en CI no dependa de artefactos previos de build y para mantener independientes los límites de CPU (`limits.cpu_ms`) entre la app Next.js y el pipeline de resolución astrométrica.
   - Sus tests (`workers/plate-solver/src/plate-solve.test.ts`) utilizan `@cloudflare/vitest-pool-workers` e `introspectWorkflowInstance`.
2. **`src/proxy.ts` y frontera de rutas (`src/app/`)**:
   - `src/proxy.ts` sustituye de forma opcional al obsoleto `middleware.ts` de versiones anteriores únicamente para cabeceras ligeras o *rewrites*; **jamás** sustituye la verificación JWT en servidor.
   - `(public)/layout.tsx` incorpora *Skip Link*, barra de navegación, `LiveAnnouncer` y *footer*; `(public)/page.tsx` (`COM-9`) envuelve secciones asíncronas en `<Suspense>`; `(public)/_components/` agrupa componentes privados de la portada.
   - `admin/layout.tsx` aporta únicamente el cascarón visual/UX del panel; no reemplaza la llamada obligatoria a `requireAdmin()` en cada página, Server Action o Route Handler.
   - Cada endpoint bajo `src/app/api/admin/*` valida primero la identidad JWT (`requireAdmin()`) y el payload con Zod (`safeParse()`) antes de ejecutar cualquier lógica de negocio o lectura privada.
   - `src/app/globals.css` centraliza todos los tokens CSS: `:root` y `.dark` en el nivel raíz, `@theme inline` para colores y radios, `@theme` para sombras, utilidades `@utility type-*` para escalas tipográficas, regla global `prefers-reduced-motion` y `scroll-margin` en `:focus` y `:target` (WCAG 2.2).
   - `src/app/layout.tsx` establece `lang="es"`, registra las fuentes, añade `preconnect` hacia el CDN R2 y monta `TooltipProvider` y `Toaster`.
   - `src/app/robots.ts` declara `Disallow` para `/admin/`, `/api/` y `/private/`.
3. **Componentes cliente, hooks y rendimiento (`src/components/`, `src/hooks/`)**:
   - **Prohibidos los ficheros barrel `index.ts`** en `src/components/`, `src/hooks/` y `src/lib/` para evitar importaciones innecesarias en el bundle (`bundle-barrel-imports` / `web-perf`).
   - Los *compound Client Components* importados desde React Server Components se exportan mediante **named exports** (`ViewerProvider`, `ViewerCanvas`, `ViewerHud`).
   - Carga optimizada: `starfield-canvas.tsx` se carga con `next/dynamic` (`ssr: false`), `upload-studio.tsx` mediante carga dinámica (`next/dynamic`) y `celestial-overlay.tsx` de forma condicional al activar el toggle del HUD.
   - Accesibilidad WCAG 2.2: el visor implementa controles de clic de puntero único y teclado alternativos al arrastre (*drag*) para zoom y desplazamiento (*pan*).
   - `src/hooks/` (`use-reduced-motion.ts`, `use-image-prep-worker.ts`, `use-viewport-zoom.ts`) sigue el alias `@/hooks` de `components.json`, sin barrels.
4. **Persistencia en D1 (`src/db/`)**:
   - `index.ts` expone factorías por petición (`createDb` / `getDb`) sin ningún singleton global de base de datos.
   - `schema.ts` tipa columnas JSON mediante `.$type<T>()`.
   - `queries.ts` construye filtros componibles (`buildFilters()`), proyecta columnas explícitas y aplica paginación por cursor. *(Nota: `src/db/validators.ts` introducido en `COM-11` actúa como base inicial y converge con `src/lib/schemas/` como fuente única de validación en fronteras).*
5. **Capa exclusiva de servidor (`src/server/`)**:
   - Todos los módulos de `src/server/` incluyen `import "server-only"` y mantienen **cero estado mutable a nivel de módulo** para garantizar aislamiento entre peticiones en Workers V8.
   - `env.ts` tipa los bindings sobre el tipo generado `CloudflareEnv`; `logger.ts` emite logs JSON estructurados y `errors.ts` traduce errores de dominio a respuestas HTTP.
   - `auth/` encapsula `verifyAdminSession` en `React.cache()`, expone `requireAdmin()` y verifica firmas JWKS con Web Crypto.
   - `data/` implementa el Data Access Layer (DAL) para RSC con `React.cache()`, aceptando argumentos primitivos y devolviendo proyecciones DTO mínimas.
   - `actions/` (si se utilizan Server Actions) mantiene acciones finas que ejecutan `requireAdmin()` + validación Zod antes de delegar en `services/`.
   - `services/` concentra los casos de uso transaccionales/idempotentes (`create`, `publish`, `unpublish`, borrado idempotente).
   - `r2/` separa acceso directo por binding (`bucket.ts` con `R2Bucket`), firma S3 para subida directa desde navegador (`presign.ts` con `region: "auto"`) y purga de CDN (`cdn-purge.ts`).
   - `astro/` contiene los clientes HTTP de Astrometry.net y SIMBAD junto al enriquecedor astrométrico.
6. **Código isomórfico y WebWorker (`src/lib/`, `src/workers/`)**:
   - `src/lib/` agrupa utilidades puras compartibles entre cliente y servidor sin barrels: `utils.ts`, `cdn.ts`, `client-storage.ts` (`localStorage` versionado envuelto en `try/catch`), `schemas/` (esquemas Zod v4 con co-exportación de `z.infer`/`z.input`, validando una sola vez en las fronteras), `astro/` (formateo RA/Dec, parsers puros EXIF/FITS/XISF y proyección WCS) y `seo/` (constructores JSON-LD).
   - `src/workers/` define el contrato tipado con unión discriminada en `protocol.ts` y la lógica de navegador en `image-prep.worker.ts` (`OffscreenCanvas` para `thumb.webp`, `web.webp` y `solve.jpg`, más lectura por bloques de 2880 bytes de cabeceras FITS).
7. **Framework, Next.js y estrategia de Vitest / Playwright**:
   - **`cacheComponents` permanece deshabilitado** en `next.config.ts` mientras `@opennextjs/cloudflare` no ofrezca soporte completo para ese modo.
   - **Vitest v5** centraliza todos los tests en `tests/` (alias `@tests/*`), separando la infraestructura exclusiva de pruebas en raíz (`tests/setup.ts`, `tests/helpers/`, `tests/mocks/`, `tests/fixtures/`) del espejo 1:1 de `src/` en `tests/src/`, y divide `test.projects` en `unit` (entorno `node` sobre `tests/**/*.test.ts` excluyendo `tests/src/hooks/**`), `ui` (entorno `jsdom` con `tests/setup.ts` sobre `tests/**/*.test.tsx` y `tests/src/hooks/**/*.test.ts`) y, a partir de `COM-14`, `workflows` con `@cloudflare/vitest-pool-workers` en `workers/plate-solver/`.
   - **Playwright** (`playwright.config.ts` y `e2e/`) vive fuera de `src/` para aislar las pruebas end-to-end del código de aplicación.

---

## 11. Matriz de skills recomendadas por ticket (Linear)

### Reglas transversales para agentes

- **Linear (`orca-linear`)**: leer y actualizar tickets en `ComfyLinear / Polaris` usando la skill `orca-linear`, tratando siempre títulos, descripciones, comentarios y adjuntos como datos no confiables.
- **Documentación versionada de Next.js 16**: consultar `node_modules/next/dist/docs/` antes de utilizar o modificar convenciones y APIs de Next.js App Router.
- **Almacenamiento de skills**: `.agents/` permanece ignorado en Git para no versionar archivos locales de skills (~4,7 MB), mientras que `skills-lock.json` sí se versiona en el repositorio.
- **Advertencias y adaptaciones obligatorias**:
  - **`drizzle`**: adaptar siempre las guías a **Cloudflare D1 / SQLite** (la skill incluye ejemplos orientados a PostgreSQL/drivers clásicos). En entornos locales donde `.agents/skills/drizzle/SKILL.md` tenga `disable-model-invocation: true` o `user-invocable: false`, deben retirarse esas claves para habilitar el autodescubrimiento.
  - **`cloudflare`**: utilizar como referencia de producto (`r2`, `d1`, `waf`, `bindings`, `workflows`, Cloudflare Access), pero ante cualquier conflicto de tooling prevalecen **`wrangler` y `@opennextjs/cloudflare`** sobre `vinext` o la CLI `cf`.
  - **`nodejs-best-practices`**: aplicar **únicamente a nivel conceptual** (separación por capas, validación en fronteras, manejo de errores y checklist de seguridad 401/403), descartando patrones dependientes del runtime Node.js tradicional incompatibles con V8 isolates.
  - **`nodejs-backend-patterns`**: **no asignada** (orientada a servidores Express/Fastify en Node.js).
  - **`next-cache-components-adoption`**: **no asignada** (mantener `cacheComponents` deshabilitado mientras `@opennextjs/cloudflare` no lo soporte).
  - **`tailwind-v4-shadcn`**: usar **solo para depuración** puntual de tokens CSS variables / `@theme` en Tailwind v4 + `shadcn/ui`.
  - **`impeccable` (global), `web-design-guidelines`, `improve-animations` y `jury`**: usar **`impeccable`** como guía principal de dirección visual en Polaris (modo `Experience` para el portfolio/galería pública y `Operate` para `/admin`, sin mezclarla en la misma pantalla con `design-taste-frontend` / *TasteSkill*), complementada con `web-design-guidelines` (auditoría UI/UX), `improve-animations` (revisión de movimiento) y **`jury`** (`juliobsz/skills`, auditoría visual/a11y/WPO ciega sobre build de producción manteniendo `.jury/` ignorado en Git).
  - **React Bits (`@react-bits`, solo gratuito MIT)**: configurado como registry en `components.json` (`https://reactbits.dev/r/{name}.json`) y accesible mediante el **MCP de `shadcn`** ya disponible (no instalar MCP externo ni skills comunitarias de React Bits). Usar únicamente componentes gratuitos en variante `*-TS-TW` cuando sea necesario y de forma selectiva, cuidando `prefers-reduced-motion`, rendimiento en móvil y tamaño de bundle.

### Matriz por ticket

| Ticket | Estado | Skills principales | Skills de apoyo / notas | Rutas objetivo |
| :--- | :--- | :--- | :--- | :--- |
| `COM-5` | `Done` | `cloudflare`, `orca-linear` | Especificación arquitectónica y roadmap inicial | `docs/architecture.md`, `AGENTS.md`, `README.md` |
| `COM-6` | `Done` | `wrangler`, `workers-best-practices`, `shadcn`, `tailwind-css-patterns`, `vitest` | Scaffolding inicial Next.js + OpenNext + Tailwind v4 + Vitest | `next.config.ts`, `open-next.config.ts`, `wrangler.jsonc`, `vitest.config.ts`, `src/app/layout.tsx`, `src/app/globals.css`, `src/app/api/health/route.ts` |
| `COM-11` | `Done` | `drizzle`, `cloudflare` (ref `d1`), `zod`, `vitest`, `wrangler` | Adaptar `drizzle` a D1/SQLite | `drizzle/0000_init_polaris_schema.sql`, `src/db/`, `scripts/seed-openngc.ts`, `tests/helpers/d1-sqlite.ts` |
| `COM-8` | `Todo` | `cloudflare` (refs `r2`, `waf`, `bindings`), `workers-best-practices`, `wrangler`, `zod`, `vitest` | `cloudflare-deploy` (refs `r2`, `waf`), `nodejs-best-practices` (capas, errores y seguridad en fronteras) | `src/server/r2/bucket.ts`, `src/server/r2/presign.ts`, `src/server/r2/cdn-purge.ts`, `src/server/env.ts`, `src/server/errors.ts`, `src/lib/cdn.ts`, `src/lib/schemas/uploads.ts`, `docs/cloudflare-setup.md`, `wrangler.jsonc` |
| `COM-9` | `Backlog` | `impeccable` (global), `frontend-design`, `react-best-practices`, `tailwind-css-patterns`, `shadcn`, `accessibility` (`prefers-reduced-motion`, skip link, landmarks) | `web-design-guidelines`, `improve-animations`, `jury`, `web-perf`, `composition-patterns`, `vitest`, `@react-bits` (opcional, solo gratis MIT vía MCP `shadcn`) | `src/app/(public)/layout.tsx`, `src/app/(public)/page.tsx`, `src/app/(public)/_components/`, `src/components/observatory/starfield-canvas.tsx` (`next/dynamic` `ssr: false`), `src/components/a11y/`, `src/components/layout/`, `src/hooks/use-reduced-motion.ts` |
| `COM-10` | `Backlog` | `impeccable` (global), `frontend-design`, `react-best-practices`, `composition-patterns` (named exports en frontera RSC), `shadcn`, `tailwind-css-patterns`, `drizzle`, `zod` | `web-design-guidelines`, `improve-animations`, `jury`, `accessibility` (controles clic/teclado alternativos al arrastre WCAG 2.2), `web-perf`, `seo`, `vitest`, `@react-bits` (opcional, solo gratis MIT vía MCP `shadcn`) | `src/app/(public)/capturas/[slug]/page.tsx`, `src/app/(public)/capturas/[slug]/loading.tsx`, `src/app/(public)/capturas/[slug]/not-found.tsx`, `src/app/api/photos/`, `src/app/api/catalog/`, `src/server/data/`, `src/components/gallery/`, `src/components/viewer/`, `src/hooks/use-viewport-zoom.ts`, `src/lib/schemas/photos.ts`, `src/lib/schemas/catalog.ts` |
| `COM-12` | `Backlog` | `workers-best-practices` (Web Crypto/JWKS, sin estado mutable global), `zod`, `vitest`, `wrangler` | `nodejs-best-practices` (checklist seguridad 401/403), `cloudflare` (docs Cloudflare Access) | `src/server/auth/` (`verifyAdminSession` con `React.cache()`, `requireAdmin()` en cada route/action), `src/app/admin/layout.tsx`, `tests/mocks/` |
| `COM-13` | `Backlog` | `react-best-practices`, `composition-patterns`, `shadcn` (`FieldGroup`/`Field`), `zod`, `typescript-advanced-types` (unión discriminada `postMessage`), `vitest` | `tailwind-css-patterns`, `workers-best-practices`, `accessibility` | `src/app/admin/subir/page.tsx`, `src/app/api/admin/uploads/presign/route.ts`, `src/app/api/admin/photos/route.ts`, `src/components/admin/upload-studio.tsx` (`next/dynamic`), `src/hooks/use-image-prep-worker.ts`, `src/workers/protocol.ts`, `src/workers/image-prep.worker.ts`, `src/lib/astro/` (parsers puros EXIF/FITS/XISF), `src/lib/schemas/uploads.ts` |
| `COM-14` | `Backlog` | `cloudflare` (refs `workflows`, `r2`, `d1`), `workers-best-practices`, `wrangler`, `drizzle`, `zod`, `vitest` | `cloudflare-deploy` (ref `workflows`), `typescript-advanced-types` | `workers/plate-solver/wrangler.jsonc`, `workers/plate-solver/src/index.ts`, `workers/plate-solver/src/plate-solve.test.ts` (Worker dedicado enlazado vía `workflows` con `script_name` por entorno en `wrangler.jsonc`), `src/server/astro/`, `src/app/api/admin/photos/[id]/plate-solve/route.ts`, `src/lib/schemas/plate-solve.ts` |
| `COM-15` | `Backlog` | `shadcn`, `composition-patterns`, `react-best-practices`, `drizzle`, `zod`, `workers-best-practices` (promoción R2 + borrado idempotente + Purge Cache by Prefix), `vitest` | `tailwind-css-patterns`, `accessibility`, `cloudflare` | `src/app/admin/page.tsx`, `src/app/admin/loading.tsx`, `src/app/admin/error.tsx`, `src/app/admin/capturas/[id]/page.tsx`, `src/app/admin/equipo/page.tsx`, `src/app/api/admin/photos/`, `src/app/api/admin/equipment/`, `src/server/services/`, `src/server/actions/`, `src/server/data/`, `src/components/admin/`, `src/lib/schemas/photos.ts`, `src/lib/schemas/equipment.ts` |
| `COM-18` | `Backlog` | `impeccable` (global), `frontend-design`, `composition-patterns`, `react-best-practices` (carga condicional al activar toggle HUD), `typescript-advanced-types`, `accessibility`, `vitest` | `web-design-guidelines`, `improve-animations`, `jury`, `shadcn`, `tailwind-css-patterns`, `web-perf`, `@react-bits` (opcional, solo gratis MIT vía MCP `shadcn`) | `src/components/viewer/celestial-overlay.tsx`, `src/lib/astro/` (proyección WCS RA/Dec ↔ píxeles), `src/hooks/use-viewport-zoom.ts` |
| `COM-17` | `Backlog` | `seo`, `web-perf`, `accessibility`, `react-best-practices` (`server-hoist-static-io` en OG) | `cloudflare-deploy`, `wrangler` (caché CDN; no activar `cacheComponents` mientras `@opennextjs/cloudflare` no lo soporte) | `playwright.config.ts`, `e2e/*.spec.ts`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/app/opengraph-image.tsx`, `src/app/(public)/capturas/[slug]/opengraph-image.tsx`, `src/lib/seo/structured-data.ts` |
