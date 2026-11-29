#version 300 es
// A mesh drawn on the GPU without a hook (mesh/gmesh.vs): the colour the
// corners were lit to, as the CPU's triangles have it.
precision mediump float;
in vec3 v_col;
out vec4 o;
void main() { o = vec4(v_col, 1.0); }
