import { buildLayout, recoverStripe, hex, rnd } from "./layouts.js";

const COLORS = { D: "var(--data)", P: "var(--parity)", Q: "var(--q)", M: "var(--mirror)" };

// --- 1. RAID 10 vs RAID 01 interactive failure comparison ---
function r10vs01View(el) {
  let n = 6;
  const failed = new Set();
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const reset = bar.append("button").text("Restore all disks").on("click", () => { failed.clear(); draw(); });
  bar.append("button").text("Try a killer pair").on("click", () => {
    const prev = failed.size === 2 ? [...failed].sort((x, y) => x - y).join(",") : "";
    let a, b;
    do {
      a = Math.floor(Math.random() * n);
      do { b = Math.floor(Math.random() * n); } while (b === a);
      if (a > b) [a, b] = [b, a];
    } while (`${a},${b}` === prev);
    failed.clear(); failed.add(a); failed.add(b); draw();
  });
  const nSel = bar.append("label").attr("class", "inline-ctl").text("Disks ")
    .append("select").on("change", function () { n = +this.value; failed.clear(); build(); });
  nSel.selectAll("option").data([4, 6, 8]).join("option").attr("value", d => d).property("selected", d => d === n).text(d => d);

  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "data block"], ["mirror", "mirror copy"], ["rec", "reconstructed"]]).join("span")
    .html(([k, l]) => `<i class="sw ${k}"></i>${l}`);

  const gridBox = root.append("div").attr("class", "dual-grid");
  const p10 = gridBox.append("div").attr("class", "subpanel svg-scroll");
  const p01 = gridBox.append("div").attr("class", "subpanel svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  let vals10, vals01;
  function build() {
    const half = n / 2;
    vals10 = Array.from({ length: 3 }, () => Array.from({ length: half }, () => rnd()));
    vals01 = vals10;
    draw();
  }

  function renderPanel(panel, mode) {
    panel.html("");
    const half = n / 2, stripes = 3;
    // Survival logic
    let alive = true, degraded = false;
    if (mode === "r10") {
      for (let g = 0; g < half; g++) {
        const f = (failed.has(2 * g) ? 1 : 0) + (failed.has(2 * g + 1) ? 1 : 0);
        if (f === 2) alive = false;
        if (f === 1) degraded = true;
      }
    } else {
      const fA = d3.range(0, half).some(d => failed.has(d));
      const fB = d3.range(half, n).some(d => failed.has(d));
      if (fA && fB) alive = false;
      else if (fA || fB) degraded = true;
    }

    const head = panel.append("div").attr("class", "subhead");
    head.append("strong").text(mode === "r10" ? "RAID 10 (1+0)" : "RAID 01 (0+1)");
    head.append("span").attr("class", "status " + (!alive ? "bad" : degraded ? "warn" : "ok"))
      .text(!alive ? "DATA LOST" : degraded ? "degraded, readable" : "optimal");

    const CW = 88, GAP = 12, G_GAP = 24, CH = 34, VGAP = 6, TOP = 54, LEFT = 10;
    const x = d => {
      const g = mode === "r10" ? Math.floor(d / 2) : (d < half ? 0 : 1);
      return LEFT + d * (CW + GAP) + g * (G_GAP - GAP);
    };
    const W = x(n - 1) + CW + 12, H = TOP + stripes * (CH + VGAP) + 14;
    const svg = panel.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Outer operator label
    svg.append("text").attr("class", "group-outer").attr("x", W / 2).attr("y", 13).attr("text-anchor", "middle")
      .text(mode === "r10" ? "outer: RAID 0 (stripe across mirrors)" : "outer: RAID 1 (mirror two stripes)");

    // Inner group brackets
    const groups = mode === "r10"
      ? d3.range(half).map(g => ({ label: `RAID 1 #${g}`, d0: 2 * g, d1: 2 * g + 1 }))
      : [{ label: "RAID 0 #0", d0: 0, d1: half - 1 }, { label: "RAID 0 #1", d0: half, d1: n - 1 }];
    groups.forEach(gr => {
      const gx0 = x(gr.d0) - 5, gx1 = x(gr.d1) + CW + 5;
      const gFailed = mode === "r10"
        ? (failed.has(gr.d0) && failed.has(gr.d1))
        : d3.range(gr.d0, gr.d1 + 1).some(d => failed.has(d));
      svg.append("rect").attr("class", "group-box" + (gFailed ? " bad" : ""))
        .attr("x", gx0).attr("y", 20).attr("width", gx1 - gx0).attr("height", H - 22).attr("rx", 6);
      svg.append("text").attr("class", "group-lbl").attr("x", (gx0 + gx1) / 2).attr("y", 33)
        .attr("text-anchor", "middle").text(gr.label);
    });

    // Disks
    const disks = svg.selectAll(".disk").data(d3.range(n)).join("g")
      .attr("class", d => "disk" + (failed.has(d) ? " failed" : ""))
      .attr("transform", d => `translate(${x(d)},39)`)
      .on("click", (_, d) => { failed.has(d) ? failed.delete(d) : failed.add(d); draw(); });
    disks.append("rect").attr("class", "disk-body").attr("x", -3).attr("y", 0)
      .attr("width", CW + 6).attr("height", H - 45).attr("rx", 5);
    disks.append("text").attr("class", "disk-label").attr("x", CW / 2).attr("y", 13)
      .attr("text-anchor", "middle").text(d => `disk ${d}`);

    // Cells
    for (let s = 0; s < stripes; s++) {
      for (let d = 0; d < n; d++) {
        const isMirror = mode === "r10" ? (d % 2 === 1) : (d >= half);
        const col = mode === "r10" ? Math.floor(d / 2) : (d % half);
        const idx = s * half + col, val = vals10[s][col];
        const onFailed = failed.has(d);
        const canRecover = alive;
        const g = svg.append("g").attr("class", "cell" + (onFailed && !canRecover ? " lost" : ""))
          .attr("transform", `translate(${x(d)},${TOP + s * (CH + VGAP)})`).style("pointer-events", "none");
        g.append("rect").attr("width", CW).attr("height", CH)
          .attr("fill", onFailed && canRecover ? "var(--rec)" : isMirror ? "var(--mirror)" : "var(--data)");
        g.append("text").attr("x", CW / 2).attr("y", 14).text(isMirror ? `D${idx}′` : `D${idx}`);
        g.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 27)
          .text(!canRecover && onFailed ? "lost" : (onFailed ? "⟲ " : "") + hex(val));
      }
    }

    // Failure crosses on top
    const crosses = svg.selectAll(".xm").data(d3.range(n).filter(d => failed.has(d))).join("g")
      .attr("class", "xm").attr("transform", d => `translate(${x(d)},39)`);
    crosses.selectAll("line").data([[2, CW - 2], [CW - 2, 2]]).join("line").attr("class", "xmark")
      .attr("x1", a => a[0]).attr("y1", 18).attr("x2", a => a[1]).attr("y2", H - 52);

    return alive;
  }

  function nextSurvival(mode) {
    const aliveDisks = d3.range(n).filter(d => !failed.has(d));
    if (!aliveDisks.length) return { ok: 0, total: 0 };
    const half = n / 2;
    let ok = 0;
    for (const cand of aliveDisks) {
      const f = new Set(failed); f.add(cand);
      if (mode === "r10") {
        if (d3.range(half).every(g => !(f.has(2 * g) && f.has(2 * g + 1)))) ok++;
      } else {
        const fA = d3.range(0, half).some(d => f.has(d));
        const fB = d3.range(half, n).some(d => f.has(d));
        if (!(fA && fB)) ok++;
      }
    }
    return { ok, total: aliveDisks.length };
  }

  function draw() {
    const a10 = renderPanel(p10, "r10");
    const a01 = renderPanel(p01, "r01");
    reset.attr("disabled", failed.size ? null : true);
    if (failed.size === 0) {
      explain.text(`Both arrays use ${n} disks (usable capacity: ${n / 2} disks). Click any disk to fail it in both layouts, or press "Try a killer pair".`);
    } else if (a10 && !a01) {
      explain.text(`Same ${failed.size} failed disks (${[...failed].sort((x, y) => x - y).map(d => "d" + d).join(", ")}): RAID 10 is still readable because every mirror pair has a survivor,\nwhile RAID 01 lost both stripes and failed.`);
    } else if (!a10 && a01) {
      explain.text(`Same ${failed.size} failed disks (${[...failed].sort((x, y) => x - y).map(d => "d" + d).join(", ")}): RAID 10 lost both disks of a mirror pair and failed,\nwhile RAID 01 survived because all failures landed in one half.`);
    } else if (!a10 && !a01) {
      explain.text(`Both arrays failed with disks ${[...failed].sort((x, y) => x - y).map(d => "d" + d).join(", ")} down.`);
    } else {
      const s10 = nextSurvival("r10"), s01 = nextSurvival("r01");
      const p10Pct = Math.round(100 * s10.ok / s10.total), p01Pct = Math.round(100 * s01.ok / s01.total);
      explain.text(`After ${failed.size} failure(s), probability of surviving one more random disk failure:\n` +
        `RAID 10: ${s10.ok}/${s10.total} (${p10Pct}%)   vs   RAID 01: ${s01.ok}/${s01.total} (${p01Pct}%).`);
    }
  }
  build();
}

// --- 2. RAID 50 / RAID 60 interactive diagram ---
function r5060View(el) {
  let mode = "raid50"; // 2 groups of 4 disks (8 total)
  const k = 4, gCount = 2, n = k * gCount;
  const failed = new Set();
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const b50 = bar.append("button").text("RAID 50 (2 × R5)").on("click", () => { mode = "raid50"; failed.clear(); init(); });
  const b60 = bar.append("button").text("RAID 60 (2 × R6)").on("click", () => { mode = "raid60"; failed.clear(); init(); });
  const reset = bar.append("button").text("Restore all disks").on("click", () => { failed.clear(); render(); });
  const status = bar.append("span").attr("class", "status");
  const legend = root.append("div").attr("class", "legend");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  let grids;
  function init() {
    const inner = mode === "raid50" ? "raid5" : "raid6";
    grids = d3.range(gCount).map(() => buildLayout(inner, k, 4));
    b50.classed("active", mode === "raid50");
    b60.classed("active", mode === "raid60");
    const items = mode === "raid50"
      ? [["data", "data block"], ["parity", "parity P"], ["rec", "reconstructed"]]
      : [["data", "data block"], ["parity", "parity P"], ["q", "syndrome Q"], ["rec", "reconstructed"]];
    legend.selectAll("span").data(items).join("span").html(([c, l]) => `<i class="sw ${c}"></i>${l}`);
    render();
  }

  function render() {
    svgWrap.html("");
    const inner = mode === "raid50" ? "raid5" : "raid6";
    const tol = mode === "raid50" ? 1 : 2;
    const CW = 66, GAP = 8, G_GAP = 22, CH = 30, VGAP = 5, TOP = 54, LEFT = 10, stripes = 4;
    const x = d => LEFT + d * (CW + GAP) + (d >= k ? G_GAP - GAP : 0);
    const W = x(n - 1) + CW + 12, H = TOP + stripes * (CH + VGAP) + 14;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    svg.append("text").attr("class", "group-outer").attr("x", W / 2).attr("y", 12).attr("text-anchor", "middle")
      .text(`outer: RAID 0 (stripe across 2 ${inner.toUpperCase()} groups)`);

    let anyLost = false, anyDeg = false;
    const groupStates = [];
    for (let g = 0; g < gCount; g++) {
      const gFailed = new Set();
      for (let ld = 0; ld < k; ld++) if (failed.has(g * k + ld)) gFailed.add(ld);
      const lost = gFailed.size > tol, deg = gFailed.size > 0 && !lost;
      if (lost) anyLost = true;
      if (deg) anyDeg = true;
      groupStates.push(lost ? "FAILED" : deg ? `degraded (${gFailed.size}/${tol})` : "optimal");

      const gx0 = x(g * k) - 5, gx1 = x(g * k + k - 1) + CW + 5;
      svg.append("rect").attr("class", "group-box" + (lost ? " bad" : deg ? " warn" : ""))
        .attr("x", gx0).attr("y", 19).attr("width", gx1 - gx0).attr("height", H - 22).attr("rx", 6);
      svg.append("text").attr("class", "group-lbl").attr("x", (gx0 + gx1) / 2).attr("y", 32)
        .attr("text-anchor", "middle").text(`${inner.toUpperCase()} group ${g} · ${groupStates[g]}`);

      const rec = grids[g].map(row => recoverStripe(inner, row, gFailed));
      for (let ld = 0; ld < k; ld++) {
        const d = g * k + ld, isF = failed.has(d);
        const dg = svg.append("g").attr("class", "disk" + (isF ? " failed" : ""))
          .attr("transform", `translate(${x(d)},38)`)
          .on("click", () => { failed.has(d) ? failed.delete(d) : failed.add(d); render(); });
        dg.append("rect").attr("class", "disk-body").attr("x", -2).attr("y", 0)
          .attr("width", CW + 4).attr("height", H - 46).attr("rx", 4);
        dg.append("text").attr("class", "disk-label").attr("x", CW / 2).attr("y", 12)
          .attr("text-anchor", "middle").style("font-size", "10.5px").text(`disk ${d}`);

        for (let s = 0; s < stripes; s++) {
          const c = grids[g][s][ld], v = rec[s][ld];
          const cg = svg.append("g").attr("class", "cell" + (isF && v === null ? " lost" : ""))
            .attr("transform", `translate(${x(d)},${TOP + s * (CH + VGAP)})`).style("pointer-events", "none");
          cg.append("rect").attr("width", CW).attr("height", CH)
            .attr("fill", isF && v !== null ? "var(--rec)" : COLORS[c.type]);
          const lbl = c.type === "D" ? `g${g}·D${c.idx}` : `${c.type}${c.idx}`;
          cg.append("text").attr("x", CW / 2).attr("y", 13).style("font-size", "10.5px").text(lbl);
          cg.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 25).style("font-size", "8.5px")
            .text(v === null ? "lost" : (isF ? "⟲ " : "") + hex(v));
        }

        if (isF) {
          const xm = svg.append("g").attr("class", "xm").attr("transform", `translate(${x(d)},38)`);
          xm.selectAll("line").data([[2, CW - 2], [CW - 2, 2]]).join("line").attr("class", "xmark")
            .attr("x1", a => a[0]).attr("y1", 16).attr("x2", a => a[1]).attr("y2", H - 52);
        }
      }
    }

    reset.attr("disabled", failed.size ? null : true);
    if (anyLost) status.attr("class", "status bad").text(`${failed.size} failed · DATA LOST`);
    else if (anyDeg) status.attr("class", "status warn").text(`${failed.size} failed · degraded, readable`);
    else status.attr("class", "status ok").text("optimal");

    const cap = mode === "raid50" ? 6 : 4;
    if (failed.size === 0) {
      explain.text(`${mode.toUpperCase()} on 8 disks: usable capacity ${cap} disks, tolerates up to ${tol} failure(s) per group (${tol * gCount} max if spread across groups).`);
    } else if (anyLost) {
      explain.text(`At least one ${inner.toUpperCase()} group lost more than ${tol} disk(s). Because the outer layer is RAID 0, losing one group loses the whole array.`);
    } else {
      explain.text(`Group 0: ${groupStates[0]}  |  Group 1: ${groupStates[1]}.\nEach degraded group rebuilds using only its own ${k} disks, leaving the other group untouched.`);
    }
  }
  init();
}

// --- 3. Operator Tree explorer ---
const MIN_K = { R0: 2, R1: 2, R5: 3, R6: 4 };
const MAX_DISKS = 16;
const TREE_PRESETS = {
  "RAID 10": [{ op: "R0", k: 3 }, { op: "R1", k: 2 }],
  "RAID 01": [{ op: "R1", k: 2 }, { op: "R0", k: 3 }],
  "RAID 50": [{ op: "R0", k: 2 }, { op: "R5", k: 4 }],
  "RAID 60": [{ op: "R0", k: 2 }, { op: "R6", k: 4 }],
  "RAID 100": [{ op: "R0", k: 2 }, { op: "R0", k: 2 }, { op: "R1", k: 2 }],
};

function buildTree(levels) {
  let nextDisk = 0;
  function make(depth) {
    if (depth === levels.length) return nextDisk++;
    const { op, k } = levels[depth];
    return { op, ch: d3.range(k).map(() => make(depth + 1)) };
  }
  return { tree: make(0), n: nextDisk };
}

function evalNode(node, failed) {
  if (typeof node === "number") {
    const down = failed.has(node);
    return { label: `disk ${node}`, leaf: node, state: down ? "bad" : "ok", cap: 1, pen: 1, children: [] };
  }
  const kids = node.ch.map(c => evalNode(c, failed));
  const fCount = kids.filter(k => k.state === "bad").length;
  const anyDeg = kids.some(k => k.state === "warn");
  const k = kids.length;
  let state = "ok", cap = 0, pen = 1;
  if (node.op === "R0") {
    state = fCount > 0 ? "bad" : anyDeg ? "warn" : "ok";
    cap = kids.reduce((a, c) => a + c.cap, 0);
    pen = 1 * kids[0].pen;
  } else if (node.op === "R1") {
    state = fCount === k ? "bad" : (fCount > 0 || anyDeg) ? "warn" : "ok";
    cap = Math.min(...kids.map(c => c.cap));
    pen = k * kids[0].pen;
  } else if (node.op === "R5") {
    state = fCount > 1 ? "bad" : (fCount === 1 || anyDeg) ? "warn" : "ok";
    cap = (k - 1) * Math.min(...kids.map(c => c.cap));
    pen = 4 * kids[0].pen;
  } else if (node.op === "R6") {
    state = fCount > 2 ? "bad" : (fCount > 0 || anyDeg) ? "warn" : "ok";
    cap = (k - 2) * Math.min(...kids.map(c => c.cap));
    pen = 6 * kids[0].pen;
  }
  return { label: node.op.replace("R", "RAID "), op: node.op, state, cap, pen, children: kids };
}

function pairSurvival(tree, n) {
  let ok1 = 0, ok2 = 0, pairs = 0;
  for (let a = 0; a < n; a++) {
    if (evalNode(tree, new Set([a])).state !== "bad") ok1++;
    for (let b = a + 1; b < n; b++) {
      pairs++;
      if (evalNode(tree, new Set([a, b])).state !== "bad") ok2++;
    }
  }
  return { p1: Math.round(100 * ok1 / n), p2: Math.round(100 * ok2 / pairs) };
}

function treeView(el) {
  let levels = TREE_PRESETS["RAID 10"].map(l => ({ ...l }));
  const failed = new Set();
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const presetBtns = Object.keys(TREE_PRESETS).map(name =>
    bar.append("button").text(name).on("click", () => {
      levels = TREE_PRESETS[name].map(l => ({ ...l }));
      failed.clear(); render();
    })
  );
  const reset = bar.append("button").text("Restore").on("click", () => { failed.clear(); render(); });
  const status = bar.append("span").attr("class", "status");
  const ctlBar = root.append("div").attr("class", "tree-controls");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const STATE_FILL = { ok: "var(--rec)", warn: "var(--parity)", bad: "var(--fail)" };
  const totalDisks = lvls => lvls.reduce((a, l) => a * l.k, 1);
  const treeName = lvls => "RAID " + lvls.slice().reverse().map(l => l.op.slice(1)).join("");

  function clampLevels(changedIdx) {
    levels.forEach(l => { l.k = Math.max(l.k, MIN_K[l.op]); });
    // Trim other levels first if total disks exceeds MAX_DISKS
    while (totalDisks(levels) > MAX_DISKS) {
      let trimmed = false;
      for (let i = levels.length - 1; i >= 0; i--) {
        if (i !== changedIdx && levels[i].k > MIN_K[levels[i].op]) {
          levels[i].k--; trimmed = true; break;
        }
      }
      if (!trimmed && levels[changedIdx].k > MIN_K[levels[changedIdx].op]) {
        levels[changedIdx].k--; trimmed = true;
      }
      if (!trimmed) break;
    }
  }

  function matchPreset() {
    for (const [name, p] of Object.entries(TREE_PRESETS)) {
      if (p.length === levels.length && p.every((l, i) => l.op === levels[i].op && l.k === levels[i].k)) return name;
    }
    return null;
  }

  function renderControls() {
    ctlBar.html("");
    const prod = totalDisks(levels);
    levels.forEach((lv, i) => {
      if (i > 0) ctlBar.append("span").attr("class", "tree-arrow").text("→");
      const grp = ctlBar.append("span").attr("class", "tree-lvl");
      const role = i === 0 ? "outer" : i === levels.length - 1 ? "inner" : "mid";
      grp.append("span").attr("class", "lvl-tag").text(`L${i + 1} ${role}`);

      const otherProd = prod / lv.k;
      const opSel = grp.append("select").on("change", function () {
        lv.op = this.value;
        lv.k = Math.max(lv.k, MIN_K[lv.op]);
        clampLevels(i);
        failed.clear(); render();
      });
      ["R0", "R1", "R5", "R6"].forEach(op => {
        const minTotal = levels.reduce((a, l, idx) => a * (idx === i ? MIN_K[op] : MIN_K[l.op]), 1);
        opSel.append("option").attr("value", op)
          .property("selected", lv.op === op)
          .attr("disabled", minTotal > MAX_DISKS ? true : null)
          .text(op.replace("R", "RAID "));
      });

      grp.append("span").text("×");
      const maxK = Math.max(MIN_K[lv.op], Math.min(6, Math.floor(MAX_DISKS / otherProd)));
      const kSel = grp.append("select").on("change", function () {
        lv.k = +this.value;
        failed.clear(); render();
      });
      for (let k = MIN_K[lv.op]; k <= maxK; k++) {
        kSel.append("option").attr("value", k).property("selected", lv.k === k).text(k);
      }
    });

    if (levels.length < 3 && prod * 2 <= MAX_DISKS) {
      ctlBar.append("button").attr("class", "mini-btn").text("+ Level").on("click", () => {
        levels.push({ op: "R1", k: 2 });
        failed.clear(); render();
      });
    }
    if (levels.length > 2) {
      ctlBar.append("button").attr("class", "mini-btn").text("− Level").on("click", () => {
        levels.pop();
        failed.clear(); render();
      });
    }
    const badge = ctlBar.append("span").attr("class", "lvl-count");
    badge.append("span").attr("class", "tree-badge").text(treeName(levels));
    badge.append("span").text(` · ${prod} disks`);
  }

  function render() {
    const active = matchPreset();
    presetBtns.forEach(b => b.classed("active", b.text() === active));
    renderControls();

    const { tree, n } = buildTree(levels);
    const ev = evalNode(tree, failed);
    const hier = d3.hierarchy(ev);
    const compact = n > 10;
    const W = Math.max(680, n * (compact ? 48 : 66)), H = hier.height * 86 + 70;
    d3.tree().size([W - 64, H - 70])(hier);

    svgWrap.html("");
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", Math.min(W * 1.15, 860) + "px");
    const g = svg.append("g").attr("transform", "translate(32,34)");

    g.selectAll("path.link").data(hier.links()).join("path").attr("class", "tree-link")
      .attr("d", d3.linkVertical().x(d => d.x).y(d => d.y))
      .attr("stroke", d => d.target.data.state === "bad" ? "var(--fail)" : "var(--line)");

    const nodes = g.selectAll("g.node").data(hier.descendants()).join("g")
      .attr("class", d => "tree-node" + (d.data.leaf !== undefined ? " leaf" : ""))
      .attr("transform", d => `translate(${d.x},${d.y})`)
      .on("click", (_, d) => {
        if (d.data.leaf === undefined) return;
        failed.has(d.data.leaf) ? failed.delete(d.data.leaf) : failed.add(d.data.leaf);
        render();
      });

    const boxW = d => (d.data.leaf !== undefined && compact ? 38 : 66);
    nodes.append("rect")
      .attr("x", d => -boxW(d) / 2).attr("y", -16).attr("width", boxW).attr("height", 32).attr("rx", 5)
      .attr("fill", d => d.data.leaf !== undefined
        ? (d.data.state === "bad" ? "#fbecec" : "var(--surface)")
        : STATE_FILL[d.data.state])
      .attr("stroke", d => d.data.leaf !== undefined
        ? (d.data.state === "bad" ? "var(--fail)" : "var(--ink)")
        : "none")
      .attr("stroke-dasharray", d => d.data.leaf !== undefined && d.data.state === "bad" ? "4 2" : null);

    nodes.append("text").attr("y", 4).attr("text-anchor", "middle")
      .attr("fill", d => d.data.leaf !== undefined ? (d.data.state === "bad" ? "var(--fail)" : "var(--ink)") : "#fff")
      .text(d => (d.data.leaf !== undefined && compact ? `d${d.data.leaf}` : d.data.label));

    reset.attr("disabled", failed.size ? null : true);
    status.attr("class", "status " + ev.state)
      .text(ev.state === "ok" ? "optimal" : ev.state === "warn" ? "degraded" : "DATA LOST");

    const { p1, p2 } = pairSurvival(tree, n);
    const eff = Math.round(100 * ev.cap / n);
    const name = treeName(levels);
    const spec = levels.map(l => `${l.op.replace("R", "RAID ")}(×${l.k})`).join(" → ");
    explain.text(`${name} · ${spec}\n` +
      `Usable: ${ev.cap}/${n} disks (${eff}%) · Write penalty: ${ev.pen}× · 1-fail survival: ${p1}% · 2-fail survival: ${p2}%.\n` +
      (failed.size === 0 ? "Click any physical disk at the bottom to watch its failure propagate up the tree."
        : `Failed: ${[...failed].sort((a, b) => a - b).map(d => "disk " + d).join(", ")} → root is ${ev.state === "ok" ? "optimal" : ev.state === "warn" ? "degraded (readable)" : "FAILED"}.`));
  }
  render();
}

// --- 4. Nested comparison table ---
function compareNested() {
  const nIn = d3.select("#cmp3N"), sIn = d3.select("#cmp3S");
  const ROWS = [
    {
      name: "RAID 10 (1+0)", min: 4, check: n => n % 2 === 0,
      cap: n => n / 2, base: () => 1, baseLbl: "R1",
      tol: n => `1–${n / 2}`, surv2: n => (n - 2) / (n - 1), pen: 2,
    },
    {
      name: "RAID 01 (0+1)", min: 4, check: n => n % 2 === 0,
      cap: n => n / 2, base: () => 1, baseLbl: "R1",
      tol: n => `1–${n / 2}`, surv2: n => (n / 2 - 1) / (n - 1), pen: 2,
    },
    {
      name: "RAID 50 (2 × R5)", min: 6, check: n => n >= 6 && n % 2 === 0,
      cap: n => n - 2, base: n => n - 1, baseLbl: "R5",
      tol: () => "1–2", surv2: n => (n / 2) / (n - 1), pen: 4,
    },
    {
      name: "RAID 60 (2 × R6)", min: 8, check: n => n >= 8 && n % 2 === 0,
      cap: n => n - 4, base: n => n - 2, baseLbl: "R6",
      tol: () => "2–4", surv2: () => 1, pen: 6,
    },
  ];
  const fmtSigned = v => (v >= 0 ? `+${v}` : `−${Math.abs(v)}`);
  const render = () => {
    const n = +nIn.property("value"), size = +sIn.property("value");
    const t = d3.select("#cmp3Table").html("").append("table");
    t.append("tr").selectAll("th")
      .data(["Level", "Usable", "Efficiency", "Up to", "2nd-fail survival", "Write penalty", "Read IOPS", "Write IOPS"])
      .join("th").text(d => d);
    ROWS.forEach(r => {
      const tr = t.append("tr");
      tr.append("td").text(r.name);
      if (!r.check(n)) {
        tr.append("td").attr("colspan", 7).attr("class", "na").text(`needs ≥ ${r.min} even disks`);
        return;
      }
      const cap = r.cap(n), baseCap = r.base(n);
      const dTB = (cap - baseCap) * size;
      const eff = Math.round(100 * cap / n), dEff = eff - Math.round(100 * baseCap / n);
      const w = n / r.pen, s2 = Math.round(100 * r.surv2(n));
      tr.append("td").html(`${cap * size} TB <span style="color:var(--muted);font-size:11.5px">(${fmtSigned(dTB)} vs ${r.baseLbl})</span>`);
      tr.append("td").html(`${eff}% <span style="color:var(--muted);font-size:11.5px">(${fmtSigned(dEff)}%)</span><span class="bar" style="width:${(40 * cap) / n}px"></span>`);
      tr.append("td").text(r.tol(n));
      tr.append("td").text(`${s2}%`);
      tr.append("td").text(`${r.pen}×`);
      tr.append("td").text(`${n}·R`);
      tr.append("td").html(`${+w.toFixed(2)}·R<span class="bar" style="width:${(40 * w) / n}px;background:var(--parity)"></span>`);
    });
  };
  nIn.on("change", render); sIn.on("change", render);
  render();
}

r10vs01View(document.getElementById("r10-vs-r01"));
r5060View(document.getElementById("r50-60-viz"));
treeView(document.getElementById("tree-viz"));
compareNested();
