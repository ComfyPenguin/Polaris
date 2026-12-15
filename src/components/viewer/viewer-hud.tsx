"use client";

import type { Route } from "next";
import Link from "next/link";
import { Aperture, Camera, Compass, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useViewer } from "@/components/viewer/viewer-provider";
import {
  formatDeclination,
  formatExposureDuration,
  formatFieldOfView,
  formatFocalRatio,
  formatOrientation,
  formatPixelScale,
  formatRightAscension,
  formatSubframes,
  getCategoryLabelEs,
} from "@/lib/astro/coordinates";
import { cn } from "@/lib/utils";

function formatLongDateEs(isoString: string | null): string | null {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function TelemetryRow({ label, value }: { readonly label: string; readonly value: string | null }) {
  if (!value) return null;
  return (
    <div className="border-border/50 flex items-baseline justify-between gap-4 border-b py-2 last:border-b-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-foreground type-telemetry text-right text-xs font-medium">{value}</dd>
    </div>
  );
}

/**
 * Collapsible technical HUD sidebar displaying astrometric calibration, exposure settings, optical rig, and detected catalog objects.
 */
export function ViewerHud({ className }: { readonly className?: string }) {
  const { photo, isHudOpen } = useViewer();

  if (!isHudOpen) {
    return null;
  }

  const raLabel = formatRightAscension(photo.raDeg);
  const decLabel = formatDeclination(photo.decDeg);
  const fovLabel = formatFieldOfView(photo.fovWidthDeg, photo.fovHeightDeg);
  const scaleLabel = formatPixelScale(photo.pixelScaleArcsec);
  const orientationLabel = formatOrientation(photo.orientationDeg);
  const hasAstrometry = Boolean(raLabel || decLabel || fovLabel || scaleLabel || orientationLabel);

  const exposureLabel = formatExposureDuration(photo.exposureTotalSeconds);
  const subframesLabel = formatSubframes(photo.subframeCount, photo.subframeSeconds);
  const tempLabel =
    typeof photo.sensorTempC === "number" && Number.isFinite(photo.sensorTempC)
      ? `${photo.sensorTempC} °C`
      : null;

  const equipment = photo.equipment;
  const focalRatioLabel = equipment
    ? formatFocalRatio(equipment.focalLengthMm, equipment.apertureMm)
    : null;

  const capturedLabel = formatLongDateEs(photo.capturedAt);
  const publishedLabel = formatLongDateEs(photo.publishedAt);

  return (
    <aside
      aria-label="Ficha técnica HUD"
      className={cn(
        "border-border/80 bg-card/85 flex flex-col gap-6 rounded-2xl border p-5 sm:p-6",
        className,
      )}
    >
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {photo.primaryObjectLabel && (
            <Badge className="type-telemetry">{photo.primaryObjectLabel}</Badge>
          )}
          {photo.primaryCategory && (
            <Badge variant="secondary">{getCategoryLabelEs(photo.primaryCategory)}</Badge>
          )}
        </div>

        <h1 className="font-display text-foreground type-display text-2xl font-semibold sm:text-3xl">
          {photo.title}
        </h1>

        {photo.description && (
          <p className="text-secondary-foreground/90 type-body text-sm">{photo.description}</p>
        )}

        {(capturedLabel || publishedLabel) && (
          <p className="text-muted-foreground type-telemetry text-xs">
            {capturedLabel ? `Capturada el ${capturedLabel}` : `Publicada el ${publishedLabel}`}
          </p>
        )}
      </header>

      <section aria-labelledby="hud-astrometry" className="space-y-2">
        <h2
          id="hud-astrometry"
          className="text-foreground flex items-center gap-2 text-xs font-semibold tracking-[0.12em] uppercase"
        >
          <Compass className="text-primary size-4" aria-hidden="true" />
          <span>Astrometría</span>
        </h2>

        {hasAstrometry ? (
          <dl>
            <TelemetryRow label="Ascensión Recta (RA)" value={raLabel} />
            <TelemetryRow label="Declinación (Dec)" value={decLabel} />
            <TelemetryRow label="Campo de visión (FOV)" value={fovLabel} />
            <TelemetryRow label="Escala de píxel" value={scaleLabel} />
            <TelemetryRow label="Orientación" value={orientationLabel} />
          </dl>
        ) : (
          <p className="text-muted-foreground border-border/60 rounded-xl border px-3 py-2.5 text-xs">
            Sin calibración astrométrica disponible para esta captura.
          </p>
        )}
      </section>

      {(exposureLabel ||
        subframesLabel ||
        photo.isoOrGain ||
        tempLabel ||
        photo.filtersSummary) && (
        <section aria-labelledby="hud-exposure" className="space-y-2">
          <h2
            id="hud-exposure"
            className="text-foreground flex items-center gap-2 text-xs font-semibold tracking-[0.12em] uppercase"
          >
            <Aperture className="text-primary size-4" aria-hidden="true" />
            <span>Exposición y captura</span>
          </h2>
          <dl>
            <TelemetryRow label="Integración total" value={exposureLabel} />
            <TelemetryRow label="Subexposiciones" value={subframesLabel} />
            <TelemetryRow label="ISO / Ganancia" value={photo.isoOrGain} />
            <TelemetryRow label="Temperatura sensor" value={tempLabel} />
            <TelemetryRow label="Filtros" value={photo.filtersSummary} />
          </dl>
        </section>
      )}

      {equipment && (
        <section aria-labelledby="hud-equipment" className="space-y-2">
          <h2
            id="hud-equipment"
            className="text-foreground flex items-center gap-2 text-xs font-semibold tracking-[0.12em] uppercase"
          >
            <Camera className="text-primary size-4" aria-hidden="true" />
            <span>Equipo óptico</span>
          </h2>
          <dl>
            <TelemetryRow label="Perfil" value={equipment.name} />
            <TelemetryRow label="Telescopio" value={equipment.telescope} />
            <TelemetryRow label="Cámara" value={equipment.camera} />
            <TelemetryRow label="Montura" value={equipment.mount} />
            <TelemetryRow label="Rueda de filtros" value={equipment.filterWheel} />
            <TelemetryRow
              label="Distancia focal"
              value={equipment.focalLengthMm ? `${equipment.focalLengthMm} mm` : null}
            />
            <TelemetryRow
              label="Apertura"
              value={equipment.apertureMm ? `${equipment.apertureMm} mm` : null}
            />
            <TelemetryRow label="Relación focal" value={focalRatioLabel} />
            <TelemetryRow
              label="Tamaño de píxel"
              value={equipment.pixelPitchUm ? `${equipment.pixelPitchUm} μm` : null}
            />
          </dl>
        </section>
      )}

      {photo.detectedObjects.length > 0 && (
        <section aria-labelledby="hud-objects" className="space-y-2.5">
          <h2
            id="hud-objects"
            className="text-foreground flex items-center gap-2 text-xs font-semibold tracking-[0.12em] uppercase"
          >
            <Sparkles className="text-primary size-4" aria-hidden="true" />
            <span>Objetos detectados</span>
          </h2>

          <ul className="space-y-2">
            {photo.detectedObjects.map((item) => {
              const cat = item.catalogObject;
              const designation = cat?.messier ?? cat?.designation ?? item.rawLabel;
              const secondaryName = cat?.commonName ?? (cat?.messier ? cat.designation : null);

              return (
                <li key={item.id}>
                  <Link
                    href={`/capturas?q=${encodeURIComponent(designation)}` as Route}
                    className="border-border/70 bg-background/60 hover:border-primary/50 hover:bg-accent/60 focus-visible:ring-ring flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs transition-colors outline-none focus-visible:ring-2"
                  >
                    <div className="min-w-0">
                      <p className="text-foreground type-telemetry font-medium">
                        {designation}
                        {secondaryName ? ` · ${secondaryName}` : ""}
                      </p>
                      <p className="text-muted-foreground truncate">
                        {cat
                          ? [
                              cat.objectTypeLabel,
                              cat.constellationName,
                              typeof cat.magnitude === "number"
                                ? `mag ${cat.magnitude.toFixed(1)}`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : "Objeto identificado"}
                      </p>
                    </div>
                    <span className="text-primary shrink-0 font-medium">Explorar</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </aside>
  );
}
