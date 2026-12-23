// Replay viewer: trial tabs, a 3D view of the data-collection arm (and the mapped UR7e), synced camera videos and a
// playback bar. Adapted from the ur7e-replay-test3 page (app.js) so that several viewers can share one page.
// Usage: mountReplay(sectionElement, config) — see the PARTS table at the end of this file.
(function () {
  "use strict";
  const viewers = [];
  let active = null;
  const fmt = (v, n = 1) => (v == null || !isFinite(v) ? "–" : v.toFixed(n));
  const clockOf = (short) => `${short.slice(9, 11)}:${short.slice(11, 13)}:${short.slice(13, 15)}`;
  let threeP = null;
  const loadThree = () => (threeP ||= (async () => {
    const THREE = await import("three");
    const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
    return { THREE, OrbitControls };
  })());

  function tauAt(tr, t) {                    // replay (clip) time -> demonstration time tau and sample index
    const w = tr.wall, n = w.length;
    if (t <= w[0]) return { tau: 0, i: 0, f: 0 };
    if (t >= w[n - 1]) return { tau: (n - 1) / tr.fs, i: n - 2, f: 1 };
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (w[m] <= t) lo = m; else hi = m; }
    const f = (t - w[lo]) / Math.max(1e-9, w[hi] - w[lo]);
    return { tau: (lo + f) / tr.fs, i: lo, f };
  }
  const lerpRow = (arr, dim, i, f) => { const a = i * dim, b = (i + 1) * dim, o = new Array(dim); for (let j = 0; j < dim; j++) { const x = arr[a + j], y = arr[b + j]; o[j] = x == null ? y : y == null ? x : x + (y - x) * f; } return o; };
  const lerp1 = (arr, i, f) => { const x = arr[i], y = arr[i + 1]; return x == null ? y : y == null ? x : x + (y - x) * f; };

  function mountReplay(host, cfg) {
    const P = cfg.id, TR = cfg.trials, SC = cfg.scene;
    const id = (s) => `${P}-${s}`;
    const camHTML = (c) => `<div class="panel"><header><b>${c.title}</b><span class="chip ${c.chipClass}" id="${id("chip_" + c.key)}">${c.chip}</span></header>
      <video id="${id("vid_" + c.key)}" class="${c.aspect}" muted playsinline preload="auto"></video></div>`;
    const cols = cfg.cams.reduce((m, c) => ((m[c.col] ||= []).push(c), m), {});
    host.classList.add("replay");
    host.innerHTML = `
      <nav class="tabs" id="${id("tabs")}" aria-label="Choose ${cfg.unit.toLowerCase()}"></nav>
      <div class="stage ${cfg.layout}">
        <div class="col sim"><div class="panel">
          <header><b>${cfg.simTitle}</b><span class="chip run1" id="${id("tauChip")}">Demo time 0.00 s</span></header>
          <div class="view3d" id="${id("view3d")}"></div>
          <div class="toggles">
            <label><input type="checkbox" id="${id("tgArm")}" checked> ${cfg.armLabel}</label>
            <label title="The UR7e is much larger than the data-collection arm and hides it when overlaid"><input type="checkbox" id="${id("tgUR")}"> Overlay UR7e (translucent)</label>
            <label><input type="checkbox" id="${id("tgPath")}" checked> ${cfg.pathLabel}</label>
            ${cfg.actPath ? `<label><input type="checkbox" id="${id("tgAct")}" checked> UR measured path</label>` : ""}
            <button class="mini" id="${id("resetView")}" type="button">Reset view</button>
          </div>
          <div class="legend">${cfg.legend.map(([c, l]) => `<span><i class="sw" style="background:${c}"></i>${l}</span>`).join("")}</div>
        </div></div>
        ${cols.cams ? `<div class="col cams">${cols.cams.map(camHTML).join("")}</div>` : ""}
        ${cols.phone ? `<div class="col phone">${cols.phone.map(camHTML).join("")}</div>` : ""}
      </div>
      <div class="transport">
        <button class="primary" id="${id("play")}" type="button">Play</button>
        <button id="${id("back")}" type="button" title="Back 5 s">−5 s</button>
        <input type="range" id="${id("scrub")}" min="0" max="1000" step="1" value="0" aria-label="Replay time">
        <span class="readout" id="${id("readout")}"></span>
        <label class="ratel">Speed <select id="${id("rate")}">${cfg.rates.map(([v, l]) => `<option value="${v}"${v === 1 ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>`;
    const $ = (s) => host.querySelector("#" + id(s));
    const S = { k: 0, t: 0, playing: false, rate: 1, t0perf: 0, tAt: 0, visible: true };
    const trial = () => TR[S.k];
    const tMin = () => cfg.tMin(trial()), tMax = () => cfg.tMax(trial());
    const vids = Object.fromEntries(cfg.cams.map((c) => [c.key, $("vid_" + c.key)]));
    const V = { cfg, S, play: (on) => play(on), host };
    viewers.push(V);
    if (!active) active = V;
    host.addEventListener("pointerdown", () => (active = V));
    host.addEventListener("focusin", () => (active = V));

    // ---------- tabs
    $("tabs").innerHTML = TR.map((t, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}">${cfg.unit} ${t.k}<small>${clockOf(t.short)}</small></button>`).join("");
    $("tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) selectTrial(+b.dataset.i); };

    // ---------- videos
    function loadVideos() {
      const tr = trial();
      for (const c of cfg.cams) {
        const clip = tr.clips.find((x) => x.cam === c.key), v = vids[c.key];
        v.dataset.pre = clip && clip.pre_s != null ? clip.pre_s : 0;
        v.src = clip ? cfg.base + clip.file : "";
        v.playbackRate = S.rate;
        if (c.chipFor) { const [txt, cls] = c.chipFor(clip); const ch = $("chip_" + c.key); ch.textContent = txt; ch.className = "chip " + cls; }
      }
    }
    function syncVideos(force) {
      for (const c of cfg.cams) {
        const v = vids[c.key]; if (!v.src || v.readyState < 1) continue;
        const end = (v.duration || 1e9) - 0.05;
        const want = Math.min(Math.max(+v.dataset.pre + S.t, 0), end);
        if (force || Math.abs(v.currentTime - want) > 0.2 * Math.max(1, S.rate)) v.currentTime = want;
        if (S.playing && v.paused && +v.dataset.pre + S.t < end) v.play().catch(() => {});
        if (!S.playing && !v.paused) v.pause();
      }
    }
    for (const c of cfg.cams) vids[c.key].addEventListener("loadedmetadata", () => { vids[c.key].playbackRate = S.rate; syncVideos(true); });

    // ---------- transport
    function setT(t, force) {
      S.t = Math.min(Math.max(t, tMin()), tMax());
      if (S.playing) { S.tAt = S.t; S.t0perf = performance.now(); }
      syncVideos(force); render();
    }
    function play(on) {
      S.playing = on; $("play").textContent = on ? "Pause" : "Play";
      if (on) {
        for (const o of viewers) if (o !== V && o.S.playing) o.play(false);
        active = V;
        if (S.t >= tMax() - 0.05) S.t = tMin();
        S.tAt = S.t; S.t0perf = performance.now();
      }
      syncVideos(true);
    }
    $("play").onclick = () => play(!S.playing);
    $("back").onclick = () => setT(S.t - 5, true);
    $("scrub").oninput = (e) => setT(tMin() + (tMax() - tMin()) * e.target.value / 1000, true);
    $("rate").onchange = (e) => { S.rate = +e.target.value; for (const c of cfg.cams) vids[c.key].playbackRate = S.rate; if (S.playing) { S.tAt = S.t; S.t0perf = performance.now(); } };

    function selectTrial(i) {
      S.k = i; play(false); S.t = tMin();
      host.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", +b.dataset.i === i));
      loadVideos(); setTrial3d(); render();
    }
    function render() {
      const tr = trial(), { tau, i, f } = tauAt(tr, S.t);
      $("scrub").value = Math.round(1000 * (S.t - tMin()) / (tMax() - tMin()));
      $("readout").textContent = cfg.readout(tr, S.t, tau, i, f);
      $("tauChip").textContent = `Demo time ${tau.toFixed(2)} s`;
      update3d(tr, i, f);
    }
    V.tick = () => {
      if (S.playing) {
        const t = S.tAt + (performance.now() - S.t0perf) / 1000 * S.rate;
        if (t >= tMax()) { S.t = tMax(); play(false); } else S.t = t;
        syncVideos(false); render();
      }
      if (R3 && S.visible) R3.renderer.render(R3.scene, R3.camera);
    };
    new IntersectionObserver((es) => { for (const e of es) S.visible = e.isIntersecting; }).observe(host);

    // ---------- 3D
    let R3 = null;
    async function init3d() {
      const box = $("view3d");
      let THREE, OrbitControls;
      try { ({ THREE, OrbitControls } = await loadThree()); }
      catch (e) { box.innerHTML = '<div class="err3d">The 3D view needs an internet connection to load three.js (cdn.jsdelivr.net). The videos still work.</div>'; return; }
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(window.devicePixelRatio || 1);
      box.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 1, 5, 20000); camera.up.set(0, 0, 1);
      const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = false;
      const home = () => { camera.position.set(...cfg.view.pos); controls.target.set(...cfg.view.target); controls.update(); };
      home(); $("resetView").onclick = home;
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
      const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(400, -600, 1200); scene.add(dl);
      const gv = cfg.view.grid;
      const grid = new THREE.GridHelper(gv.size, gv.divisions, 0x8a94a6, 0xc3cad6); grid.rotation.x = Math.PI / 2; grid.position.set(gv.center[0], gv.center[1], 0);
      grid.material.opacity = 0.45; grid.material.transparent = true; scene.add(grid);
      scene.add(new THREE.AxesHelper(120));

      const geoCache = {};
      const geom = (key) => {
        if (geoCache[key]) return geoCache[key];
        const m = SC.meshes[key], bin = atob(m.b64), u = new Uint16Array(m.n * 3);
        for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
        const p = new Float32Array(u.length);
        for (let i = 0; i < u.length; i++) p[i] = m.lo[i % 3] + u[i] / 65535 * m.size[i % 3];
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3)); g.computeVertexNormals();
        return (geoCache[key] = g);
      };
      const mat4 = (a) => new THREE.Matrix4().set(...a.flat());
      const originM = (xyz, rpy) => new THREE.Matrix4().compose(new THREE.Vector3(...xyz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rpy[0], rpy[1], rpy[2], "ZYX")), new THREE.Vector3(1, 1, 1));
      const material = (color, opacity = 1) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide });

      function makeRobot(R, color, opacity, extraMats) {
        const group = new THREE.Group(); scene.add(group);
        const byParent = {}; for (const j of R.tree.joints) (byParent[j.parent] ||= []).push(j);
        const order = []; const q = [R.root]; while (q.length) { const l = q.shift(); for (const j of byParent[l] || []) { order.push(j); q.push(j.child); } }
        const origins = Object.fromEntries(order.map((j) => [j.name, originM(j.xyz, j.rpy)]));
        const meshes = R.tree.links.map((l) => { const m = new THREE.Mesh(geom(l.mesh), material(color, opacity)); m.matrixAutoUpdate = false; group.add(m); return { ...l, obj: m, off: originM(l.xyz, l.rpy) }; });
        const att = R.attached.map((a) => {
          const m = a.box ? new THREE.Mesh(new THREE.BoxGeometry(...a.box), extraMats.block || material(0xdc2626, opacity))
                          : new THREE.Mesh(geom(a.mesh), extraMats[a.mesh] || material(color, opacity));
          m.matrixAutoUpdate = false; group.add(m); return { ...a, obj: m, off: mat4(a.T) };
        });
        const rootM = mat4(R.T_world_root);
        const jawAxis = new THREE.Vector3(...((SC.gripper && SC.gripper.axis) || [1, 0, 0])), slide = new THREE.Matrix4();
        const set = (vals, jaw = 0, held = false) => {
          const W = { [R.root]: rootM.clone() }, tmp = new THREE.Matrix4(), axis = new THREE.Vector3();
          for (const j of order) {
            if (!W[j.parent]) continue;
            const M = W[j.parent].clone().multiply(origins[j.name]);
            if (j.type !== "fixed") { const v = vals[j.name] ?? 0; axis.set(...j.axis).normalize(); M.multiply(tmp.makeRotationAxis(axis, v)); }
            W[j.child] = M;
          }
          for (const m of meshes) if (W[m.link]) m.obj.matrix.copy(W[m.link]).multiply(m.off);
          for (const a of att) {
            if (!W[a.link]) continue;
            if (a.held) a.obj.visible = held;
            a.obj.matrix.copy(W[a.link]).multiply(a.off);
            if (a.jaw) { const d = a.jaw * jaw; a.obj.matrix.multiply(slide.makeTranslation(jawAxis.x * d, jawAxis.y * d, jawAxis.z * d)); }
          }
        };
        return { group, set };
      }
      const mats = (spec) => Object.fromEntries(Object.entries(spec).map(([k, [c, o]]) => [k, material(c, o)]));
      const arm = makeRobot(SC[cfg.armKey], 0xf08c2e, 1, mats(cfg.armMats));
      const ur = makeRobot(SC.ur, 0xb8c0cc, 0.38, mats(cfg.urMats));
      if (SC.holder) { const h = new THREE.Mesh(geom(SC.holder.mesh), material(0x3b82f6, 0.55)); h.matrixAutoUpdate = false; h.matrix.copy(mat4(SC.holder.T)); scene.add(h); }
      const pathGroup = new THREE.Group(); scene.add(pathGroup);
      const actGroup = new THREE.Group(); scene.add(actGroup);
      const marker = new THREE.Mesh(new THREE.SphereGeometry(3.5, 16, 12), new THREE.MeshBasicMaterial({ color: 0x111827 })); scene.add(marker);
      R3 = { THREE, renderer, scene, camera, controls, arm, ur, pathGroup, actGroup, marker, box };
      V.r3 = R3;
      $("tgArm").onchange = (e) => (arm.group.visible = e.target.checked);
      $("tgUR").onchange = (e) => (ur.group.visible = e.target.checked); ur.group.visible = $("tgUR").checked;
      $("tgPath").onchange = (e) => (pathGroup.visible = e.target.checked);
      if (cfg.actPath) $("tgAct").onchange = (e) => (actGroup.visible = e.target.checked);
      resize3d(); setTrial3d(); render();
    }
    function resize3d() {
      if (!R3) return; const r = R3.box.getBoundingClientRect();
      if (!r.width || !r.height) return;
      R3.renderer.setSize(r.width, r.height, false); R3.camera.aspect = r.width / r.height; R3.camera.updateProjectionMatrix();
    }
    V.resize3d = resize3d;
    function setTrial3d() {
      if (!R3) return; const { THREE, pathGroup, actGroup } = R3, tr = trial(), P3 = tr[cfg.pathKey];
      pathGroup.clear(); actGroup.clear();
      const n = P3.length / 3, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos.set(P3.slice(3 * i, 3 * i + 3), 3 * i); col.set(cfg.pathColor(tr, i), 3 * i); }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      pathGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true })));
      if (cfg.actPath) {
        const ga = new THREE.BufferGeometry(); ga.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tr[cfg.actPath].map((v) => v ?? 0)), 3));
        actGroup.add(new THREE.Line(ga, new THREE.LineDashedMaterial({ color: 0x111827, dashSize: 3, gapSize: 3 })).computeLineDistances());
      }
    }
    function update3d(tr, i, f) {
      if (!R3) return;
      const aq = lerpRow(tr[cfg.armKey], 10, i, f), uq = lerpRow(tr.ur, 6, i, f), tip = lerpRow(tr[cfg.pathKey], 3, i, f);
      const jaw = cfg.jawShift ? cfg.jawShift(tr, i, f) : 0, held = cfg.heldAt ? cfg.heldAt(tr, i) : false;
      R3.arm.set(Object.fromEntries(SC[cfg.armKey].joint_names.map((n, j) => [n, aq[j]])), jaw, held);
      R3.ur.set(Object.fromEntries(SC.ur.joint_names.map((n, j) => [n, uq[j]])), jaw, held);
      R3.marker.position.set(...tip);
    }
    selectTrial(0); init3d();
    return V;
  }

  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => viewers.forEach((v) => v.resize3d && v.resize3d()), 120); });
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
    const v = active && active.S.visible ? active : viewers.find((x) => x.S.visible); if (!v) return;
    e.preventDefault(); v.play(!v.S.playing);
  });
  (function loop() { for (const v of viewers) v.tick && v.tick(); requestAnimationFrame(loop); })();

  // ---------- the two experiments
  const R = window.REPLAY || {};
  const PARTS = {
    test3: () => {
      const D = R.test3_trials, PRE = D.meta.pre_s, POST = 3.0;
      const C = { g: [0.09, 0.64, 0.29], y: [0.92, 0.7, 0.03], r: [0.86, 0.15, 0.15], n: [0.62, 0.64, 0.68] };
      return {
        trials: D.trials, scene: R.test3_scene, base: "test3/", unit: "Trial", layout: "three",
        simTitle: "3D simulation: V7 data-collection arm + mapped UR7e", armLabel: "V7 arm", pathLabel: "Spoon-tip path",
        armKey: "v7", armMats: { uree_spoon: [0xdc2626, 1] }, urMats: { uree_body: [0x3f4652, 0.38], uree_spoon: [0xdc2626, 0.38] },
        pathKey: "tip_cmd", actPath: "tip_act",
        pathColor: (tr, i) => { const c = tr.sim_c[i]; return c == null ? C.n : c < 0 ? C.r : c < 1 ? C.y : C.g; },
        legend: [["#16a34a", "≥ 1 mm from tube wall"], ["#eab308", "0–1 mm"], ["#dc2626", "past inner wall (simulation)"], ["#9ca3af", "not near the tube"], ["var(--line-act)", "UR measured path"]],
        view: { pos: [960, -690, 640], target: [330, 200, 130], grid: { size: 1600, divisions: 32, center: [300, 150] } },
        cams: [
          { key: "side", title: "Side view", chip: "Replay", chipClass: "run1", aspect: "v169", col: "cams" },
          { key: "wrist", title: "Wrist camera", chip: "Replay", chipClass: "run1", aspect: "v169", col: "cams" },
          { key: "phone", title: "Tube close-up", chip: "Replay", chipClass: "run1", aspect: "v916", col: "phone" },
        ],
        tMin: () => -PRE, tMax: (tr) => tr.wall_s + POST,
        rates: [[0.5, "0.5×"], [1, "1× (actual replay speed)"], [2, "2×"], [4, "4× (= demonstration speed)"]],
        readout: (tr, t, tau) => `Replay ${t.toFixed(1)} / ${tr.wall_s.toFixed(1)} s · demo time ${tau.toFixed(2)} / ${tr.rec_s.toFixed(2)} s`,
      };
    },
    redblock: () => {
      const D = R.redblock_trials, SC = R.redblock_scene;
      const HOLD = [0.86, 0.15, 0.15], FREE = [0.42, 0.5, 0.62];
      return {
        trials: D.trials, scene: SC, base: "redblock/", unit: "Episode", layout: "two",
        simTitle: "3D model: V7(1) data-collection arm + mapped UR7e", armLabel: "V7(1) arm + gripper", pathLabel: "Fingertip path",
        armKey: "arm", armMats: { gripper_body: [0x3f4652, 1], gripper_jawL: [0x2a303a, 1], gripper_jawR: [0x2a303a, 1], block: [0xdc2626, 1] },
        urMats: { gripper_body: [0x3f4652, 0.38], gripper_jawL: [0x2a303a, 0.38], gripper_jawR: [0x2a303a, 0.38], block: [0xdc2626, 0.38] },
        pathKey: "tip", actPath: null,
        heldAt: (tr, i) => !!tr.hold && i >= tr.hold[0] && i < tr.hold[1],   // grasp to release, from the gripper angle
        // jaws: rack-and-pinion parallel gripper, pad gap taken as linear in the servo angle (0 deg = pads touching)
        jawShift: (tr, i, f) => {
          const G = SC.gripper; if (!G) return 0;
          const gap = Math.min(Math.max(G.gap0_mm * lerp1(tr.grip, i, f) / G.open_deg, 0), G.gap0_mm * 1.05);
          return (G.gap0_mm - gap) / 2;
        },
        pathColor: (tr, i) => (tr.hold && i >= tr.hold[0] && i < tr.hold[1] ? HOLD : FREE),
        legend: [["#dc2626", "gripper holding the block"], ["#6b7f9e", "gripper open or empty"]],
        view: SC.view,
        cams: [
          { key: "ur", title: "UR7e replay", chip: "Replay", chipClass: "run1", aspect: "v169", col: "cams" },
          { key: "wrist", title: "Wrist camera (data collection)", chip: "Demonstration", chipClass: "run2", aspect: "v169", col: "cams" },
        ],
        tMin: () => 0, tMax: (tr) => tr.wall_s,
        rates: [[0.5, "0.5×"], [1, "1× (actual replay speed)"], [2, "2× (= demonstration speed)"], [4, "4×"]],
        readout: (tr, t, tau, i, f) => `Replay ${t.toFixed(1)} / ${tr.wall_s.toFixed(1)} s · demo time ${tau.toFixed(2)} / ${tr.rec_s.toFixed(2)} s · gripper ${fmt(lerp1(tr.grip, i, f), 0)}°`,
      };
    },
  };
  window.mountReplay = (host, part) => mountReplay(host, { id: part, ...PARTS[part]() });
  window.replayViewers = viewers;
  for (const el of document.querySelectorAll("[data-replay]")) window.mountReplay(el, el.dataset.replay);
})();
