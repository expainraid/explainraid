// Comparison table: capacity, fault tolerance, idealized IOPS factors.
const ROWS = [
  { name: "RAID 0", min: 2, cap: n => n, tol: () => "0", r: n => n, pen: 1 },
  { name: "RAID 1 (n-way)", min: 2, cap: () => 1, tol: n => `${n - 1}`, r: n => n, pen: n => n, wr: () => 1 },
  { name: "RAID 5", min: 3, cap: n => n - 1, tol: () => "1", r: n => n, pen: 4 },
  { name: "RAID 6", min: 4, cap: n => n - 2, tol: () => "2", r: n => n, pen: 6 },
  { name: "RAID 10", min: 4, even: true, cap: n => n / 2, tol: n => `1 (≤${n / 2} if lucky)`, r: n => n, pen: 2 },
];

export function compareTable() {
  const nIn = d3.select("#cmpN"), sIn = d3.select("#cmpS");
  const render = () => {
    const n = +nIn.property("value"), size = +sIn.property("value");
    d3.select("#cmpNv").text(n);
    const rows = ROWS.map(r => {
      const ok = n >= r.min && (!r.even || n % 2 === 0);
      if (!ok) return { r, ok };
      const pen = typeof r.pen === "function" ? r.pen(n) : r.pen;
      return { r, ok, cap: r.cap(n), pen, w: r.wr ? r.wr(n) : n / pen };
    });
    const t = d3.select("#cmpTable").html("").append("table");
    t.append("tr").selectAll("th").data(["Level", "Usable", "Efficiency", "Survives", "Write penalty", "Read IOPS", "Write IOPS"])
      .join("th").text(d => d);
    rows.forEach(({ r, ok, cap, pen, w }) => {
      const tr = t.append("tr");
      tr.append("td").text(r.name);
      if (!ok) { tr.append("td").attr("colspan", 6).attr("class", "na").text(`needs ${r.even ? "an even number ≥ " : "≥ "}${r.min} disks`); return; }
      tr.append("td").text(`${cap * size} TB`);
      tr.append("td").html(`${Math.round(100 * cap / n)}%<span class="bar" style="width:${(40 * cap) / n}px"></span>`);
      tr.append("td").text(r.tol(n));
      tr.append("td").text(`${pen}×`);
      tr.append("td").text(`${n}·R`);
      tr.append("td").html(`${+w.toFixed(2)}·R<span class="bar" style="width:${(40 * w) / n}px;background:var(--parity)"></span>`);
    });
  };
  nIn.on("input", render); sIn.on("change", render);
  render();
}
