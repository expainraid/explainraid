import { xor, } from "./gf.js";
import { hex, rnd } from "./layouts.js";

// Step-through of a RAID 5 small write (read-modify-write) vs a full-stripe write.
export function rmwDemo(el) {
  const CW = 96, GAP = 14, CH = 40, n = 4, W = n * CW + (n - 1) * GAP, H = 110;
  let data, P, target, newV, step, ios, mode;
  const bar = d3.select(el).append("div").attr("class", "toolbar");
  const next = bar.append("button").text("Next step ▸").on("click", () => advance());
  bar.append("button").text("Reset").on("click", () => init("rmw"));
  bar.append("button").text("Full-stripe write").on("click", () => init("full"));
  const ioOut = bar.append("span").attr("class", "status");
  const legend = d3.select(el).append("div").attr("class", "legend");
  legend.selectAll("span").data([["data", "data block"], ["parity", "parity P"]]).join("span")
    .html(([k, label]) => `<i class="sw ${k}"></i>${label}`);
  const svg = d3.select(el).append("div").attr("class", "svg-scroll")
    .append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.3 + "px")
    .style("--min-w", `${Math.min(W, 460)}px`);
  const explain = d3.select(el).append("div").attr("class", "explain");

  const g = svg.selectAll(".cell").data(d3.range(n)).join("g").attr("class", "cell")
    .attr("transform", d => `translate(${d * (CW + GAP)},24)`);
  svg.selectAll(".disk-label").data(d3.range(n)).join("text").attr("class", "disk-label")
    .attr("x", d => d * (CW + GAP) + CW / 2).attr("y", 14).attr("text-anchor", "middle").text(d => `disk ${d}`);
  g.append("rect").attr("width", CW).attr("height", CH);
  g.append("text").attr("class", "lbl").attr("x", CW / 2).attr("y", 17);
  g.append("text").attr("class", "sub").attr("x", CW / 2).attr("y", 32);
  const tag = svg.selectAll(".io").data(d3.range(n)).join("text").attr("class", "stripe-label io")
    .attr("x", d => d * (CW + GAP) + CW / 2).attr("y", 24 + CH + 20).attr("text-anchor", "middle");

  const STEPS = {
    rmw: [
      () => `Goal: write D1 ← ${hex(newV)}. Other data blocks are untouched, so we must not read them.`,
      () => (io(1, "READ"), `① read old D1 = ${hex(data[1])}`),
      () => (io(3, "READ"), `② read old P = ${hex(P)}`),
      () => `③ compute P′ = P ⊕ D1_old ⊕ D1_new = ${hex(P)} ⊕ ${hex(data[1])} ⊕ ${hex(newV)} = ${hex(P ^ data[1] ^ newV)}\n   (XOR out the old contribution, XOR in the new one; no disk I/O)`,
      () => (data[1] = newV, io(1, "WRITE"), `④ write D1_new = ${hex(newV)}`),
      () => (P = P ^ target ^ newV, io(3, "WRITE"),
        `⑤ write P′ = ${hex(P)}. Check: D0⊕D1⊕D2 = ${hex(xor(data))} ✓\n   Total: 2 reads + 2 writes = 4 I/Os for 1 logical write.`),
    ],
    full: [
      () => "Goal: overwrite the whole stripe (D0, D1, D2). P is computable from new data alone.",
      () => (data = data.map(() => rnd()), P = xor(data), `① compute P = ${data.map(hex).join(" ⊕ ")} = ${hex(P)}  (no reads)`),
      () => ([0, 1, 2, 3].forEach(d => io(d, "WRITE")),
        `② write D0, D1, D2, P in parallel.\n   Total: 4 I/Os for 3 logical writes. This is why stripe-aligned large writes are cheap.`),
    ],
  };

  function io(d, kind) { ios++; tag.filter(k => k === d).text(kind); hl.add(d); }
  let hl = new Set();
  function init(m) {
    mode = m; data = [rnd(), rnd(), rnd()]; P = xor(data); target = data[1]; newV = rnd(); step = 0; ios = 0;
    advance(true);
  }
  function advance(first) {
    hl = new Set(); tag.text("");
    if (!first) step++;
    explain.text(STEPS[mode][step]());
    next.attr("disabled", step >= STEPS[mode].length - 1 ? true : null);
    ioOut.attr("class", "status warn").text(`I/Os: ${ios}`);
    draw();
  }
  function draw() {
    const vals = [...data, P];
    g.classed("hl", d => hl.has(d));
    g.select("rect").attr("fill", d => (d === 3 ? "var(--parity)" : "var(--data)"))
      .attr("opacity", d => (mode === "rmw" && (d === 0 || d === 2) ? 0.35 : 1));
    g.select(".lbl").text(d => (d === 3 ? "P" : `D${d}`));
    g.select(".sub").text(d => hex(vals[d]));
  }
  init("rmw");
}
