// land.glsl: the landscape's ground per pixel (rg.shader kind "mesh").
// The ground mesh (lib/landscape.ts groundMesh) carries:
//   uv.x  row phase: one crop row a unit, along the contours
//   uv.y  metres to the path
//   base  masks: r forest floor, g crop rows, b bare ground (the rest: grass)
// The engine's light, shadow and fog are kept: col = base * dk + fog, so the
// hook swaps base for its own albedo (what a unit of colour reflects).
//
// u_stage: how far the build has come (the skill's steps):
//   1 clay terrain, 2 the row/path plan drawn on it, 3 hedge relief in clay,
//   4+ materials (leaves, soil, forest floor, path)
uniform float u_stage;
uniform vec3 u_sun;        // the way to the sun (unit)
uniform float u_clouds;    // 0..1: how much of the sun broken cloud takes off (patches of sunlight)
uniform vec2 u_drift;      // the cloud patches' shift (wind), metres
uniform float u_canopy;    // 1: this is the forest's canopy shell (lib/landscape.ts canopyMesh)

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float n01(vec3 p) { return vnoise(p) * 0.5 + 0.5; }

// the surface gradient of a value across the pixel, in the world (bumped() in mesh.fs)
vec3 surf_grad(float u, vec3 p, vec3 n) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  float du1 = dFdx(u), du2 = dFdy(u);
  vec3 a = cross(dp2, n), b = cross(n, dp1);
  float det = dot(dp1, a);
  if (abs(det) < 1e-12) return vec3(0.0);
  return (a * du1 + b * du2) / det;
}

vec4 mesh(Mesh m) {
  float forest = m.base.r, crop = m.base.g, bare = m.base.b;
  float ph = m.uv.x, pathD = abs(m.uv.y);
  vec3 p = m.p;
  vec3 n = m.n;
  // what the air added (the engine's fog), kept as it is
  vec3 fogAdd = m.col - m.base * m.dk;
  // how much of the light is the sun's, and whether the sun reaches here
  float fk = 1.0;
  if (v_fog.x > 0.5) fk = 1.0 - rg_fog_amount(v_fq, v_fey, v_fog);
  float full = max(luma(m.sun + m.amb) * fk, 1e-4);
  float sunlit = clamp((luma(m.dk) - luma(m.amb) * fk) / max(luma(m.sun) * fk, 1e-4), 0.0, 1.0);
  float ndl = max(dot(n, u_sun), 0.02);
  float sunShare = sunlit * luma(m.sun) * fk / full;
  // broken cloud: the sun reaches the ground only in the gaps (a soft noise
  // field the size of clouds); the rest is lit by the sky alone
  float gapN = fbm(vec2(p.x, p.z) * 0.0045 + u_drift * 0.0045, 4);
  float cloudSun = mix(1.0, smoothstep(-0.02, 0.16, gapN), u_clouds);
  float sky = 1.0 - sunShare * (1.0 - cloudSun);    // what is left of the light

  if (u_canopy > 0.5) {
    // crowns a few metres across: tilt the normal by the noise's slope, darken the gaps
    float e = 0.7;
    vec3 q3 = p * 0.19;
    float c0 = fbm(q3, 3);
    vec3 gN = vec3(fbm(q3 + vec3(e * 0.19, 0.0, 0.0), 3) - c0, 0.0, fbm(q3 + vec3(0.0, 0.0, e * 0.19), 3) - c0) / (e * 0.19);
    vec3 nc = normalize(n - gN * 0.09 + (vec3(n01(p * 1.7), 0.5, n01(p * 1.7 + 9.0)) - 0.5) * 0.35);
    float cb = mix(1.0, max(dot(nc, u_sun), 0.0) / ndl, sunShare);
    float gap = mix(0.45, 1.0, smoothstep(-0.25, 0.25, c0));
    float hue = n01(p * 0.025);
    vec3 cc = mix(vec3(0.035, 0.075, 0.025), vec3(0.075, 0.125, 0.030), hue) * (0.8 + 0.4 * n01(p * 0.6));
    cc = mix(cc, vec3(0.07, 0.10, 0.025), smoothstep(0.75, 0.95, n01(p * 0.04 + 5.0)) * 0.6);   // a lighter stand here and there
    return vec4(cc * m.dk * mix(1.0, cb, cloudSun) * gap * sky + fogAdd, 1.0);
  }

  // ---- rows: a rounded hedge profile across each row -----------------------
  float fw = fwidth(ph);                           // rows per pixel
  float seen = 1.0 - smoothstep(0.3, 0.8, fw);   // rows too fine to see fade to their mean
  // wobble: rows are planted by hand
  float w = ph + (n01(p * 0.08) - 0.5) * 0.35 + (n01(p * 0.9) - 0.5) * 0.06;
  float f = fract(w) - 0.5;                        // -0.5..0.5, hedge centre 0
  float hw = 0.40 + 0.05 * (n01(p * 0.35) - 0.5);  // half width of a hedge (of a row)
  float q = clamp(f / hw, -1.0, 1.0);
  float top = sqrt(max(1.0 - q * q, 0.0));         // the hedge's rounded top, 1 on its crest
  float groove = 1.0 - smoothstep(hw - 0.08, hw + 0.02, abs(f));  // 1 on the hedge, 0 in the gap
  // the path cuts the rows
  float onPath = 1.0 - smoothstep(0.7, 1.15, pathD);
  float pathEdge = 1.0 - smoothstep(1.0, 2.2, pathD);
  float rows = crop * (1.0 - forest) * (1.0 - onPath);
  // the normal tilts across the row with the profile's slope
  vec3 g = surf_grad(ph, p, n);
  float gl = length(g);
  vec3 across = gl > 1e-6 ? g / gl : vec3(0.0);
  float dslope = -q / max(sqrt(max(1.0 - q * q, 0.0)), 0.25) * groove;   // d(height)/d(across) of the cap
  vec3 nb = normalize(n - across * dslope * 0.9 * rows * seen);
  // leaves: a crinkle a few cm across
  float leafN = n01(p * 9.0) * 0.6 + n01(p * 23.0) * 0.4;
  nb = normalize(nb + (vec3(n01(p * 7.0), 0.0, n01(p * 7.0 + 31.0)) - 0.5) * 0.5 * rows * seen * step(3.5, u_stage));
  float bump = mix(1.0, max(dot(nb, u_sun), 0.0) / ndl, sunShare * cloudSun);
  // the grooves see less sky
  float ao = mix(1.0, mix(0.45, 1.0, groove * (0.7 + 0.3 * top)), rows * seen);
  float aoFar = mix(1.0, 0.85, rows * (1.0 - seen));   // the mean of the rows far off

  vec3 alb;
  if (u_stage < 1.5) {
    alb = vec3(0.55);
    bump = 1.0; ao = 1.0; aoFar = 1.0;
  } else if (u_stage < 2.5) {
    // the plan: crop bands alternate two tints, the contours drawn, the path orange
    float band = step(0.5, fract(ph * 0.125));
    vec3 cropC = mix(vec3(0.20, 0.42, 0.30), vec3(0.46, 0.48, 0.22), band);
    float line = 1.0 - smoothstep(0.0, fw * 1.5 + 0.01, abs(fract(ph) - 0.5) - 0.44);
    alb = mix(vec3(0.5), cropC, crop * (1.0 - forest));
    alb = mix(alb, vec3(0.9, 0.85, 0.55), line * crop * (1.0 - forest) * seen * 0.8);
    alb = mix(alb, vec3(0.92, 0.45, 0.12), onPath);
    alb = mix(alb, vec3(0.08, 0.22, 0.10), forest);
    bump = 1.0; ao = 1.0; aoFar = 1.0;
  } else if (u_stage < 3.5) {
    alb = vec3(0.55) * (1.0 - 0.25 * onPath);
  } else {
    // materials, linear light
    vec3 leafTop = vec3(0.20, 0.36, 0.03);        // young leaves on the crests: yellow green
    vec3 leafSide = vec3(0.07, 0.15, 0.02);      // older leaves on the sides
    vec3 soil = vec3(0.045, 0.035, 0.022);
    vec3 grass = vec3(0.08, 0.14, 0.03);
    vec3 floorC = vec3(0.018, 0.04, 0.014);        // under the trees
    vec3 dirt = vec3(0.32, 0.27, 0.20);            // the path
    float patchN = fbm(p * 0.02, 3) * 0.5 + 0.5;    // fields of slightly other greens
    vec3 leaf = mix(leafSide, leafTop, smoothstep(0.35, 1.0, top) * (0.55 + 0.45 * leafN));
    leaf *= mix(0.85, 1.15, patchN) * mix(vec3(1.0), vec3(1.15, 1.0, 0.7), n01(p * 0.05) * 0.4);
    vec3 rowC = mix(soil, leaf, groove);
    vec3 rowFar = mix(leafSide, leafTop, 0.45) * mix(0.85, 1.15, patchN);
    vec3 cropC = mix(rowFar, rowC, seen);
    vec3 gr = grass * mix(0.7, 1.2, fbm(p * 0.15, 3) * 0.5 + 0.5);
    alb = gr;
    alb = mix(alb, cropC, crop);
    alb = mix(alb, vec3(0.12, 0.11, 0.09) * (0.8 + 0.4 * n01(p * 0.5)), bare);
    // the forest's ground: bare clay until the forest step (5) plants it
    alb = mix(alb, u_stage < 4.5 ? vec3(0.55) : floorC * (0.7 + 0.6 * n01(p * 0.3)), forest);
    // the path: packed dirt, darker at its edges, a worn grass verge
    vec3 pathC = dirt * (0.8 + 0.3 * n01(p * 2.0)) * mix(0.75, 1.0, smoothstep(0.2, 0.9, 1.0 - pathD));
    alb = mix(alb, gr * 0.9, pathEdge * (1.0 - onPath) * 0.6);
    alb = mix(alb, pathC, onPath);
  }
  vec3 c = alb * m.dk * bump * ao * aoFar * sky + fogAdd;
  return vec4(c, 1.0);
}
