// --- 4.1 Queue Depth & Tail Latency timeline ---
function qdView(el) {
  let mode = "qd1"; // "qd1" | "qd4" | "pwrite"
  let seed = 19;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 16) / 32768; };
  // Realistic HDD-like random latencies in ms (mostly 5–9 ms with occasional 11–14 ms tail)
  const sampleLat = () => +(4.5 + rand() * 4.5 + (rand() > 0.78 ? rand() * 5.5 : 0)).toFixed(1);

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const modes = [
    ["qd1", "QD = 1 (independent ops)"],
    ["qd4", "QD = 4 (independent ops)"],
    ["pwrite", "Multi-disk write (mirror / stripe)"],
  ];
  const btns = modes.map(([k, lbl]) =>
    bar.append("button").text(lbl).on("click", () => { mode = k; render(true); })
  );
  bar.append("button").text("Re-sample latencies").on("click", () => { genBatch(); render(true); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const n = 4, numOps = 8;
  let ops = [];
  function genBatch() {
    ops = Array.from({ length: numOps }, (_, i) => ({
      id: i,
      disk: i % n,
      lat: sampleLat(),
      // For parallel write: 4 disk latencies per logical write (show 3 writes)
      lats: Array.from({ length: n }, () => sampleLat()),
    }));
  }

  function render(animate) {
    btns.forEach((b, i) => b.classed("active", modes[i][0] === mode));
    svgWrap.html("");

    // Schedule bars: { disk, start, dur, label, slow }
    const bars = [];
    let totalMs = 0, logicalDone = 0;

    if (mode === "qd1") {
      let t = 0;
      ops.forEach(op => {
        bars.push({ disk: op.disk, start: t, dur: op.lat, label: `op${op.id}`, slow: false });
        t += op.lat;
      });
      totalMs = t; logicalDone = numOps;
    } else if (mode === "qd4") {
      const diskEnd = new Array(n).fill(0);
      ops.forEach(op => {
        const s = diskEnd[op.disk];
        bars.push({ disk: op.disk, start: s, dur: op.lat, label: `op${op.id}`, slow: false });
        diskEnd[op.disk] = s + op.lat;
      });
      totalMs = Math.max(...diskEnd); logicalDone = numOps;
    } else {
      // 3 sequential parallel writes (e.g. 4-way mirror or full-stripe write)
      let t = 0;
      for (let w = 0; w < 3; w++) {
        const lats = ops[w].lats;
        const mx = Math.max(...lats);
        for (let d = 0; d < n; d++) {
          bars.push({ disk: d, start: t, dur: lats[d], label: `W${w} (${lats[d]}ms)`, slow: lats[d] === mx });
        }
        t += mx;
      }
      totalMs = t; logicalDone = 3;
    }

    const W = 680, H = 185, LEFT = 58, RIGHT = 22, TOP = 18, ROW = 34, BH = 24;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const xScale = d3.scaleLinear().domain([0, Math.max(totalMs * 1.05, 25)]).range([LEFT, W - RIGHT]);

    // Gridlines
    xScale.ticks(6).forEach(tk => {
      svg.append("line").attr("x1", xScale(tk)).attr("y1", TOP).attr("x2", xScale(tk)).attr("y2", TOP + n * ROW)
        .attr("stroke", "#ecebe5");
      svg.append("text").attr("class", "stripe-label").attr("x", xScale(tk)).attr("y", TOP + n * ROW + 16)
        .attr("text-anchor", "middle").text(`${tk} ms`);
    });

    for (let d = 0; d < n; d++) {
      const y = TOP + d * ROW;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 8).attr("y", y + BH / 2 + 4)
        .attr("text-anchor", "end").text(`disk ${d}`);
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", W - LEFT - RIGHT).attr("height", BH)
        .attr("fill", "#fafaf7").attr("stroke", "#e4e2da").attr("rx", 3);
    }

    // Shared real-time scale (135 ms animation per 1 ms simulated) so QD=4 visibly finishes ~3x faster than QD=1.
    const SCALE = 135;
    bars.forEach(b => {
      const y = TOP + b.disk * ROW;
      const fullW = Math.max(4, xScale(b.start + b.dur) - xScale(b.start) - 1);
      const g = svg.append("g");
      if (animate) {
        g.append("rect").attr("x", xScale(b.start)).attr("y", y + 1)
          .attr("width", fullW).attr("height", BH - 2).attr("rx", 3).attr("fill", "#e8e6de");
      }
      const rect = g.append("rect").attr("x", xScale(b.start)).attr("y", y + 1)
        .attr("width", animate ? 0 : fullW).attr("height", BH - 2).attr("rx", 3)
        .attr("fill", b.slow ? "var(--parity)" : "var(--data)");
      if (animate) {
        rect.transition().delay(b.start * SCALE).duration(b.dur * SCALE).ease(d3.easeLinear).attr("width", fullW);
      }
      if (fullW > 34) {
        const txt = g.append("text").attr("x", xScale(b.start) + fullW / 2).attr("y", y + BH / 2 + 4)
          .attr("text-anchor", "middle").attr("fill", "#fff").style("font", "10.5px var(--mono)")
          .attr("opacity", animate ? 0 : 1).text(b.label);
        if (animate) {
          txt.transition().delay(b.start * SCALE + b.dur * SCALE * 0.35).duration(120).attr("opacity", 1);
        }
      }
    });

    // Total elapsed line (and sweeping playhead during animation)
    svg.append("line").attr("x1", xScale(totalMs)).attr("y1", TOP - 4).attr("x2", xScale(totalMs)).attr("y2", TOP + n * ROW + 2)
      .attr("stroke", "var(--ink)").attr("stroke-width", 1.5).attr("stroke-dasharray", "3 2");
    if (animate) {
      svg.append("line").attr("x1", xScale(0)).attr("y1", TOP - 4).attr("x2", xScale(0)).attr("y2", TOP + n * ROW + 2)
        .attr("stroke", "var(--rec)").attr("stroke-width", 2)
        .transition().duration(totalMs * SCALE).ease(d3.easeLinear)
        .attr("x1", xScale(totalMs)).attr("x2", xScale(totalMs))
        .transition().duration(250).attr("opacity", 0).remove();
    }

    const effIops = Math.round((logicalDone / totalMs) * 1000);
    status.attr("class", "status " + (mode === "qd4" ? "ok" : "warn"))
      .text(`${totalMs.toFixed(1)} ms · ~${effIops} IOPS`);

    if (mode === "qd1") {
      explain.text(`8 random ops at QD = 1 finished in ${totalMs.toFixed(1)} ms (~${effIops} IOPS).\n` +
        `3 of the 4 disks sit idle at every instant: striping cannot speed up a single-threaded request loop.`);
    } else if (mode === "qd4") {
      const serialMs = ops.reduce((a, o) => a + o.lat, 0);
      explain.text(`Same 8 ops at QD = 4 finished in ${totalMs.toFixed(1)} ms (~${effIops} IOPS) — ${(serialMs / totalMs).toFixed(2)}× faster than QD = 1.\n` +
        `Concurrency keeps all 4 disks busy simultaneously.`);
    } else {
      const avgOne = ops.slice(0, 3).flatMap(o => o.lats).reduce((a, v) => a + v, 0) / (3 * n);
      const avgMax = totalMs / 3;
      explain.text(`3 multi-disk writes took ${totalMs.toFixed(1)} ms (avg ${avgMax.toFixed(1)} ms/write vs ${avgOne.toFixed(1)} ms single-disk mean).\n` +
        `Orange bars mark the slowest disk in each write: every write waits for max(t₀…t₃).`);
    }
  }
  genBatch();
  render();
}

// --- 4.2 Sequential throughput vs Random read IOPS (optimal vs 1 disk failed) ---
function readView(el) {
  let n = 6, degraded = false;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const bOpt = bar.append("button").text("Optimal").on("click", () => { degraded = false; render(); });
  const bDeg = bar.append("button").text("1 disk failed (degraded)").on("click", () => { degraded = true; render(); });
  const nWrap = bar.append("label").attr("class", "inline-ctl").text("Disks ");
  const nIn = nWrap.append("input").attr("type", "range").attr("min", 4).attr("max", 12).attr("step", 2).property("value", n)
    .on("input", function () { n = +this.value; render(); });
  const nOut = nWrap.append("output").style("margin-left", "6px").text(n);

  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "sequential read throughput (×T)"], ["rec", "random read IOPS (×R)"]]).join("span")
    .html(([c, l]) => `<i class="sw ${c}"></i>${l}`);

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    bOpt.classed("active", !degraded);
    bDeg.classed("active", degraded);
    nOut.text(n);
    svgWrap.html("");

    const rows = [
      {
        name: "RAID 0",
        seq: degraded ? 0 : n,
        rnd: degraded ? 0 : n,
        note: degraded ? "failed" : "",
      },
      {
        name: "RAID 1 (n-way)",
        seq: 1, // single stream from 1 copy (some drivers stripe reads, idealized single-stream = 1·T)
        rnd: degraded ? n - 1 : n,
      },
      {
        name: "RAID 10",
        seq: degraded ? (n / 2) : (n / 2), // n/2 data stripes; or up to n if striped across mirrors
        rnd: degraded ? n - 1 : n,
      },
      {
        name: "RAID 5",
        seq: n - 1, // surviving n-1 disks still stream (n-1) data blocks per stripe via XOR
        rnd: degraded ? n / 2 : n,
      },
      {
        name: "RAID 6",
        seq: n - 2,
        rnd: degraded ? (n * (n - 1)) / (2 * n - 3) : n,
      },
    ];

    const W = 680, LEFT = 118, RIGHT = 64, TOP = 10, ROW = 42, BH = 13;
    const H = TOP + rows.length * ROW + 12;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, n]).range([LEFT, W - RIGHT]);

    rows.forEach((r, i) => {
      const y = TOP + i * ROW;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y + 18)
        .attr("text-anchor", "end").text(r.name);
      if (r.note === "failed") {
        svg.append("text").attr("x", LEFT).attr("y", y + 18).attr("fill", "var(--fail)")
          .style("font", "600 12px var(--mono)").text("DATA LOST (no redundancy)");
        return;
      }
      // Seq bar
      svg.append("rect").attr("x", LEFT).attr("y", y + 2).attr("width", Math.max(2, x(r.seq) - LEFT))
        .attr("height", BH).attr("rx", 2).attr("fill", "var(--data)");
      svg.append("text").attr("x", x(r.seq) + 6).attr("y", y + 12).style("font", "11px var(--mono)").attr("fill", "var(--ink)")
        .text(`${+r.seq.toFixed(2)}·T`);
      // Random bar
      svg.append("rect").attr("x", LEFT).attr("y", y + 18).attr("width", Math.max(2, x(r.rnd) - LEFT))
        .attr("height", BH).attr("rx", 2).attr("fill", "var(--rec)");
      svg.append("text").attr("x", x(r.rnd) + 6).attr("y", y + 28).style("font", "11px var(--mono)").attr("fill", "var(--ink)")
        .text(`${+r.rnd.toFixed(2)}·R`);
    });

    if (!degraded) {
      explain.text(`Optimal (${n} disks): random read IOPS reaches ${n}·R on every level, while sequential throughput scales with data disks\n` +
        `— ${n - 1}·T on RAID 5 and ${n - 2}·T on RAID 6 because parity blocks carry no user data.`);
    } else {
      const r6Deg = +((n * (n - 1)) / (2 * n - 3)).toFixed(2);
      explain.text(`Degraded (1 of ${n} disks failed): RAID 10 loses only 1/${n} of random read IOPS (${n - 1}·R).\n` +
        `RAID 5 drops to exactly ${n / 2}·R (50% of optimal, for any n) because reads to the failed disk cost ${n - 1} I/Os; RAID 6 drops to ${r6Deg}·R.`);
    }
  }
  render();
}

// --- 4.3 Three write paths: RMW vs Reconstruct-Write vs Full-Stripe ---
function writePathsView(el) {
  const n = 5, nData = 4; // D0..D3 + P
  const dirty = new Set([1]); // start with 1 block modified (RMW)
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const presets = [
    ["1 block (RMW)", [1]],
    ["2 blocks (RCW)", [0, 1]],
    ["3 blocks (RCW)", [0, 1, 2]],
    ["4 blocks (Full stripe)", [0, 1, 2, 3]],
  ];
  const pBtns = presets.map(([lbl, arr]) =>
    bar.append("button").text(lbl).on("click", () => { dirty.clear(); arr.forEach(i => dirty.add(i)); render(); })
  );
  const status = bar.append("span").attr("class", "status");
  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([
    ["data", "data block"],
    ["parity", "parity P"],
    ["rec", "extra READ needed"],
  ]).join("span").html(([c, l]) => `<i class="sw ${c}"></i>${l}`);

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    const k = dirty.size;
    pBtns.forEach((b, i) => b.classed("active", presets[i][1].length === k && presets[i][1].every(d => dirty.has(d))));
    svgWrap.html("");

    // Compute best path
    const rmwIO = k === 0 ? 0 : 2 * k + 2;
    const rcwReads = nData - k;
    const rcwIO = k === 0 ? 0 : rcwReads + (k + 1); // always n
    const path = k === 0 ? "none" : k === nData ? "full" : rcwIO < rmwIO ? "rcw" : "rmw";

    const CW = 104, GAP = 14, CH = 40, W = n * CW + (n - 1) * GAP + 12, H = 106;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    for (let d = 0; d < n; d++) {
      const x = 6 + d * (CW + GAP);
      const isP = d === nData, isDirty = dirty.has(d);
      svg.append("text").attr("class", "disk-label").attr("x", x + CW / 2).attr("y", 14)
        .attr("text-anchor", "middle").text(`disk ${d}`);

      let opTag = "", stroke = "none", opacity = 1;
      if (path === "rmw") {
        if (isDirty || isP) { opTag = "READ + WRITE"; stroke = "var(--ink)"; }
        else { opTag = "untouched"; opacity = 0.35; }
      } else if (path === "rcw") {
        if (isDirty || isP) { opTag = "WRITE"; stroke = "var(--ink)"; }
        else { opTag = "READ"; stroke = "var(--rec)"; }
      } else if (path === "full") {
        opTag = "WRITE"; stroke = "var(--ink)";
      }

      const g = svg.append("g").attr("class", "cell").attr("transform", `translate(${x},22)`);
      g.append("rect").attr("width", CW).attr("height", CH)
        .attr("fill", isP ? "var(--parity)" : "var(--data)").attr("opacity", opacity)
        .attr("stroke", stroke).attr("stroke-width", stroke === "none" ? 0 : 2.5);
      g.append("text").attr("x", CW / 2).attr("y", 17).text(isP ? "P" : `D${d}`);
      g.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 31)
        .text(isP ? (k ? "new P" : "parity") : isDirty ? "updating" : "unchanged");

      svg.append("text").attr("class", "stripe-label").attr("x", x + CW / 2).attr("y", 82)
        .attr("text-anchor", "middle")
        .attr("fill", opTag === "READ" ? "var(--rec)" : opTag.includes("WRITE") ? "var(--ink)" : "var(--muted)")
        .style("font-weight", opTag === "untouched" ? "400" : "600")
        .text(opTag);
    }

    const bestIO = path === "rmw" ? rmwIO : rcwIO;
    const effPen = +(bestIO / k).toFixed(2);
    status.attr("class", "status " + (path === "full" ? "ok" : "warn"))
      .text(`${path.toUpperCase()} · ${bestIO} I/Os (${effPen}×/block)`);

    if (path === "rmw") {
      explain.text(`Updating 1 block: RMW costs 4 I/Os (read old D + old P, write new D + new P) vs RCW's ${rcwIO} I/Os (read 3 untouched blocks + write 2).\n` +
        `Controller chooses RMW → 4.0× write penalty.`);
    } else if (path === "rcw") {
      explain.text(`Updating ${k} of ${nData} blocks: RMW would cost ${rmwIO} I/Os, whereas Reconstruct-Write costs only ${rcwIO} I/Os\n` +
        `(read ${rcwReads} untouched data block(s) in green, compute P from scratch, write ${k} data + P) → ${effPen}× per logical block.`);
    } else {
      explain.text(`Updating all ${nData} data blocks: Full-Stripe Write needs 0 reads and ${n} parallel writes (P computed from new data alone).\n` +
        `Effective write penalty drops from 4.0× down to ${effPen}× (${n} physical I/Os / ${nData} logical writes).`);
    }
  }
  render();
}

// --- 4.4 Mixed-workload effective IOPS calculator ---
function mixedIopsView(el) {
  let n = 8, R = 150, writePct = 30;
  const root = d3.select(el);
  const ctl = root.append("div").attr("class", "tree-controls");

  // Disks slider (2..12, step 1 so 2-disk RAID 1 and 3-disk RAID 5 are included)
  const dGrp = ctl.append("span").attr("class", "tree-lvl");
  dGrp.append("span").attr("class", "lvl-tag").text("Disks");
  const nIn = dGrp.append("input").attr("type", "range").attr("min", 2).attr("max", 12).attr("step", 1).property("value", n)
    .style("width", "90px").on("input", function () { n = +this.value; render(); });
  const nOut = dGrp.append("span").style("font-weight", "600").text(n);

  // Drive preset
  const rGrp = ctl.append("span").attr("class", "tree-lvl");
  rGrp.append("span").attr("class", "lvl-tag").text("Drive");
  const rSel = rGrp.append("select").on("change", function () { R = +this.value; render(); });
  [
    [150, "HDD (150 IOPS)"],
    [5000, "SATA SSD (5k)"],
    [50000, "NVMe (50k)"],
  ].forEach(([v, lbl]) => rSel.append("option").attr("value", v).property("selected", v === R).text(lbl));

  // Write % slider
  const wGrp = ctl.append("span").attr("class", "tree-lvl");
  wGrp.append("span").attr("class", "lvl-tag").text("Writes");
  const wIn = wGrp.append("input").attr("type", "range").attr("min", 0).attr("max", 100).attr("step", 5).property("value", writePct)
    .style("width", "110px").on("input", function () { writePct = +this.value; render(); });
  const wOut = wGrp.append("span").style("font-weight", "600").text(`${writePct}%`);

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");
  const fmt = v => v >= 10000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toLocaleString("en-US");

  function bestGroups(total, minG) {
    for (let s = 2; s * minG <= total; s++) {
      if (total % s === 0 && total / s >= minG) return [s, total / s];
    }
    return null;
  }

  function render() {
    nOut.text(n);
    wOut.text(`${writePct}% (R ${100 - writePct}%)`);
    svgWrap.html("");

    const w = writePct / 100, r = 1 - w;
    const raw = n * R;
    const g50 = bestGroups(n, 3), g60 = bestGroups(n, 4);
    const r10ok = n >= 4 && n % 2 === 0;
    const levels = [
      { name: "RAID 0", pen: 1, col: "var(--data)", ok: n >= 2, req: "needs ≥ 2 disks" },
      { name: `RAID 1 (${n}-way)`, pen: n, col: "var(--mirror)", ok: n >= 2, req: "needs ≥ 2 disks" },
      { name: r10ok ? `RAID 10 (${n / 2}×2)` : "RAID 10", pen: 2, col: "var(--rec)", ok: r10ok, req: "needs ≥ 4 even disks" },
      { name: "RAID 5", pen: 4, col: "var(--parity)", ok: n >= 3, req: "needs ≥ 3 disks" },
      { name: g50 ? `RAID 50 (${g50[0]}×${g50[1]})` : "RAID 50", pen: 4, col: "var(--parity)", op: 0.72, ok: !!g50, req: "needs ≥ 2 groups of ≥ 3 disks" },
      { name: "RAID 6", pen: 6, col: "var(--q)", ok: n >= 4, req: "needs ≥ 4 disks" },
      { name: g60 ? `RAID 60 (${g60[0]}×${g60[1]})` : "RAID 60", pen: 6, col: "var(--q)", op: 0.72, ok: !!g60, req: "needs ≥ 2 groups of ≥ 4 disks" },
    ].map(l => ({ ...l, iops: l.ok ? raw / (r + w * l.pen) : null }));

    const W = 680, LEFT = 132, RIGHT = 148, TOP = 20, ROW = 34, BH = 20;
    const H = TOP + levels.length * ROW + 10;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, raw]).range([LEFT, W - RIGHT]);

    // 1-disk (100%) reference line
    const x1 = x(R);
    svg.append("line").attr("x1", x1).attr("x2", x1).attr("y1", TOP - 4).attr("y2", H - 6)
      .attr("stroke", "var(--muted)").attr("stroke-dasharray", "3 3").attr("opacity", 0.55);
    svg.append("text").attr("x", x1).attr("y", 11).attr("text-anchor", "middle")
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text("1 disk (100%)");

    levels.forEach((l, i) => {
      const y = TOP + i * ROW;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y + 14)
        .attr("text-anchor", "end").text(l.name);
      if (!l.ok) {
        svg.append("text").attr("x", LEFT).attr("y", y + 14).style("font", "11.5px var(--mono)").attr("fill", "var(--muted)")
          .text(`not possible (${l.req})`);
        return;
      }
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", Math.max(2, x(l.iops) - LEFT))
        .attr("height", BH).attr("rx", 3).attr("fill", l.col).attr("opacity", l.op ?? 1);
      const pct = Math.round(100 * l.iops / R);
      svg.append("text").attr("x", x(l.iops) + 8).attr("y", y + 14).style("font", "11.5px var(--mono)").attr("fill", "var(--ink)")
        .text(`${fmt(l.iops)} IOPS (${pct}%)`);
    });

    const byName = nm => levels.find(l => l.name.startsWith(nm));
    const r1 = byName("RAID 1 ("), r10 = byName("RAID 10"), r5 = byName("RAID 5"), r6 = byName("RAID 6");
    let detail;
    if (r10.ok && r5.ok && r6.ok) {
      detail = `RAID 10 delivers ${(r10.iops / r5.iops).toFixed(2)}× the IOPS of RAID 5/50 and ${(r10.iops / r6.iops).toFixed(2)}× the IOPS of RAID 6/60.`;
    } else if (r5.ok && r6.ok) {
      detail = `RAID 5 delivers ${fmt(r5.iops)} IOPS vs ${fmt(r6.iops)} IOPS for RAID 6 (RAID 10 needs an even number of disks).`;
    } else if (r5.ok) {
      detail = `RAID 5 delivers ${fmt(r5.iops)} IOPS vs ${fmt(r1.iops)} IOPS for ${n}-way RAID 1 (RAID 6 and RAID 10 need ≥ 4 disks).`;
    } else {
      detail = `On 2 disks only RAID 0 (${fmt(levels[0].iops)} IOPS) and 2-way RAID 1 (${fmt(r1.iops)} IOPS, 2× write penalty) are possible.`;
    }
    explain.text(`At ${100 - writePct}% read / ${writePct}% write on ${n} disks (1 disk = ${fmt(R)} IOPS; % relative to 1 disk):\n${detail}`);
  }
  render();
}

// --- 4.5 Chunk size trade-off (random concurrency vs sequential parallelism) ---
function chunkView(el) {
  const n = 4, trackKB = 256;
  const sizes = [16, 64, 128, 256];
  let chunkKB = 64;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = sizes.map(sz =>
    bar.append("button").text(`${sz} KB chunk`).on("click", () => { chunkKB = sz; render(); })
  );
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function mapReq(reqKB) {
    const segs = [];
    const disks = new Set();
    const nChunks = Math.ceil(reqKB / chunkKB);
    for (let c = 0; c < nChunks; c++) {
      const d = c % n;
      const off = Math.floor(c / n) * chunkKB;
      const len = Math.min(chunkKB, reqKB - c * chunkKB);
      segs.push({ d, off, len, c });
      disks.add(d);
    }
    return { segs, disks: disks.size };
  }

  function render() {
    btns.forEach((b, i) => b.classed("active", sizes[i] === chunkKB));
    svgWrap.html("");

    const rndOne = mapReq(64);
    const rndReqs = Math.floor(n / rndOne.disks);
    const rndSegs = rndReqs === n
      ? Array.from({ length: n }, (_, d) => ({ d, off: d * 64, len: 64, lbl: `R${d} 64K` }))
      : rndOne.segs.map(s => ({ ...s, lbl: `${s.len}K`, tag: "R0 (16 of 64 KB)" }));
    const seq = mapReq(256);
    const seqSegs = seq.segs.map(s => ({ ...s, lbl: `${s.len}K` }));

    const W = 680, LEFT = 58, RIGHT = 18, ROW = 24, BH = 18, GAP = 28;
    const panelH = 22 + n * ROW + 6;
    const H = panelH * 2 + GAP + 16;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, trackKB]).range([LEFT, W - RIGHT]);

    const panels = [
      {
        y0: 8,
        title: "Small random I/O (64 KB requests)",
        segs: rndSegs,
        col: rndReqs === n ? "var(--rec)" : "var(--parity)",
        badge: rndReqs === n
          ? `4 reqs in parallel (1 disk/req) · 4× concurrency`
          : `1 req in flight (4 disks/req) · 1× concurrency`,
      },
      {
        y0: 8 + panelH + GAP,
        title: "Large sequential I/O (one 256 KB stream)",
        segs: seqSegs,
        col: seq.disks === n ? "var(--data)" : "var(--parity)",
        badge: `${seq.disks}/${n} disks streaming · ${seq.disks}× throughput`,
      },
    ];

    panels.forEach(p => {
      svg.append("text").attr("x", LEFT).attr("y", p.y0 + 12)
        .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text(p.title);
      svg.append("text").attr("x", W - RIGHT).attr("y", p.y0 + 12).attr("text-anchor", "end")
        .style("font", "600 11.5px var(--mono)").attr("fill", p.col).text(p.badge);

      for (let d = 0; d < n; d++) {
        const y = p.y0 + 22 + d * ROW;
        svg.append("text").attr("class", "disk-label").attr("x", LEFT - 8).attr("y", y + BH / 2 + 4)
          .attr("text-anchor", "end").text(`disk ${d}`);
        svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", W - LEFT - RIGHT).attr("height", BH)
          .attr("fill", "#fafaf7").attr("stroke", "#e4e2da").attr("rx", 3);
        // Chunk dividers on each disk
        for (let off = chunkKB; off < trackKB; off += chunkKB) {
          svg.append("line").attr("x1", x(off)).attr("x2", x(off)).attr("y1", y).attr("y2", y + BH)
            .attr("stroke", "#dedcd3").attr("stroke-dasharray", "2 2");
        }
      }

      p.segs.forEach(s => {
        const y = p.y0 + 22 + s.d * ROW;
        const w = Math.max(3, x(s.off + s.len) - x(s.off) - 1.5);
        svg.append("rect").attr("x", x(s.off) + 0.75).attr("y", y + 1.5)
          .attr("width", w).attr("height", BH - 3).attr("rx", 2.5).attr("fill", p.col);
        if (w > 26) {
          svg.append("text").attr("x", x(s.off) + w / 2).attr("y", y + BH / 2 + 3.5)
            .attr("text-anchor", "middle").attr("fill", "#fff").style("font", "10px var(--mono)")
            .text(w > 44 ? s.lbl : `${s.len}K`);
        }
        if (s.tag) {
          svg.append("text").attr("x", x(s.off + s.len) + 6).attr("y", y + BH / 2 + 3.5)
            .attr("fill", "var(--muted)").style("font", "10.5px var(--mono)").text(s.tag);
        }
      });
    });

    // Bottom disk-offset axis
    const axisY = panels[1].y0 + 22 + n * ROW + 12;
    [0, 64, 128, 192, 256].forEach(kb => {
      svg.append("text").attr("class", "stripe-label").attr("x", x(kb)).attr("y", axisY)
        .attr("text-anchor", kb === 0 ? "start" : kb === 256 ? "end" : "middle").text(`${kb} KB`);
    });

    const balanced = rndReqs === n && seq.disks === n;
    status.attr("class", "status " + (balanced ? "ok" : "warn"))
      .text(`Random: ${rndReqs} req(s) in parallel · Seq: ${seq.disks}/${n} disks`);

    let note;
    if (chunkKB === 16) {
      note = "Too small for 64 KB random I/O: a single request (R0) splits into four 16 KB pieces across all 4 disks, so only 1 request runs at a time (4 seeks per request, R1–R3 must wait), even though sequential streams use all 4 disks.";
    } else if (chunkKB === 64) {
      note = "Sweet spot for this mix: 4 independent 64 KB random requests (R0–R3) run in parallel, one per disk (4× concurrency), while a 256 KB sequential stream still engages all 4 disks (4× throughput).";
    } else if (chunkKB === 128) {
      note = "All 4 random 64 KB requests (R0–R3) still run in parallel on separate disks, but a 256 KB sequential stream only spans 2 of the 4 disks (2× throughput — half the array sits idle).";
    } else {
      note = "All 4 random 64 KB requests (R0–R3) run in parallel, but a 256 KB sequential stream lands entirely on disk 0 while disks 1–3 sit idle (1× throughput). Larger chunks only pay off when sequential streams exceed n × chunk size (here > 1 MB).";
    }
    explain.text(`Chunk size = ${chunkKB} KB on ${n} data disks (full stripe = ${n * chunkKB} KB):\n${note}`);
  }
  render();
}

// --- 4.6 Stripe alignment ---
function alignView(el) {
  const chunkKB = 64, nData = 3, writeKB = 64; // 4-disk RAID 5: 3 data chunks = 192 KB per stripe
  let offsetKB = 0; // 0 .. 256 KB in 16 KB steps
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const presets = [
    ["Aligned (0 KB)", 0],
    ["Misaligned (+32 KB)", 32],
    ["Cross-stripe (+160 KB)", 160],
  ];
  const pBtns = presets.map(([lbl, off]) =>
    bar.append("button").text(lbl).on("click", () => { offsetKB = off; render(); })
  );
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  ctl.append("span").text("Write start offset:");
  const offIn = ctl.append("input").attr("type", "range").attr("min", 0).attr("max", 256).attr("step", 16)
    .style("flex", "1").style("min-width", "160px").on("input", function () { offsetKB = +this.value; render(); });
  const offOut = ctl.append("span").style("font-weight", "600");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    pBtns.forEach((b, i) => b.classed("active", presets[i][1] === offsetKB));
    offIn.property("value", offsetKB);
    offOut.text(`${offsetKB} – ${offsetKB + writeKB} KB`);
    svgWrap.html("");

    // Logical address bar: 2 stripes × 3 chunks × 64 KB = 384 KB
    const totalKB = 384;
    const W = 680, H = 138, LEFT = 18, RIGHT = 18;
    const x = d3.scaleLinear().domain([0, totalKB]).range([LEFT, W - RIGHT]);
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Stripe headers
    for (let s = 0; s < 2; s++) {
      const x0 = x(s * 192), x1 = x((s + 1) * 192);
      svg.append("rect").attr("x", x0 + 1).attr("y", 6).attr("width", x1 - x0 - 2).attr("height", 18).attr("rx", 3)
        .attr("fill", s === 0 ? "#ecebe5" : "#e3e1d9");
      svg.append("text").attr("class", "group-lbl").attr("x", (x0 + x1) / 2).attr("y", 19).attr("text-anchor", "middle")
        .text(`stripe s${s} (P${s} on disk ${3 - s})`);
    }

    // 6 data chunks
    const touchedChunks = [], touchedStripes = new Set();
    for (let c = 0; c < 6; c++) {
      const c0 = c * chunkKB, c1 = c0 + chunkKB;
      const hit = offsetKB < c1 && (offsetKB + writeKB) > c0;
      const s = Math.floor(c / nData);
      if (hit) { touchedChunks.push(c); touchedStripes.add(s); }
      svg.append("rect").attr("x", x(c0) + 1).attr("y", 30).attr("width", x(c1) - x(c0) - 2).attr("height", 44).attr("rx", 4)
        .attr("fill", hit ? "var(--data)" : "#f2f1ec").attr("stroke", hit ? "var(--ink)" : "#c9c7be")
        .attr("stroke-width", hit ? 2 : 1);
      svg.append("text").attr("x", (x(c0) + x(c1)) / 2).attr("y", 49).attr("text-anchor", "middle")
        .attr("fill", hit ? "#fff" : "var(--ink)").style("font", "600 11px var(--mono)").text(`D${c}`);
      svg.append("text").attr("x", (x(c0) + x(c1)) / 2).attr("y", 64).attr("text-anchor", "middle")
        .attr("fill", hit ? "rgba(255,255,255,.85)" : "var(--muted)").style("font", "9.5px var(--mono)")
        .text(`${c0}–${c1}K`);
    }

    // Write window bar below
    const wx0 = x(offsetKB), wx1 = x(offsetKB + writeKB);
    svg.append("rect").attr("x", wx0).attr("y", 86).attr("width", wx1 - wx0).attr("height", 26).attr("rx", 4)
      .attr("fill", touchedChunks.length === 1 ? "var(--rec)" : "var(--parity)");
    svg.append("text").attr("x", (wx0 + wx1) / 2).attr("y", 103).attr("text-anchor", "middle")
      .attr("fill", "#fff").style("font", "600 11px var(--mono)").text(`64 KB write`);

    // Physical I/Os on 4-disk RAID 5:
    // Each stripe touched does RMW: for 1 chunk in a stripe = 4 I/Os; for 2 chunks in same stripe = 4 I/Os (RCW!) or 6 (RMW).
    let physIO, detail;
    if (touchedChunks.length === 1) {
      physIO = 4;
      detail = "Aligned to 1 chunk in 1 stripe: 1 RMW = 4 physical I/Os (read old D & P, write new D & P).";
    } else if (touchedStripes.size === 1) {
      physIO = 4; // on 4-disk RAID 5 (3 data disks), touching 2 chunks in same stripe triggers RCW: read 1 untouched + write 2 data + P = 4 I/Os (or 6 if RMW)
      detail = "Misaligned across 2 chunks in the SAME stripe: touches 2 data disks instead of 1 (6 I/Os with naive RMW, or 4 I/Os with RCW reading the 3rd data disk).";
    } else {
      physIO = 8;
      detail = "Worst case — crosses a STRIPE boundary (s0 and s1): triggers two independent RMWs, updating BOTH P0 and P1 = 8 physical I/Os (2× normal cost)!";
    }

    status.attr("class", "status " + (touchedChunks.length === 1 ? "ok" : touchedStripes.size === 2 ? "bad" : "warn"))
      .text(`${touchedChunks.length} chunk(s), ${touchedStripes.size} stripe(s) · ${physIO} I/Os`);
    explain.text(`64 KB write at offset ${offsetKB} KB hits ${touchedChunks.map(c => "D" + c).join(" & ")} across ${touchedStripes.size} stripe(s).\n${detail}`);
  }
  render();
}

qdView(document.getElementById("qd-viz"));
readView(document.getElementById("read-viz"));
writePathsView(document.getElementById("wpath-viz"));
mixedIopsView(document.getElementById("iops-viz"));
chunkView(document.getElementById("chunk-viz"));
alignView(document.getElementById("align-viz"));
