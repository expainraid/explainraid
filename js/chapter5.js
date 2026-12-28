// Chapter 5: Failure, Degradation & Rebuild

// --- 5.1 Array lifecycle & failure states ---
function stateView(el) {
  let level = "raid5"; // "raid5" | "raid6"
  let state = "optimal"; // "optimal" | "degraded" | "rebuilding" | "failed"
  let down = 0; // number of failed disks
  let log = ["00:00 — Array optimal (all disks healthy)"];
  let clockH = 0;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const bR5 = bar.append("button").text("RAID 5 (tol = 1)").on("click", () => { level = "raid5"; reset(); });
  const bR6 = bar.append("button").text("RAID 6 (tol = 2)").on("click", () => { level = "raid6"; reset(); });
  const bFail = bar.append("button").text("Fail a disk").on("click", onFail);
  const bReb = bar.append("button").text("Insert spare / Rebuild").on("click", onRebuild);
  const bDone = bar.append("button").text("Finish rebuild").on("click", onFinish);
  bar.append("button").text("Reset").on("click", reset);
  const status = bar.append("span").attr("class", "status");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const tol = () => (level === "raid5" ? 1 : 2);
  const fmtClk = h => `${String(h).padStart(2, "0")}:00`;

  function reset() {
    state = "optimal"; down = 0; clockH = 0;
    log = [`00:00 — ${level.toUpperCase()} optimal (fault tolerance = ${tol()})`];
    render();
  }
  function onFail() {
    if (state === "failed") return;
    clockH += (state === "optimal" ? 0 : 8);
    down += 1;
    if (down > tol()) {
      state = "failed";
      log.push(`${fmtClk(clockH)} — Disk failure #${down} (> ${tol()} tol) → ARRAY FAILED (data loss)`);
    } else if (state === "rebuilding") {
      log.push(`${fmtClk(clockH)} — 2nd failure mid-rebuild → still rebuilding (${down}/${tol()} down, zero margin left)`);
    } else {
      state = "degraded";
      log.push(`${fmtClk(clockH)} — Disk failure #${down} → DEGRADED (${tol() - down} failure margin left)`);
    }
    render();
  }
  function onRebuild() {
    if (state !== "degraded") return;
    clockH += 4;
    state = "rebuilding";
    log.push(`${fmtClk(clockH)} — Spare inserted → REBUILDING ${down} disk(s) (array still vulnerable)`);
    render();
  }
  function onFinish() {
    if (state !== "rebuilding") return;
    clockH += 24;
    down = 0;
    state = "optimal";
    log.push(`${fmtClk(clockH)} — Rebuild complete → OPTIMAL (full redundancy restored)`);
    render();
  }

  function render() {
    bR5.classed("active", level === "raid5");
    bR6.classed("active", level === "raid6");
    bFail.property("disabled", state === "failed");
    bReb.property("disabled", state !== "degraded");
    bDone.property("disabled", state !== "rebuilding");
    svgWrap.html("");

    const W = 680, H = 205;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const defs = svg.append("defs");
    [["arr-muted", "#9a9ea4"], ["arr-fail", "#c92a2a"], ["arr-ok", "#2f9e44"]].forEach(([id, col]) => {
      defs.append("marker").attr("id", id).attr("viewBox", "0 0 10 10").attr("refX", 8).attr("refY", 5)
        .attr("markerWidth", 6).attr("markerHeight", 6).attr("orient", "auto")
        .append("path").attr("d", "M0,1 L9,5 L0,9 z").attr("fill", col);
    });

    const nodes = {
      optimal:    { x: 140, y: 72, label: "OPTIMAL",    sub: `0/${tol()} down`,          col: "var(--rec)" },
      degraded:   { x: 330, y: 72, label: "DEGRADED",   sub: `${Math.max(1, down)}/${tol()} down`, col: "var(--parity)" },
      rebuilding: { x: 525, y: 72, label: "REBUILDING", sub: "copying parity",           col: "var(--data)" },
      failed:     { x: 428, y: 168, label: "FAILED",    sub: `>${tol()} down (loss)`,    col: "var(--fail)" },
    };

    const nw = 128, nh = 46;
    const drawEdge = (d, col, marker, lbl, lx, ly) => {
      svg.append("path").attr("d", d).attr("fill", "none").attr("stroke", col).attr("stroke-width", 1.8)
        .attr("marker-end", `url(#${marker})`);
      svg.append("text").attr("x", lx).attr("y", ly).attr("text-anchor", "middle")
        .style("font", "10.5px var(--mono)").attr("fill", col).text(lbl);
    };

    // Optimal -> Degraded
    drawEdge(`M${140 + nw / 2},${72} L${330 - nw / 2 - 4},${72}`, "#6b6f76", "arr-muted", "disk fails", 235, 62);
    // Degraded -> Rebuilding
    drawEdge(`M${330 + nw / 2},${72} L${525 - nw / 2 - 4},${72}`, "#6b6f76", "arr-muted", "spare / swap", 428, 62);
    // Rebuilding -> Optimal (top arc)
    drawEdge(`M${525},${72 - nh / 2} Q${332},${6} ${140},${72 - nh / 2 - 4}`, "#2f9e44", "arr-ok", "rebuild finishes", 332, 22);
    // Degraded -> Failed
    drawEdge(`M${330 + 18},${72 + nh / 2} L${428 - 22},${168 - nh / 2 - 4}`, "#c92a2a", "arr-fail",
      level === "raid5" ? "2nd fail" : "3rd fail", 342, 128);
    // Rebuilding -> Failed
    drawEdge(`M${525 - 18},${72 + nh / 2} L${428 + 22},${168 - nh / 2 - 4}`, "#c92a2a", "arr-fail",
      level === "raid5" ? "2nd fail mid-rebuild" : "3rd fail mid-rebuild", 542, 128);

    // Draw nodes
    Object.entries(nodes).forEach(([k, nd]) => {
      const active = k === state;
      const g = svg.append("g");
      g.append("rect")
        .attr("x", nd.x - nw / 2).attr("y", nd.y - nh / 2).attr("width", nw).attr("height", nh).attr("rx", 7)
        .attr("fill", active ? nd.col : "#fff")
        .attr("stroke", nd.col).attr("stroke-width", active ? 2.5 : 1.5);
      g.append("text").attr("x", nd.x).attr("y", nd.y - 2).attr("text-anchor", "middle")
        .style("font", "600 12px var(--mono)").attr("fill", active ? "#fff" : nd.col).text(nd.label);
      g.append("text").attr("x", nd.x).attr("y", nd.y + 13).attr("text-anchor", "middle")
        .style("font", "10.5px var(--mono)").attr("fill", active ? "rgba(255,255,255,0.88)" : "var(--muted)")
        .text(k === "degraded" && state !== "degraded" ? `1–${tol()} down` : nd.sub);
    });

    const stCls = state === "optimal" ? "ok" : state === "failed" ? "bad" : "warn";
    status.attr("class", "status " + stCls)
      .text(`${level.toUpperCase()} · ${state.toUpperCase()} (${down} failed)`);
    explain.text(log.slice(-3).join("\n"));
  }
  reset();
}

// --- 5.2 Rebuild time, foreground contention & hot spares ---
function rebuildView(el) {
  let sizeTB = 16, drive = "hdd", fgPct = 30, hotSpare = true;
  const DRIVES = {
    hdd:  { name: "HDD (180 MB/s)",      seq: 180,  hdd: true },
    sata: { name: "SATA SSD (450 MB/s)", seq: 450,  hdd: false },
    nvme: { name: "NVMe (2500 MB/s)",    seq: 2500, hdd: false },
  };

  const root = d3.select(el);
  const ctl = root.append("div").attr("class", "tree-controls");

  const sGrp = ctl.append("span").attr("class", "tree-lvl");
  sGrp.append("span").attr("class", "lvl-tag").text("Disk size");
  const sIn = sGrp.append("input").attr("type", "range").attr("min", 2).attr("max", 24).attr("step", 2).property("value", sizeTB)
    .style("width", "90px").on("input", function () { sizeTB = +this.value; render(); });
  const sOut = sGrp.append("span").style("font-weight", "600");

  const dGrp = ctl.append("span").attr("class", "tree-lvl");
  dGrp.append("span").attr("class", "lvl-tag").text("Drive");
  const dSel = dGrp.append("select").on("change", function () { drive = this.value; render(); });
  Object.entries(DRIVES).forEach(([k, v]) => dSel.append("option").attr("value", k).property("selected", k === drive).text(v.name));

  const fGrp = ctl.append("span").attr("class", "tree-lvl");
  fGrp.append("span").attr("class", "lvl-tag").text("Live I/O load");
  const fIn = fGrp.append("input").attr("type", "range").attr("min", 0).attr("max", 80).attr("step", 10).property("value", fgPct)
    .style("width", "90px").on("input", function () { fgPct = +this.value; render(); });
  const fOut = fGrp.append("span").style("font-weight", "600");

  const spGrp = ctl.append("span").attr("class", "tree-lvl");
  spGrp.append("span").attr("class", "lvl-tag").text("Spare");
  const spSel = spGrp.append("select").on("change", function () { hotSpare = this.value === "hot"; render(); });
  spSel.append("option").attr("value", "hot").text("Hot spare (0 h wait)");
  spSel.append("option").attr("value", "manual").text("Manual swap (12 h wait)");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const fmtH = h => h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${h.toFixed(0)} h (${(h / 24).toFixed(1)} d)`;

  function render() {
    sOut.text(`${sizeTB} TB`);
    fOut.text(`${fgPct}%`);
    svgWrap.html("");

    const drv = DRIVES[drive];
    const fg = fgPct / 100;
    // HDDs suffer severe seek penalty when mixing random foreground I/O with sequential rebuild
    const seekFactor = drv.hdd ? Math.max(0.22, 1 - 0.85 * fg) : 1;
    const effRate = Math.max(10, drv.seq * (1 - fg) * seekFactor);
    const idealH = (sizeTB * 1e6) / (drv.seq * 3600);
    const rebuildH = (sizeTB * 1e6) / (effRate * 3600);
    const waitH = hotSpare ? 0 : 12;
    const totalH = waitH + rebuildH;

    const W = 680, H = 152, LEFT = 116, RIGHT = 18;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const maxH = Math.max(totalH * 1.15, 24);
    const x = d3.scaleLinear().domain([0, maxH]).range([LEFT, W - RIGHT]);

    // Row 1: Ideal idle rebuild
    const y1 = 22, BH = 24;
    svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y1 + 16).attr("text-anchor", "end").text("Idle lab");
    svg.append("rect").attr("x", LEFT).attr("y", y1).attr("width", Math.max(4, x(idealH) - LEFT)).attr("height", BH)
      .attr("rx", 3).attr("fill", "var(--rec)").attr("opacity", 0.8);
    svg.append("text").attr("x", x(idealH) + 8).attr("y", y1 + 16).style("font", "11.5px var(--mono)").attr("fill", "var(--ink)")
      .text(`${fmtH(idealH)} @ ${drv.seq} MB/s`);

    // Row 2: Production vulnerable window (wait + rebuild)
    const y2 = 62;
    svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y2 + 16).attr("text-anchor", "end").text("Production");
    if (waitH > 0) {
      const ww = Math.max(4, x(waitH) - LEFT);
      svg.append("rect").attr("x", LEFT).attr("y", y2).attr("width", ww).attr("height", BH)
        .attr("rx", 3).attr("fill", "var(--fail)").attr("opacity", 0.85);
      if (ww > 48) {
        svg.append("text").attr("x", LEFT + ww / 2).attr("y", y2 + 16).attr("text-anchor", "middle")
          .style("font", "10.5px var(--mono)").attr("fill", "#fff").text("swap 12h");
      }
    }
    const rw = Math.max(4, x(totalH) - x(waitH));
    svg.append("rect").attr("x", x(waitH)).attr("y", y2).attr("width", rw).attr("height", BH)
      .attr("rx", 3).attr("fill", "var(--parity)");
    if (rw > 64) {
      svg.append("text").attr("x", x(waitH) + rw / 2).attr("y", y2 + 16).attr("text-anchor", "middle")
        .style("font", "10.5px var(--mono)").attr("fill", "#fff").text(`rebuild ${fmtH(rebuildH)}`);
    }

    // Total MTTR callout
    svg.append("line").attr("x1", x(totalH)).attr("x2", x(totalH)).attr("y1", y2 - 4).attr("y2", y2 + BH + 14)
      .attr("stroke", "var(--fail)").attr("stroke-dasharray", "3 2");
    svg.append("text").attr("x", Math.min(W - RIGHT, x(totalH))).attr("y", y2 + BH + 26)
      .attr("text-anchor", x(totalH) > W - 140 ? "end" : "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--fail)")
      .text(`Total vulnerable window (MTTR): ${fmtH(totalH)}`);

    // Axis ticks
    x.ticks(5).forEach(tk => {
      svg.append("text").attr("class", "stripe-label").attr("x", x(tk)).attr("y", H - 6)
        .attr("text-anchor", "middle").text(`${tk}h`);
    });

    const slowdown = (rebuildH / idealH).toFixed(1);
    explain.text(
      `Effective rebuild speed: ${Math.round(effRate)} MB/s (${slowdown}× slower than idle ${drv.seq} MB/s${drv.hdd && fgPct > 0 ? " due to HDD seek contention" : ""}).\n` +
      `Vulnerable window = ${waitH} h replacement wait + ${fmtH(rebuildH)} rebuild = ${fmtH(totalH)} total exposure.`
    );
  }
  render();
}

// --- 5.3 URE math during rebuild ---
function ureView(el) {
  let n = 8, sizeTB = 16, ureExp = 14; // 10^-14

  const root = d3.select(el);
  const ctl = root.append("div").attr("class", "tree-controls");

  const nGrp = ctl.append("span").attr("class", "tree-lvl");
  nGrp.append("span").attr("class", "lvl-tag").text("Disks");
  const nIn = nGrp.append("input").attr("type", "range").attr("min", 2).attr("max", 12).attr("step", 1).property("value", n)
    .style("width", "90px").on("input", function () { n = +this.value; render(); });
  const nOut = nGrp.append("span").style("font-weight", "600");

  const sGrp = ctl.append("span").attr("class", "tree-lvl");
  sGrp.append("span").attr("class", "lvl-tag").text("Disk size");
  const sIn = sGrp.append("input").attr("type", "range").attr("min", 1).attr("max", 24).attr("step", 1).property("value", sizeTB)
    .style("width", "90px").on("input", function () { sizeTB = +this.value; render(); });
  const sOut = sGrp.append("span").style("font-weight", "600");

  const uGrp = ctl.append("span").attr("class", "tree-lvl");
  uGrp.append("span").attr("class", "lvl-tag").text("URE rate");
  const uSel = uGrp.append("select").on("change", function () { ureExp = +this.value; render(); });
  [
    [14, "1 per 10¹⁴ bits (consumer HDD)"],
    [15, "1 per 10¹⁵ bits (enterprise HDD)"],
    [16, "1 per 10¹⁶ bits (enterprise SSD)"],
  ].forEach(([v, lbl]) => uSel.append("option").attr("value", v).property("selected", v === ureExp).text(lbl));

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function bestGroups(total, minG) {
    for (let s = 2; s * minG <= total; s++) {
      if (total % s === 0 && total / s >= minG) return [s, total / s];
    }
    return null;
  }

  function pCleanDual(disksRead, tb, rate) {
    // Probability no stripe suffers >= 2 UREs across disksRead 4 KB sectors
    const pSec = 4096 * 8 * rate;
    const stripes = (tb * 1e12) / 4096;
    const pairs = (disksRead * (disksRead - 1)) / 2;
    return Math.exp(-stripes * pairs * pSec * pSec);
  }

  function render() {
    nOut.text(n);
    sOut.text(`${sizeTB} TB`);
    svgWrap.html("");

    const rate = Math.pow(10, -ureExp);
    const bitsPerDisk = sizeTB * 8e12;
    const g50 = bestGroups(n, 3), g60 = bestGroups(n, 4);

    const rows = [
      { name: "RAID 1 (mirror)", ok: n >= 2, req: "needs ≥ 2 disks", disksRead: 1, p: Math.exp(-1 * bitsPerDisk * rate) },
      { name: "RAID 5", ok: n >= 3, req: "needs ≥ 3 disks", disksRead: n - 1, p: n >= 3 ? Math.exp(-(n - 1) * bitsPerDisk * rate) : null },
      {
        name: g50 ? `RAID 50 (${g50[0]}×${g50[1]})` : "RAID 50", ok: !!g50, req: "needs ≥ 2 groups of ≥ 3 disks",
        disksRead: g50 ? g50[1] - 1 : 0, p: g50 ? Math.exp(-(g50[1] - 1) * bitsPerDisk * rate) : null,
      },
      { name: "RAID 6", ok: n >= 4, req: "needs ≥ 4 disks", disksRead: n - 2, p: n >= 4 ? pCleanDual(n - 2, sizeTB, rate) : null },
      {
        name: g60 ? `RAID 60 (${g60[0]}×${g60[1]})` : "RAID 60", ok: !!g60, req: "needs ≥ 2 groups of ≥ 4 disks",
        disksRead: g60 ? g60[1] - 2 : 0, p: g60 ? pCleanDual(g60[1] - 2, sizeTB, rate) : null,
      },
    ];

    const W = 680, LEFT = 132, RIGHT = 136, TOP = 12, ROW = 34, BH = 20;
    const H = TOP + rows.length * ROW + 8;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, 1]).range([LEFT, W - RIGHT]);

    rows.forEach((r, i) => {
      const y = TOP + i * ROW;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y + 14)
        .attr("text-anchor", "end").text(r.name);
      if (!r.ok) {
        svg.append("text").attr("x", LEFT).attr("y", y + 14).style("font", "11.5px var(--mono)").attr("fill", "var(--muted)")
          .text(`not possible (${r.req})`);
        return;
      }
      const col = r.p >= 0.9 ? "var(--rec)" : r.p >= 0.5 ? "var(--parity)" : "var(--fail)";
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", Math.max(2, x(r.p) - LEFT))
        .attr("height", BH).attr("rx", 3).attr("fill", col);
      const pctStr = r.p > 0.9999 ? ">99.99%" : r.p < 0.001 ? "<0.1%" : `${(r.p * 100).toFixed(1)}%`;
      svg.append("text").attr("x", x(r.p) + 8).attr("y", y + 14).style("font", "11.5px var(--mono)").attr("fill", "var(--ink)")
        .text(`${pctStr} (${r.disksRead}d read)`);
    });

    const r5 = rows[1], r50 = rows[2];
    const r5TB = (n - 1) * sizeTB;
    const r5Msg = r5.ok
      ? `RAID 5 must read ${r5TB} TB (${(r5TB * 8 / 100).toFixed(1)} × 10¹⁴ bits) cleanly → P(clean) = ${r5.p < 0.001 ? "<0.1%" : (r5.p * 100).toFixed(1) + "%"}.`
      : `On 2 disks only RAID 1 applies (reads ${sizeTB} TB → P(clean) = ${(rows[0].p * 100).toFixed(1)}%).`;
    const r50Msg = r50.ok
      ? `\nRAID 50 (${g50[0]}×${g50[1]}) only rebuilds one ${g50[1]}-disk group (${r50.disksRead * sizeTB} TB read) → P(clean) = ${(r50.p * 100).toFixed(1)}%, while RAID 6/60 absorb single UREs (>99.99%).`
      : `\nRAID 6 absorbs any single URE using its second parity, keeping P(clean) > 99.99%.`;
    explain.text(r5Msg + (r5.ok ? r50Msg : ""));
  }
  render();
}

// --- 5.4 Rebuild-window risk & MTTDL (and why it lies) ---
function mttdlView(el) {
  let n = 8, mttrH = 24, afrPct = 2, corrK = 3;

  const root = d3.select(el);
  const ctl = root.append("div").attr("class", "tree-controls");

  const mkSlider = (label, min, max, step, val, fmt, onChg) => {
    const g = ctl.append("span").attr("class", "tree-lvl");
    g.append("span").attr("class", "lvl-tag").text(label);
    const inp = g.append("input").attr("type", "range").attr("min", min).attr("max", max).attr("step", step).property("value", val)
      .style("width", "78px").on("input", function () { onChg(+this.value); render(); });
    const out = g.append("span").style("font-weight", "600").text(fmt(val));
    return { inp, out, fmt };
  };

  const nCtl = mkSlider("Disks", 4, 12, 1, n, v => v, v => { n = v; });
  const rCtl = mkSlider("MTTR", 2, 72, 2, mttrH, v => `${v}h`, v => { mttrH = v; });
  const aCtl = mkSlider("AFR", 1, 5, 1, afrPct, v => `${v}%`, v => { afrPct = v; });

  const kGrp = ctl.append("span").attr("class", "tree-lvl");
  kGrp.append("span").attr("class", "lvl-tag").text("Stress k");
  const kSel = kGrp.append("select").on("change", function () { corrK = +this.value; render(); });
  [
    [1, "1× (independent)"],
    [3, "3× (rebuild load)"],
    [10, "10× (batch / shock)"],
  ].forEach(([v, lbl]) => kSel.append("option").attr("value", v).property("selected", v === corrK).text(lbl));

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  const fmtYears = yr => yr >= 10000 ? `${(yr / 1000).toFixed(0)}k yr` : yr >= 100 ? `${Math.round(yr)} yr` : `${yr.toFixed(1)} yr`;

  function render() {
    nCtl.out.text(n);
    rCtl.out.text(`${mttrH}h`);
    aCtl.out.text(`${afrPct}%`);
    svgWrap.html("");

    const mtbfH = 8760 / (afrPct / 100);
    // RAID 5 MTTDL in years as function of MTTR (hours) and correlation k
    const mttdlR5Yr = (h, k) => (mtbfH * mtbfH) / (n * (n - 1) * k * h) / 8760;
    const p2 = (h, k) => 1 - Math.exp(-((n - 1) * k * h) / mtbfH);

    const W = 680, H = 218, LEFT = 66, RIGHT = 24, TOP = 20, BOT = 40;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const xs = d3.range(2, 74, 2);
    const x = d3.scaleLinear().domain([2, 72]).range([LEFT, W - RIGHT]);
    const yMax = Math.max(mttdlR5Yr(2, 1), 100);
    const yMin = Math.max(1, mttdlR5Yr(72, 10) * 0.5);
    const y = d3.scaleLog().domain([yMin, yMax]).range([H - BOT, TOP]).clamp(true);

    // Horizontal log gridlines
    [1, 10, 100, 1000, 10000, 100000].filter(t => t >= yMin && t <= yMax).forEach(tk => {
      svg.append("line").attr("x1", LEFT).attr("x2", W - RIGHT).attr("y1", y(tk)).attr("y2", y(tk)).attr("stroke", "#ecebe5");
      svg.append("text").attr("class", "stripe-label").attr("x", LEFT - 8).attr("y", y(tk) + 4)
        .attr("text-anchor", "end").text(tk >= 1000 ? `${tk / 1000}k yr` : `${tk} yr`);
    });
    // X axis
    [2, 12, 24, 36, 48, 60, 72].forEach(tk => {
      svg.append("text").attr("class", "stripe-label").attr("x", x(tk)).attr("y", H - 20)
        .attr("text-anchor", "middle").text(`${tk}h`);
    });
    svg.append("text").attr("x", (LEFT + W - RIGHT) / 2).attr("y", H - 5)
      .attr("text-anchor", "middle").style("font", "10.5px var(--sans)").attr("fill", "var(--muted)")
      .text("Rebuild window (MTTR)");

    const line = k => d3.line().x(h => x(h)).y(h => y(mttdlR5Yr(h, k)))(xs);

    // Independent curve (dashed)
    svg.append("path").attr("d", line(1)).attr("fill", "none")
      .attr("stroke", "var(--data)").attr("stroke-width", 2).attr("stroke-dasharray", "5 4");
    // Correlated curve (solid)
    if (corrK > 1) {
      svg.append("path").attr("d", line(corrK)).attr("fill", "none")
        .attr("stroke", "var(--fail)").attr("stroke-width", 2.4);
    }

    // Selected MTTR marker
    const curInd = mttdlR5Yr(mttrH, 1);
    const curCor = mttdlR5Yr(mttrH, corrK);
    svg.append("line").attr("x1", x(mttrH)).attr("x2", x(mttrH)).attr("y1", TOP).attr("y2", H - BOT)
      .attr("stroke", "var(--muted)").attr("stroke-dasharray", "2 2");
    svg.append("circle").attr("cx", x(mttrH)).attr("cy", y(curInd)).attr("r", 4.5).attr("fill", "var(--data)");
    if (corrK > 1) {
      svg.append("circle").attr("cx", x(mttrH)).attr("cy", y(curCor)).attr("r", 4.5).attr("fill", "var(--fail)");
    }

    // Inline legend top-right
    svg.append("text").attr("x", W - RIGHT).attr("y", TOP + 2).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--data)")
      .text(`--- Independent (1×): ${fmtYears(curInd)}`);
    if (corrK > 1) {
      svg.append("text").attr("x", W - RIGHT).attr("y", TOP + 16).attr("text-anchor", "end")
        .style("font", "600 11px var(--mono)").attr("fill", "var(--fail)")
        .text(`——— Correlated (${corrK}×): ${fmtYears(curCor)}`);
    }

    const p2Ind = (p2(mttrH, 1) * 100).toFixed(2);
    const p2Cor = (p2(mttrH, corrK) * 100).toFixed(2);
    explain.text(
      `RAID 5 on ${n} disks (AFR ${afrPct}% → MTBF ${Math.round(mtbfH / 1000)}k h, MTTR ${mttrH} h):\n` +
      `P(2nd disk fails during rebuild) = ${p2Ind}% independent vs ${p2Cor}% at ${corrK}× correlated stress — MTTDL drops from ${fmtYears(curInd)} to ${fmtYears(curCor)}.`
    );
  }
  render();
}

stateView(document.getElementById("state-viz"));
rebuildView(document.getElementById("rebuild-viz"));
ureView(document.getElementById("ure-viz"));
mttdlView(document.getElementById("mttdl-viz"));
