// SPDX-License-Identifier: AGPL-3.0-or-later
//! The game script: a CErXes engine that has run the runtime (js/runtime.js),
//! the game's modules and its entry file.

use cerxes::builtins::{JsonTokens, JT_ARR, JT_END, JT_FALSE, JT_KEY, JT_NUM, JT_OBJ, JT_STR, JT_TRUE};
use cerxes::value::Val;
use rg_core::json::{Json, JsonMember};

pub const RUNTIME: &str = include_str!("js/runtime.js");
/// three.js's names for the 3D world (`THREE`, `<scene3d>`), run after the runtime
pub const THREE: &str = include_str!("js/three.js");
/// animations on the engine's clock (rg.animate, rg.sequence, rg.clock, rg.spring), run after three.js
pub const ANIM: &str = include_str!("js/anim.js");
/// the CLI's fixed world (seeded Math.random, Date on the game clock), only with Engine::fixed_world
pub const FIXED: &str = include_str!("js/fixed.js");
/// the element tree into RangerDOM's document (only with Engine::dom)
pub const DOM: &str = include_str!("js/dom.js");

pub struct Script {
    pub vm: cerxes::Engine,
    /// call_json's tokens, kept between calls
    toks: cerxes::builtins::JsonTokens,
    /// the member names by atom, made once each
    keys: Vec<Option<String>>,
}

impl Script {
    pub fn new() -> Script {
        let mut vm = cerxes::Engine::new();
        // the register machine, as the CErXes playground runs games
        vm.vm.regs = true;
        Script { vm, toks: cerxes::builtins::JsonTokens::new(), keys: Vec::new() }
    }

    /// Runs a script; Err with the error text when it does not parse or throws.
    pub fn eval(&mut self, src: &str, path: &str) -> Result<String, String> {
        self.vm.set_syntax_for_path(path);
        let r = self.vm.eval(src);
        self.vm.set_syntax(true, true);
        if !self.vm.error.is_empty() {
            let e = self.vm.error.clone();
            self.vm.error = String::new();
            return Err(format!("{}: {}", path, e));
        }
        Ok(r)
    }

    /// Runs a script compiled ahead (`unit`: cerxes::unit::encode of `src`)
    /// as `eval` runs `src`; a unit this engine cannot read (another unit
    /// format) compiles `src` instead.
    pub fn run_unit(&mut self, unit: &str, src: &str, path: &str) -> Result<String, String> {
        let u = cerxes::unit::decode(unit, src);
        if u.entry < 0 {
            return self.eval(src, path);
        }
        let r = self.vm.run(u);
        if !self.vm.error.is_empty() {
            let e = self.vm.error.clone();
            self.vm.error = String::new();
            return Err(format!("{}: {}", path, e));
        }
        Ok(r)
    }

    /// Calls the global function `name` with one string argument and answers
    /// what it returns as a string; a call compiles nothing.
    pub fn call(&mut self, name: &str, arg: String) -> Result<String, String> {
        let engine = &mut self.vm;
        engine.error = String::new();
        let a = engine.vm.intern(name);
        let g = engine.vm.global;
        let f = engine.vm.get_obj(g, a, &Val::Obj(g));
        if !engine.vm.is_callable(&f) {
            return Err(format!("{} is not a function", name));
        }
        let av = engine.vm.string_val(arg);
        let r = engine.vm.call_top(f, Val::Undef(), vec![av]);
        if engine.vm.throwing {
            let exc = engine.vm.exc.clone();
            engine.vm.throwing = false;
            engine.vm.exc = Val::Undef();
            engine.vm.stack.clear();
            engine.vm.frames.clear();
            engine.vm.handlers.clear();
            engine.vm.native_depth = 0;
            let s = engine.vm.display(&exc);
            return Err(format!("Uncaught {}", s));
        }
        engine.vm.temp_roots.push(r.clone());
        engine.vm.run_jobs();
        engine.vm.temp_roots.pop();
        Ok(match r.as_str() {
            Some(s) => engine.vm.sref(s).to_string(),
            None => engine.vm.display(&r),
        })
    }

    /// Calls the global function `name` with one string argument and answers
    /// what it returns as JSON (what JSON.stringify would write, read back),
    /// made from the value itself (Vm::json_tokens): no text in between.
    pub fn call_json(&mut self, name: &str, arg: String) -> Result<Json, String> {
        let engine = &mut self.vm;
        engine.error = String::new();
        let a = engine.vm.intern(name);
        let g = engine.vm.global;
        let f = engine.vm.get_obj(g, a, &Val::Obj(g));
        if !engine.vm.is_callable(&f) {
            return Err(format!("{} is not a function", name));
        }
        let av = engine.vm.string_val(arg);
        let r = engine.vm.call_top(f, Val::Undef(), vec![av]);
        if !engine.vm.throwing {
            engine.vm.temp_roots.push(r.clone());
            engine.vm.run_jobs();
            self.toks.clear();
            let ok = engine.vm.json_tokens(r, &mut self.toks);
            engine.vm.temp_roots.pop();
            if ok && !engine.vm.throwing {
                let mut i = 0;
                let j = build_json(&self.toks, &mut i, &engine.vm.atom_names, &mut self.keys);
                return Ok(j);
            }
            if !engine.vm.throwing {
                return Ok(Json::Null);
            }
        }
        let exc = engine.vm.exc.clone();
        engine.vm.throwing = false;
        engine.vm.exc = Val::Undef();
        engine.vm.stack.clear();
        engine.vm.frames.clear();
        engine.vm.handlers.clear();
        engine.vm.native_depth = 0;
        let s = engine.vm.display(&exc);
        Err(format!("Uncaught {}", s))
    }

    /// What console.log printed since the last call, one entry a line.
    pub fn take_output(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        let n = self.vm.output_count();
        for i in 0..n {
            out.push(self.vm.output_at(i));
        }
        self.vm.clear_output();
        out
    }
}

/// The value at toks[*i] (and what it holds) as Json; *i moves past it.
fn build_json(t: &JsonTokens, i: &mut usize, atoms: &[String], keys: &mut Vec<Option<String>>) -> Json {
    let k = t.kind[*i];
    let at = *i;
    *i += 1;
    match k {
        JT_NUM => Json::Num(t.num[at]),
        JT_STR => Json::Str(t.text[t.arg[at] as usize].clone()),
        JT_TRUE => Json::Bool(true),
        JT_FALSE => Json::Bool(false),
        JT_ARR => {
            let mut items = Vec::new();
            while t.kind[*i] != JT_END {
                items.push(build_json(t, i, atoms, keys));
            }
            *i += 1;
            Json::Arr(items)
        }
        JT_OBJ => {
            let mut members = Vec::new();
            while t.kind[*i] == JT_KEY {
                let a = t.arg[*i];
                let key = if a >= 0 {
                    let a = a as usize;
                    if keys.len() <= a {
                        keys.resize(a + 1, None);
                    }
                    keys[a].get_or_insert_with(|| atoms[a].clone()).clone()
                } else {
                    t.text[(-1 - a) as usize].clone()
                };
                *i += 1;
                let value = build_json(t, i, atoms, keys);
                members.push(JsonMember { key, value });
            }
            *i += 1;
            Json::Obj(members)
        }
        _ => Json::Null,
    }
}
