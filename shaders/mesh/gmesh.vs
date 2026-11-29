#version 300 es
// A mesh drawn on the GPU (rg_shader gpu.rs): its corners stay in a buffer
// in the object's own units; here each is placed, lit and projected exactly
// as scene3d.rs `render_gl` does on the CPU (`shade_sunlit`, `light_parts`,
// `fogged_at`, the water's), and handed to mesh/mesh.fs (a mesh() hook) or
// mesh/plain.fs with the values the CPU path gives (mesh.vs).
// Everything is relative to the eye (world minus rg_eye), so that far from
// the origin nothing loses its place to float rounding.
precision highp float;
layout(location = 0) in vec3 a_p;    // the corner (the object's units)
layout(location = 1) in vec3 a_n;    // its normal (unit or not; the back copy of a double face turned round)
layout(location = 2) in vec3 a_lp;   // where its light is worked out: itself, or its flat face's middle
layout(location = 3) in vec3 a_col;  // its colour
layout(location = 4) in vec2 a_uv;   // its place on the picture
layout(location = 5) in vec2 a_su;   // the sun reaching it (0..1), unlit (1) or lit (0)
// the object (one an instance, so that many alike are one draw): its units
// to the world minus the eye (columns, place), its normals' matrix
layout(location = 6) in vec3 rg_m0;
layout(location = 7) in vec3 rg_m1;
layout(location = 8) in vec3 rg_m2;
layout(location = 9) in vec3 rg_mt;
layout(location = 10) in vec3 rg_n0;
layout(location = 11) in vec3 rg_n1;
layout(location = 12) in vec3 rg_n2;
// shiny, env, depth bias, the water's surface (1); the picture's repeat
uniform vec4 rg_mat;
uniform vec2 rg_uvk;
#ifdef RG_MV
// both eyes in one pass (OVR_multiview2): what differs between them by the
// view drawn; the objects are placed from the first eye, rg_offs[v] is
// where eye v is from it
uniform vec4 xfs[2];
uniform vec3 rg_vrs[2], rg_vus[2], rg_vfs[2];
uniform vec4 rg_projs[2], rg_depths[2], rg_fogs[2];
uniform vec3 rg_fogcs[2];
uniform vec4 rg_ls[80];
uniform int rg_nls[2];
uniform vec3 rg_eyes[2], rg_offs[2];
#define RG_V int(gl_ViewID_OVR)
#define xf xfs[RG_V]
#define rg_vr rg_vrs[RG_V]
#define rg_vu rg_vus[RG_V]
#define rg_vf rg_vfs[RG_V]
#define rg_proj rg_projs[RG_V]
#define rg_depth rg_depths[RG_V]
#define rg_fog rg_fogs[RG_V]
#define rg_fogc rg_fogcs[RG_V]
#define rg_nl rg_nls[RG_V]
#define rg_eye rg_eyes[RG_V]
#define RG_L(i) rg_ls[RG_V * 40 + (i)]
#define RG_OFF rg_offs[RG_V]
// the eye for mesh.fs (its rg_eye)
flat out vec3 v_eye;
#else
uniform vec4 xf;
// the view: right, up, forward; focal, centre x, y; depth's near and far ends
uniform vec3 rg_vr, rg_vu, rg_vf;
uniform vec4 rg_proj;   // focal, cx, cy, 0
uniform vec4 rg_depth;  // dn, df
uniform vec4 rg_fog;    // on (1), near, far
uniform vec3 rg_fogc;
// lights: 5 vec4 each (gpu.rs GLIGHT): place or way + kind (0 ambient, 1
// directional, 2 lamp, 3 env), colour + intensity, range + cone cos + cone,
// cone way, sky
uniform vec4 rg_l[40];
uniform int rg_nl;
uniform vec3 rg_eye;
#define RG_L(i) rg_l[i]
#define RG_OFF vec3(0.0)
#endif
// the water (as mesh.fs has them)
uniform float rg_time;
uniform float rg_water, rg_surface, rg_scatter, rg_caustics, rg_cscale;
uniform vec3 rg_wcolor, rg_absorb, rg_sun, rg_suncol, rg_sky;
out vec3 v_p; out vec3 v_n; out vec3 v_col; out vec3 v_base; out vec3 v_amb; out vec3 v_sun; out vec2 v_uv; out vec3 v_dk;
// for a normal map (mesh.fs): the sun's and lamps' light before n . l (through
// the fog) and the way it mostly comes from (weighted by brightness)
out vec3 v_lc; out vec3 v_ld;
#include "lib/water.glsl"

vec3 place(vec3 p) { return rg_m0 * p.x + rg_m1 * p.y + rg_m2 * p.z + (rg_mt - RG_OFF); }

// what reaches the eye of colour c at q (relative to the eye) through the fog
// or the water: c * k + add (scene3d.rs `fogged_at`)
void fog_at(vec3 q, out vec3 k, out vec3 add) {
  float dist = length(q);
  if (rg_water > 0.5) {
    vec3 d = dist > 1e-9 ? q / dist : vec3(0.0, 0.0, -1.0);
    k = exp(-(rg_absorb + rg_scatter) * dist);
    add = water_inscatter(rg_eye.y, d, dist);
  } else if (rg_fog.x > 0.5 && rg_fog.z > rg_fog.y) {
    float f = clamp((dist - rg_fog.y) / (rg_fog.z - rg_fog.y), 0.0, 1.0);
    k = vec3(1.0 - f);
    add = rg_fogc * f;
  } else {
    k = vec3(1.0);
    add = vec3(0.0);
  }
}

void main() {
  vec3 q = place(a_p);
  vec3 lq = place(a_lp);
  vec3 n = normalize(rg_n0 * a_n.x + rg_n1 * a_n.y + rg_n2 * a_n.z);
  vec3 P = lq + rg_eye;
  vec3 base = a_col;
  float lit = a_su.x;
  vec3 k, fadd;
  fog_at(lq, k, fadd);
  vec3 rest = vec3(0.0), sunl = vec3(0.0), glint = vec3(0.0);
  // (the sun's and lamps' light before n . l, and their ways weighted by it)
  vec3 sc = vec3(0.0), sd = vec3(0.0), lcl = vec3(0.0), ld = vec3(0.0);
  float net = 1.0;
  v_lc = vec3(0.0);
  v_ld = vec3(0.0, 1.0, 0.0);
  if (a_su.y > 0.5) {
    // unlit: its own colour through the fog
    rest = vec3(1.0);
    v_col = base * k + fadd;
  } else {
    vec3 e = normalize(-lq);
    vec3 down = rg_water > 0.5 ? water_down(P.y) : vec3(1.0);
    float shiny = rg_mat.x, env = rg_mat.y;
    for (int i = 0; i < 8; i++) {
      if (i >= rg_nl) break;
      vec4 l0 = RG_L(i * 5), l1 = RG_L(i * 5 + 1), l2 = RG_L(i * 5 + 2), l3 = RG_L(i * 5 + 3), l4 = RG_L(i * 5 + 4);
      int kind = int(l0.w + 0.5);
      float kk = 0.0;
      vec3 to = vec3(0.0);
      vec3 lc = l1.rgb;
      if (kind == 0) {
        kk = l1.w;
        lc *= down;
      } else if (kind == 1) {
        to = normalize(l0.xyz);
        kk = max(dot(n, to), 0.0) * l1.w;
        lc *= down;
        sc += lc * l1.w;
        sd += to * dot(lc * l1.w, vec3(0.3, 0.59, 0.11));
      } else if (kind == 2) {
        vec3 d = l0.xyz - lq;
        float dist = length(d);
        to = d / max(dist, 1e-9);
        float fall = max(1.0 - dist / max(l2.x, 0.01), 0.0);
        float spot = 1.0;
        if (l2.z > 0.5) spot = clamp((dot(-to, l3.xyz) - l2.y) / max(1.0 - l2.y, 1e-3) * 2.5, 0.0, 1.0);
        kk = max(dot(n, to), 0.0) * l1.w * fall * fall * spot;
        // under water a lamp's light loses colour on its way (red first)
        if (rg_water > 0.5) lc *= exp(-rg_absorb * dist);
        vec3 lk = lc * (l1.w * fall * fall * spot);
        lcl += lk;
        ld += to * dot(lk, vec3(0.3, 0.59, 0.11));
      }
      if (kind == 1) sunl += lc * kk; else if (kind != 3) rest += lc * kk;
      if (shiny > 0.0 && (kind == 1 || kind == 2) && kk > 0.0) {
        vec3 h = normalize(to + e);
        float s = max(dot(n, h), 0.0);
        float s2 = s * s, s4 = s2 * s2, s8 = s4 * s4;
        glint += l1.rgb * (s8 * s8 * s8 * shiny * min(l1.w, 1.5));
      }
      if (kind == 3 && env > 0.0) {
        // the mirrored surroundings (`env_light`)
        vec3 r = n * 2.0 * dot(n, e) - e;
        float t = dot(r, normalize(l0.xyz));
        float x = clamp((0.08 - t) / 0.2, 0.0, 1.0);
        float g = x * x * (3.0 - 2.0 * x);
        rest += (l4.rgb * (1.0 - g) + l1.rgb * g) * l1.w * env;
      }
    }
    if (rg_water > 0.5) net = water_caustic(P);
    vec3 light = rest + sunl * net * lit;
    v_col = (base * light + glint * lit) * k + fadd;
    v_lc = (lcl + sc * net * lit) * k;
    v_ld = ld + sd * net * lit;
    // the water's surface seen from below (scene3d.rs `Water::surface_color`)
    if (rg_mat.w > 0.5) {
      v_col = water_surface(n, normalize(lq), P) * k + fadd;
      v_lc = vec3(0.0);
    }
    sunl *= lit;
  }
  v_p = q + rg_eye;
#ifdef RG_MV
  v_eye = rg_eye;
#endif
  v_n = n;
  v_base = base;
  v_amb = rest;
  v_sun = sunl;
  v_uv = a_uv * rg_uvk;
  // what a unit of base becomes on the screen (lit, through the fog)
  v_dk = (rest + sunl * net) * k;
  // to the screen as scene3d.rs projects (x right, y down; depth 1/dn - 1/z
  // over 1/dn - 1/df, less the layer's bias), written so that the clip place
  // is linear in the corner: GL cuts what crosses the near plane correctly
  vec3 v = vec3(dot(q, rg_vr), dot(q, rg_vu), dot(q, rg_vf));
  float f = rg_proj.x;
  float B = 1.0 / (1.0 / rg_depth.x - 1.0 / rg_depth.y);
  float A = B / rg_depth.x - rg_mat.z;
  gl_Position = vec4((rg_proj.y * xf.x + xf.z) * v.z + v.x * f * xf.x,
                     (rg_proj.z * xf.y + xf.w) * v.z - v.y * f * xf.y,
                     (2.0 * A - 1.0) * v.z - 2.0 * B,
                     v.z);
}
