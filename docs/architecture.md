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

### Qué se testea en cada capa
- **Vitest (unit e integración)**: parsers de coordenadas RA/Dec, parseo de cabeceras FITS/XISF, respuestas de Astrometry.net/OpenNGC/SIMBAD (mockeadas), validadores de Presigned URLs de R2 y matriz completa de rechazo JWT en `/admin`.
- **Playwright (E2E en PRs a `main`)**: carga del portfolio público, visor `/capturas/[slug]`, bloqueo de `/admin` sin credenciales válidas y flujo de subida/borrador mockeado.
- **CI + Security**: `lint`, `typecheck`, `test`, `build`, `gitleaks` y revisión automática en español con CodeRabbit.

### Roadmap en Linear (`ComfyLinear / Polaris`)

| Milestone | ID | Título |
| :--- | :--- | :--- |
| `M0: Gestión & Setup` | `COM-5` | Definir arquitectura técnica y roadmap inicial de Polaris |
| `M1: Portfolio + R2` | `COM-6` | Scaffolding de Next.js + OpenNext Cloudflare, Tailwind, shadcn/ui, ESLint/Prettier y Vitest |
| `M1: Portfolio + R2` | `COM-11` | Esquema de base de datos en Cloudflare D1 con Drizzle ORM y seed de OpenNGC |
| `M1: Portfolio + R2` | `COM-8` | Integración de Cloudflare R2 con buckets dev/prod y Presigned URLs |
| `M1: Portfolio + R2` | `COM-9` | Portada inmersiva en español: fondo estelar WebGL/Canvas y Hero cinematográfico animado |
| `M1: Portfolio + R2` | `COM-10` | Galería animada de capturas y visor de detalle con zoom y ficha técnica HUD |
| `M2: Admin + Plate Solving` | `COM-12` | Protección de acceso único en /admin y /api/admin/* con Cloudflare Access JWT |
| `M2: Admin + Plate Solving` | `COM-13` | Panel /admin: subida directa a R2 con WebWorker de variantes WebP y lector EXIF/FITS/XISF |
| `M2: Admin + Plate Solving` | `COM-14` | Cloudflare Workflow de Plate Solving con Astrometry.net y enriquecimiento OpenNGC/SIMBAD |
| `M2: Admin + Plate Solving` | `COM-15` | Flujo editorial en /admin: revisión de borradores, edición de metadatos y publicación |
| `M3: Polish & Extras` | `COM-18` | Overlay interactivo animado de anotaciones celestes sobre el visor |
| `M3: Polish & Extras` | `COM-17` | Tests E2E con Playwright, SEO/OpenGraph dinámico y optimización de rendimiento |
