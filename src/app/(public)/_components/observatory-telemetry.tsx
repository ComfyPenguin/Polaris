import {
  OBSERVATORY_CATEGORIES,
  OBSERVATORY_EQUIPMENT_SPECS,
} from "@/lib/observatory/catalog-preview";

/**
 * Architectural observatory telemetry and equipment specifications band (`#telemetria` and `#equipo`).
 */
export function ObservatoryTelemetry() {
  return (
    <div className="border-border/70 bg-background border-t">
      <div className="mx-auto max-w-7xl space-y-20 px-4 py-16 sm:px-8 sm:py-24">
        <section id="telemetria" aria-labelledby="telemetria-heading" className="space-y-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="space-y-2">
              <h2
                id="telemetria-heading"
                className="font-display text-foreground type-display text-2xl font-semibold sm:text-3xl"
              >
                Telemetría y dominios de observación
              </h2>
              <p className="text-muted-foreground type-body max-w-2xl text-sm sm:text-base">
                Coordenadas astrométricas, campos de visión e instrumentación asociados a cada
                categoría celeste del archivo.
              </p>
            </div>
            <p className="text-muted-foreground/85 type-telemetry max-w-sm text-xs">
              Datos de telemetría de referencia; el archivo vivo desde D1 y CDN R2 se conecta en el
              siguiente hito (COM-10).
            </p>
          </div>

          <div className="border-border/70 overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-border/70 bg-card/70 text-muted-foreground border-b text-xs tracking-wider uppercase">
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Categoría
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Objeto representativo
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    RA / DEC
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    FOV
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Tren óptico
                  </th>
                </tr>
              </thead>
              <tbody className="divide-border/60 divide-y">
                {OBSERVATORY_CATEGORIES.map((category) => (
                  <tr
                    key={category.id}
                    className="hover:bg-accent/35 transition-colors duration-150"
                  >
                    <th scope="row" className="text-foreground px-4 py-4 font-semibold">
                      {category.title}
                    </th>
                    <td className="text-secondary-foreground px-4 py-4">{category.targetSample}</td>
                    <td className="text-primary type-telemetry px-4 py-4 text-xs">
                      {category.ra} · {category.dec}
                    </td>
                    <td className="text-muted-foreground type-telemetry px-4 py-4 text-xs">
                      {category.fov}
                    </td>
                    <td className="text-muted-foreground px-4 py-4 text-xs">{category.optics}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="equipo" aria-labelledby="equipo-heading" className="space-y-6">
          <div className="space-y-2">
            <h2
              id="equipo-heading"
              className="font-display text-foreground type-display text-2xl font-semibold sm:text-3xl"
            >
              Equipo óptico de captura
            </h2>
            <p className="text-muted-foreground type-body max-w-2xl text-sm sm:text-base">
              Configuración base para largas exposiciones de cielo profundo y sesiones planetarias
              de alta focal.
            </p>
          </div>

          <dl className="border-border/70 divide-border/60 divide-y border-y">
            {OBSERVATORY_EQUIPMENT_SPECS.map((item) => (
              <div
                key={item.id}
                className="grid gap-2 py-4 sm:grid-cols-[14rem_1fr_auto] sm:items-baseline sm:gap-6"
              >
                <dt className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
                  {item.role}
                </dt>
                <dd className="text-foreground text-sm font-medium">{item.instrument}</dd>
                <dd className="text-primary/90 type-telemetry text-xs">{item.spec}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
