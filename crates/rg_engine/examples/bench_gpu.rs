// The CPU time of a game's frames with its meshes drawn on the GPU (rg_gl,
// scene3d.rs `gdraws`) and face by face on the CPU, without a screen:
// cargo run --release -p rg_engine --example bench_gpu -- <game> ["key@frame;x,y@frame;…"]   (NF=frames, W, H)
use rg_engine::Engine;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let id = a.get(1).cloned().unwrap_or("deepdiver".into());
    let steps = a.get(2).cloned().unwrap_or_default();
    let nf: usize = std::env::var("NF").ok().and_then(|x| x.parse().ok()).unwrap_or(300);
    let w: f64 = std::env::var("W").ok().and_then(|x| x.parse().ok()).unwrap_or(960.0);
    let h: f64 = std::env::var("H").ok().and_then(|x| x.parse().ok()).unwrap_or(540.0);
    for gpu in [false, true] {
        let mut e = Engine::new();
        let dir = format!("games/{}", id);
        for ent in walk(std::path::Path::new(&dir)) {
            let rel = ent.strip_prefix("games").unwrap().to_string_lossy().replace('\\', "/");
            e.vfs.add(&format!("/games/{}", rel.trim_start_matches('/')), std::fs::read(&ent).unwrap());
        }
        e.gl3d = true;
        e.gl_all = true;
        e.gpu_meshes = gpu;
        e.resize(w, h);
        e.start(&id).unwrap();
        // steps: "PageDown@40" a key at that frame, "675,360@20" a tap
        let mut times = vec![];
        let total = nf + 200;
        for f in 0..total {
            for s in steps.split(';').filter(|x| !x.is_empty()) {
                let (what, at) = s.rsplit_once('@').unwrap();
                let at: usize = at.parse().unwrap();
                if at != f && at + 1 != f {
                    continue;
                }
                match what.split_once(',') {
                    Some((x, y)) => e.pointer(if at == f { 0 } else { 2 }, 1, x.parse().unwrap(), y.parse().unwrap()),
                    None => e.key(at == f, what),
                }
            }
            let t0 = std::time::Instant::now();
            e.frame(16.0).unwrap();
            if f >= 200 {
                times.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
        }
        times.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let s = &e.scene;
        // the host draws objects of one mesh, program and uniforms as one instanced draw
        let mut kinds: Vec<(u64, &str, &str, &str)> = s.gdraws.iter().map(|d| (d.mesh.id, d.key.as_str(), d.uniforms.as_str(), d.texture.as_str())).collect();
        kinds.sort();
        kinds.dedup();
        println!("{}: median {:.2} ms, mean {:.2} ms; tris {} corners, hooked {} corners, gpu objects {} in {} instanced draws",
            if gpu { "GPU" } else { "CPU" }, times[times.len() / 2], times.iter().sum::<f64>() / times.len() as f64,
            s.tris.len() / 6, s.mtris.len() / 27, s.gdraws.len(), kinds.len());
    }
}

fn walk(d: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = vec![];
    for e in std::fs::read_dir(d).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() { out.extend(walk(&p)); } else { out.push(p); }
    }
    out
}
