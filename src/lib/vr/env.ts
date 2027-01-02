// MIRADGE VR 360° worlds, drawn on the GPU.
// Every world is a small shader program: for each screen pixel it works out which direction in the room you are
// looking and paints the sky, ground, stars, fire... for that direction. No image files, so it loads instantly,
// works offline, and a weak phone just draws it at a lower resolution. Phone gyro turns the view like a window.
export type EnvId = "space" | "moon" | "campfire" | "aurora" | "sunset" | "ocean" | "city" | "mountains";
export const ENV_LIST: { id: EnvId; label: string }[] = [
  { id: "space", label: "Space" }, { id: "moon", label: "Moon" }, { id: "campfire", label: "Campfire" }, { id: "aurora", label: "Aurora" },
  { id: "sunset", label: "Sunset" }, { id: "ocean", label: "Ocean" }, { id: "city", label: "City" }, { id: "mountains", label: "Mountains" },
];

export type EnvRenderer = {
  /** Paint one frame. rot: camera rotation (3x3, world = rot * view), focalPx: focal length in canvas pixels, shiftPx: sideways eye shift. Returns false if this world cannot be drawn. */
  draw: (id: EnvId, rot: number[][], focalPx: number, timeSec: number, shiftPx: number) => boolean;
  dispose: () => void;
};

const COMMON = `
const float PI = 3.14159265;
uniform vec2 uRes; uniform float uF; uniform mat3 uRot; uniform float uTime; uniform float uShift;

float hash11(float p){ p = fract(p*0.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float hash31(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
vec3 hash33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float noise2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),f.x), mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.,1.)),f.x), f.y); }
float noise3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(hash31(i),hash31(i+vec3(1.,0.,0.)),f.x), mix(hash31(i+vec3(0.,1.,0.)),hash31(i+vec3(1.,1.,0.)),f.x),f.y),
             mix(mix(hash31(i+vec3(0.,0.,1.)),hash31(i+vec3(1.,0.,1.)),f.x), mix(hash31(i+vec3(0.,1.,1.)),hash31(i+vec3(1.,1.,1.)),f.x),f.y), f.z); }
float fbm2(vec2 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*noise2(p); p=p*2.03+vec2(17.1,9.7); a*=.5; } return s; }
float fbm3(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*noise3(p); p=p*2.02+vec3(11.3,7.7,3.1); a*=.5; } return s; }
float sat(float x){ return clamp(x,0.,1.); }

// stars: three layers of different density, each star is a small soft dot that twinkles a little
vec3 stars(vec3 d){
  vec3 col = vec3(0.);
  for (int L=0; L<3; L++){
    float fl = float(L);
    float sc = 30. + fl*30.;
    vec3 p = d*sc; vec3 ip = floor(p);
    vec3 h = hash33(ip + fl*7.3);
    vec3 c = ip + 0.35 + 0.3*h;
    float dist = length(p - c);
    float on = step(0.955 - 0.012*fl, hash31(ip + 3.1 + fl));
    float size = 0.14 + 0.14*hash31(ip + 9.7);
    float s = on * smoothstep(size, 0.0, dist);
    vec3 tint = mix(vec3(0.7,0.8,1.0), vec3(1.0,0.85,0.7), hash31(ip + 1.7));
    float tw = 0.78 + 0.22*sin(uTime*(1.5+3.*h.x) + h.y*6.28);
    col += tint * s * tw * (0.5 + 1.5*hash31(ip + 5.5));
  }
  return col;
}

// the Milky Way: a soft glowing band around the sky
vec3 milky(vec3 d){
  vec3 n = normalize(vec3(0.35, 0.85, 0.4));
  float band = exp(-pow(dot(d,n)*3.2, 2.));
  float cl = fbm3(d*3.0 + 2.0);
  float dust = fbm3(d*7.0);
  float v = band*(0.3 + 0.9*cl)*(1.0 - 0.6*smoothstep(0.5, 0.8, dust));
  return mix(vec3(0.10,0.12,0.26), vec3(0.58,0.46,0.62), cl) * v * 0.85;
}

float craterS(vec3 n){
  float h = 0.;
  for (int i=0;i<3;i++){
    float fi = float(i);
    vec3 q = n*(5.*pow(2.2, fi)); vec3 ip = floor(q); vec3 f = fract(q);
    float r = 0.10 + 0.14*hash31(ip + fi*9. + 2.);
    vec3 c = 0.5 + (hash33(ip + fi*13.) - 0.5)*(1. - 2.7*r);
    float dd = length(f - c);
    float on = step(0.4, hash31(ip + fi*3. + 7.));
    float bowl = -smoothstep(r, r*0.55, dd);
    float rim = smoothstep(r*1.25, r, dd)*smoothstep(r*0.7, r, dd);
    h += on*(bowl*0.6 + rim*0.45)/(1. + fi*0.7);
  }
  return h;
}
float craterP(vec2 p){
  float h = 0.;
  for (int i=0;i<3;i++){
    float fi = float(i);
    vec2 q = p*(0.18*pow(2.3, fi)); vec2 ip = floor(q); vec2 f = fract(q);
    float r = 0.10 + 0.14*hash21(ip + fi*9. + 2.);
    vec2 c = 0.5 + (vec2(hash21(ip + fi*31.), hash21(ip + fi*17. + 5.)) - 0.5)*(1. - 2.7*r);
    float dd = length(f - c);
    float on = step(0.4, hash21(ip + fi*3. + 7.));
    float bowl = -smoothstep(r, r*0.55, dd);
    float rim = smoothstep(r*1.25, r, dd)*smoothstep(r*0.7, r, dd);
    h += on*(bowl*0.6 + rim*0.45)/(1. + fi*0.7);
  }
  return h;
}

// a planet (kind 0 = Earth with clouds, oceans and night-side city lights, kind 1 = the Moon) seen in direction cdir
vec4 planet(vec3 d, vec3 cdir, float ang, vec3 sunDir, float kind){
  float r = sin(ang);
  float b = dot(d, cdir);
  float disc = b*b - (1. - r*r);
  if (disc < 0. || b < 0.) return vec4(0.);
  float t = b - sqrt(disc);
  vec3 N = (d*t - cdir)/r;
  float sp = uTime*0.015;
  vec3 Ns = vec3(cos(sp)*N.x + sin(sp)*N.z, N.y, -sin(sp)*N.x + cos(sp)*N.z);
  float diff = dot(N, sunDir);
  vec3 col;
  if (kind < 0.5) {
    float land = fbm3(Ns*2.4 + 3.0);
    float isLand = smoothstep(0.49, 0.56, land);
    float lat = abs(Ns.y);
    vec3 ocean = mix(vec3(0.02,0.09,0.27), vec3(0.04,0.24,0.52), pow(1. - lat*0.3, 2.));
    vec3 veg = mix(vec3(0.10,0.30,0.08), vec3(0.58,0.46,0.26), smoothstep(0.55, 0.75, fbm3(Ns*5. + 9.)));
    ocean = mix(ocean, vec3(0.08,0.50,0.62), smoothstep(0.40, 0.49, land)*0.8);
    vec3 ground = mix(ocean, veg, isLand);
    float ice = smoothstep(0.78, 0.9, lat + 0.06*fbm3(Ns*8.));
    ground = mix(ground, vec3(0.93,0.96,1.0), ice);
    float cl = smoothstep(0.52, 0.78, fbm3(Ns*3.6 + vec3(uTime*0.01, 0., 0.) + 20.));
    vec3 alb = mix(ground, vec3(1.0), cl*0.85);
    col = alb * (0.015 + 1.15*max(diff, 0.));
    float spec = pow(max(dot(reflect(-sunDir, N), -d), 0.), 40.) * (1. - isLand) * (1. - cl);
    col += vec3(1.,0.95,0.8)*spec*0.7;
    float night = 1. - smoothstep(-0.05, 0.12, diff);
    float lights = smoothstep(0.62, 0.9, noise3(Ns*60.)) * smoothstep(0.55, 0.7, fbm3(Ns*9. + 5.)) * isLand * (1. - cl);
    col += vec3(1.0,0.75,0.35)*lights*night*1.6;
    float rim = pow(1. - max(dot(N, -d), 0.), 3.0);
    col += vec3(0.25,0.5,1.0)*rim*(0.18 + 0.9*smoothstep(-0.2, 0.4, diff));
  } else {
    float mare = smoothstep(0.48, 0.56, fbm3(Ns*1.6 + 4.));
    vec3 alb = mix(vec3(0.66,0.65,0.62), vec3(0.30,0.31,0.34), mare) * (0.8 + 0.4*fbm3(Ns*6.));
    alb *= 1. + 0.55*craterS(Ns);
    col = alb * (0.012 + 1.1*pow(max(diff, 0.), 0.85));
  }
  return vec4(col, 1.);
}
vec3 halo(vec3 d, vec3 cdir, float ang, vec3 sunDir, vec3 tint){
  float gap = acos(clamp(dot(d, cdir), -1., 1.)) - ang;
  if (gap < 0.) return vec3(0.);
  float side = 0.25 + 0.75*smoothstep(-0.4, 0.6, dot(normalize(d - cdir*dot(d,cdir) + 1e-5), sunDir - cdir*dot(sunDir,cdir)));
  return tint * exp(-gap*16.) * 0.55 * side;
}

vec3 skyGrad(vec3 d, vec3 sunDir, vec3 zenith, vec3 horizon, vec3 sunCol, float sunSize){
  float e = max(d.y, 0.);
  vec3 c = mix(horizon, zenith, pow(e, 0.45));
  float sd = max(dot(d, sunDir), 0.);
  c += sunCol*(pow(sd, 6.)*0.3 + pow(sd, 60.)*0.55);
  c += vec3(1.,0.96,0.88)*smoothstep(1. - sunSize, 1. - sunSize*0.55, sd)*3.0;
  return c;
}
vec3 cloudLayer(vec3 d, vec3 sky, vec3 lit, vec3 shade, float amount){
  if (d.y < 0.015) return sky;
  vec2 p = d.xz/(d.y + 0.18)*1.1 + vec2(uTime*0.012, 0.);
  float c = smoothstep(0.42, 0.85, fbm2(p*1.3));
  float fade = smoothstep(0.015, 0.2, d.y);
  vec3 cc = mix(shade, lit, smoothstep(0.35, 0.8, fbm2(p*2.7 + 5.)));
  return mix(sky, cc, c*amount*fade);
}
`;

const SCENES: Record<EnvId, string> = {
  space: `
vec3 scene(vec3 d){
  vec3 col = milky(d) + stars(d);
  col += vec3(0.05,0.02,0.10)*fbm3(d*2. + 7.)*0.7;
  vec3 sunDir = normalize(vec3(0.75, 0.35, 0.55));
  float sd = max(dot(d, sunDir), 0.);
  col += vec3(1.,0.92,0.75)*(pow(sd, 500.)*4. + pow(sd, 40.)*0.18);
  vec3 ce = normalize(vec3(0.15, -0.5, -0.85));
  vec3 cm = normalize(vec3(-0.55, 0.35, -0.75));
  col += halo(d, ce, 0.42, sunDir, vec3(0.3,0.55,1.0));
  vec4 e = planet(d, ce, 0.42, sunDir, 0.);
  col = mix(col, e.rgb, e.a);
  vec4 m = planet(d, cm, 0.11, sunDir, 1.);
  col = mix(col, m.rgb, m.a);
  return col;
}`,
  moon: `
vec3 scene(vec3 d){
  vec3 sunDir = normalize(vec3(0.6, 0.32, -0.5));
  vec3 col = stars(d)*1.2 + milky(d)*0.8;
  vec3 ce = normalize(vec3(-0.3, 0.42, -0.85));
  col += halo(d, ce, 0.13, sunDir, vec3(0.3,0.55,1.0));
  vec4 e = planet(d, ce, 0.13, normalize(vec3(0.5, 0.2, 0.7)), 0.);
  col = mix(col, e.rgb, e.a);
  float sd = max(dot(d, sunDir), 0.);
  col += vec3(1.,0.95,0.85)*(pow(sd, 700.)*5. + pow(sd, 50.)*0.12);
  // far-away grey hills on the horizon, bright on the side facing the sun
  float ha = atan(d.x, -d.z);
  float hill = 0.010 + 0.055*pow(fbm2(vec2(ha*2.1, 3.7)), 1.7) + 0.012*fbm2(vec2(ha*11., 1.));
  if (d.y >= 0. && d.y < hill) {
    float lit = clamp(0.30 + 0.95*dot(normalize(d.xz + 1e-4), normalize(sunDir.xz)), 0.06, 1.05);
    col = vec3(0.34,0.33,0.32)*lit*(0.72 + 0.5*fbm2(vec2(ha*70., d.y*120.)));
  }
  if (d.y < 0.) {
    float t = 1.7 / -d.y;
    vec2 p = d.xz*t;
    vec2 L = normalize(sunDir.xz)*0.12;
    float h0 = fbm2(p*0.45)*0.5 + craterP(p)*0.55;
    float h1 = fbm2((p + L)*0.45)*0.5 + craterP(p + L)*0.55;
    float shade = clamp(0.62 + (h0 - h1)*3.2, 0.12, 1.25);
    vec3 reg = mix(vec3(0.50,0.49,0.47), vec3(0.72,0.70,0.66), fbm2(p*1.7));
    vec3 gcol = reg*shade*(0.55 + 0.6*sat(sunDir.y*2.));
    float fog = exp(-t*0.02);
    col = mix(vec3(0.05,0.05,0.055), gcol, fog);
  }
  return col;
}`,
  campfire: `
// a row of pine trees around the clearing: n trees around the circle, each a stack of jagged tiers
float pines(float a, float e, float n, float seed, float hMin, float hVar){
  float cell = a/6.2831853*n + seed;
  float id = floor(cell);
  float x = abs(fract(cell) - 0.5)*2.;
  float h = hMin + hVar*hash11(id + seed*17.);
  float y = e/h;
  if (y < 0. || y > 1.) return 0.;
  float w = (1. - y)*(0.62 + 0.38*fract(y*6. + hash11(id)*2.)) + 0.07;
  return step(x, w);
}
vec3 scene(vec3 d){
  float e = d.y;
  float a = atan(d.x, -d.z);
  vec3 fd = normalize(vec3(0., -0.2, -1.));
  vec3 rt = normalize(cross(fd, vec3(0.,1.,0.)));
  vec3 up = cross(rt, fd);
  float flick = 0.86 + 0.14*sin(uTime*9.)*sin(uTime*5.3 + 1.) + 0.04*sin(uTime*23.);
  float toward = dot(normalize(d.xz + 1e-4), vec2(0., -1.));
  // night sky with stars, Milky Way and a moon
  vec3 col = mix(vec3(0.040,0.050,0.110), vec3(0.004,0.006,0.022), smoothstep(0., 0.7, e));
  col += vec3(0.20,0.09,0.05)*exp(-abs(e)*5.)*0.30*smoothstep(-0.2, 1.0, toward);
  col += (stars(d) + milky(d)*0.8)*smoothstep(0.0, 0.2, e);
  vec3 md = normalize(vec3(0.55, 0.42, -0.7));
  float mm = max(dot(d, md), 0.);
  col += vec3(0.85,0.9,1.0)*(smoothstep(0.99992, 0.99996, mm)*1.8 + pow(mm, 180.)*0.30 + pow(mm, 14.)*0.03);
  // two rows of pines: far ones bluish, near ones black with a warm glow on the side that faces the fire
  col = mix(col, vec3(0.012,0.018,0.040), pines(a, e, 30., 1.3, 0.06, 0.11));
  float near = pines(a, e, 15., 7.1, 0.10, 0.17);
  vec3 tcol = vec3(0.004,0.006,0.010) + vec3(0.55,0.20,0.06)*0.07*flick*smoothstep(0.2, 1.0, toward)*smoothstep(0.30, 0.0, e);
  col = mix(col, tcol, near);
  if (e < 0.) {
    float t = 1.6 / -e;
    vec2 p = d.xz*t;
    vec2 p0 = fd.xz*(1.6/-fd.y);
    vec2 q2 = p - p0;
    float r = length(q2);
    vec3 g = mix(vec3(0.018,0.026,0.016), vec3(0.045,0.055,0.028), fbm2(p*2.2));
    g = mix(g, vec3(0.055,0.038,0.028), smoothstep(2.4, 0.9, r));
    float glow = flick/(1. + r*r*0.22);
    g *= 1. + 6.*glow;
    g += vec3(1.0,0.42,0.12)*glow*0.55;
    // ring of stones around the fire, lit orange on top
    float ang = atan(q2.y, q2.x);
    float sid = floor(ang/6.2831853*11.);
    float sa = (sid + 0.5)/11.*6.2831853;
    float stone = smoothstep(0.20, 0.13, length(q2 - vec2(cos(sa), sin(sa))*1.15));
    vec3 scol = vec3(0.09,0.08,0.08)*(0.5 + fbm2(q2*9.)) + vec3(1.0,0.42,0.12)*0.30*flick;
    g = mix(g, scol, stone);
    col = mix(vec3(0.006,0.008,0.016), g, exp(-t*0.025));
  }
  float fz = dot(d, fd);
  if (fz > 0.3) {
    vec2 q = vec2(dot(d, rt), dot(d, up))/fz;
    // two crossed logs with glowing embers
    float lg1 = smoothstep(0.016, 0.007, abs(q.y - 0.35*q.x)) * step(abs(q.x), 0.085);
    float lg2 = smoothstep(0.016, 0.007, abs(q.y + 0.35*q.x)) * step(abs(q.x), 0.085);
    col = mix(col, vec3(0.035,0.018,0.010) + vec3(1.0,0.32,0.06)*0.28*flick, max(lg1, lg2)*0.92);
    // the flame: a tapered column that wobbles and flickers
    vec2 f = vec2(q.x, q.y + 0.004);
    float fh = 0.30, fw = 0.08;
    float h = f.y/fh;
    if (h > -0.05 && h < 1.3) {
      float width = fw*(1.0 - h*0.80);
      float wob = (fbm2(vec2(f.x*30., f.y*16. - uTime*2.8)) - 0.5)*0.08*h;
      float dx = abs(f.x + wob)/max(width, 0.001);
      float body = smoothstep(1.0, 0.0, dx)*smoothstep(1.3, 0.15, h)*smoothstep(-0.05, 0.05, h);
      float fl = body*(0.55 + 0.9*fbm2(vec2(f.x*50., f.y*26. - uTime*4.2)));
      col += vec3(1.7*fl, 0.6*fl*fl + 0.25*fl, 0.10*fl*fl*fl)*flick*1.3;
    }
    vec2 hc = f - vec2(0., fh*0.4);
    col += vec3(1.0,0.4,0.1)*0.22*flick/(1. + dot(hc,hc)*90.);
    // sparks drifting up
    for (int i=0;i<10;i++){
      float fi = float(i);
      float life = fract(uTime*(0.14 + 0.05*hash11(fi)) + hash11(fi + 10.));
      vec2 sp = vec2((hash11(fi + 3.) - 0.5)*0.13 + sin(uTime*1.3 + fi)*0.03*life, 0.02 + life*0.55);
      col += vec3(1.0,0.6,0.2)*smoothstep(0.007, 0.0, length(q - sp))*(1. - life)*1.8;
    }
  }
  return col;
}`,
  aurora: `
vec3 auroraLayer(vec3 d){
  if (d.y < 0.02) return vec3(0.);
  vec2 p = d.xz/(d.y + 0.12);
  float t = uTime*0.06;
  float cur = fbm2(vec2(p.x*0.35 + t, p.y*0.22 - t*0.5));
  float band = exp(-pow(p.y*0.55 + 0.2 - cur*1.7, 2.)*1.8);
  float ray = pow(noise2(vec2(p.x*9. + t*3., p.y*0.5)), 2.)*0.9 + 0.35;
  float h = smoothstep(0.02, 0.5, d.y);
  vec3 col = mix(vec3(0.10,1.0,0.5), vec3(0.62,0.22,0.95), smoothstep(0.2, 0.85, d.y + cur*0.3));
  return col*band*ray*h*1.5;
}
vec3 skyAt(vec3 d){
  vec3 col = mix(vec3(0.01,0.03,0.08), vec3(0.002,0.004,0.02), smoothstep(0., 0.7, d.y));
  col += (stars(d) + milky(d)*0.6)*smoothstep(0.0, 0.2, d.y);
  col += auroraLayer(d);
  return col;
}
vec3 scene(vec3 d){
  float a = atan(d.x, -d.z);
  float ridge = 0.03 + 0.15*pow(1. - abs(2.*fbm2(vec2(a*2.3, 1.3)) - 1.), 1.5);
  if (d.y >= 0.) {
    vec3 col = skyAt(d);
    if (d.y < ridge) col = vec3(0.012,0.02,0.035) + vec3(0.05,0.11,0.10)*smoothstep(ridge*0.5, ridge, d.y)*(0.5 + 0.5*noise2(vec2(a*80., d.y*60.)));
    return col;
  }
  vec3 m = vec3(d.x, -d.y, d.z);
  float t = 1.6/-d.y;
  vec2 p = d.xz*t;
  float sn = fbm2(p*1.2);
  vec3 col = vec3(0.30,0.36,0.46)*(0.05 + 0.10*sn) + auroraLayer(m)*0.32*(0.6 + 0.6*sn);
  return mix(vec3(0.01,0.02,0.04), col, exp(-t*0.02));
}`,
  sunset: `
vec3 skyAt(vec3 d){
  vec3 sunDir = normalize(vec3(0.3, 0.05, -1.));
  vec3 c = skyGrad(d, sunDir, vec3(0.10,0.10,0.34), vec3(1.0,0.42,0.14), vec3(1.0,0.55,0.2), 0.0012);
  c = cloudLayer(d, c, vec3(1.0,0.55,0.28), vec3(0.32,0.12,0.22), 0.9);
  c += (stars(d)*0.6)*smoothstep(0.35, 0.8, d.y);
  return c;
}
vec3 scene(vec3 d){
  if (d.y >= 0.) return skyAt(d);
  float t = 1.6/-d.y;
  vec2 p = d.xz*t;
  float e = 0.05;
  float h0 = fbm2(p*0.8 + vec2(uTime*0.15, 0.));
  float hx = fbm2((p + vec2(e, 0.))*0.8 + vec2(uTime*0.15, 0.));
  float hz = fbm2((p + vec2(0., e))*0.8 + vec2(uTime*0.15, 0.));
  vec3 n = normalize(vec3(-(hx - h0)*1.6, 1., -(hz - h0)*1.6));
  vec3 r = reflect(d, n); r.y = abs(r.y) + 0.01;
  vec3 refl = skyAt(normalize(r));
  float fres = 0.1 + 0.9*pow(1. - max(dot(n, -d), 0.), 4.);
  vec3 col = mix(vec3(0.02,0.03,0.08), refl, fres);
  return mix(col, vec3(1.0,0.42,0.14)*0.6, smoothstep(0.08, 0.0, -d.y)*0.7);
}`,
  ocean: `
vec3 skyAt(vec3 d){
  vec3 sunDir = normalize(vec3(-0.3, 0.5, -1.));
  vec3 c = skyGrad(d, sunDir, vec3(0.08,0.30,0.78), vec3(0.62,0.80,0.96), vec3(1.0,0.92,0.72), 0.0009);
  return cloudLayer(d, c, vec3(1.0), vec3(0.62,0.70,0.82), 0.85);
}
vec3 scene(vec3 d){
  if (d.y >= 0.) return skyAt(d);
  float t = 1.6/-d.y;
  vec2 p = d.xz*t;
  float e = 0.05;
  float h0 = fbm2(p*0.9 + vec2(uTime*0.2, 0.));
  float hx = fbm2((p + vec2(e, 0.))*0.9 + vec2(uTime*0.2, 0.));
  float hz = fbm2((p + vec2(0., e))*0.9 + vec2(uTime*0.2, 0.));
  vec3 n = normalize(vec3(-(hx - h0)*2.0, 1., -(hz - h0)*2.0));
  vec3 r = reflect(d, n); r.y = abs(r.y) + 0.01;
  vec3 refl = skyAt(normalize(r));
  float fres = 0.08 + 0.92*pow(1. - max(dot(n, -d), 0.), 4.);
  vec3 deep = mix(vec3(0.0,0.16,0.26), vec3(0.0,0.34,0.42), sat(h0*1.6));
  vec3 col = mix(deep, refl, fres);
  return mix(col, vec3(0.62,0.80,0.96), smoothstep(0.1, 0.0, -d.y)*0.8);
}`,
  city: `
vec3 scene(vec3 d){
  float a = atan(d.x, -d.z);
  float e = d.y;
  vec3 sky = mix(vec3(0.42,0.12,0.40), vec3(0.01,0.01,0.06), smoothstep(0.0, 0.45, e));
  sky += stars(d)*smoothstep(0.12, 0.4, e);
  vec3 md = normalize(vec3(0.5, 0.38, -0.8));
  float mm = max(dot(d, md), 0.);
  sky += vec3(0.9,0.92,1.0)*(smoothstep(0.9985, 0.9992, mm)*1.6 + pow(mm, 90.)*0.15);
  vec3 col = sky;
  for (int L=0; L<3; L++){
    float fl = float(L);
    float n = 34. + fl*24.;
    float u = (a/6.2831853 + 0.5)*n + fl*13.7;
    float id = floor(u);
    float h = (0.04 + 0.20*pow(hash11(id + fl*100.), 1.7))*(1.0 + fl*0.5) + 0.02;
    if (hash11(id*1.7 + fl) > 0.93) h += 0.16;
    if (e < h && e > -0.02) {
      vec3 body = mix(vec3(0.022,0.02,0.05), vec3(0.07,0.05,0.11), fl*0.45);
      vec2 g = vec2(fract(u)*7., e*(52. - fl*10.));
      vec2 cid = floor(g) + id*7.;
      float on = step(0.52, hash21(cid));
      float inside = step(abs(fract(g.x) - 0.5), 0.27)*step(abs(fract(g.y) - 0.5), 0.3);
      vec3 wc = mix(vec3(1.0,0.78,0.42), vec3(0.6,0.85,1.0), step(0.78, hash21(cid + 3.)));
      float tw = 0.85 + 0.15*sin(uTime*2. + hash21(cid)*20.);
      col = body + wc*on*inside*tw*(0.85 - fl*0.18);
      col += vec3(0.5,0.16,0.4)*0.15*smoothstep(h - 0.01, h, e);
    }
  }
  if (e < 0.) {
    float t = 1.6/-e;
    vec2 p = d.xz*t;
    vec3 g = vec3(0.010,0.010,0.020) + vec3(0.02,0.015,0.04)*fbm2(p*0.7);
    float neon = pow(noise2(vec2(a*90., e*4.)), 7.);
    vec3 nc = mix(vec3(1.0,0.2,0.6), vec3(0.2,0.85,1.0), step(0.5, hash11(floor(a*90.))));
    g += nc*neon*0.9*exp(-t*0.08)*exp(-pow(max(-e, 0.)*2.4, 2.));
    col = mix(vec3(0.02,0.015,0.04), g, exp(-t*0.02));
  }
  return col;
}`,
  mountains: `
vec3 skyAt(vec3 d){
  vec3 sunDir = normalize(vec3(-0.45, 0.42, -0.8));
  vec3 c = skyGrad(d, sunDir, vec3(0.10,0.32,0.72), vec3(0.70,0.84,0.96), vec3(1.0,0.9,0.7), 0.0008);
  return cloudLayer(d, c, vec3(1.0), vec3(0.66,0.74,0.86), 0.7);
}
// five ranges of mountains: far ones tall, snowy and hazy, near ones low and dark green
vec3 land(vec3 d){
  vec3 col = skyAt(d);
  float a = atan(d.x, -d.z);
  vec3 haze = vec3(0.70,0.84,0.96);
  for (int L=0; L<5; L++){
    float fl = float(L);
    float k = fl/4.;
    float rid = 1. - abs(2.*fbm2(vec2(a*(1.6 + fl*0.8) + fl*9.1, fl*7.3)) - 1.);
    float h = (0.10 + 0.24*pow(rid, 1.3))*(1. - 0.80*k) + 0.05*(1. - k) + 0.008;
    if (d.y < h) {
      float y = d.y/h;
      vec3 rock = mix(vec3(0.38,0.46,0.58), vec3(0.07,0.15,0.09), k);
      float tex = 0.8 + 0.35*noise2(vec2(a*(50. + fl*30.), d.y*(40. + fl*20.) + fl));
      float snow = smoothstep(0.55, 0.72, y + 0.12*(noise2(vec2(a*90., fl)) - 0.5))*(1. - k)*step(0.07, h);
      vec3 c2 = mix(rock*tex, vec3(0.95,0.97,1.0)*(0.8 + 0.25*tex), snow);
      col = mix(c2, haze, (1. - k)*0.5*(1. - y*0.6));
    }
  }
  return col;
}
vec3 scene(vec3 d){
  if (d.y >= 0.) return land(d);
  float t = 1.6/-d.y;
  vec2 p = d.xz*t;
  float rip = fbm2(p*1.4 + vec2(uTime*0.15, 0.)) - 0.5;
  vec3 r = normalize(vec3(d.x + rip*0.05, -d.y*0.95 + 0.004 + abs(rip)*0.05, d.z));
  float fres = 0.06 + 0.94*pow(1. + d.y, 5.);
  vec3 deep = mix(vec3(0.02,0.12,0.16), vec3(0.04,0.26,0.30), fbm2(p*0.7));
  vec3 col = mix(deep, land(r)*0.88, fres);
  return mix(col, vec3(0.70,0.84,0.96), smoothstep(0.025, 0.0, -d.y)*0.25);
}`,
};

const VERT = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }";

function frag(id: EnvId, prec: string): string {
  return `precision ${prec} float;\n${COMMON}\n${SCENES[id]}
void main(){
  vec2 p = gl_FragCoord.xy - 0.5*uRes;
  p.x -= uShift;
  vec3 v = normalize(vec3(p.x, p.y, -uF));
  vec3 d = normalize(uRot * v);
  vec3 c = scene(d);
  c = 1. - exp(-c*1.5);
  c = pow(c, vec3(0.92));
  c += (hash21(gl_FragCoord.xy + fract(uTime)*91.) - 0.5)/255.;
  gl_FragColor = vec4(c, 1.);
}`;
}

/** Make a renderer that draws the worlds onto this canvas, or null if this phone/browser has no WebGL. */
export function createEnv(canvas: HTMLCanvasElement): EnvRenderer | null {
  let gl: WebGLRenderingContext | null = null;
  try { gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance" }) as WebGLRenderingContext | null; } catch { gl = null; }
  if (!gl) return null;
  const g = gl;
  const hp = g.getShaderPrecisionFormat(g.FRAGMENT_SHADER, g.HIGH_FLOAT);
  if (!hp || hp.precision <= 0) return null; // no high precision floats: the noise would look broken, use the 2D fallback instead
  const prec = "highp";
  let lost = false;
  const onLost = (e: Event) => { e.preventDefault(); lost = true; };
  canvas.addEventListener("webglcontextlost", onLost);

  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);

  type Prog = { p: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> } | null;
  const cache = new Map<EnvId, Prog>();
  const compile = (type: number, src: string) => {
    const s = g.createShader(type)!;
    g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) { console.warn("MIRADGE-ENV shader error:", g.getShaderInfoLog(s)); g.deleteShader(s); return null; }
    return s;
  };
  const build = (id: EnvId): Prog => {
    const vs = compile(g.VERTEX_SHADER, VERT), fs = compile(g.FRAGMENT_SHADER, frag(id, prec));
    if (!vs || !fs) return null;
    const p = g.createProgram()!;
    g.attachShader(p, vs); g.attachShader(p, fs); g.bindAttribLocation(p, 0, "a"); g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) { console.warn("MIRADGE-ENV link error:", g.getProgramInfoLog(p)); return null; }
    const loc: Record<string, WebGLUniformLocation | null> = {};
    for (const n of ["uRes", "uF", "uRot", "uTime", "uShift"]) loc[n] = g.getUniformLocation(p, n);
    return { p, loc };
  };

  return {
    draw(id, rot, focalPx, timeSec, shiftPx) {
      if (lost || g.isContextLost()) return false;
      let prog = cache.get(id);
      if (prog === undefined) { prog = build(id); cache.set(id, prog); }
      if (!prog) return false;
      g.viewport(0, 0, canvas.width, canvas.height);
      g.useProgram(prog.p);
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      g.enableVertexAttribArray(0);
      g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
      g.uniform2f(prog.loc.uRes, canvas.width, canvas.height);
      g.uniform1f(prog.loc.uF, focalPx);
      g.uniform1f(prog.loc.uTime, timeSec);
      g.uniform1f(prog.loc.uShift, shiftPx);
      // rot is row-major (world = rot * view); WebGL wants column-major
      g.uniformMatrix3fv(prog.loc.uRot, false, new Float32Array([rot[0][0], rot[1][0], rot[2][0], rot[0][1], rot[1][1], rot[2][1], rot[0][2], rot[1][2], rot[2][2]]));
      g.drawArrays(g.TRIANGLES, 0, 3);
      return true;
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      for (const p of cache.values()) if (p) g.deleteProgram(p.p);
      cache.clear();
      g.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
