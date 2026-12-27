import { gfMul, gfPow2 } from "./gf.js";
import { buildLayout, recoverStripe, LEVELS, hex, rnd } from "./layouts.js";

const COLORS = { D: "var(--data)", P: "var(--parity)", Q: "var(--q)", M: "var(--mirror)" };
const LEGEND_ITEMS = {
  data: "data block",
  parity: "parity P",
  q: "syndrome Q",
  mirror: "mirror copy",
  rec: "reconstructed",
};
const LEVEL_LEGEND = {
  raid0: ["data"],
  raid1: ["data", "mirror", "rec"],
  raid4: ["data", "parity", "rec"],
  raid5: ["data", "parity", "rec"],
  raid6: ["data", "parity", "q", "rec"],
};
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
  const ioDemo = el.hasAttribute("data-io-demo");
  let ioWriteBtn, ioReadBtn;
  if (ioDemo) {
    ioWriteBtn = bar.append("button").text("Write a block").on("click", parityWrite);
    ioReadBtn = bar.append("button").text("Read a block").on("click", parityRead);
  }
  let rebuildBtn;
  if (el.hasAttribute("data-rebuild-demo")) rebuildBtn = bar.append("button").text("Replace & rebuild").on("click", rebuildDisk);
  const status = bar.append("span").attr("class", "status");

  const legend = d3.select(el).append("div").attr("class", "legend");
  legend.selectAll("span").data(LEVEL_LEGEND[level] || ["data"]).join("span")
    .html(k => `<i class="sw ${k}"></i>${LEGEND_ITEMS[k]}`);

  const W = LEFT + n * CW + (n - 1) * GAP, H = TOP + stripes * (CH + VGAP) + 10 + (ioDemo ? 20 : 0);
  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.25 + "px");
  const explain = d3.select(el).append("div").attr("class", "explain");
  const x = d => LEFT + d * (CW + GAP), y = s => TOP + s * (CH + VGAP);

  svg.selectAll(".stripe-label").data(d3.range(stripes)).join("text")
    .attr("class", "stripe-label").attr("x", 0).attr("y", s => y(s) + CH / 2 + 4).text(s => `s${s}`);

  const disks = svg.selectAll(".disk").data(d3.range(n)).join("g").attr("class", "disk")
    .attr("transform", d => `translate(${x(d)},0)`)
    .on("click", (_, d) => {
      if (rebuild) return;
      if (failed.has(d)) { failed.delete(d); render(); resync(d); } else { failed.add(d); render(); }
    });
  disks.append("rect").attr("class", "disk-body").attr("x", -5).attr("y", 0)
    .attr("width", CW + 10).attr("height", H - 4).attr("rx", 6);
  // Per-disk physical I/O counters (parity I/O demo only).
  const ioCount = new Array(n).fill(0);
  const ioText = disks.append("text").attr("class", "stripe-label io-count").attr("x", CW / 2)
    .attr("y", H - 12).attr("text-anchor", "middle").text(ioDemo ? "I/O 0" : "");
  const bumpIO = ds => { ds.forEach(d => ioCount[d]++); ioText.text(d => `I/O ${ioCount[d]}`); };
  disks.append("text").attr("class", "disk-label").attr("x", CW / 2).attr("y", 20)
    .attr("text-anchor", "middle").text(d => `disk ${d}`);

  const cells = [];
  grid.forEach((row, s) => row.forEach((c, d) => cells.push({ s, d, c })));
  const cellG = svg.selectAll(".cell").data(cells).join("g").attr("class", "cell")
    .attr("transform", k => `translate(${x(k.d)},${y(k.s)})`);
  cellG.append("rect").attr("width", CW).attr("height", CH);
  if (ioDemo) {
    cellG.filter(k => k.c.type === "D").classed("selectable", true).on("click", (_, k) => selectBlock(k));
    cellG.filter(k => k.c.type === "P").on("click", () => {
      if (!rebuild) explain.text("Parity blocks are computed automatically. Click a blue data block to select it, or a disk header to fail the disk.");
    });
  }
  cellG.append("text").attr("class", "lbl").attr("x", CW / 2).attr("y", 15);
  cellG.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 29);

  // Failure cross: drawn after the cells so it sits on top; semi-transparent so labels stay readable.
  const crosses = svg.selectAll(".xm").data(d3.range(n)).join("g").attr("class", "xm")
    .attr("transform", d => `translate(${x(d)},0)`).attr("opacity", 0);
  crosses.selectAll("line").data([[0, CW], [CW, 0]]).join("line").attr("class", "xmark")
    .attr("x1", a => a[0]).attr("y1", 30).attr("x2", a => a[1]).attr("y2", H - 14);

  // RAID 1: blocks a failed disk missed while it was out ("s,d" keys), like md's write-intent bitmap.
  const stale = new Set();

  // Full rebuild of a replaced disk: { d, done } while running (done = stripes already rebuilt).
  let rebuild = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function render(keepExplain) {
    const rec = grid.map(row => recoverStripe(level, row, failed));
    const lost = rec.some(r => r.some(v => v === null));
    disks.classed("failed", d => failed.has(d));
    crosses.attr("opacity", d => (failed.has(d) ? 1 : 0));

    disks.classed("rebuilding", d => rebuild?.d === d);
    cellG.each(function (k) {
      const g = d3.select(this), onFailed = failed.has(k.d), v = rec[k.s][k.d];
      const empty = rebuild?.d === k.d && k.s >= rebuild.done;
      g.classed("empty", empty);
      if (empty) {
        g.select("rect").interrupt("fill").attr("fill", "#ebe9e2");
        g.select(".lbl").text("—"); g.select(".sub").text("empty");
        return;
      }
      g.classed("lost", onFailed && v === null);
      g.select("rect").interrupt("fill")
        .attr("fill", isStale(k) ? "#a9a69c" : onFailed && v !== null ? "var(--rec)" : COLORS[k.c.type]);
      const name = k.c.type === "D" || k.c.type === "M" ? `D${k.c.idx}` : `${k.c.type}${k.c.idx}`;
      g.select(".lbl").text(k.c.type === "M" ? `D${k.c.idx}′` : name);
      g.select(".sub").text(v === null ? "lost" : isStale(k) ? `stale ${hex(k.c.value)}` : (onFailed ? "⟲ " : "") + hex(v));
    });

    const f = failed.size;
    if (rebuild) status.attr("class", "status warn").text(`rebuilding disk ${rebuild.d} · ${rebuild.done}/${stripes} stripes`);
    else if (f === 0) status.attr("class", "status ok").text("optimal");
    else if (lost) status.attr("class", "status bad").text(`${f} failed · DATA LOST`);
    else status.attr("class", "status warn").text(`${f} failed · degraded, all data readable`);
    reset.attr("disabled", f && !rebuild ? null : true);
    rebuildBtn?.attr("disabled", f === 1 && !rebuild ? null : true);
    ioWriteBtn?.attr("disabled", rebuild ? true : null);
    ioReadBtn?.attr("disabled", rebuild ? true : null);

    if (!keepExplain) explain.text(explainFor(level, f, lost, n));
    renderParityExample();
  }

  function explainFor(level, f, lost, n) {
    if (f === 0) return `Tolerates ${lv.tolerance === Infinity ? n - 1 : lv.tolerance} failure(s). ` +
      (ioDemo ? "Click a data block to select it, or a disk header to fail the disk." : "Click a disk to fail it.");
    if (level === "raid0") return "No redundancy: every stripe lost a block, so every file larger than one chunk is damaged.";
    if (level === "raid1") return lost ? "All copies gone." : "Reads are served from a surviving copy. Nothing is computed.";
    if (lost) return `${f} failures exceed what ${lv.name} can solve: each stripe has ${level === "raid6" ? "2 equations" : "1 equation"}, now with more unknowns.`;
    if (level === "raid6") return f === 1 ? "One unknown per stripe: P alone suffices (or Q, if P was lost)." :
      "Two unknowns per stripe, solved from two independent equations: P (XOR) and Q (GF(2⁸) weighted sum).";
    return "Each lost block = XOR of the surviving blocks in its stripe. Every degraded read now touches the whole stripe.";
  }

  // --- RAID 1 write/read demo ---
  function flash(sel, color) {
    sel.select("rect").interrupt("flash")
      .style("stroke", color).style("stroke-width", "4px").style("stroke-dasharray", "none")
      .transition("flash").duration(900).style("stroke-width", "0px")
      .on("end", function () { d3.select(this).style("stroke", null).style("stroke-width", null).style("stroke-dasharray", null); });
  }
  let wPtr = 0;
  // Replace the failed disk with a blank one and rebuild it stripe by stripe from parity.
  async function rebuildDisk() {
    const d = [...failed][0];
    failed.delete(d);
    if (selected?.d === d) { selected = null; cellG.classed("sel", false); }
    rebuild = { d, done: 0 };
    let reads = 0, writes = 0;
    if (ioDemo) { ioCount[d] = 0; bumpIO([]); }   // a fresh replacement disk has done no I/O
    render(true);
    explain.text(`Disk ${d} replaced by a blank disk. Rebuilding every stripe, data and parity alike.`);
    await sleep(900);
    for (let st = 0; st < stripes; st++) {
      const row = grid[st], others = d3.range(n).filter(i => i !== d);
      const srcs = cellG.filter(k => k.s === st && k.d !== d);
      srcs.classed("hl", true);
      reads += others.length;
      if (ioDemo) bumpIO(others);
      const target = row[d], name = target.type === "P" ? `P${target.idx}` : `D${target.idx}`;
      explain.text(`stripe s${st}: read ${others.length} surviving blocks\n` +
        `${name} = ${others.map(i => hex(row[i].value)).join(" ⊕ ")} = ${hex(target.value)}`);
      status.text(`rebuilding disk ${d} · ${st}/${stripes} stripes · I/Os ${reads + writes}`);
      await sleep(1100);
      srcs.classed("hl", false);
      rebuild.done = st + 1; writes++;
      if (ioDemo) bumpIO([d]);
      render(true);
      flash(cellG.filter(k => k.s === st && k.d === d), "var(--rec)");
      status.text(`rebuilding disk ${d} · ${st + 1}/${stripes} stripes · I/Os ${reads + writes}`);
      await sleep(600);
    }
    rebuild = null;
    render(true);
    explain.text(`Rebuild done: ${reads} reads + ${writes} writes. Every surviving disk was read end to end,\n` +
      `however little data the array holds. A second failure during this window loses data.`);
  }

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
  // Live worked example: each stripe's parity (or Q syndrome) from the blocks in its own row.
  function renderParityExample() {
    const box = d3.select(`#${level}-parity`);
    if (box.empty()) return;
    if (level === "raid6") {
      const lines = grid.map(row => {
        const p = parityDisk(row), q = row.findIndex(c => c.type === "Q");
        const byK = d3.range(n).filter(d => row[d].type === "D").sort((a, b) => row[a].k - row[b].k);
        const sym = byK.map(d => `${gfPow2(row[d].k)}·D${row[d].idx}`).join(" ⊕ ");
        const terms = byK.map(d => hex(gfMul(gfPow2(row[d].k), row[d].value))).join(" ⊕ ");
        return `Q${row[q].idx} = ${sym} = ${terms} = ${hex(row[q].value)}   (Q on disk ${q}, P on disk ${p})`;
      });
      box.text(lines.join("\n"));
      return;
    }
    const lines = grid.map(row => {
      const p = parityDisk(row), ds = d3.range(n).filter(d => row[d].type === "D");
      const byIdx = ds.slice().sort((a, b) => row[a].idx - row[b].idx);   // XOR is commutative; list in block order
      return `P${row[p].idx} = ${byIdx.map(d => `D${row[d].idx}`).join(" ⊕ ")} = ` +
        `${byIdx.map(d => hex(row[d].value)).join(" ⊕ ")} = ${hex(row[p].value)}` +
        (level === "raid4" ? "" : `   (P on disk ${p}, data from disks ${ds.join(", ")})`);
    });
    box.text(lines.join("\n"));
  }

  // --- Single-parity (RAID 4/5) read & write demo ---
  const parityDisk = row => row.findIndex(c => c.type === "P");
  // The user picks the target block by clicking it: { s, d } or null.
  let selected = null;
  const pickBlock = () => selected && { st: selected.s, row: grid[selected.s], d: selected.d };
  function selectBlock(k) {
    if (rebuild) return;
    selected = { s: k.s, d: k.d };
    cellG.classed("sel", c => c.s === k.s && c.d === k.d);
    const row = grid[k.s], p = parityDisk(row);
    explain.text(`Selected D${k.c.idx} (disk ${k.d}, stripe s${k.s}). Current value: ${hex(k.c.value)}` +
      (failed.has(k.d) ? " (disk failed: value is reconstructed from parity)" : "") +
      `\nIts parity is P${row[p].idx} = ${hex(row[p].value)} on disk ${p}. Now press Write or Read.`);
  }
  const recoverable = () => failed.size <= 1;

  function parityWrite() {
    if (rebuild) return;
    if (!selected) return explain.text("Click a data block (blue) to select it first.");
    if (!recoverable()) return explain.text("Array failed: more failures than parity can cover. Writes are refused.");
    const { st, row, d } = pickBlock(), p = parityDisk(row), old = row[d].value;
    let v = rnd(); while (v === old) v = rnd();   // a write that changes nothing would be confusing
    const others = d3.range(n).filter(i => i !== d && i !== p).sort((a, b) => row[a].idx - row[b].idx);
    let reads, writes, how;
    if (failed.has(d)) {
      // Target disk is gone: P' = XOR of the other data blocks and the new value.
      reads = others; writes = [p];
      how = `disk ${d} is failed, so the block is not written. Its new value lives only in parity:\n` +
        `read the other data blocks of the row, then P${row[p].idx}′ = ` +
        `${[...others.map(i => `D${row[i].idx}`), `D${row[d].idx}_new`].join(" ⊕ ")} = ` +
        `${[...others.map(i => hex(row[i].value)), hex(v)].join(" ⊕ ")} = ` +
        `${hex(others.reduce((a, i) => a ^ row[i].value, v))}`;
    } else if (failed.has(p)) {
      reads = []; writes = [d];
      how = `parity disk ${p} is failed, so only the data is written. This stripe now has no redundancy.`;
    } else {
      reads = [d, p]; writes = [d, p];
      const D = `D${row[d].idx}`, P = `P${row[p].idx}`, newP = row[p].value ^ old ^ v;
      const rowD = d3.range(n).filter(i => row[i].type === "D").sort((a, b) => row[a].idx - row[b].idx);
      how = `read-modify-write: read old ${D} (disk ${d}) and old ${P} (disk ${p}); new ${D} comes from the host.\n` +
        `${P}′ = ${P}_old ⊕ ${D}_old ⊕ ${D}_new = ${hex(row[p].value)} ⊕ ${hex(old)} ⊕ ${hex(v)} = ${hex(newP)}\n` +
        `check, XOR of the whole row: ${rowD.map(i => hex(i === d ? v : row[i].value)).join(" ⊕ ")} = ${hex(newP)} ✓`;
    }
    row[d].value = v;
    row[p].value = row.filter(c => c.type === "D").reduce((a, c) => a ^ c.value, 0);
    render(true);
    bumpIO([...reads, ...writes]);
    flash(cellG.filter(k => k.s === st && writes.includes(k.d)), "var(--ink)");
    flash(cellG.filter(k => k.s === st && reads.includes(k.d) && !writes.includes(k.d)), "var(--rec)");
    explain.text(`Write D${row[d].idx} ← ${hex(v)} (stripe s${st}): ${reads.length} read(s) + ${writes.length} write(s).\n${how}` +
      (level === "raid4" && !failed.has(p) ? `\nParity disk ${p} took I/O again: ${ioCount[p]} so far.` : ""));
  }

  function parityRead() {
    if (rebuild) return;
    if (!selected) return explain.text("Click a data block (blue) to select it first.");
    if (!recoverable()) return explain.text("Array failed: the block may be unrecoverable.");
    const { st, row, d } = pickBlock();
    const reads = failed.has(d) ? d3.range(n).filter(i => i !== d) : [d];
    bumpIO(reads);
    flash(cellG.filter(k => k.s === st && reads.includes(k.d)), "var(--rec)");
    explain.text(failed.has(d)
      ? `Read D${row[d].idx}: disk ${d} is failed, so read all ${reads.length} other blocks of stripe s${st} and XOR them = ${hex(row[d].value)}.\nOne degraded read costs ${reads.length} I/Os.`
      : `Read D${row[d].idx} from disk ${d}: 1 I/O. Parity is not touched, and reads on different data disks run in parallel.`);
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
