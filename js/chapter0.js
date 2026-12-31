// Chapter 0: Why RAID

// --- 0.1 Single Disk vs N-Disk Fleet: Throughput Gap & Failure Dice Roll ---
function diskFleetView(el) {
  const DRIVES = [
    { id: "hdd", label: "HDD", desc: "7.2k RPM HDD", seqMBs: 180, randIOPS: 150, tb: 16, defAfr: 2.0 },
    { id: "sata", label: "SATA SSD", desc: "SATA SSD", seqMBs: 520, randIOPS: 45000, tb: 4, defAfr: 1.0 },
    { id: "nvme", label: "NVMe", desc: "NVMe SSD", seqMBs: 3500, randIOPS: 250000, tb: 4, defAfr: 1.0 },
  ];

  let driveId = "hdd";
  let nDisks = 8;
  let afrPct = 2.0;
  let simYears = 0;
  let failed = new Set();

  const fmtBW = v => v >= 1000 ? `${(v / 1000).toFixed(1)} GB/s` : `${Math.round(v)} MB/s`;
  const fmtIOPS = v => v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const dBtns = DRIVES.map(d =>
    bar.append("button").text(d.label).on("click", () => {
      driveId = d.id;
      afrPct = d.defAfr;
      simYears = 0;
      failed.clear();
      syncInputs();
      render();
    })
  );
  bar.append("button").text("Roll 1 yr").on("click", () => roll(1));
  bar.append("button").text("Roll 5 yr").on("click", () => roll(5));
  bar.append("button").text("Reset").on("click", () => { simYears = 0; failed.clear(); render(); });
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  const nWrap = ctl.append("span").attr("class", "tree-lvl");
  nWrap.append("span").attr("class", "lvl-tag").text("disks (n)");
  const nIn = nWrap.append("input").attr("type", "range").attr("min", 1).attr("max", 24).attr("step", 1)
    .style("width", "105px").on("input", function () {
      nDisks = +this.value;
      simYears = 0;
      failed.clear();
      render();
    });
  const nOut = nWrap.append("span").style("font-weight", "600").style("min-width", "26px");

  const aWrap = ctl.append("span").attr("class", "tree-lvl");
  aWrap.append("span").attr("class", "lvl-tag").text("afr / yr");
  const aIn = aWrap.append("input").attr("type", "range").attr("min", 0.5).attr("max", 5.0).attr("step", 0.5)
    .style("width", "96px").on("input", function () {
      afrPct = +this.value;
      simYears = 0;
      failed.clear();
      render();
    });
  const aOut = aWrap.append("span").style("font-weight", "600").style("min-width", "40px");
  const mttfOut = ctl.append("span").attr("class", "lvl-count");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function syncInputs() {
    nIn.property("value", String(nDisks));
    aIn.property("value", String(afrPct));
  }
  syncInputs();

  function roll(years) {
    const afr = afrPct / 100;
    const pDie = 1 - Math.pow(1 - afr, years);
    simYears += years;
    for (let i = 0; i < nDisks; i++) {
      if (!failed.has(i) && Math.random() < pDie) failed.add(i);
    }
    render();
  }

  function render() {
    const d = DRIVES.find(x => x.id === driveId);
    dBtns.forEach((b, i) => b.classed("active", DRIVES[i].id === driveId));
    nOut.text(String(nDisks));
    aOut.text(`${afrPct.toFixed(1)}%`);
    const afr = afrPct / 100;
    const mttfH = Math.round(8760 / afr);
    mttfOut.text(`MTTF ≈ ${(mttfH / 1000).toFixed(0)}k h (${(mttfH / 8760).toFixed(0)} fleet-yr)`);

    const p1 = 1 - Math.pow(1 - afr, nDisks);
    const p5 = 1 - Math.pow(1 - afr, 5 * nDisks);
    const exp5 = 5 * nDisks * afr;

    svgWrap.html("");
    const W = 780, H = 344;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("--min-w", "640px");

    // --- BAND 1: SINGLE DISK VS N-DISK CAPACITY & SPEED ---
    svg.append("text").attr("x", 12).attr("y", 18)
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--ink)")
      .text("WHY POOL DISKS: SPEED & CAPACITY");
    svg.append("text").attr("x", W - 12).attr("y", 18).attr("text-anchor", "end")
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)")
      .text(`1 disk = ${d.tb} TB · ${nDisks} disks = ${nDisks * d.tb} TB raw`);

    const BX = 152, BW = 436, VX = BX + BW + 12;
    const seq1 = d.seqMBs, seqN = d.seqMBs * nDisks;
    const net10g = 1250;
    const maxBW = Math.max(seqN, net10g * 1.15, 1600);

    // 10 GbE reference tick
    const rx10 = BX + (net10g / maxBW) * BW;
    svg.append("text").attr("x", Math.max(BX + 36, Math.min(BX + BW - 36, rx10))).attr("y", 36)
      .attr("text-anchor", "middle").style("font", "10px var(--mono)").attr("fill", "var(--muted)")
      .text("10 GbE (1.25 GB/s)");
    svg.append("line").attr("x1", rx10).attr("x2", rx10).attr("y1", 40).attr("y2", 104)
      .attr("stroke", "#b9b7ae").attr("stroke-dasharray", "3 3");

    const bwRows = [
      { lbl: "1 disk seq. speed", val: seq1, col: "var(--mirror)", txt: `${fmtBW(seq1)} · ${fmtIOPS(d.randIOPS)} IOPS` },
      { lbl: `${nDisks} disks (parallel)`, val: seqN, col: "var(--data)", txt: `${fmtBW(seqN)} · ${fmtIOPS(d.randIOPS * nDisks)} IOPS` },
    ];
    bwRows.forEach((r, idx) => {
      const y = 44 + idx * 31;
      svg.append("text").attr("x", 12).attr("y", y + 15)
        .style("font", "600 11.5px var(--sans)").attr("fill", "var(--ink)").text(r.lbl);
      svg.append("rect").attr("x", BX).attr("y", y).attr("width", BW).attr("height", 21).attr("rx", 3).attr("fill", "#ecebe5");
      svg.append("rect").attr("x", BX).attr("y", y).attr("width", Math.max(5, (r.val / maxBW) * BW)).attr("height", 21).attr("rx", 3).attr("fill", r.col);
      svg.append("text").attr("x", VX).attr("y", y + 14.5)
        .style("font", "600 10.5px var(--mono)").attr("fill", "var(--ink)").text(r.txt);
    });

    // Divider
    svg.append("line").attr("x1", 12).attr("x2", W - 12).attr("y1", 118).attr("y2", 118).attr("stroke", "#e6e4dd");

    // --- BAND 2: FAILURE DICE ROLL (LEFT RACK + RIGHT PROBABILITY CARD) ---
    svg.append("text").attr("x", 12).attr("y", 138)
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--ink)")
      .text(`FAILURE DICE ROLL (${nDisks}-DISK FLEET · YEAR ${simYears})`);
    svg.append("text").attr("x", 456).attr("y", 138).attr("text-anchor", "end")
      .style("font", "10.5px var(--mono)").attr("fill", failed.size ? "var(--fail)" : "var(--muted)")
      .text(failed.size ? `${failed.size} of ${nDisks} failed` : "Click Roll 1 yr / 5 yr");

    // Disk rack grid (left: x = 12..456, y = 148..330)
    svg.append("rect").attr("x", 12).attr("y", 148).attr("width", 444).attr("height", 184).attr("rx", 6)
      .attr("fill", "#fafaf7").attr("stroke", failed.size ? "var(--fail)" : "var(--line)")
      .attr("stroke-width", failed.size ? 1.4 : 1);

    const cols = nDisks <= 6 ? nDisks : nDisks <= 12 ? 6 : 8;
    const rows = Math.ceil(nDisks / cols);
    const padX = 14, padY = 14, gapX = 8, gapY = 8;
    const cellW = Math.min(64, (444 - padX * 2 - (cols - 1) * gapX) / cols);
    const cellH = Math.min(54, (184 - padY * 2 - (rows - 1) * gapY) / rows);
    const gridW = cols * cellW + (cols - 1) * gapX;
    const gridH = rows * cellH + (rows - 1) * gapY;
    const gx0 = 12 + (444 - gridW) / 2;
    const gy0 = 148 + (184 - gridH) / 2;

    for (let i = 0; i < nDisks; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      const x = gx0 + c * (cellW + gapX), y = gy0 + r * (cellH + gapY);
      const isBad = failed.has(i);
      svg.append("rect").attr("x", x).attr("y", y).attr("width", cellW).attr("height", cellH).attr("rx", 4)
        .attr("fill", isBad ? "#fbecec" : "#fff")
        .attr("stroke", isBad ? "var(--fail)" : "#b9b7ae")
        .attr("stroke-dasharray", isBad ? "4 2" : null);
      svg.append("text").attr("x", x + cellW / 2).attr("y", y + cellH / 2 - 2).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", isBad ? "var(--fail)" : "var(--ink)").text(`D${i}`);
      svg.append("text").attr("x", x + cellW / 2).attr("y", y + cellH / 2 + 12).attr("text-anchor", "middle")
        .style("font", "9.5px var(--mono)").attr("fill", isBad ? "var(--fail)" : "var(--rec)")
        .text(isBad ? "DEAD" : "OK");
      if (isBad) {
        svg.append("line").attr("x1", x + 6).attr("y1", y + 6).attr("x2", x + cellW - 6).attr("y2", y + cellH - 6)
          .attr("stroke", "var(--fail)").attr("stroke-width", 2.5).attr("stroke-opacity", 0.35).attr("stroke-linecap", "round");
        svg.append("line").attr("x1", x + cellW - 6).attr("y1", y + 6).attr("x2", x + 6).attr("y2", y + cellH - 6)
          .attr("stroke", "var(--fail)").attr("stroke-width", 2.5).attr("stroke-opacity", 0.35).attr("stroke-linecap", "round");
      }
    }

    // Analytical probability card (right: x = 470..768, y = 148..332)
    const CX = 470, CW = 298;
    svg.append("rect").attr("x", CX).attr("y", 148).attr("width", CW).attr("height", 184).attr("rx", 6)
      .attr("fill", "#fafaf7").attr("stroke", "var(--line)");
    svg.append("text").attr("x", CX + 14).attr("y", 170)
      .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)").text("UNPROTECTED FAILURE ODDS");

    const pRows = [
      { lbl: "≥1 failure in 1 year", p: p1, y: 184 },
      { lbl: "≥1 failure in 5 years", p: p5, y: 232 },
    ];
    pRows.forEach(pr => {
      const pct = pr.p * 100;
      const col = pct >= 40 ? "var(--fail)" : pct >= 15 ? "var(--parity)" : "var(--rec)";
      svg.append("text").attr("x", CX + 14).attr("y", pr.y + 10)
        .style("font", "11px var(--sans)").attr("fill", "var(--muted)").text(pr.lbl);
      svg.append("text").attr("x", CX + CW - 14).attr("y", pr.y + 10).attr("text-anchor", "end")
        .style("font", "600 11.5px var(--mono)").attr("fill", col).text(`${pct.toFixed(1)}%`);
      svg.append("rect").attr("x", CX + 14).attr("y", pr.y + 17).attr("width", CW - 28).attr("height", 13).attr("rx", 3)
        .attr("fill", "#ecebe5");
      svg.append("rect").attr("x", CX + 14).attr("y", pr.y + 17).attr("width", Math.max(3, (CW - 28) * pr.p)).attr("height", 13).attr("rx", 3)
        .attr("fill", col);
    });

    svg.append("line").attr("x1", CX + 14).attr("x2", CX + CW - 14).attr("y1", 282).attr("y2", 282).attr("stroke", "#e6e4dd");
    svg.append("text").attr("x", CX + 14).attr("y", 300)
      .style("font", "10.5px var(--mono)").attr("fill", "var(--ink)")
      .text(`Expected dead disks / 5 yr: ${exp5.toFixed(2)}`);
    svg.append("text").attr("x", CX + 14).attr("y", 319)
      .style("font", "600 10.5px var(--mono)").attr("fill", nDisks > 1 ? "var(--fail)" : "var(--muted)")
      .text(nDisks > 1 ? `No RAID: 1 dead disk loses all ${nDisks * d.tb} TB` : "1 disk: single point of failure");

    if (failed.size > 0) {
      status.attr("class", "status bad").text(`${failed.size} dead (Yr ${simYears}) · DATA LOST`);
    } else if (simYears > 0) {
      status.attr("class", "status ok").text(`0 dead after ${simYears} yr`);
    } else {
      status.attr("class", "status " + (p5 >= 0.4 ? "warn" : "ok")).text(`5-yr risk: ${(p5 * 100).toFixed(1)}%`);
    }

    const lines = [
      `• CAPACITY & SPEED: pooling ${nDisks} × ${d.tb} TB ${d.desc} drives scales raw space to ${nDisks * d.tb} TB and parallel sequential ceiling from ${fmtBW(seq1)} to ${fmtBW(seqN)}.`,
      `• FLEET RISK: at ${afrPct.toFixed(1)}% AFR (MTTF ≈ ${mttfH.toLocaleString()} h), P(≥1 failure in 1 yr) = 1 − (1 − ${afr.toFixed(3)})^${nDisks} = ${(p1 * 100).toFixed(1)}% — and ${(p5 * 100).toFixed(1)}% over 5 years. Without RAID redundancy, scaling N turns rare disk failures into routine data loss.`,
    ];
    explain.text(lines.join("\n"));
  }
  render();
}

// --- 0.2 Interactive Barycentric Trade-Off Triangle ---
function triangleView(el) {
  // Barycentric coordinates: [wCap, wPerf, wRel], sum = 1
  const LEVELS = [
    {
      id: "jbod", name: "JBOD (Linear)", w: [0.80, 0.14, 0.06], dx: 12, dy: 4, anchor: "start",
      usable: "100%", tol: "0 disks", writeCost: "1× (no parallelism)",
      tag: "Concatenated capacity only",
      why: "Maximizes raw capacity across mixed disk sizes with zero parallelism and zero fault tolerance — losing one disk loses its data (or the whole volume).",
    },
    {
      id: "r0", name: "RAID 0", w: [0.45, 0.52, 0.03], dx: -10, dy: -8, anchor: "end",
      usable: "100%", tol: "0 disks", writeCost: "1× (n× parallel)",
      tag: "Pure speed + full space",
      why: "Stripes across every disk for maximum throughput and 100% capacity, but multiplies failure risk with zero redundancy (scratch / ephemeral caches only).",
    },
    {
      id: "r5", name: "RAID 5", w: [0.50, 0.20, 0.30], dx: 10, dy: -6, anchor: "start",
      usable: "83% (5/6)", tol: "1 disk", writeCost: "4 I/Os (RMW)",
      tag: "Capacity-first single parity",
      why: "Keeps (n−1)/n usable space and survives 1 disk failure, at the cost of a 4-I/O small-write penalty and vulnerable rebuild windows on large HDDs.",
    },
    {
      id: "r6", name: "RAID 6 / Z2", w: [0.32, 0.10, 0.58], dx: 10, dy: 4, anchor: "start",
      usable: "67% (4/6)", tol: "any 2 disks", writeCost: "6 I/Os (RMW)",
      tag: "Dual-parity archive safety",
      why: "Survives any 2 simultaneous failures (crucial during long multi-TB rebuilds) with strong usable capacity, trading away random small-write IOPS.",
    },
    {
      id: "r1", name: "RAID 1", w: [0.12, 0.30, 0.58], dx: 10, dy: 14, anchor: "start",
      usable: "50% (1/2)", tol: "1 per pair", writeCost: "2 I/Os (no parity)",
      tag: "Simple 2-disk mirroring",
      why: "Simple 1:1 copy with fast rebuilds and zero parity math; halves usable capacity and scales best when paired into RAID 10.",
    },
    {
      id: "r10", name: "RAID 10", w: [0.16, 0.48, 0.36], dx: -10, dy: 14, anchor: "end",
      usable: "50% (3/6)", tol: "1 per pair", writeCost: "2 I/Os (n/2× IOPS)",
      tag: "Low-latency DB / VM sweet spot",
      why: "Combines striping and mirroring for high random write IOPS and fast copy-only rebuilds, sacrificing 50% of raw disk capacity.",
    },
  ];

  const PRESETS = [
    { id: "balanced", label: "Balanced", w: [0.38, 0.28, 0.34] },
    { id: "cap", label: "Capacity", w: [0.74, 0.16, 0.10] },
    { id: "perf", label: "Fast I/O", w: [0.18, 0.50, 0.32] },
    { id: "rel", label: "Reliability", w: [0.24, 0.12, 0.64] },
    { id: "raw", label: "Scratch", w: [0.46, 0.51, 0.03] },
  ];

  let curW = [0.38, 0.28, 0.34];
  let activePreset = "balanced";

  // Equilateral triangle geometry (left column x = 0..420)
  const V0 = { x: 210, y: 46 };  // Capacity (top)
  const V1 = { x: 58, y: 310 };  // Performance (bottom-left)
  const V2 = { x: 362, y: 310 }; // Reliability (bottom-right)

  const baryToXY = ([a, b, c]) => ({
    x: a * V0.x + b * V1.x + c * V2.x,
    y: a * V0.y + b * V1.y + c * V2.y,
  });

  function xyToBary(px, py) {
    const det = (V1.y - V2.y) * (V0.x - V2.x) + (V2.x - V1.x) * (V0.y - V2.y);
    let a = ((V1.y - V2.y) * (px - V2.x) + (V2.x - V1.x) * (py - V2.y)) / det;
    let b = ((V2.y - V0.y) * (px - V2.x) + (V0.x - V2.x) * (py - V2.y)) / det;
    let c = 1 - a - b;
    // Clamp inside triangle and renormalize
    a = Math.max(0.01, a); b = Math.max(0.01, b); c = Math.max(0.01, c);
    const s = a + b + c;
    return [a / s, b / s, c / s];
  }

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const pBtns = PRESETS.map(p =>
    bar.append("button").text(p.label).on("click", () => {
      curW = [...p.w];
      activePreset = p.id;
      render();
    })
  );
  const status = bar.append("span").attr("class", "status ok");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    pBtns.forEach((b, i) => b.classed("active", PRESETS[i].id === activePreset));

    // Rank levels by Euclidean distance in barycentric space
    const ranked = LEVELS.map(lv => {
      const dist = Math.hypot(lv.w[0] - curW[0], lv.w[1] - curW[1], lv.w[2] - curW[2]);
      return { ...lv, dist };
    }).sort((a, b) => a.dist - b.dist);
    const best = ranked[0], second = ranked[1];

    svgWrap.html("");
    const W = 780, H = 368;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("--min-w", "640px");

    // Interactive triangle surface
    const triG = svg.append("g").style("cursor", "crosshair");
    triG.append("polygon")
      .attr("points", `${V0.x},${V0.y} ${V1.x},${V1.y} ${V2.x},${V2.y}`)
      .attr("fill", "#fafaf7").attr("stroke", "#b9b7ae").attr("stroke-width", 1.6);

    // Subtle 25/50/75% barycentric grid lines
    [0.25, 0.5, 0.75].forEach(t => {
      const lines = [
        [baryToXY([t, 1 - t, 0]), baryToXY([t, 0, 1 - t])],
        [baryToXY([1 - t, t, 0]), baryToXY([0, t, 1 - t])],
        [baryToXY([1 - t, 0, t]), baryToXY([0, 1 - t, t])],
      ];
      lines.forEach(([p1, p2]) => {
        triG.append("line").attr("x1", p1.x).attr("y1", p1.y).attr("x2", p2.x).attr("y2", p2.y)
          .attr("stroke", "#e8e6de").attr("stroke-width", 1);
      });
    });

    // Vertex labels
    svg.append("text").attr("x", V0.x).attr("y", V0.y - 22).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--data)").text("CAPACITY");
    svg.append("text").attr("x", V0.x).attr("y", V0.y - 9).attr("text-anchor", "middle")
      .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("(usable % of raw disks)");

    svg.append("text").attr("x", V1.x).attr("y", V1.y + 18).attr("text-anchor", "start")
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--parity)").text("PERFORMANCE");
    svg.append("text").attr("x", V1.x).attr("y", V1.y + 31).attr("text-anchor", "start")
      .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("(throughput & write IOPS)");

    svg.append("text").attr("x", V2.x).attr("y", V2.y + 18).attr("text-anchor", "end")
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--rec)").text("RELIABILITY");
    svg.append("text").attr("x", V2.x).attr("y", V2.y + 31).attr("text-anchor", "end")
      .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("(fault tolerance)");

    // Line from puck to best-matched RAID level
    const puck = baryToXY(curW);
    const bestXY = baryToXY(best.w);
    triG.append("line").attr("x1", puck.x).attr("y1", puck.y).attr("x2", bestXY.x).attr("y2", bestXY.y)
      .attr("stroke", "var(--rec)").attr("stroke-width", 1.8).attr("stroke-dasharray", "4 3");

    // Plot all 6 RAID level markers
    LEVELS.forEach(lv => {
      const pt = baryToXY(lv.w);
      const isBest = lv.id === best.id;
      const isSec = lv.id === second.id;
      const g = svg.append("g").style("cursor", "pointer").on("click", ev => {
        ev.stopPropagation();
        curW = [...lv.w];
        activePreset = null;
        render();
      });
      g.append("circle").attr("cx", pt.x).attr("cy", pt.y).attr("r", isBest ? 8 : 5.5)
        .attr("fill", isBest ? "var(--rec)" : isSec ? "var(--data)" : "#8c8e94")
        .attr("stroke", "#fff").attr("stroke-width", 2);
      g.append("text").attr("x", pt.x + lv.dx).attr("y", pt.y + lv.dy).attr("text-anchor", lv.anchor)
        .style("font", `${isBest ? "600 11px" : "10.5px"} var(--mono)`)
        .attr("fill", isBest ? "var(--rec)" : "var(--ink)")
        .text(lv.name);
    });

    // Draggable priority puck
    const puckG = svg.append("g").style("cursor", "grab");
    puckG.append("circle").attr("cx", puck.x).attr("cy", puck.y).attr("r", 13)
      .attr("fill", "rgba(28,29,31,0.12)");
    puckG.append("circle").attr("cx", puck.x).attr("cy", puck.y).attr("r", 7.5)
      .attr("fill", "var(--ink)").attr("stroke", "#fff").attr("stroke-width", 2.2);

    // Drag & click handler on triangle
    const updateFromEvent = ev => {
      const [mx, my] = d3.pointer(ev, svg.node());
      curW = xyToBary(mx, my);
      activePreset = null;
      render();
    };
    let dragging = false;
    triG.on("pointerdown", ev => { dragging = true; updateFromEvent(ev); });
    puckG.on("pointerdown", ev => { dragging = true; ev.stopPropagation(); });
    svg.on("pointermove", ev => { if (dragging) updateFromEvent(ev); });
    svg.on("pointerup pointerleave", () => { dragging = false; });

    // --- RIGHT COLUMN: WEIGHTS + MATCHED LEVEL CARD ---
    const RX = 434, RW = 334;
    svg.append("rect").attr("x", RX).attr("y", 18).attr("width", RW).attr("height", 122).attr("rx", 6)
      .attr("fill", "#fafaf7").attr("stroke", "var(--line)");
    svg.append("text").attr("x", RX + 14).attr("y", 38)
      .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)").text("YOUR PRIORITY WEIGHTS");

    const wMeta = [
      { lbl: "Capacity", val: curW[0], col: "var(--data)" },
      { lbl: "Performance", val: curW[1], col: "var(--parity)" },
      { lbl: "Reliability", val: curW[2], col: "var(--rec)" },
    ];
    wMeta.forEach((m, idx) => {
      const y = 52 + idx * 27;
      svg.append("text").attr("x", RX + 14).attr("y", y + 12)
        .style("font", "600 11px var(--sans)").attr("fill", "var(--ink)").text(m.lbl);
      svg.append("rect").attr("x", RX + 102).attr("y", y + 2).attr("width", 174).attr("height", 13).attr("rx", 3)
        .attr("fill", "#ecebe5");
      svg.append("rect").attr("x", RX + 102).attr("y", y + 2).attr("width", Math.max(4, 174 * m.val)).attr("height", 13).attr("rx", 3)
        .attr("fill", m.col);
      svg.append("text").attr("x", RX + RW - 14).attr("y", y + 12.5).attr("text-anchor", "end")
        .style("font", "600 11px var(--mono)").attr("fill", m.col).text(`${Math.round(m.val * 100)}%`);
    });

    // Top match card
    svg.append("rect").attr("x", RX).attr("y", 154).attr("width", RW).attr("height", 132).attr("rx", 6)
      .attr("fill", "#edf7ef").attr("stroke", "var(--rec)").attr("stroke-width", 1.4);
    svg.append("text").attr("x", RX + 14).attr("y", 176)
      .style("font", "600 10px var(--mono)").attr("fill", "var(--rec)").text("CLOSEST MATCH (6-DISK EXAMPLE)");
    svg.append("text").attr("x", RX + 14).attr("y", 198)
      .style("font", "600 16px var(--mono)").attr("fill", "var(--ink)").text(best.name);
    svg.append("text").attr("x", RX + RW - 14).attr("y", 197).attr("text-anchor", "end")
      .style("font", "10.5px var(--sans)").attr("fill", "#3b3d40").text(best.tag);

    const specs = [
      ["Usable", best.usable],
      ["Tolerance", best.tol],
      ["Small write", best.writeCost],
    ];
    specs.forEach(([k, v], i) => {
      const sy = 216 + i * 22;
      svg.append("text").attr("x", RX + 14).attr("y", sy + 8)
        .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(k);
      svg.append("text").attr("x", RX + 106).attr("y", sy + 8)
        .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)").text(v);
    });

    // Runner-up box
    svg.append("rect").attr("x", RX).attr("y", 298).attr("width", RW).attr("height", 50).attr("rx", 6)
      .attr("fill", "#fafaf7").attr("stroke", "var(--line)");
    svg.append("text").attr("x", RX + 14).attr("y", 318)
      .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text("RUNNER-UP");
    svg.append("text").attr("x", RX + 14).attr("y", 337)
      .style("font", "600 12px var(--mono)").attr("fill", "var(--data)").text(second.name);
    svg.append("text").attr("x", RX + RW - 14).attr("y", 337).attr("text-anchor", "end")
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(`${second.usable} · ${second.tol}`);

    status.text(`Best match: ${best.name}`);
    explain.text(
      `• ${best.name} (${best.tag}): ${best.why}\n` +
      `• TRADE-OFF: drag the puck toward any corner to watch how raising one goal forces compromises on the other two (details in Chapters 2, 3, and 9).`
    );
  }
  render();
}

// --- 0.3 RAID Is Not Backup: Threat-Propagation Simulator ---
function backupThreatView(el) {
  const EVENTS = [
    {
      id: "disk", label: "Disk dies", headline: "Physical failure: D1 stops responding",
      raid: { cls: "ok", badge: "SURVIVES · 0 downtime", disks: ["OK", "DEAD", "PARITY"], note: "Rebuilds from surviving disks" },
      snap: { cls: "ok", badge: "SURVIVES", note: "Pinned on surviving pool disks" },
      off: { cls: "ok", badge: "SURVIVES", note: "Untouched; not even needed" },
      status: "RAID: OK · Offsite: OK", statusCls: "ok",
      why: "This is the ONE job RAID was built for: surviving hardware failure without taking the application offline while you swap the dead disk.",
    },
    {
      id: "rmrf", label: "rm -rf", headline: "Human/bug error: valid delete issued by host OS",
      raid: { cls: "bad", badge: "WIPED · replicated", disks: ["DEL", "DEL", "DEL"], note: "Delete mirrored & parity-updated" },
      snap: { cls: "ok", badge: "SURVIVES · rollback", note: "Old blocks stay pinned in @snap" },
      off: { cls: "ok", badge: "SURVIVES · restore", note: "Restore to last backup point" },
      status: "RAID lost · Offsite OK", statusCls: "bad",
      why: "RAID cannot distinguish an accidental delete from an intentional write — it faithfully commits the empty directory across every disk in milliseconds.",
    },
    {
      id: "ransom", label: "Ransomware", headline: "Malware encrypts live files via host filesystem",
      raid: { cls: "bad", badge: "WIPED · encrypted", disks: ["ENC", "ENC", "ENC"], note: "Ciphertext protected by parity" },
      snap: { cls: "warn", badge: "DEPENDS · admin creds", note: "Safe unless attacker runs zfs destroy" },
      off: { cls: "ok", badge: "SURVIVES · immutable", note: "Air-gapped / append-only vault safe" },
      status: "RAID lost · Offsite OK", statusCls: "bad",
      why: "Ransomware writes ordinary encrypted blocks that RAID immediately mirrors. Local snapshots help only if the attacker cannot destroy them; immutable offsite backups always recover.",
    },
    {
      id: "bitrot", label: "Bit rot", headline: "Disk silently returns corrupted bytes (no I/O error)",
      raid: { cls: "warn", badge: "BLIND · classic RAID", disks: ["OK", "CORRUPT", "PARITY"], note: "Detects mismatch, not which disk lied" },
      snap: { cls: "ok", badge: "HEALED · if ZFS CoW", note: "Merkle checksums identify & fix bad disk" },
      off: { cls: "ok", badge: "SURVIVES · clean copy", note: "Verified backup restores intact file" },
      status: "RAID blind · Offsite OK", statusCls: "warn",
      why: "Classic RAID 1/5 assumes fail-stop drives and cannot tell which copy silently flipped a byte (Chapter 6.3). End-to-end checksums (ZFS) plus verified backups close the gap.",
    },
    {
      id: "rebuild2", label: "2nd disk", headline: "Second disk dies during RAID 5 rebuild window",
      raid: { cls: "bad", badge: "WIPED · array lost", disks: ["DEAD", "DEAD", "PARITY"], note: "Exceeds 1-disk fault tolerance" },
      snap: { cls: "bad", badge: "WIPED · same pool", note: "Snapshots die with their host pool" },
      off: { cls: "ok", badge: "SURVIVES · restore", note: "Independent copy outside failed array" },
      status: "Host lost · Offsite OK", statusCls: "bad",
      why: "Local snapshots live on the same physical pool — if double-disk loss kills the array, both live files and every local snapshot vanish together.",
    },
    {
      id: "fire", label: "Fire/surge", headline: "Site disaster: PSU surge, flood, fire, or theft",
      raid: { cls: "bad", badge: "WIPED · chassis lost", disks: ["LOST", "LOST", "LOST"], note: "All disks share one failure domain" },
      snap: { cls: "bad", badge: "WIPED · chassis lost", note: "Same server, same building" },
      off: { cls: "ok", badge: "SURVIVES · offsite", note: "Remote location survives intact" },
      status: "Host lost · Offsite OK", statusCls: "bad",
      why: "Every disk inside one server shares power, controller, and physical location. Only an offsite copy outside that blast radius survives site disasters.",
    },
  ];

  let evId = "rmrf";

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const eBtns = EVENTS.map(ev =>
    bar.append("button").text(ev.label).on("click", () => { evId = ev.id; render(true); })
  );
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const pal = cls => cls === "ok"
    ? { bg: "#edf7ef", stroke: "var(--rec)", text: "var(--rec)" }
    : cls === "warn"
    ? { bg: "#fff5eb", stroke: "var(--parity)", text: "#a8560a" }
    : { bg: "#fbecec", stroke: "var(--fail)", text: "var(--fail)" };

  function render(animate) {
    const ev = EVENTS.find(x => x.id === evId);
    eBtns.forEach((b, i) => b.classed("active", EVENTS[i].id === evId));

    svgWrap.html("");
    const W = 780, H = 286;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("--min-w", "640px");

    // Top incident box
    const topCol = ev.id === "disk" ? "var(--parity)" : "var(--fail)";
    svg.append("rect").attr("x", 130).attr("y", 8).attr("width", 520).attr("height", 36).attr("rx", 6)
      .attr("fill", ev.id === "disk" ? "#fff5eb" : "#fbecec").attr("stroke", topCol).attr("stroke-width", 1.5);
    svg.append("text").attr("x", W / 2).attr("y", 30).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", ev.id === "disk" ? "#a8560a" : "var(--fail)")
      .text(`EVENT: ${ev.headline}`);

    // Three defense pillars
    const pillars = [
      { x: 16, title: "Live RAID Array", sub: "availability · same chassis", data: ev.raid, kind: "raid" },
      { x: 274, title: "Local CoW Snapshot", sub: "point-in-time · same pool", data: ev.snap, kind: "snap" },
      { x: 532, title: "Offsite 3-2-1 Backup", sub: "isolated · immutable copy", data: ev.off, kind: "off" },
    ];
    const PW = 232, PY = 84, PH = 190;

    pillars.forEach((p, idx) => {
      const cx = p.x + PW / 2;
      const c = pal(p.data.cls);

      // Connector line from Event box to pillar
      const pathD = `M${W / 2},44 C${W / 2},64 ${cx},60 ${cx},${PY}`;
      svg.append("path").attr("d", pathD).attr("fill", "none")
        .attr("stroke", p.data.cls === "bad" ? "var(--fail)" : p.data.cls === "warn" ? "var(--parity)" : "#c5c3bb")
        .attr("stroke-width", p.data.cls === "bad" ? 2.2 : 1.5)
        .attr("stroke-dasharray", p.data.cls === "ok" ? "4 3" : null);

      if (animate) {
        const dot = svg.append("circle").attr("r", 4.5)
          .attr("fill", p.data.cls === "bad" ? "var(--fail)" : p.data.cls === "warn" ? "var(--parity)" : "var(--rec)");
        dot.transition().duration(420 + idx * 90).ease(d3.easeCubicOut)
          .attrTween("transform", () => {
            const tmp = document.createElementNS("http://www.w3.org/2000/svg", "path");
            tmp.setAttribute("d", pathD);
            const len = tmp.getTotalLength();
            return t => {
              const pt = tmp.getPointAtLength(t * len);
              return `translate(${pt.x},${pt.y})`;
            };
          })
          .remove();
      }

      // Pillar card
      svg.append("rect").attr("x", p.x).attr("y", PY).attr("width", PW).attr("height", PH).attr("rx", 7)
        .attr("fill", "#fff").attr("stroke", c.stroke).attr("stroke-width", 1.6);
      svg.append("text").attr("x", cx).attr("y", PY + 22).attr("text-anchor", "middle")
        .style("font", "600 13px var(--sans)").attr("fill", "var(--ink)").text(p.title);
      svg.append("text").attr("x", cx).attr("y", PY + 37).attr("text-anchor", "middle")
        .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text(p.sub);

      // Middle icon/state area (PY + 50 .. PY + 114)
      if (p.kind === "raid") {
        p.data.disks.forEach((st, di) => {
          const dx = p.x + 14 + di * 70, dy = PY + 52, dw = 64, dh = 54;
          const bad = st !== "OK" && st !== "PARITY";
          svg.append("rect").attr("x", dx).attr("y", dy).attr("width", dw).attr("height", dh).attr("rx", 4)
            .attr("fill", bad ? (st === "CORRUPT" ? "#fff5eb" : "#fbecec") : "#eef3fa")
            .attr("stroke", bad ? (st === "CORRUPT" ? "var(--parity)" : "var(--fail)") : "var(--data)");
          svg.append("text").attr("x", dx + dw / 2).attr("y", dy + 21).attr("text-anchor", "middle")
            .style("font", "600 10.5px var(--mono)").attr("fill", "var(--ink)").text(di === 2 ? "D2/P" : `D${di}`);
          svg.append("text").attr("x", dx + dw / 2).attr("y", dy + 39).attr("text-anchor", "middle")
            .style("font", "600 9.5px var(--mono)")
            .attr("fill", bad ? (st === "CORRUPT" ? "#a8560a" : "var(--fail)") : "var(--data)")
            .text(st);
        });
      } else if (p.kind === "snap") {
        const sx = p.x + 22, sy = PY + 52, sw = PW - 44, sh = 54;
        svg.append("rect").attr("x", sx).attr("y", sy).attr("width", sw).attr("height", sh).attr("rx", 5)
          .attr("fill", c.bg).attr("stroke", c.stroke).attr("stroke-dasharray", "4 2");
        svg.append("text").attr("x", cx).attr("y", sy + 23).attr("text-anchor", "middle")
          .style("font", "600 11px var(--mono)").attr("fill", c.text)
          .text(p.data.cls === "bad" ? "@snap LOST (pool dead)" : p.data.cls === "warn" ? "@snap AT RISK (root)" : "@snap INTACT (pinned)");
        svg.append("text").attr("x", cx).attr("y", sy + 40).attr("text-anchor", "middle")
          .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("read-only CoW tree");
      } else {
        const ox = p.x + 22, oy = PY + 52, ow = PW - 44, oh = 54;
        svg.append("rect").attr("x", ox).attr("y", oy).attr("width", ow).attr("height", oh).attr("rx", 5)
          .attr("fill", c.bg).attr("stroke", c.stroke);
        svg.append("text").attr("x", cx).attr("y", oy + 23).attr("text-anchor", "middle")
          .style("font", "600 11px var(--mono)").attr("fill", c.text).text("OFFSITE VAULT INTACT");
        svg.append("text").attr("x", cx).attr("y", oy + 40).attr("text-anchor", "middle")
          .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("separate site + immutable");
      }

      // Outcome badge
      svg.append("rect").attr("x", p.x + 14).attr("y", PY + 120).attr("width", PW - 28).attr("height", 26).attr("rx", 4)
        .attr("fill", c.bg).attr("stroke", c.stroke);
      svg.append("text").attr("x", cx).attr("y", PY + 137).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", c.text).text(p.data.badge);

      // Bottom short caption
      svg.append("text").attr("x", cx).attr("y", PY + 167).attr("text-anchor", "middle")
        .style("font", "10px var(--sans)").attr("fill", "var(--muted)").text(p.data.note);
    });

    status.attr("class", "status " + ev.statusCls).text(ev.status);
    explain.text(`• ${ev.label.toUpperCase()}: ${ev.why}`);
  }
  render(false);
}

diskFleetView(document.getElementById("disk-viz"));
triangleView(document.getElementById("tri-viz"));
backupThreatView(document.getElementById("backup-viz"));
