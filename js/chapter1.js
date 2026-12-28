import { gfMul, gfPow2, xor, qSyndrome } from "./gf.js";
import { hex, rnd } from "./layouts.js";

// --- 1.1 Logical Block Address -> Physical Disk mapper ---
function lbaView(el) {
  let mode = "stripe", sel = 5;
  const n = 4, blocksPerDisk = 3;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const modes = [
    ["stripe", "Striped (round-robin)"],
    ["linear", "Linear (JBOD)"],
    ["mirror", "Mirrored (2 pairs)"],
  ];
  const btns = modes.map(([k, label]) =>
    bar.append("button").text(label).on("click", () => { mode = k; sel = Math.min(sel, maxLba() - 1); render(); })
  );
  const legend = root.append("div").attr("class", "legend");
  const svgWrap = root.append("div");
  const explain = root.append("div").attr("class", "explain");

  const maxLba = () => (mode === "mirror" ? 6 : 12);
  function mapLba(k) {
    if (mode === "linear") return [{ d: Math.floor(k / blocksPerDisk), off: k % blocksPerDisk, mirror: false }];
    if (mode === "stripe") return [{ d: k % n, off: Math.floor(k / n), mirror: false }];
    // Mirrored 2 pairs: pair 0 = disks 0,1; pair 1 = disks 2,3
    const pair = k % 2, off = Math.floor(k / 2);
    return [
      { d: pair * 2, off, mirror: false },
      { d: pair * 2 + 1, off, mirror: true },
    ];
  }

  function render() {
    btns.forEach((b, i) => b.classed("active", modes[i][0] === mode));
    const items = mode === "mirror"
      ? [["data", "logical / primary"], ["mirror", "mirror copy"]]
      : [["data", "data block"]];
    legend.selectAll("span").data(items).join("span").html(([c, l]) => `<i class="sw ${c}"></i>${l}`);

    svgWrap.html("");
    const total = maxLba();
    const W = 700, H = 265;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Logical strip on top
    const LW = Math.min(54, (W - 24) / total - 4), LGAP = 4;
    const stripW = total * LW + (total - 1) * LGAP, lx0 = (W - stripW) / 2;
    svg.append("text").attr("class", "group-outer").attr("x", W / 2).attr("y", 14).attr("text-anchor", "middle")
      .text(`logical address space (what the OS sees: LBA 0 … LBA ${total - 1})`);

    const lx = k => lx0 + k * (LW + LGAP);
    const ly = 24, LH = 32;

    // Physical disks below
    const DW = 112, DGAP = 28, CH = 30, VGAP = 6, PY = 132;
    const dx0 = (W - (n * DW + (n - 1) * DGAP)) / 2;
    const dx = d => dx0 + d * (DW + DGAP);
    const py = off => PY + off * (CH + VGAP);

    // Connectors for selected LBA (drawn behind cells)
    const targets = mapLba(sel);
    const links = svg.append("g");
    targets.forEach(t => {
      const x1 = lx(sel) + LW / 2, y1 = ly + LH;
      const x2 = dx(t.d) + DW / 2, y2 = py(t.off);
      const midY = (y1 + y2) / 2;
      links.append("path")
        .attr("d", `M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}`)
        .attr("fill", "none").attr("stroke", t.mirror ? "var(--mirror)" : "var(--parity)")
        .attr("stroke-width", 2.5).attr("stroke-dasharray", t.mirror ? "5 3" : null);
    });

    // Logical cells
    for (let k = 0; k < total; k++) {
      const g = svg.append("g").attr("class", "cell selectable" + (k === sel ? " sel" : ""))
        .attr("transform", `translate(${lx(k)},${ly})`)
        .on("click", () => { sel = k; render(); });
      g.append("rect").attr("width", LW).attr("height", LH).attr("fill", k === sel ? "var(--parity)" : "var(--data)");
      g.append("text").attr("x", LW / 2).attr("y", 20).style("font-size", "11px").text(`LBA ${k}`);
    }

    // Physical disks & cells
    for (let d = 0; d < n; d++) {
      const dg = svg.append("g").attr("transform", `translate(${dx(d)},${PY - 26})`);
      dg.append("rect").attr("class", "disk-body").attr("x", -5).attr("y", 0)
        .attr("width", DW + 10).attr("height", 26 + blocksPerDisk * (CH + VGAP) + 6).attr("rx", 6);
      dg.append("text").attr("class", "disk-label").attr("x", DW / 2).attr("y", 17)
        .attr("text-anchor", "middle").text(`disk ${d}`);
    }

    // Fill physical cells by scanning all LBAs
    for (let k = 0; k < total; k++) {
      mapLba(k).forEach(t => {
        const isSel = k === sel;
        const cg = svg.append("g").attr("class", "cell" + (isSel ? " hl" : ""))
          .attr("transform", `translate(${dx(t.d)},${py(t.off)})`)
          .style("cursor", "pointer").on("click", () => { sel = k; render(); });
        cg.append("rect").attr("width", DW).attr("height", CH)
          .attr("fill", isSel ? "var(--parity)" : t.mirror ? "var(--mirror)" : "var(--data)")
          .attr("opacity", isSel ? 1 : 0.78);
        cg.append("text").attr("x", DW / 2).attr("y", 14).style("font-size", "11px")
          .text(t.mirror ? `LBA ${k}′` : `LBA ${k}`);
        cg.append("text").attr("class", "sub").attr("x", DW / 2).attr("y", 25).style("font-size", "9px")
          .text(`off ${t.off}`);
      });
    }

    const formula = mode === "stripe"
      ? `disk = ${sel} % ${n} = ${targets[0].d},  offset = ⌊${sel} / ${n}⌋ = ${targets[0].off}`
      : mode === "linear"
        ? `disk = ⌊${sel} / ${blocksPerDisk}⌋ = ${targets[0].d},  offset = ${sel} % ${blocksPerDisk} = ${targets[0].off}`
        : `pair = ${sel} % 2 = ${sel % 2} (disks ${targets[0].d} & ${targets[1].d}),  offset = ⌊${sel} / 2⌋ = ${targets[0].off}`;
    const dest = targets.map(t => `(disk ${t.d}, off ${t.off})`).join(" and ");
    explain.text(`LBA ${sel} → ${dest}\nRule: ${formula}`);
  }
  render();
}

// --- 1.2 Striping: file split across N disks with chunk size selector ---
function stripeView(el) {
  const fileKB = 256, n = 4;
  let chunkKB = 64, animTimer = null;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const chunkOpts = [16, 32, 64, 128, 256];
  const btns = chunkOpts.map(sz =>
    bar.append("button").text(`${sz} KB`).on("click", () => { chunkKB = sz; render(false); })
  );
  bar.append("button").text("Animate write ▸").on("click", () => render(true));
  const status = bar.append("span").attr("class", "status");
  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "file chunk"]]).join("span")
    .html(([c, l]) => `<i class="sw ${c}"></i>${l}`);
  const svgWrap = root.append("div");
  const explain = root.append("div").attr("class", "explain");

  function render(animate) {
    if (animTimer) { clearTimeout(animTimer); animTimer = null; }
    btns.forEach((b, i) => b.classed("active", chunkOpts[i] === chunkKB));
    const numChunks = fileKB / chunkKB;
    const rows = Math.max(1, Math.ceil(numChunks / n));
    const disksUsed = Math.min(n, numChunks);
    const fullStripeKB = n * chunkKB;

    svgWrap.html("");
    const CW = 112, GAP = 16, CH = 32, VGAP = 6, TOP = 34, LEFT = 62;
    const W = LEFT + n * CW + (n - 1) * GAP + 10, H = TOP + rows * (CH + VGAP) + 12;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d => LEFT + d * (CW + GAP), y = s => TOP + s * (CH + VGAP);

    for (let s = 0; s < rows; s++) {
      svg.append("text").attr("class", "stripe-label").attr("x", 0).attr("y", y(s) + CH / 2 + 4).text(`stripe ${s}`);
    }
    for (let d = 0; d < n; d++) {
      const dg = svg.append("g").attr("transform", `translate(${x(d)},0)`);
      dg.append("rect").attr("class", "disk-body").attr("x", -5).attr("y", 0)
        .attr("width", CW + 10).attr("height", H - 4).attr("rx", 6);
      dg.append("text").attr("class", "disk-label").attr("x", CW / 2).attr("y", 20)
        .attr("text-anchor", "middle").text(`disk ${d}`);
    }

    const stripeRects = Array.from({ length: rows }, () => []);
    for (let c = 0; c < numChunks; c++) {
      const d = c % n, s = Math.floor(c / n);
      const startKB = c * chunkKB, endKB = startKB + chunkKB;
      const g = svg.append("g").attr("class", "cell").attr("transform", `translate(${x(d)},${y(s)})`);
      if (animate) g.append("rect").attr("width", CW).attr("height", CH).attr("fill", "#e8e6de");
      const barRect = g.append("rect").attr("width", animate ? 0 : CW).attr("height", CH).attr("fill", "var(--data)");
      g.append("text").attr("x", CW / 2).attr("y", 14).style("font-size", "11px").text(`chunk ${c}`);
      g.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 26).style("font-size", "9px")
        .text(`${startKB}–${endKB} KB`);
      stripeRects[s].push(barRect);
    }

    if (animate) {
      // Duration proportional to chunk size: 256 KB on 1 disk takes 4x longer than 4x 64 KB in parallel.
      const dur = Math.round((chunkKB / 256) * 1600);
      const gap = rows > 1 ? 140 : 0;
      let s = 0;
      const runStripe = () => {
        if (s >= rows) return;
        const idx = s;
        stripeRects[idx].forEach(r => r.transition().duration(dur).ease(d3.easeLinear).attr("width", CW));
        s++;
        if (s < rows) animTimer = setTimeout(runStripe, dur + gap);
      };
      runStripe();
    }

    status.attr("class", "status " + (disksUsed === n ? "ok" : "warn"))
      .text(`${disksUsed}/${n} disks active`);
    explain.text(`256 KB file with ${chunkKB} KB chunks across ${n} disks (full stripe = ${fullStripeKB} KB):\n` +
      `${numChunks} chunk(s), ${rows} stripe(s) touched, ${disksUsed}× parallelism for this file.` +
      (disksUsed === 1
        ? "\nEntire file lands on disk 0: zero parallelism for one file, but concurrent requests to other files don't collide."
        : chunkKB === 16
          ? "\nSmall chunks engage all disks even for modest I/Os, at the cost of more disk seeks for random small reads."
          : "\nAll 4 disks transfer in parallel — sequential throughput scales up to 4× a single disk."));
  }
  render(false);
}

// --- 1.3 Mirroring: fan-out write & load-balanced read ---
function mirrorView(el) {
  let k = 3, readRR = 0, wIdx = 0;
  const failed = new Set();
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  bar.append("button").text("Write LBA").on("click", doWrite);
  bar.append("button").text("Read LBA").on("click", doRead);
  const reset = bar.append("button").text("Restore disks").on("click", () => { failed.clear(); render(); });
  const kSel = bar.append("label").attr("class", "inline-ctl").text("Copies ")
    .append("select").on("change", function () { k = +this.value; failed.clear(); render(); });
  kSel.selectAll("option").data([2, 3]).join("option").attr("value", d => d).property("selected", d => d === k).text(d => `${d}-way`);

  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "primary copy"], ["mirror", "mirror copy"]]).join("span")
    .html(([c, l]) => `<i class="sw ${c}"></i>${l}`);

  const svgWrap = root.append("div");
  const explain = root.append("div").attr("class", "explain");

  let vals = [0x4a, 0x91, 0xc3];
  let arrowG, pktG, linkPts, cellGs;

  function render(keepExplain) {
    svgWrap.html("");
    const W = 560, H = 225, DW = 104, DGAP = 36, CH = 28, VGAP = 5, DY = 102;
    const dx0 = (W - (k * DW + (k - 1) * DGAP)) / 2;
    const dx = d => dx0 + d * (DW + DGAP);
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Host node
    svg.append("rect").attr("x", W / 2 - 58).attr("y", 8).attr("width", 116).attr("height", 30).attr("rx", 5)
      .attr("fill", "var(--ink)");
    svg.append("text").attr("x", W / 2).attr("y", 27).attr("text-anchor", "middle")
      .attr("fill", "var(--bg)").style("font", "600 12px var(--mono)").text("OS / Host");

    arrowG = svg.append("g");
    pktG = svg.append("g").style("pointer-events", "none");
    linkPts = [];
    cellGs = [];

    for (let d = 0; d < k; d++) {
      const isF = failed.has(d);
      const x1 = W / 2, y1 = 38, x2 = dx(d) + DW / 2, y2 = DY - 18;
      linkPts[d] = { x1, y1, x2, y2 };
      arrowG.append("line").attr("class", `mlink mlink-${d}`)
        .attr("x1", x1).attr("y1", y1).attr("x2", x2).attr("y2", y2)
        .attr("stroke", isF ? "#e5c5c5" : "var(--line)").attr("stroke-width", 2)
        .attr("stroke-dasharray", isF ? "4 3" : null);

      const dg = svg.append("g").attr("class", "disk" + (isF ? " failed" : ""))
        .attr("transform", `translate(${dx(d)},${DY - 18})`)
        .on("click", () => { failed.has(d) ? failed.delete(d) : failed.add(d); render(); });
      dg.append("rect").attr("class", "disk-body").attr("x", -4).attr("y", 0)
        .attr("width", DW + 8).attr("height", 24 + vals.length * (CH + VGAP) + 8).attr("rx", 6);
      dg.append("text").attr("class", "disk-label").attr("x", DW / 2).attr("y", 16)
        .attr("text-anchor", "middle").text(`disk ${d}`);

      for (let s = 0; s < vals.length; s++) {
        const cg = svg.append("g").attr("class", "cell")
          .attr("transform", `translate(${dx(d)},${DY + 6 + s * (CH + VGAP)})`).style("pointer-events", "none");
        cg.append("rect").attr("width", DW).attr("height", CH)
          .attr("fill", isF ? "#ebe9e2" : d === 0 ? "var(--data)" : "var(--mirror)");
        cg.append("text").attr("x", DW / 2).attr("y", 13).style("font-size", "10.5px")
          .attr("fill", isF ? "var(--muted)" : "#fff").text(`LBA ${s}`);
        cg.append("text").attr("class", "sub").attr("x", DW / 2).attr("y", 24).style("font-size", "9px")
          .attr("fill", isF ? "var(--muted)" : "#fff").text(isF ? "offline" : hex(vals[s]));
        cellGs.push({ d, s, cg });
      }
      if (isF) {
        const xm = svg.append("g").attr("class", "xm").attr("transform", `translate(${dx(d)},${DY - 18})`);
        xm.selectAll("line").data([[2, DW - 2], [DW - 2, 2]]).join("line").attr("class", "xmark")
          .attr("x1", a => a[0]).attr("y1", 20).attr("x2", a => a[1]).attr("y2", 24 + vals.length * (CH + VGAP));
      }
    }

    reset.attr("disabled", failed.size ? null : true);
    if (!keepExplain) {
      const alive = k - failed.size;
      explain.text(alive === 0
        ? "All copies failed: data unavailable."
        : `${k}-way mirror (${alive} healthy). Usable capacity: 1/${k} (${Math.round(100 / k)}%). Press Write or Read, or click a disk to fail it.`);
    }
  }

  function pulseLink(d, s, dir, color) {
    arrowG.select(`.mlink-${d}`).interrupt()
      .attr("stroke", color).attr("stroke-width", 3.5)
      .transition().duration(800).attr("stroke", "var(--line)").attr("stroke-width", 2);

    const { x1, y1, x2, y2 } = linkPts[d];
    const [sx, sy, ex, ey] = dir === "write" ? [x1, y1, x2, y2] : [x2, y2, x1, y1];
    const deg = Math.atan2(ey - sy, ex - sx) * 180 / Math.PI;
    pktG.append("polygon").attr("points", "-7,-5 7,0 -7,5").attr("fill", color)
      .attr("transform", `translate(${sx},${sy}) rotate(${deg})`)
      .transition().duration(550).ease(d3.easeCubicOut)
      .attr("transform", `translate(${ex},${ey}) rotate(${deg})`)
      .transition().duration(180).attr("opacity", 0).remove();

    const cell = cellGs.find(c => c.d === d && c.s === s);
    if (cell) {
      cell.cg.select("rect").interrupt()
        .style("stroke", color).style("stroke-width", "3.5px")
        .transition().duration(850).style("stroke-width", "0px")
        .on("end", function () { d3.select(this).style("stroke", null).style("stroke-width", null); });
    }
  }

  function doWrite() {
    const alive = d3.range(k).filter(d => !failed.has(d));
    if (!alive.length) return explain.text("All mirrors failed: write refused.");
    const s = wIdx++ % vals.length, v = rnd();
    vals[s] = v;
    render(true);
    alive.forEach(d => pulseLink(d, s, "write", "var(--ink)"));
    explain.text(`Write LBA ${s} ← ${hex(v)}: fanned out to ${alive.length} healthy mirror(s) in parallel (disk ${alive.join(", ")}).`);
  }

  function doRead() {
    const alive = d3.range(k).filter(d => !failed.has(d));
    if (!alive.length) return explain.text("All mirrors failed: read impossible.");
    const d = alive[readRR++ % alive.length], s = readRR % vals.length;
    render(true);
    pulseLink(d, s, "read", "var(--rec)");
    explain.text(`Read LBA ${s} (= ${hex(vals[s])}): served by disk ${d} alone. Round-robin across ${alive.length} surviving copy/copies.`);
  }
  render();
}

// --- 1.4 Parity: interactive 8-bit XOR grid ---
function xorBitGrid(el) {
  const bytes = [0x53, 0x9a, 0x2c]; // D0, D1, D2
  let failedDisk = -1; // -1 none, 0..2 data, 3 parity
  let lastCol = -1;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  bar.append("button").text("Randomize bytes").on("click", () => {
    for (let i = 0; i < 3; i++) bytes[i] = rnd();
    lastCol = -1; render();
  });
  const reset = bar.append("button").text("Restore disk").on("click", () => { failedDisk = -1; render(); });
  const status = bar.append("span").attr("class", "status");
  const legend = root.append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "data bit (click to flip)"], ["parity", "parity bit P"], ["rec", "reconstructed bit"]]).join("span")
    .html(([c, l]) => `<i class="sw ${c}"></i>${l}`);

  const svgWrap = root.append("div");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    svgWrap.html("");
    const P = bytes[0] ^ bytes[1] ^ bytes[2];
    const rows = [
      { label: "D0", val: bytes[0], type: "D" },
      { label: "D1", val: bytes[1], type: "D" },
      { label: "D2", val: bytes[2], type: "D" },
      { label: "P", val: P, type: "P" },
    ];
    const BW = 42, BGAP = 6, BH = 34, VGAP = 8, LEFT = 78, TOP = 26;
    const W = LEFT + 8 * (BW + BGAP) + 84, H = TOP + 4 * (BH + VGAP) + 12;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Bit column headers (bit 7 .. bit 0)
    for (let b = 0; b < 8; b++) {
      svg.append("text").attr("class", "stripe-label")
        .attr("x", LEFT + b * (BW + BGAP) + BW / 2).attr("y", 16).attr("text-anchor", "middle")
        .text(`b${7 - b}`);
    }

    // Highlight last flipped column
    if (lastCol >= 0) {
      svg.append("rect").attr("x", LEFT + lastCol * (BW + BGAP) - 3).attr("y", TOP - 4)
        .attr("width", BW + 6).attr("height", 4 * (BH + VGAP) - 2).attr("rx", 5)
        .attr("fill", "rgba(217,130,43,.11)").attr("stroke", "var(--parity)").attr("stroke-dasharray", "3 2");
    }

    // Horizontal separator above P
    const sepY = TOP + 3 * (BH + VGAP) - VGAP / 2;
    svg.append("line").attr("x1", LEFT - 8).attr("y1", sepY).attr("x2", W - 10).attr("y2", sepY)
      .attr("stroke", "var(--line)").attr("stroke-width", 1.5);

    rows.forEach((r, ri) => {
      const ry = TOP + ri * (BH + VGAP);
      const isF = failedDisk === ri;

      // Clickable disk label to fail/restore
      const lblG = svg.append("g").style("cursor", "pointer")
        .on("click", () => { failedDisk = (failedDisk === ri ? -1 : ri); lastCol = -1; render(); });
      lblG.append("rect").attr("x", 4).attr("y", ry + 2).attr("width", 62).attr("height", BH - 4).attr("rx", 4)
        .attr("fill", isF ? "#fbecec" : "#fafaf7").attr("stroke", isF ? "var(--fail)" : "#b9b7ae")
        .attr("stroke-dasharray", isF ? "4 2" : null);
      lblG.append("text").attr("x", 35).attr("y", ry + BH / 2 + 4).attr("text-anchor", "middle")
        .attr("fill", isF ? "var(--fail)" : "var(--ink)").style("font", "600 12px var(--mono)")
        .text(isF ? `${r.label} ✕` : r.label);

      // 8 bit tiles
      for (let b = 0; b < 8; b++) {
        const bit = (r.val >> (7 - b)) & 1;
        const canFlip = ri < 3 && failedDisk === -1;
        const bg = svg.append("g").attr("class", "cell" + (canFlip ? " selectable" : ""))
          .attr("transform", `translate(${LEFT + b * (BW + BGAP)},${ry})`)
          .on("click", () => {
            if (!canFlip) return;
            bytes[ri] ^= (1 << (7 - b));
            lastCol = b;
            render();
          });
        const fill = isF ? "var(--rec)" : r.type === "P" ? "var(--parity)" : "var(--data)";
        bg.append("rect").attr("width", BW).attr("height", BH)
          .attr("fill", fill).attr("opacity", bit ? 1 : 0.42);
        bg.append("text").attr("x", BW / 2).attr("y", BH / 2 + 5).style("font-size", "14px").style("font-weight", "600")
          .text(bit);
      }

      // Hex value on the right
      svg.append("text").attr("x", LEFT + 8 * (BW + BGAP) + 12).attr("y", ry + BH / 2 + 4)
        .style("font", "600 12.5px var(--mono)").attr("fill", isF ? "var(--rec)" : "var(--ink)")
        .text((isF ? "⟲ " : "") + hex(r.val));
    });

    reset.attr("disabled", failedDisk === -1 ? true : null);
    status.attr("class", "status " + (failedDisk === -1 ? "ok" : "warn"))
      .text(failedDisk === -1 ? "optimal" : `${rows[failedDisk].label} failed · rebuilt from XOR`);

    if (failedDisk >= 0) {
      const surv = rows.filter((_, i) => i !== failedDisk);
      const target = rows[failedDisk];
      explain.text(`${target.label} failed! Reconstructed bit-by-bit from the 3 surviving disks:\n` +
        `${target.label} = ${surv.map(s => s.label).join(" ⊕ ")} = ${surv.map(s => hex(s.val)).join(" ⊕ ")} = ${hex(target.val)} ✓`);
    } else if (lastCol >= 0) {
      const bitPos = 7 - lastCol;
      const colBits = rows.slice(0, 3).map(r => (r.val >> bitPos) & 1);
      const pBit = (P >> bitPos) & 1;
      explain.text(`Bit b${bitPos}: ${colBits.join(" ⊕ ")} = ${pBit}  (even count of 1s → 0, odd count → 1).\n` +
        `Full byte: P = ${hex(bytes[0])} ⊕ ${hex(bytes[1])} ⊕ ${hex(bytes[2])} = ${hex(P)}.`);
    } else {
      explain.text(`P = D0 ⊕ D1 ⊕ D2 = ${hex(bytes[0])} ⊕ ${hex(bytes[1])} ⊕ ${hex(bytes[2])} = ${hex(P)}.\n` +
        `Click any bit on D0–D2 to flip it, or click a disk label (D0, D1, D2, P) to delete that disk and rebuild it.`);
    }
  }
  render();
}

// --- 1.5 Beyond XOR: 1 equation (256 solutions) vs 2 independent equations (1 unique solution) ---
function twoEqView(el) {
  let D = [0x53, 0x9a, 0x2c];
  let mode = "p-only"; // "p-only" | "pq"
  let guessD0 = 0x10;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const bP = bar.append("button").text("P only (1 equation)").on("click", () => { mode = "p-only"; render(); });
  const bPQ = bar.append("button").text("P + Q (2 equations)").on("click", () => { mode = "pq"; render(); });
  bar.append("button").text("New bytes").on("click", () => { D = [rnd(), rnd(), rnd()]; guessD0 = (D[0] + 0x25) & 0xff; render(); });
  const status = bar.append("span").attr("class", "status");

  const sliderRow = root.append("div").attr("class", "tree-controls");
  const boxWrap = root.append("div");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    bP.classed("active", mode === "p-only");
    bPQ.classed("active", mode === "pq");
    const P = xor(D), Q = qSyndrome(D);
    const rhsP = P ^ D[2]; // D0 ^ D1 must equal rhsP

    sliderRow.html("");
    let shownD0, shownD1, qMatches;
    if (mode === "p-only") {
      shownD0 = guessD0;
      shownD1 = guessD0 ^ rhsP;
      qMatches = (qSyndrome([shownD0, shownD1, D[2]]) === Q);
      sliderRow.append("span").text("Guess D0: ");
      sliderRow.append("input").attr("type", "range").attr("min", 0).attr("max", 255).property("value", guessD0)
        .style("flex", "1").style("min-width", "160px")
        .on("input", function () { guessD0 = +this.value; render(); });
      sliderRow.append("span").style("font-weight", "600").text(`${hex(guessD0)} → D1 = ${hex(shownD1)}`);
    } else {
      shownD0 = D[0];
      shownD1 = D[1];
      qMatches = true;
      sliderRow.append("span").text(`Solving  D0 ⊕ D1 = ${hex(rhsP)}  AND  1·D0 ⊕ 2·D1 = ${hex(Q ^ gfMul(4, D[2]))}  in GF(2⁸) → unique pair!`);
    }

    const qCandidate = qSyndrome([shownD0, shownD1, D[2]]);
    boxWrap.html("");
    const items = [
      { lbl: "D0 (lost)", val: shownD0, cls: mode === "pq" ? "rec" : "warn" },
      { lbl: "D1 (lost)", val: shownD1, cls: mode === "pq" ? "rec" : "warn" },
      { lbl: "D2 (ok)", val: D[2], cls: "data" },
      { lbl: "P (ok)", val: P, cls: "parity" },
      ...(mode === "pq" ? [{ lbl: "Q (ok)", val: Q, cls: "q" }] : []),
    ];
    const W = 640, CW = 110, GAP = 14, CH = 46, H = 74;
    const x0 = (W - (items.length * CW + (items.length - 1) * GAP)) / 2;
    const svg = boxWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const FILL = { data: "var(--data)", parity: "var(--parity)", q: "var(--q)", rec: "var(--rec)", warn: "#8c6d1f" };

    items.forEach((it, i) => {
      const g = svg.append("g").attr("class", "cell").attr("transform", `translate(${x0 + i * (CW + GAP)},14)`);
      g.append("rect").attr("width", CW).attr("height", CH).attr("fill", FILL[it.cls]);
      g.append("text").attr("x", CW / 2).attr("y", 18).style("font-size", "11.5px").text(it.lbl);
      g.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 35).style("font-size", "12px").style("opacity", 1)
        .text((it.cls === "rec" ? "⟲ " : it.cls === "warn" ? "? " : "") + hex(it.val));
    });

    if (mode === "p-only") {
      status.attr("class", "status bad").text("256 valid solutions · ambiguous");
      explain.text(`P check: ${hex(shownD0)} ⊕ ${hex(shownD1)} ⊕ ${hex(D[2])} = ${hex(shownD0 ^ shownD1 ^ D[2])} == P (${hex(P)}) ✓\n` +
        `Every one of the 256 guesses for D0 produces a matching D1 that satisfies P! (True bytes were D0=${hex(D[0])}, D1=${hex(D[1])}.)`);
    } else {
      status.attr("class", "status ok").text("1 unique solution");
      explain.text(`P check: ${hex(shownD0)} ⊕ ${hex(shownD1)} ⊕ ${hex(D[2])} = ${hex(P)} ✓\n` +
        `Q check: 1·${hex(shownD0)} ⊕ 2·${hex(shownD1)} ⊕ 4·${hex(D[2])} = ${hex(qCandidate)} == Q (${hex(Q)}) ✓\n` +
        `With two independent equations over GF(2⁸), only (D0=${hex(D[0])}, D1=${hex(D[1])}) satisfies both.`);
    }
  }
  render();
}

lbaView(document.getElementById("lba-viz"));
stripeView(document.getElementById("stripe-viz"));
mirrorView(document.getElementById("mirror-viz"));
xorBitGrid(document.getElementById("xor-viz"));
twoEqView(document.getElementById("two-eq-viz"));
