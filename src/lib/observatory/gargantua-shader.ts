// Artistic time scale in radians per second. Keep the Keplerian ratio
// between adjacent bands without tying the animation to the frame rate.
export function orbitalRate(radius: number) {
  return ((2 * Math.PI) / 11.5) * (1.3 / radius) ** 1.5;
}

// A repeating RG tile. Red stores grain, green stores four
// turbulence octaves so the shader can advect many layers with one fetch each.
export function createFlowField() {
  const tile = new Uint8Array(256 * 256 * 2);
  let seed = 31;
  for (let i = 0; i < tile.length; i += 2) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    tile[i] = seed >>> 24;
  }

  // Wrap a 32 x 32 lattice at eight texels per cell. Integer transforms
  // preserve the period at every octave, including across texture seams.
  const value = (x: number, y: number) => tile[2 * ((x & 31) + 256 * (y & 31))]! - 127.5;
  function layer(x: number, y: number) {
    const u = x >> 3,
      v = y >> 3;
    const a = (x & 7) / 8,
      b = (y & 7) / 8;
    const top = value(u, v) * (1 - a) + value(u + 1, v) * a;
    const bottom = value(u, v + 1) * (1 - a) + value(u + 1, v + 1) * a;
    return top * (1 - b) + bottom * b;
  }

  for (let i = 0; i < 256 * 256; i++) {
    const x = i & 255,
      y = i >> 8;
    // Successive powers of the transform (2x - y, 2y + x).
    const n =
      layer(x - 4, y - 4) +
      0.65 * layer(2 * x - y, 2 * y + x) +
      0.42 * layer(3 * x - 4 * y, 3 * y + 4 * x) +
      0.27 * layer(2 * x - 11 * y, 2 * y + 11 * x);
    tile[2 * i + 1] = Math.min(255, Math.max(0, 128 + n * 0.48));
  }
  return tile;
}

// Screen-space approximation. Distances are in apparent shadow radii.
// params = elapsed seconds, camera roll in radians, shadow radius in pixels.
export const fragment = `
uniform float uOpacity;
uniform vec2 center;
uniform vec3 params;
uniform sampler2D field;
out vec4 color;

float grainAt(vec2 p) {
  return textureLod(field, p/256., 0.).r - .5;
}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y)*q.z);
}

float clouds(vec2 q) {
  return (textureLod(field, q/32., 0.).g - .5)*2.28;
}

float bell(float x) { return exp(-x*x); }

const float innerRate = ${orbitalRate(1.3)};
const float middleRate = ${orbitalRate(1.77)};
const float outerRate = ${orbitalRate(2.22)};

// Sample in the frame of the orbiting gas. A positive phase
// carries the near rim rightward and the lensed far side to the left.
vec2 comoving(vec2 direction, float phase) {
  float c = cos(phase), s = sin(phase);
  return mat2(c, -s, s, c)*direction;
}

// Uneven, trailing overdensities shared by both projections of each orbit.
float knots(vec2 a) {
  float head = max(0., .94*a.x + .341*a.y);
  float tail = max(0., .985*a.x - .172*a.y);
  float secondary = max(0., -.81*a.x - .586*a.y);
  return 1.9*pow(head, 66.) + .82*pow(tail, 9.) + 1.1*pow(secondary, 28.);
}

const float shoulderHeight = .82;
const float diskReach = 7.;

// Use the same transition for the lensed light and the near disk opacity.
float lowerVisibility(float y) {
  return smoothstep(.18, .345, -y);
}

// The upper and lower lensed images sample the same orbiting gas.
vec3 arc(vec2 p, float r) {
  float upper = step(0., p.y);
  float y = max(p.y, 0.);
  float bend = sqrt((y + .031)/(y + .135 + .204*bell(y*2.7)));
  float crown = mix(1., bend, .18 + .82*smoothstep(1.18, 2.75, r));

  // Compress horizontal distances near the disk plane. The same radial
  // coordinate then follows a strand up either side and around the arc.
  float shoulder = upper*(1. - smoothstep(.37, shoulderHeight, y));
  float convergence = .54/(1. + pow(y/.229, 2.75));
  float lateral = inversesqrt(1. + max(0., p.x*p.x - .45)*convergence);

  // Keep the lower image circular except for a subtle inward turn at the disk.
  float lower = 1. + .25*bell((p.y + .08)*2.82)/r;
  float scale = mix(lower, mix(crown, lateral, shoulder), upper);
  vec2 projected = vec2(p.x*scale, p.y);
  float radius = length(projected) + .18*(1. - upper)*(r - 1.);
  if (radius > 2.66 || radius < .94) return vec3(0.);

  // Account for angular distance lost to foreshortening at the two turns.
  vec2 direction = comoving(normalize(projected), .74*(p.x - projected.x)*shoulder);

  // Cross-fade between orbits to keep the shear bounded over time.
  vec2 innerFlow = comoving(direction, params.x*innerRate);
  vec2 midFlow = comoving(direction, params.x*middleRate);
  vec2 outerFlow = comoving(direction, params.x*outerRate);
  float blend = smoothstep(1.46, 1.67, radius);
  float edge = smoothstep(1.90, 2.12, radius);
  vec2 radial = vec2(radius*9., 0.);
  float warp = 0.;
  if (blend < 1.) warp += (1. - blend)*clouds(radial + innerFlow*3.4);
  if (blend > edge) warp += (blend - edge)*clouds(radial + midFlow*3.4);
  if (edge > 0.) warp += edge*clouds(radial + outerFlow*3.4);

  float z = radius + mix(.013, .022, upper)*warp*(1. - .43*shoulder);
  vec2 filaments = vec2(z*78., 0.) + midFlow*2.35;
  float threads = grainAt(filaments) + .57*grainAt(filaments*2.4) + .3*grainAt(filaments*6.);
  float grain = clouds(radial*2.2 + innerFlow*6. + warp*.45);
  float detail = 1. - shoulder*smoothstep(.87, 2.91, abs(p.x));
  float density = 1.1*warp + (.68*threads + .58*grain)*(.23 + .77*detail);
  float gas = exp(density*mix(.78, 1., upper));
  float streak = knots(innerFlow)*bell((z - 1.28)*9.)
               + knots(midFlow)*bell((z - 1.76)*12.)
               + knots(outerFlow)*bell((z - 2.22)*15.);
  gas *= (.78 + streak*1.04)*(1. - .135*p.x/r);

  float inner = bell((z - 1.32)*5.2);
  float copper = bell((z - 1.75)*8.2) + .26*bell((z - 1.93)*7.);
  float outer = bell((z - 2.22)*14.) + .17*bell((z - 2.34)*20.);
  float broken = smoothstep(-.55, .65, warp + .5*grain + .5*threads);
  float bright = 1.97*inner + .93*copper + .156*outer*(.29 + broken);
  bright += .89*bell((z - 1.13)*28.) + .58*bell((z - 1.49)*33.)
          + .62*bell((z - 1.62)*37.) + .19*bell((z - 1.96)*60.);
  bright *= 1. - .6*bell((z - 1.19)*28.)*(1. - broken*.57);
  bright *= gas*1.09*smoothstep(1.012, 1.135, z);
  bright *= smoothstep(.995, 1.12, r);

  float farSide = (1. - .89*smoothstep(1.45, 4.28, abs(p.x)))
                * (1. - smoothstep(3.52, diskReach, abs(p.x)));
  farSide *= (1. + .18*shoulder)*smoothstep(0., .10, p.y);

  // Concentrate the light where the lower filaments converge.
  float underside = (.53 + .18*bell((p.y + .32)*4.5))*lowerVisibility(p.y);
  underside *= 1. - .41*smoothstep(1.32, 1.99, z);
  bright *= mix(underside, farSide, upper);

  float warmth = bell((z - 1.61)*4.28)*.78 + .18*(1. - upper);
  warmth += .28*(1. - detail)*smoothstep(1.66, 4., abs(p.x));
  vec3 tint = mix(vec3(.948, .928, .955), vec3(1., .56, .34), warmth);
  return tint*bright;
}

// Follow a streak around an orbit. Radial coordinates are shared by both
// faces of the same ring, with no screen-space drift or time-dependent shear.
vec2 stream(vec2 direction, float radius, float speed) {
  vec2 flow = comoving(direction, params.x*speed);
  vec2 trailing = comoving(flow, -.21*(radius - 1.3));
  float broad = clouds(trailing*5.6 + vec2(radius*1.46, 1.));
  float fine = clouds(trailing*12.7 + vec2(0., radius*4.3 + broad*.72));
  float thread = grainAt(vec2(radius*8., 7.) + trailing*6.31 + broad*.51);
  // Suppress subpixel strands in the foreshortened parts of the orbit.
  float detail = 1. - smoothstep(.06, .25, abs(direction.y)*11./params.z);
  float plasma = .92*broad + .5*fine + .5*thread*detail;
  return vec2(plasma, knots(flow));
}

// Blend only the two neighboring angular speeds. A material sample carries
// its texture in x and the brightness of passing knots in y.
vec2 surfaceFlow(vec2 direction, float radius) {
  float a = smoothstep(1.3, 1.77, radius);
  float b = smoothstep(1.77, 2.22, radius);
  float c = smoothstep(2.22, 3.5, radius);
  float d = smoothstep(3.5, 5.6, radius);
  vec2 density = vec2(0.);
  if (a < 1.) density += (1. - a)*stream(direction, radius, innerRate);
  if (a > b) density += (a - b)*stream(direction, radius, middleRate);
  if (b > c) density += (b - c)*stream(direction, radius, outerRate);
  if (c > d) density += (c - d)*stream(direction, radius, ${orbitalRate(3.5)});
  if (d > 0.) density += d*stream(direction, radius, ${orbitalRate(5.6)});
  return density;
}

// Only the near face crosses the shadow. The far face belongs to arc().
vec3 foreground(vec2 p, float r, vec3 behind, inout float transmission) {
  if (p.y > .07 || p.y < -.74 || abs(p.x) > 8.6) return behind;
  vec2 plane = vec2(p.x, (p.y - .067)/.089);
  float radius = length(plane);
  if (radius > 8.6 || radius < .88) return behind;

  float nearSide = 1. - smoothstep(-2., 2.4, plane.y);
  float visible = 1. - smoothstep(-.80, .02, plane.y);
  float edge = smoothstep(.89, 1.31, radius);
  float extent = 1. - smoothstep(4.5, 8.6, radius);
  float cover = visible*edge*extent;

  vec2 direction = plane/radius;
  vec2 flow = surfaceFlow(direction, radius);
  float z = radius + .082*flow.x;
  float peaks = flow.y*bell((radius - 2.23)*.98);
  float hot = 2.16*bell((z - 1.31)*5.14) + .74*bell((z - 1.64)*2.95);
  float body = 1.04*bell((z - 2.13)*1.08) + .42*bell((z - 3.31)*.94);
  float rim = .162*bell((z - 4.69)*.96) + .084*bell((z - 6.1)*.84);
  float brightness = (hot + body + rim)*exp(1.46*flow.x);
  brightness *= .91 + flow.y*.48 + peaks*1.56;

  float cooling = smoothstep(1.22, 2.91, z)*(1. - .3*min(peaks, 1.));
  vec3 heat = mix(vec3(1., .949, .904), vec3(.86, .395, .26), cooling);
  heat = mix(heat, vec3(1., .865, .764), .71*(1. - nearSide));
  float boost = (1. - .15*direction.x)*mix(1.38, .77, nearSide);
  float opacity = mix(smoothstep(1.7, 3.2, r), 1., nearSide)*(1. - smoothstep(3.45, 7.35, radius));
  // Keep the turn visible through the faint trailing edge of the disk.
  float contact = lowerVisibility(p.y)*smoothstep(1., 1.055, r)
                * (1. - smoothstep(1.28, 1.72, r));
  float through = 1. - cover*opacity*(1. - .75*contact);
  behind *= through;
  transmission *= through;
  float halo = .247*bell((radius - 1.67)*1.17) + .05*bell((radius - 3.38)*.78);
  return behind + heat*(brightness*boost + halo)*cover;
}

void main() {
  float size = params.z;
  vec2 p = (gl_FragCoord.xy - center)/size;
  float c = cos(params.y), s = sin(params.y);
  p = mat2(c, s, -s, c)*p;
  float r = max(length(p), .001);

  float ring = abs(r - 1.);
  float rim = (1.55 + bell(p.y*3.)*1.65)*bell(ring*size*1.72);
  rim *= mix(.19, 1., smoothstep(-.85, -.16, p.y));
  vec3 light = vec3(1., .81, .69)*(rim + .1*exp(-ring*21.));
  // The shadow emits no light. Only the ring and scattered disk light
  // spill inward, leaving the foreground plasma at full brightness.
  light += vec3(.156, .126, .124)*bell((r - 1.42)*1.44)*smoothstep(.44, 1., r);

  // Only the two turns extend past the circular part of the image.
  bool lateral = p.y > 0. && p.y < shoulderHeight && abs(p.x) < diskReach;
  if (r > 1. && (r < 3. || lateral)) light += arc(p, r);
  float transmission = smoothstep(1., 1.12, r);
  light = foreground(p, r, light, transmission);

  // Narrow scattering at the limb and broad forward scattering in the disk.
  if (r < 2.7 || abs(p.y) < 1.3) {
    float limb = bell((r - 1.27)*3.1);
    float bloom = bell((p.y + .04)*3.7)*bell(p.x*.31);
    light += vec3(1., .78, .65)*(.075*limb + .141*bloom);
  }
  vec3 mapped = 1. - exp(-light);
  // Leave the sky untouched in empty space. The shadow, opaque gas and
  // bright filaments occlude the stars behind them.
  float coverage = 1. - transmission * (1. - smoothstep(0., .33, mapped.r));
  float grain = (hash(gl_FragCoord.xy) - .5)*.012*smoothstep(0., .03, mapped.r);
  vec3 rgb = max(mapped + grain, 0.);
  float alpha = max(coverage, max(rgb.r, max(rgb.g, rgb.b)));
  color = vec4(rgb, alpha) * uOpacity;
}`;
