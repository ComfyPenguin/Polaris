export const PAN_RAMP_FRACTION = 0.37;
export const STARFIELD_PAN_SPAN = 10;

const HALF_PI = Math.PI / 2;
const RAMP_AREA = (2 / Math.PI) * PAN_RAMP_FRACTION;
const TOTAL_AREA = 1 - 2 * PAN_RAMP_FRACTION + 2 * RAMP_AREA;
export const PAN_RAMP_PROGRESS = RAMP_AREA / TOTAL_AREA;

export interface PanEnvelope {
  readonly panProgress: number;
  readonly panSpeed: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Computes a C1-smooth sinusoidal-trapezoidal whip-pan envelope: immediate quadratic
 * thrust out of the Solar System, a crisp interstellar cruise plateau, and smooth braking.
 */
export function computePanEnvelope(rawProgress: number, reducedMotion = false): PanEnvelope {
  if (reducedMotion) {
    return { panProgress: 0, panSpeed: 0 };
  }

  const t = clamp01(rawProgress);
  const a = PAN_RAMP_FRACTION;
  let panSpeed: number;
  let integral: number;

  if (t < a) {
    const u = t / a;
    panSpeed = Math.sin(HALF_PI * u);
    integral = RAMP_AREA * (1 - Math.cos(HALF_PI * u));
  } else if (t <= 1 - a) {
    panSpeed = 1;
    integral = RAMP_AREA + (t - a);
  } else {
    const w = (1 - t) / a;
    panSpeed = Math.sin(HALF_PI * w);
    integral = TOTAL_AREA - RAMP_AREA * (1 - Math.cos(HALF_PI * w));
  }

  return {
    panProgress: clamp01(integral / TOTAL_AREA),
    panSpeed,
  };
}
