import { buildLayout, recoverStripe, LEVELS, hex, rnd } from "./layouts.js";

const COLORS = { D: "var(--data)", P: "var(--parity)", Q: "var(--q)", M: "var(--mirror)" };
const CW = 96, GAP = 14, CH = 36, VGAP = 6, TOP = 34, LEFT = 46;

export function arrayView(el, level, n) {
  const stripes = level === "raid0" || level === "raid1" ? 4 : n;
  const grid = buildLayout(level, n, stripes);
  const failed = new Set();
  const lv = LEVELS[level];

  const bar = d3.select(el).append("div").attr("class", "toolbar");
  const reset = bar.append("button").text("Restore all disks").on("click", () => { const ds = [...failed]; failed.clear(); render(); ds.forEach(resync); });
  let writeBtn, readBtn, readRR = 0;
  if (el.hasAttribute("data-mirror-demo")) {
    writeBtn = bar.append("button").text("Write a block").on("click", mirrorWrite);
    readBtn = bar.append("button").text("Read a block").on("click", mirrorRead);
  }
  const status = bar.append("span").attr("class", "status");

  const W = LEFT + n * CW + (n - 1) * GAP, H = TOP + stripes * (CH + VGAP) + 10;
  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.25 + "px");
  const explain = d3.select(el).append("div").attr("class", "explain");
  const x = d => LEFT + d * (CW + GAP), y = s => TOP + s * (CH + VGAP);

  svg.selectAll(".stripe-label").data(d3.range(stripes)).join("text")
    .attr("class", "stripe-label").attr("x", 0).attr("y", s => y(s) + CH / 2 + 4).text(s => `s${s}`);

  const disks = svg.selectAll(".disk").data(d3.range(n)).join("g").attr("class", "disk")
    .attr("transform", d => `translate(${x(d)},0)`)
    .on("click", (_, d) => {
      if (failed.has(d)) { failed.delete(d); render(); resync(d); } else { failed.add(d); render(); }
    });
  disks.append("rect").attr("class", "disk-body").attr("x", -5).attr("y", 0)
    .attr("width", CW + 10).attr("height", H - 4).attr("rx", 6);
  disks.append("text").attr("class", "disk-label").attr("x", CW / 2).attr("y", 20)
    .attr("text-anchor", "middle").text(d => `disk ${d}`);

  const cells = [];
  grid.forEach((row, s) => row.forEach((c, d) => cells.push({ s, d, c })));
  const cellG = svg.selectAll(".cell").data(cells).join("g").attr("class", "cell")
    .attr("transform", k => `translate(${x(k.d)},${y(k.s)})`);
  cellG.append("rect").attr("width", CW).attr("height", CH);
  cellG.append("text").attr("class", "lbl").attr("x", CW / 2).attr("y", 15);
  cellG.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 29);

  // Failure cross: drawn after the cells so it sits on top; semi-transparent so labels stay readable.
  const crosses = svg.selectAll(".xm").data(d3.range(n)).join("g").attr("class", "xm")
    .attr("transform", d => `translate(${x(d)},0)`).attr("opacity", 0);
  crosses.selectAll("line").data([[0, CW], [CW, 0]]).join("line").attr("class", "xmark")
    .attr("x1", a => a[0]).attr("y1", 30).attr("x2", a => a[1]).attr("y2", H - 14);

  // RAID 1: blocks a failed disk missed while it was out ("s,d" keys), like md's write-intent bitmap.
  const stale = new Set();

  function render() {
    const rec = grid.map(row => recoverStripe(level, row, failed));
    const lost = rec.some(r => r.some(v => v === null));
    disks.classed("failed", d => failed.has(d));
    crosses.attr("opacity", d => (failed.has(d) ? 1 : 0));

    cellG.each(function (k) {
      const g = d3.select(this), onFailed = failed.has(k.d), v = rec[k.s][k.d];
      g.classed("lost", onFailed && v === null);
      g.select("rect").transition().duration(300)
        .attr("fill", isStale(k) ? "#a9a69c" : onFailed && v !== null ? "var(--rec)" : COLORS[k.c.type]);
      const name = k.c.type === "D" || k.c.type === "M" ? `D${k.c.idx}` : `${k.c.type}${k.c.idx}`;
      g.select(".lbl").text(k.c.type === "M" ? `D${k.c.idx}′` : name);
      g.select(".sub").text(v === null ? "lost" : isStale(k) ? `stale ${hex(k.c.value)}` : (onFailed ? "⟲ " : "") + hex(v));
    });

    const f = failed.size;
    if (f === 0) status.attr("class", "status ok").text("optimal");
    else if (lost) status.attr("class", "status bad").text(`${f} failed · DATA LOST`);
    else status.attr("class", "status warn").text(`${f} failed · degraded, all data readable`);
    reset.attr("disabled", f ? null : true);

    explain.text(explainFor(level, f, lost, n));
  }

  function explainFor(level, f, lost, n) {
    if (f === 0) return `Tolerates ${lv.tolerance === Infinity ? n - 1 : lv.tolerance} failure(s). Click a disk to fail it.`;
    if (level === "raid0") return "No redundancy: every stripe lost a block, so every file larger than one chunk is damaged.";
    if (level === "raid1") return lost ? "All copies gone." : "Reads are served from a surviving copy. Nothing is computed.";
    if (lost) return `${f} failures exceed what ${lv.name} can solve: each stripe has ${level === "raid6" ? "2 equations" : "1 equation"}, now with more unknowns.`;
    if (level === "raid6") return f === 1 ? "One unknown per stripe: P alone suffices (or Q, if P was lost)." :
      "Two unknowns per stripe, solved from two independent equations: P (XOR) and Q (GF(2⁸) weighted sum).";
    return "Each lost block = XOR of the surviving blocks in its stripe. Every degraded read now touches the whole stripe.";
  }

  // --- RAID 1 write/read demo ---
  function flash(sel, color) {
    sel.select("rect").interrupt().attr("stroke", color).attr("stroke-width", 4)
      .transition().duration(900).attr("stroke-width", 0);
  }
  let wPtr = 0;
  function isStale(k) { return stale.has(`${k.s},${k.d}`); }

  // Re-adding a RAID 1 disk: copy only the blocks it missed from a surviving mirror.
  function resync(d) {
    if (level !== "raid1") return;
    const missed = [...stale].map(key => key.split(",").map(Number)).filter(([, dd]) => dd === d);
    if (!missed.length) return;
    const src = d3.range(n).find(i => !failed.has(i) && !missed.some(([s]) => stale.has(`${s},${i}`)));
    if (src === undefined) return;
    missed.forEach(([s]) => { grid[s][d].value = grid[s][src].value; stale.delete(`${s},${d}`); });
    render();
    flash(cellG.filter(k => k.d === d && missed.some(([s]) => s === k.s)), "var(--rec)");
    explain.text(`Disk ${d} re-added: resync copied ${missed.length} missed block(s) from disk ${src}.\n` +
      `A write-intent bitmap lets md copy only these blocks instead of the whole disk.`);
  }

  function mirrorWrite() {
    const s = wPtr++ % stripes, v = rnd();
    grid[s].forEach((c, d) => { if (failed.has(d)) stale.add(`${s},${d}`); else c.value = v; });
    render();
    const targets = cellG.filter(k => k.s === s && !failed.has(k.d));
    flash(targets, "var(--ink)");
    explain.text(`Logical write D${grid[s][0].idx} ← ${hex(v)}: ${targets.size()} physical write(s), issued in parallel.` +
      (failed.size ? `\nDisk ${[...failed].join(", ")} missed it: its copy is now stale (grey) until resync.` : ""));
  }
  function mirrorRead() {
    const alive = d3.range(n).filter(d => !failed.has(d));
    if (!alive.length) return explain.text("No surviving copy.");
    const d = alive[readRR++ % alive.length], s = readRR % stripes;
    flash(cellG.filter(k => k.s === s && k.d === d), "var(--rec)");
    explain.text(`Read D${grid[s][0].idx} served by disk ${d}. Round-robin across ${alive.length} copies: reads scale with n.`);
  }

  render();
}
