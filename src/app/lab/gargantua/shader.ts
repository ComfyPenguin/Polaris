// Screen-space approximation. Distances are in apparent shadow radii.
// params = elapsed seconds, observer elevation in radians, magnification.
export const fragment = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform vec3 params;
uniform sampler2D field;
out vec4 color;

float noise(vec2 p){
  return textureLod(field, p/256., 0.).r-.5;
}
float hash(vec2 p){
  vec3 q = fract(vec3(p.xyx)*vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float stars(vec2 p,float density){
  vec2 cell = floor(p);
  float seed = hash(cell);
  vec2 f = fract(p)-.17-.66*vec2(hash(cell+7.), hash(cell-2.));
  float d = dot(f, f);
  return step(density, seed)*(.24+hash(cell+23.))*(exp(-d*920.)+.06*exp(-d*100.));
}
vec3 sky(vec2 p,float r){
  vec2 q = p*(1.-.94/(r*r));
  float s = stars(q*8., .79)+.52*stars(q*19., .86)+.72*stars(q*3.1, .94);
  float dust = noise(q*.8)+.5*noise(q*3.)+.23*noise(q*10.)+.1*noise(q*45.);
  return vec3(.005, .008, .015)+vec3(.042, .05, .077)*(.55+dust)+s*vec3(.89, .93, 1.);
}

// Differential rotation stretches the same noise field into thin hot filaments.
vec3 plasma(float radius,float azimuth,float side){
  float l = log(radius);
  float phase = azimuth-params.x*.095+.31*sin(l*5.-params.x*.13);
  vec2 a = vec2(cos(phase), sin(phase));
  vec2 uv = vec2(l*13., 0.)+a*4.8;
  float warp = noise(uv)*.8+noise(uv*2.7)*.29+noise(uv*7.9)*.1;
  vec2 f = vec2(39.*l+warp*1.45, 0.)+a*7.2;
  float filament = noise(f)+.67*noise(f*2.5)+.46*noise(f*6.)+.26*noise(f*14.);
  float heat = exp(1.21*filament+1.35*warp-.47*side);
  float intensity = 6.2*heat*pow(1.5/radius, 3.)*smoothstep(1.46, 1.66, radius)*(1.-smoothstep(5., 8., radius));
  return vec3(1., .48, .21)*intensity;
}

void main(){
  float aspect = resolution.x/resolution.y;
  float size = min(resolution.x*.226, resolution.y*.211)*params.z;
  vec2 p = (gl_FragCoord.xy-resolution*vec2(.5, aspect < 1. ? .565 : .51))/size;
  p = mat2(.99756, -.06976, .06976, .99756)*p;
  float r = max(length(p), .001);
  vec2 n = p/r;
  float inc = params.y;
  float b = sin(inc);
  float c = cos(inc);
  float h = length(vec2(b, c*n.y));
  float sn = b/h;
  float cs = -c*n.y/h;

  // Intersect the deflected ray with the disk. Its near edge can occult
  // the shadow, while the far side is lifted above it by light bending.
  float lens = .178*(1.-cs)*(1.-cs);
  float radius = r*r/max(.001, r*sn+lens);
  float farSide = pow(.5-.5*cs, 3.);
  radius += farSide*max(0., r-1.11)*1.3;
  radius += farSide*sn*.32;
  float edge = smoothstep(1.46, 1.63, radius)*(1.-smoothstep(4., 8., radius));
  // Only fragments intersecting either disk image need the azimuth.
  float phi = 0.;
  if ((radius > 1.46 && radius < 8.) || (n.y < 0. && r > 1. && r < 1.47)) {
    phi = atan(n.y, n.x*mix(b, .72, smoothstep(0., .42, n.y)));
  }
  vec3 light = vec3(0.);
  if (r>1.) {
    light = sky(p, r);
    if (n.y<0.) {
      // Compressed secondary image of the far side below the shadow.
      float second = 1.48+(r-1.)*(14.+5.*sn);
      if (second < 8.) light += plasma(second, phi+3.141593, -n.x)*.34*smoothstep(0., .22, -n.y);
    }
  }

  // A narrow photon ring with a wider halo, occluded by the foreground gas.
  float ring = abs(r-1.);
  vec3 gold = vec3(1., .43, .14);
  light += gold*(2.5*exp(-ring*min(size*.82, 330.))+.25*exp(-ring*31.));
  if (radius > 1.46 && radius < 8.) {
    light = light*(1.-edge*.96)+plasma(radius, phi, n.x*sn);
  }

  // Approximate optical bloom analytically, without a second framebuffer.
  float height = abs(p.y+b*max(1.7, abs(p.x)));
  float halo = .36*exp(-abs(r-1.19)*3.2)*smoothstep(.85, 1.2, r);
  halo += (.61*exp(-height*10.)+.09*exp(-height*2.9))/(1.+.21*p.x*p.x);
  halo += .52*exp(-abs(p.y+b*1.6)*27.-.18*abs(p.x));
  light += gold*halo*(1.-.32*p.x/max(1., r));
  light *= 1.-.22*smoothstep(2., 5., length(p));
  vec3 mapped = 1.-exp(-light*vec3(1.09, .98, .92));
  color = vec4(mapped+(hash(gl_FragCoord.xy)-.5)*.014, 1.);
}`;
