import type { PhotoCategory } from "@/lib/schemas/photos";

export const GALAXY_OBJECT_TYPES = ["G", "GPair", "GTrpl", "GGroup"] as const;
export const NEBULA_OBJECT_TYPES = [
  "Neb",
  "PN",
  "HII",
  "EmN",
  "RfN",
  "DrkN",
  "SNR",
  "Cl+N",
] as const;
export const CLUSTER_OBJECT_TYPES = ["OCl", "GCl", "*Ass", "Cl+N"] as const;
export const PLANETARY_OBJECT_TYPES = [
  "Planet",
  "Planetary",
  "Moon",
  "Luna",
  "Solar",
  "Sun",
  "Comet",
  "Eclipse",
  "SolSys",
] as const;

const DEEP_SKY_OBJECT_TYPES: readonly string[] = Array.from(
  new Set<string>([...GALAXY_OBJECT_TYPES, ...NEBULA_OBJECT_TYPES, ...CLUSTER_OBJECT_TYPES]),
);

const OBJECT_TYPES_BY_CATEGORY: Readonly<Record<PhotoCategory, readonly string[]>> = {
  "cielo-profundo": DEEP_SKY_OBJECT_TYPES,
  galaxias: GALAXY_OBJECT_TYPES,
  nebulosas: NEBULA_OBJECT_TYPES,
  cumulos: CLUSTER_OBJECT_TYPES,
  planetaria: PLANETARY_OBJECT_TYPES,
};

const CATEGORY_LABELS_ES: Readonly<Record<PhotoCategory, string>> = {
  "cielo-profundo": "Cielo profundo",
  galaxias: "Galaxias",
  nebulosas: "Nebulosas",
  cumulos: "Cúmulos",
  planetaria: "Planetaria",
};

const OBJECT_TYPE_LABELS_ES: Readonly<Record<string, string>> = {
  g: "Galaxia",
  gpair: "Par de galaxias",
  gtrpl: "Trío de galaxias",
  ggroup: "Grupo de galaxias",
  neb: "Nebulosa",
  pn: "Nebulosa planetaria",
  hii: "Nebulosa de emisión",
  emn: "Nebulosa de emisión",
  rfn: "Nebulosa de reflexión",
  drkn: "Nebulosa oscura",
  snr: "Remanente de supernova",
  "cl+n": "Cúmulo y nebulosa",
  ocl: "Cúmulo abierto",
  gcl: "Cúmulo globular",
  "*ass": "Asociación estelar",
  "*": "Estrella",
  "**": "Estrella doble",
  planet: "Planeta",
  planetary: "Planetaria",
  moon: "Luna",
  luna: "Luna",
  solar: "Sol",
  sun: "Sol",
  comet: "Cometa",
  eclipse: "Eclipse",
  solsys: "Sistema Solar",
};

const IAU_CONSTELLATIONS_ES: Readonly<Record<string, string>> = {
  and: "Andrómeda",
  ant: "Máquina Neumática",
  aps: "Ave del Paraíso",
  aqr: "Acuario",
  aql: "Águila",
  ara: "Altar",
  ari: "Aries",
  aur: "Auriga",
  boo: "Boyero",
  cae: "Cincel",
  cam: "Jirafa",
  cnc: "Cáncer",
  cvn: "Lebreles",
  cma: "Can Mayor",
  cmi: "Can Menor",
  cap: "Capricornio",
  car: "Quilla",
  cas: "Casiopea",
  cen: "Centauro",
  cep: "Cefeo",
  cet: "Ballena",
  cha: "Camaleón",
  cir: "Compás",
  col: "Paloma",
  com: "Cabellera de Berenice",
  cra: "Corona Austral",
  crb: "Corona Boreal",
  crv: "Cuervo",
  crt: "Copa",
  cru: "Cruz del Sur",
  cyg: "Cisne",
  del: "Delfín",
  dor: "Dorado",
  dra: "Dragón",
  equ: "Caballo Menor",
  eri: "Erídano",
  for: "Horno",
  gem: "Géminis",
  gru: "Grulla",
  her: "Hércules",
  hor: "Reloj",
  hya: "Hidra",
  hyi: "Hidra Macho",
  ind: "Indio",
  lac: "Lagarto",
  leo: "Leo",
  lmi: "Leo Menor",
  lep: "Liebre",
  lib: "Libra",
  lup: "Lobo",
  lyn: "Lince",
  lyr: "Lira",
  men: "Mesa",
  mic: "Microscopio",
  mon: "Unicornio",
  mus: "Mosca",
  nor: "Escuadra",
  oct: "Octante",
  oph: "Ofiuco",
  ori: "Orión",
  pav: "Pavo",
  peg: "Pegaso",
  per: "Perseo",
  phe: "Fénix",
  pic: "Caballete del Pintor",
  psc: "Piscis",
  psa: "Pez Austral",
  pup: "Popa",
  pyx: "Brújula",
  ret: "Retículo",
  sge: "Flecha",
  sgr: "Sagitario",
  sco: "Escorpio",
  scl: "Escultor",
  sct: "Escudo",
  ser: "Serpiente",
  sex: "Sextante",
  tau: "Tauro",
  tel: "Telescopio",
  tri: "Triángulo",
  tra: "Triángulo Austral",
  tuc: "Tucán",
  uma: "Osa Mayor",
  umi: "Osa Menor",
  vel: "Vela",
  vir: "Virgo",
  vol: "Pez Volador",
  vul: "Zorro",
};

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTrimmedNumber(value: number, maxDecimals: number): string {
  return Number(value.toFixed(maxDecimals)).toString();
}

/**
 * Formats decimal Right Ascension `[0, 360)` degrees into `HHh MMm SS.ss`.
 */
export function formatRightAscension(raDeg: number | null | undefined): string | null {
  if (typeof raDeg !== "number" || !Number.isFinite(raDeg) || raDeg < 0 || raDeg >= 360) {
    return null;
  }

  const totalSeconds = (raDeg / 15) * 3600;
  let centiseconds = Math.round(totalSeconds * 100);
  const fullDayCentiseconds = 24 * 3600 * 100;
  centiseconds = ((centiseconds % fullDayCentiseconds) + fullDayCentiseconds) % fullDayCentiseconds;

  const hours = Math.floor(centiseconds / 360_000);
  const remAfterHours = centiseconds % 360_000;
  const minutes = Math.floor(remAfterHours / 6_000);
  const seconds = (remAfterHours % 6_000) / 100;

  return `${padTwo(hours)}h ${padTwo(minutes)}m ${seconds.toFixed(2).padStart(5, "0")}s`;
}

/**
 * Formats decimal Declination `[-90, 90]` degrees into `+DD° MM′ SS″` / `-DD° MM′ SS″`.
 */
export function formatDeclination(decDeg: number | null | undefined): string | null {
  if (typeof decDeg !== "number" || !Number.isFinite(decDeg) || decDeg < -90 || decDeg > 90) {
    return null;
  }

  const sign = decDeg < 0 || Object.is(decDeg, -0) ? "-" : "+";
  const maxArcsec = 90 * 3600;
  const totalArcsec = Math.min(maxArcsec, Math.round(Math.abs(decDeg) * 3600));
  const degrees = Math.floor(totalArcsec / 3600);
  const remAfterDeg = totalArcsec % 3600;
  const minutes = Math.floor(remAfterDeg / 60);
  const seconds = remAfterDeg % 60;

  return `${sign}${padTwo(degrees)}° ${padTwo(minutes)}′ ${padTwo(seconds)}″`;
}

/**
 * Formats field-of-view dimensions in degrees or arcminutes when `< 1°`.
 */
export function formatFieldOfView(
  widthDeg: number | null | undefined,
  heightDeg: number | null | undefined,
): string | null {
  const hasWidth = typeof widthDeg === "number" && Number.isFinite(widthDeg) && widthDeg > 0;
  const hasHeight = typeof heightDeg === "number" && Number.isFinite(heightDeg) && heightDeg > 0;
  if (!hasWidth && !hasHeight) return null;

  const w = hasWidth ? widthDeg : heightDeg!;
  const h = hasHeight ? heightDeg : widthDeg!;
  const useArcmin = w < 1 && h < 1;

  const formatSingle = (deg: number) => {
    if (useArcmin) {
      const arcmin = deg * 60;
      return arcmin >= 10 ? `${Math.round(arcmin)}′` : `${formatTrimmedNumber(arcmin, 1)}′`;
    }
    return `${formatTrimmedNumber(deg, 2)}°`;
  };

  if (hasWidth && hasHeight) {
    return `${formatSingle(widthDeg)} × ${formatSingle(heightDeg)}`;
  }
  return formatSingle(w);
}

/**
 * Formats pixel scale in arcseconds per pixel (`1.98″/px`).
 */
export function formatPixelScale(arcsecPerPx: number | null | undefined): string | null {
  if (typeof arcsecPerPx !== "number" || !Number.isFinite(arcsecPerPx) || arcsecPerPx <= 0) {
    return null;
  }
  return `${formatTrimmedNumber(arcsecPerPx, 2)}″/px`;
}

/**
 * Formats field orientation in degrees East of North (`142.5° E de N`).
 */
export function formatOrientation(orientationDeg: number | null | undefined): string | null {
  if (typeof orientationDeg !== "number" || !Number.isFinite(orientationDeg)) {
    return null;
  }
  return `${formatTrimmedNumber(orientationDeg, 1)}° E de N`;
}

/**
 * Formats total integration exposure seconds into concise Spanish duration (`6h 45m`, `42m 30s`, `180 s`).
 */
export function formatExposureDuration(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }

  const rounded = Math.round(seconds);
  if (rounded < 300) {
    return `${rounded} s`;
  }
  if (rounded < 3600) {
    const minutes = Math.floor(rounded / 60);
    const remSeconds = rounded % 60;
    return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
  }

  const hours = Math.floor(rounded / 3600);
  const minutes = Math.round((rounded % 3600) / 60);
  if (minutes === 60) {
    return `${hours + 1}h`;
  }
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

/**
 * Formats subframe count and exposure length (`81 × 300 s`).
 */
export function formatSubframes(
  count: number | null | undefined,
  seconds: number | null | undefined,
): string | null {
  const hasCount = typeof count === "number" && Number.isFinite(count) && count > 0;
  const hasSeconds = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0;
  if (!hasCount) return null;
  if (!hasSeconds) return `${Math.round(count)} tomas`;
  return `${Math.round(count)} × ${formatTrimmedNumber(seconds, 1)} s`;
}

/**
 * Computes optical focal ratio `f/N` from focal length and aperture in millimeters.
 */
export function formatFocalRatio(
  focalLengthMm: number | null | undefined,
  apertureMm: number | null | undefined,
): string | null {
  if (
    typeof focalLengthMm !== "number" ||
    typeof apertureMm !== "number" ||
    !Number.isFinite(focalLengthMm) ||
    !Number.isFinite(apertureMm) ||
    focalLengthMm <= 0 ||
    apertureMm <= 0
  ) {
    return null;
  }

  return `f/${(focalLengthMm / apertureMm).toFixed(1)}`;
}

/**
 * Returns OpenNGC / celestial `object_type` codes matching a public Polaris category.
 */
export function getObjectTypesForCategory(category: PhotoCategory): readonly string[] {
  return OBJECT_TYPES_BY_CATEGORY[category];
}

/**
 * Maps an OpenNGC / celestial `object_type` string to a specific public Polaris category.
 */
export function mapObjectTypeToCategory(
  objectType: string | null | undefined,
): Exclude<PhotoCategory, "cielo-profundo"> | null {
  const normalized = objectType?.trim().toLowerCase();
  if (!normalized) return null;

  if (GALAXY_OBJECT_TYPES.some((item) => item.toLowerCase() === normalized)) {
    return "galaxias";
  }
  if (NEBULA_OBJECT_TYPES.some((item) => item.toLowerCase() === normalized)) {
    return "nebulosas";
  }
  if (CLUSTER_OBJECT_TYPES.some((item) => item.toLowerCase() === normalized)) {
    return "cumulos";
  }
  if (PLANETARY_OBJECT_TYPES.some((item) => item.toLowerCase() === normalized)) {
    return "planetaria";
  }

  return null;
}

/**
 * Returns the Spanish display label for a public Polaris category.
 */
export function getCategoryLabelEs(category: PhotoCategory): string {
  return CATEGORY_LABELS_ES[category];
}

/**
 * Translates an OpenNGC object type code into a readable Spanish label.
 */
export function getObjectTypeLabelEs(objectType: string | null | undefined): string {
  const trimmed = objectType?.trim();
  if (!trimmed) return "Objeto celeste";
  return OBJECT_TYPE_LABELS_ES[trimmed.toLowerCase()] ?? trimmed;
}

/**
 * Translates a 3-letter IAU constellation abbreviation into Spanish.
 */
export function getConstellationNameEs(code: string | null | undefined): string {
  const trimmed = code?.trim();
  if (!trimmed) return "";
  return IAU_CONSTELLATIONS_ES[trimmed.toLowerCase()] ?? trimmed;
}
