// The CLI's fixed world (js/fixed.js): with Engine::fixed_world on,
// Math.random is seeded and Date reads the game's clock, so two runs log the
// same; a time-budget loop ends.
use rg_engine::Engine;

const GAME: &str = r#"
let n = 0;
const t0 = Date.now(); let loops = 0; while (Date.now() - t0 < 20) loops++;
console.log("start " + Math.random() + " " + Date.now() + " " + new Date().getUTCDay() + " " + (new Date() instanceof Date) + " " + new Date(2020, 5, 1).getMonth() + " " + loops);
export function tick(dt) { n++; if (n == 30) console.log("f30 " + Date.now()); }
export function view() { return <div>x</div>; }
"#;

fn run(fixed: bool) -> Vec<String> {
    let mut e = Engine::new();
    e.vfs.add_text("/games/t/game.json", r#"{ "name": "T", "width": 200, "height": 100 }"#);
    e.vfs.add_text("/games/t/game.tsx", GAME);
    e.vfs.add_text("/games/t/style.css", "");
    e.resize(400.0, 400.0);
    e.fixed_world = fixed;
    e.start("t").unwrap();
    for _ in 0..40 {
        e.frame(1000.0 / 60.0).unwrap();
    }
    e.log.drain(..).filter(|l| l.contains("start") || l.contains("f30")).collect()
}

#[test]
fn fixed_world_repeats() {
    let a = run(true);
    assert_eq!(a, run(true));
    assert_eq!(a.len(), 2, "{:?}", a);
    // 2026-06-15 12:00 UTC is a Monday; the loop of 20 ms takes 20 rounds at most
    let s: Vec<&str> = a[0].split(' ').collect();
    assert!(s[2].starts_with("17815248000"), "{:?}", a);
    assert_eq!(&s[3..6], &["1", "true", "5"]);
    assert!(s[6].parse::<i32>().unwrap() <= 20, "{:?}", a);
    // frame 30 is 0.5 s of game time later
    assert!(a[1].contains("1781524800500"), "{:?}", a);
}

#[test]
fn real_world_differs() {
    assert_ne!(run(false), run(false));
}
