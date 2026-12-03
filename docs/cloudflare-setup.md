# Guía operativa de Cloudflare R2, CORS, WAF y CDN en Polaris

Este documento recoge la configuración, aislamiento de entornos y verificación de seguridad para los buckets de **Cloudflare R2** (`polaris-dev` y `polaris-prod`), los dominios personalizados del CDN (`cdn-dev.polaris.andypr.dev` y `cdn.polaris.andypr.dev`) y la purga de caché.

---

## 1. Separación de entornos y bindings en `wrangler.jsonc`

El proyecto separa estrictamente desarrollo y producción tanto en D1 como en R2 y dominios CDN:

| Recurso | Desarrollo / Local (`--env dev`) | Producción (`--env production`) |
| :--- | :--- | :--- |
| **Bucket R2** | `polaris-dev` | `polaris-prod` |
| **Binding Workers** | `R2_BUCKET` | `R2_BUCKET` |
| **Dominio CDN público** | `https://cdn-dev.polaris.andypr.dev` | `https://cdn.polaris.andypr.dev` |
| **Origen permitido en CORS** | `http://localhost:3000` (y previews dev si aplica) | `https://polaris.andypr.dev` |

> **Regla de seguridad**: ningún test automatizado ni prueba en local debe apuntar jamás a `polaris-prod`. La función `resolveR2S3Config()` en `src/server/env.ts` valida explícitamente la correspondencia entre `R2_BUCKET_NAME` y el host de `R2_PUBLIC_BASE_URL` y rechaza cualquier URL `*.r2.dev` o sin `https://`.

---

## 2. Deshabilitar subdominios públicos `*.r2.dev`

Los subdominios gestionados `*.r2.dev` omiten las reglas WAF de la zona de Cloudflare, por lo que **deben permanecer deshabilitados** en ambos buckets para impedir lecturas directas de `private/staging/`:

```bash
# Verificar estado actual
pnpm exec wrangler r2 bucket dev-url get polaris-dev
pnpm exec wrangler r2 bucket dev-url get polaris-prod

# Si estuviera activo en alguno, deshabilitarlo inmediatamente
pnpm exec wrangler r2 bucket dev-url disable polaris-dev
pnpm exec wrangler r2 bucket dev-url disable polaris-prod
```

Salida esperada en ambos buckets:
`Public access via the r2.dev URL is disabled.`

---

## 3. Política CORS para subida directa con Presigned URLs

El navegador sube los derivados (`thumb.webp`, `web.webp`, `solve.jpg` y `full.<ext>`) directamente al endpoint S3 de R2 mediante `PUT` firmado con `Content-Type` y `Content-Length` acotados a `private/staging/<photoId>/...`.

### Política recomendada para `polaris-dev` (`cors-dev.json` temporal, no commitear si contiene dominios locales específicos innecesarios)

```json
{
  "rules": [
    {
      "allowed": {
        "origins": ["http://localhost:3000"],
        "methods": ["PUT"],
        "headers": ["Content-Type"]
      },
      "exposeHeaders": ["ETag"],
      "maxAgeSeconds": 600
    }
  ]
}
```

### Política recomendada para `polaris-prod`

```json
{
  "rules": [
    {
      "allowed": {
        "origins": ["https://polaris.andypr.dev"],
        "methods": ["PUT"],
        "headers": ["Content-Type"]
      },
      "exposeHeaders": ["ETag"],
      "maxAgeSeconds": 600
    }
  ]
}
```

Aplicación y verificación con Wrangler:

```bash
pnpm exec wrangler r2 bucket cors set polaris-dev --file cors-dev.json
pnpm exec wrangler r2 bucket cors set polaris-prod --file cors-prod.json

pnpm exec wrangler r2 bucket cors list polaris-dev
pnpm exec wrangler r2 bucket cors list polaris-prod
```

Notas clave de compatibilidad:
- `src/server/r2/presign.ts` firma `content-type` y `content-length` en `X-Amz-SignedHeaders` y configura `requestChecksumCalculation: "WHEN_REQUIRED"` en `@aws-sdk/client-s3` para evitar cabeceras CRC32 incompatibles en subidas `PUT` desde navegador.
- El navegador envía `Content-Length` automáticamente con el tamaño exacto del `Blob`/`File`; la cabecera que el código cliente debe pasar explícitamente en `fetch(url, { method: "PUT", headers, body })` es `Content-Type`.

---

## 4. Dominios personalizados (`cdn*.polaris.andypr.dev`) y regla WAF deny-by-default

Antes de conectar los dominios personalizados a los buckets, crea la **WAF Custom Rule** en la zona `andypr.dev` para aplicar aislamiento **deny-by-default**: todo lo que no empiece por `/public/photos/` debe bloquearse en el edge.

### Regla WAF Custom Rule (obligatoria antes de exponer objetos)

1. En Cloudflare Dashboard → Zona `andypr.dev` → **Security** → **WAF** → **Custom rules** → **Create rule**.
2. Nombre: `Polaris R2 CDN - Block non-public prefixes`.
3. Expresión (**Edit expression**):

```text
(http.host in {"cdn.polaris.andypr.dev" "cdn-dev.polaris.andypr.dev"} and not starts_with(http.request.uri.path, "/public/photos/"))
```

4. Acción: **Block**.
5. Guardar y desplegar la regla **antes** de subir o conectar los Custom Domains.

### Conectar los Custom Domains en R2

Solo tras activar la regla WAF:

```bash
pnpm exec wrangler r2 bucket domain add polaris-dev --domain cdn-dev.polaris.andypr.dev --zone-id <CF_ZONE_ID>
pnpm exec wrangler r2 bucket domain add polaris-prod --domain cdn.polaris.andypr.dev --zone-id <CF_ZONE_ID>

pnpm exec wrangler r2 bucket domain list polaris-dev
pnpm exec wrangler r2 bucket domain list polaris-prod
```

### Regla de caché recomendada

En **Caching** → **Cache Rules**, configura una regla para `http.host in {"cdn.polaris.andypr.dev" "cdn-dev.polaris.andypr.dev"}` y `starts_with(http.request.uri.path, "/public/photos/")` con **Eligible for cache** (respetando la cabecera `Cache-Control: public, max-age=31536000, immutable` que asigna `promotePhotoVariantsToPublic()`).

Al despublicar o eliminar una captura, `unpublishPhotoFromPublic()` y `deletePhotoAssets()` borran los objetos bajo `public/photos/<photoId>/` y llaman a `purgePhotoCdnCache()`, que invoca:

`POST https://api.cloudflare.com/client/v4/zones/{CF_ZONE_ID}/purge_cache` con `{ "prefixes": ["cdn.polaris.andypr.dev/public/photos/<photoId>/"] }` (sin esquema `https://` y con barra final para no afectar a IDs con prefijo común).

### Checklist de verificación con `curl`

```bash
# Debe devolver 403 Forbidden (bloqueado por WAF antes de llegar a R2)
curl -I https://cdn-dev.polaris.andypr.dev/private/staging/test-id/web.webp
curl -I https://cdn-dev.polaris.andypr.dev/

# Debe devolver 200 OK solo tras publicar la captura en public/photos/
curl -I https://cdn-dev.polaris.andypr.dev/public/photos/test-id/web.webp
```

---

## 5. Credenciales R2 S3, Token de Cache Purge y Secrets

### Credenciales R2 (mínimo privilegio)

En **R2 Object Storage** → **Manage R2 API Tokens**:
- Crea un token separado por entorno (`polaris-dev` y `polaris-prod`).
- Permiso: **Object Read & Write** restringido únicamente al bucket correspondiente (`polaris-dev` o `polaris-prod`), nunca a todos los buckets de la cuenta.
- Guarda `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY`.

### Token de purga de caché CDN

En **My Profile / Account** → **API Tokens** → **Create Custom Token**:
- Permiso: `Zone` → `Cache Purge` → `Purge`.
- Zone Resources: `Include` → `Specific zone` → `andypr.dev`.
- Guarda `CF_ZONE_ID` y `CF_CACHE_PURGE_API_TOKEN`.

### Configuración en local y en Cloudflare Workers

- **En local**: copia `.env.example` a `.dev.vars` (ignorado por Git) y rellena los valores apuntando **exclusivamente** a `polaris-dev` y `https://cdn-dev.polaris.andypr.dev`.
- **En Cloudflare Workers**: carga los secretos por entorno mediante `wrangler secret put`:

```bash
for key in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY CF_ZONE_ID CF_CACHE_PURGE_API_TOKEN; do
  pnpm exec wrangler secret put "$key" --env dev
  pnpm exec wrangler secret put "$key" --env production
done
```

> Nunca guardes estos valores en `wrangler.jsonc`, `.env.example`, fixtures ni logs.

---

## 6. Regla recomendada de Object Lifecycle (cuota gratuita de 10 GB)

Para evitar que subidas interrumpidas o artefactos temporales `solve.jpg` huérfanos consuman la cuota gratuita de **10 GB/mes** en R2 Standard sin comprometer los borradores:

- Tanto en `polaris-dev` como en `polaris-prod`, configura la regla de **Object Lifecycle** para **abortar cargas multipart incompletas tras 1 día**.
- **No** apliques expiración automática general sobre el prefijo `private/staging/` en ninguno de los dos entornos: `private/staging/<photoId>/` conserva `thumb.webp`, `web.webp` y `full.<ext>` necesarios cuando una captura en borrador o despublicada mediante `unpublishPhotoFromPublic()` vuelve a publicarse con `promotePhotoVariantsToPublic()`.
- Para limpiar los temporales de resolución astrométrica y capturas descartadas, confía en `deleteStagingSolveArtifact()` (elimina `solve.jpg`) y `deletePhotoAssets()`, o limpia en un job periódico únicamente objetos de staging identificados en D1 como abandonados.
