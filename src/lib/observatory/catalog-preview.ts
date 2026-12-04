export type CelestialCategoryId = "planetaria" | "galaxias" | "nebulosas" | "cumulos";

export interface ObservatoryCategory {
  readonly id: CelestialCategoryId;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly ra: string;
  readonly dec: string;
  readonly fov: string;
  readonly optics: string;
  readonly targetSample: string;
  readonly featuredObjectCount: number;
}

export interface ObservatoryEquipmentSpec {
  readonly id: string;
  readonly role: string;
  readonly instrument: string;
  readonly spec: string;
}

export const DEFAULT_CATEGORY_ID: CelestialCategoryId = "galaxias";

export const OBSERVATORY_CATEGORIES: readonly ObservatoryCategory[] = [
  {
    id: "planetaria",
    title: "Planetaria",
    subtitle: "Planetas del Sistema Solar y Luna",
    description:
      "Mosaicos lunares de alta resolución y capturas planetarias obtenidas por apilado de vídeo con óptica de larga focal.",
    ra: "23h 14m",
    dec: "-06° 42′",
    fov: "0° 28′",
    optics: "SC 203 mm · f/20 Barlow 2x",
    targetSample: "Saturno y mar lunar Mare Imbrium",
    featuredObjectCount: 14,
  },
  {
    id: "galaxias",
    title: "Galaxias",
    subtitle: "Espirales, elípticas y brazos H-II",
    description:
      "Largas exposiciones en cielo profundo sobre galaxias del catálogo Messier y NGC, revelando líneas de polvo y núcleos activos.",
    ra: "13h 29m",
    dec: "+47° 11′",
    fov: "1° 48′",
    optics: "Refractor APO 80 mm · f/4.8",
    targetSample: "M51 · Galaxia del Remolino",
    featuredObjectCount: 18,
  },
  {
    id: "nebulosas",
    title: "Nebulosas",
    subtitle: "Emisión Hα, reflexión y remanentes",
    description:
      "Nubes moleculares e hidrógeno ionizado capturados en banda estrecha dual Hα/O-III y banda ancha RGB.",
    ra: "05h 35m",
    dec: "-05° 23′",
    fov: "2° 36′",
    optics: "Refractor APO 72 mm · Dualband 7 nm",
    targetSample: "M42 · Gran Nebulosa de Orión",
    featuredObjectCount: 22,
  },
  {
    id: "cumulos",
    title: "Cúmulos",
    subtitle: "Cúmulos globulares y abiertos",
    description:
      "Enjambres estelares con contraste espectral entre gigantes rojas, estrellas jóvenes azules y núcleos densos.",
    ra: "16h 41m",
    dec: "+36° 27′",
    fov: "1° 12′",
    optics: "Newton 150 mm · f/4 Corrector",
    targetSample: "M13 · Gran Cúmulo de Hércules",
    featuredObjectCount: 11,
  },
] as const;

export const OBSERVATORY_EQUIPMENT_SPECS: readonly ObservatoryEquipmentSpec[] = [
  {
    id: "primary-ota",
    role: "Tubo principal (cielo profundo)",
    instrument: "Triplete apocromático FPL-53 · 80/480 mm",
    spec: "f/4.8 con reductor 0.8x · escala 1.98″/px",
  },
  {
    id: "planetary-ota",
    role: "Tubo planetario y lunar",
    instrument: "Schmidt-Cassegrain 203/2032 mm",
    spec: "f/20 efectivo · muestreo de alta cadencia",
  },
  {
    id: "imaging-sensor",
    role: "Sensor refrigerado",
    instrument: "CMOS retroiluminado 14-bit (-10 °C)",
    spec: "Píxel 3.76 μm · filtro dual Hα/O-III 7 nm",
  },
  {
    id: "mount-guiding",
    role: "Montura y autoguiado",
    instrument: "Ecuatorial armónica con guiado OAG",
    spec: "Error RMS medio 0.48″ en guiado continuo",
  },
] as const;

/**
 * Wraps an arbitrary integer category index around `[0, total - 1]`.
 */
export function wrapCategoryIndex(index: number, total = OBSERVATORY_CATEGORIES.length): number {
  if (total <= 0) return 0;
  return ((index % total) + total) % total;
}

/**
 * Resolves a category by slug id, defaulting safely to `galaxias`.
 */
export function getCategoryById(id: string): ObservatoryCategory {
  return (
    OBSERVATORY_CATEGORIES.find((category) => category.id === id) ??
    OBSERVATORY_CATEGORIES.find((category) => category.id === DEFAULT_CATEGORY_ID) ??
    OBSERVATORY_CATEGORIES[0]!
  );
}

/**
 * Returns the active category and its left/right orbital neighbors for carousel navigation.
 */
export function getAdjacentCategories(activeId: CelestialCategoryId): {
  previous: ObservatoryCategory;
  current: ObservatoryCategory;
  next: ObservatoryCategory;
  currentIndex: number;
} {
  const total = OBSERVATORY_CATEGORIES.length;
  const foundIndex = OBSERVATORY_CATEGORIES.findIndex((category) => category.id === activeId);
  const currentIndex = foundIndex >= 0 ? foundIndex : 1;

  const previous = OBSERVATORY_CATEGORIES[wrapCategoryIndex(currentIndex - 1, total)]!;
  const current = OBSERVATORY_CATEGORIES[currentIndex]!;
  const next = OBSERVATORY_CATEGORIES[wrapCategoryIndex(currentIndex + 1, total)]!;

  return { previous, current, next, currentIndex };
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formats a timestamp into a compact observatory UTC telemetry string.
 */
export function formatUtcObservatoryClock(date: Date): string {
  const year = date.getUTCFullYear();
  const month = padTwo(date.getUTCMonth() + 1);
  const day = padTwo(date.getUTCDate());
  const hours = padTwo(date.getUTCHours());
  const minutes = padTwo(date.getUTCMinutes());
  const seconds = padTwo(date.getUTCSeconds());
  return `${year}-${month}-${day} · ${hours}:${minutes}:${seconds} UTC`;
}

/**
 * Computes approximate Local Sidereal Time at 0° longitude from a UTC timestamp.
 */
export function formatSiderealAngle(date: Date): string {
  const jd = date.getTime() / 86_400_000 + 2_440_587.5;
  const gmstHours = (((18.697374558 + 24.06570982441908 * (jd - 2_451_545.0)) % 24) + 24) % 24;
  const wholeHours = Math.floor(gmstHours);
  const wholeMinutes = Math.floor((gmstHours - wholeHours) * 60);
  return `LST ${padTwo(wholeHours)}h ${padTwo(wholeMinutes)}m`;
}
