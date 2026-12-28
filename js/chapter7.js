// Chapter 7: Implementations

// --- 7.1 Hardware RAID vs Software RAID vs Fake RAID ---
function implView(el) {
  const IMPLS = {
    hw: {
      label: "Hardware RAID",
      layers: [
        { name: "OS & Filesystem", sub: "sees 1 virtual block device", col: "var(--data)" },
        { name: "Hardware RAID Card (CPU + BBU/FBWC)", sub: "proprietary metadata · hardware XOR + write cache", col: "var(--parity)", failTarget: true },
        { name: "Physical Disks (0..3)", sub: "vendor-locked on-disk format", col: "var(--mirror)" },
      ],
      okStatus: "Hardware offload + BBU cache (proprietary lock-in)",
      failStatus: "LOCKED OUT — need compatible replacement RAID card!",
      okNote: "Dedicated card handles parity and BBU/FBWC closes the write hole. Trade-off: opaque metadata and single-vendor controller dependency.",
      failNote: "Controller died! Plugging the healthy disks into a plain SATA/HBA port will NOT mount the array — you must source a compatible replacement controller from the same vendor/family.",
    },
    sw: {
      label: "Software RAID (Linux md)",
      layers: [
        { name: "OS & Filesystem + Linux md (Host CPU)", sub: "open mdadm superblock · SIMD XOR/GF at 10+ GB/s", col: "var(--rec)" },
        { name: "Plain HBA (IT pass-through mode)", sub: "stateless disk passthrough · no metadata lock-in", col: "var(--data)", failTarget: true },
        { name: "Physical Disks (0..3)", sub: "portable open superblocks", col: "var(--mirror)" },
      ],
      okStatus: "Portable, open metadata, zero controller lock-in",
      failStatus: "PORTABLE — swap any HBA/board & mdadm --assemble!",
      okNote: "Host CPU computes parity easily; plain HBA simply passes raw disks through. Use PPL or a journal (Ch 6.2) to close the write hole in software.",
      failNote: "HBA or motherboard died — move the drives to ANY other Linux host or generic HBA and run `mdadm --assemble --scan`. Every byte mounts immediately!",
    },
    fake: {
      label: 'Motherboard "Fake RAID"',
      layers: [
        { name: "OS + Proprietary Chipset Driver (Host CPU)", sub: "CPU does all XOR · no BBU cache", col: "var(--fail)" },
        { name: "Motherboard BIOS/UEFI Stub", sub: "chipset-specific metadata format", col: "var(--parity)", failTarget: true },
        { name: "Physical Disks (0..3)", sub: "tied to chipset driver", col: "var(--mirror)" },
      ],
      okStatus: "No hardware offload, no BBU, AND chipset lock-in",
      failStatus: "WORST OF BOTH — dead board + proprietary metadata!",
      okNote: "Fake RAID uses the host CPU just like software RAID, has no BBU cache, yet locks your disks to a specific motherboard chipset and OS driver.",
      failNote: "Motherboard died! Without a matching chipset generation (or fragile dmraid recovery), the array will not assemble cleanly. Always prefer native software RAID.",
    },
  };

  let cur = "hw", dead = false;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = Object.entries(IMPLS).map(([k, v]) =>
    bar.append("button").text(v.label).on("click", () => { cur = k; dead = false; render(); })
  );
  const bKill = bar.append("button").text("Kill controller / board").on("click", () => { dead = !dead; render(); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    btns.forEach((b, i) => b.classed("active", Object.keys(IMPLS)[i] === cur));
    bKill.classed("active", dead).text(dead ? "Restore hardware" : "Kill controller / board");
    svgWrap.html("");

    const m = IMPLS[cur];
    const W = 680, H = 192;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const bw = 460, bh = 42, x0 = (W - bw) / 2;

    m.layers.forEach((l, i) => {
      const y = 14 + i * 62;
      const isDead = dead && l.failTarget;
      const col = isDead ? "var(--fail)" : l.col;

      svg.append("rect").attr("x", x0).attr("y", y).attr("width", bw).attr("height", bh).attr("rx", 6)
        .attr("fill", isDead ? "rgba(201,42,42,0.08)" : "#fff")
        .attr("stroke", col).attr("stroke-width", isDead ? 2.4 : 1.8)
        .attr("stroke-dasharray", isDead ? "5 3" : null);

      svg.append("text").attr("x", W / 2).attr("y", y + 17).attr("text-anchor", "middle")
        .style("font", "600 12px var(--sans)").attr("fill", col)
        .text(isDead ? `${l.name} — FAILED` : l.name);
      svg.append("text").attr("x", W / 2).attr("y", y + 33).attr("text-anchor", "middle")
        .style("font", "11px var(--mono)").attr("fill", "var(--muted)").text(l.sub);

      if (i < 2) {
        svg.append("line").attr("x1", W / 2).attr("x2", W / 2).attr("y1", y + bh + 2).attr("y2", y + 60)
          .attr("stroke", dead && i >= 0 && cur !== "sw" ? "var(--fail)" : "#b6b4ac").attr("stroke-width", 1.8);
      }
    });

    const stCls = dead ? (cur === "sw" ? "ok" : "bad") : (cur === "fake" ? "warn" : "ok");
    status.attr("class", "status " + stCls).text(dead ? m.failStatus : m.okStatus);
    explain.text(dead ? m.failNote : m.okNote);
  }
  render();
}

// --- 7.2 Limits of the classic 3-layer stack ---
function stackView(el) {
  const EVENTS = [
    {
      id: "del", label: "1. Delete 500 GB file",
      layers: [
        { name: "Filesystem (ext4 / XFS)", msg: "Marks 500 GB as FREE space", col: "var(--rec)" },
        { name: "Volume Manager (LVM)", msg: "Opaque extents — no idea what is free", col: "var(--parity)" },
        { name: "Block RAID (md / HW card)", msg: "BLIND: still rebuilds all 500 GB of deleted data!", col: "var(--fail)" },
      ],
      note: "Because block RAID has no knowledge of filesystem allocation, rebuilding a 16 TB disk that is only 20% full still reads and writes all 16 TB. Integrated filesystems (ZFS, Ch 9) only resilver allocated blocks.",
    },
    {
      id: "crash", label: "2. Power cut mid-write",
      layers: [
        { name: "Filesystem (ext4 / XFS)", msg: "Journals its own metadata only", col: "var(--rec)" },
        { name: "Volume Manager (LVM)", msg: "Passes writes straight through", col: "var(--parity)" },
        { name: "Block RAID (md / HW card)", msg: "BLIND: stripe (D, P) torn — write hole!", col: "var(--fail)" },
      ],
      note: "Filesystem journaling cannot make an underlying RAID 5 stripe atomic. Only unifying allocation and redundancy (Copy-on-Write variable stripes in ZFS/Btrfs, or BBU/PPL) closes the gap.",
    },
    {
      id: "rot", label: "3. Silent bit flip on disk 1",
      layers: [
        { name: "Filesystem (ext4 / XFS)", msg: "Trusts block device — hands bad bytes to app!", col: "var(--fail)" },
        { name: "Volume Manager (LVM)", msg: "No data checksums", col: "var(--parity)" },
        { name: "Block RAID (md / HW card)", msg: "BLIND: no per-block checksums, cannot tell who lied", col: "var(--fail)" },
      ],
      note: "Without end-to-end checksums stored by the filesystem above the redundancy layer, silent corruption slips right past all three layers.",
    },
  ];

  let cur = EVENTS[0].id;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = EVENTS.map(e => bar.append("button").text(e.label).on("click", () => { cur = e.id; render(); }));
  const status = bar.append("span").attr("class", "status warn").text("3 blind layers");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    const ev = EVENTS.find(e => e.id === cur);
    btns.forEach((b, i) => b.classed("active", EVENTS[i].id === cur));
    svgWrap.html("");

    const W = 680, H = 190;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x0 = 40, bw = W - 80, bh = 42;

    ev.layers.forEach((l, i) => {
      const y = 12 + i * 62;
      svg.append("rect").attr("x", x0).attr("y", y).attr("width", bw).attr("height", bh).attr("rx", 6)
        .attr("fill", "#fff").attr("stroke", l.col).attr("stroke-width", 1.8);
      svg.append("text").attr("x", x0 + 14).attr("y", y + 25)
        .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text(l.name);
      svg.append("text").attr("x", x0 + bw - 14).attr("y", y + 25).attr("text-anchor", "end")
        .style("font", "600 11.5px var(--mono)").attr("fill", l.col).text(l.msg);

      if (i < 2) {
        svg.append("line").attr("x1", x0 + 40).attr("x2", x0 + bw - 40).attr("y1", y + bh + 10).attr("y2", y + bh + 10)
          .attr("stroke", "#d5d3ca").attr("stroke-dasharray", "4 4");
        svg.append("text").attr("x", W / 2).attr("y", y + bh + 14).attr("text-anchor", "middle")
          .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text("opaque block interface");
      }
    });

    explain.text(ev.note);
  }
  render();
}

// --- 7.3 Erasure coding at scale (k + m) ---
function ecView(el) {
  let k = 6, m = 3;
  const failed = new Set();

  const root = d3.select(el);
  const ctl = root.append("div").attr("class", "tree-controls");

  const kGrp = ctl.append("span").attr("class", "tree-lvl");
  kGrp.append("span").attr("class", "lvl-tag").text("Data k");
  kGrp.append("input").attr("type", "range").attr("min", 2).attr("max", 10).attr("step", 1).property("value", k)
    .style("width", "85px").on("input", function () { k = +this.value; failed.clear(); render(); });
  const kOut = kGrp.append("span").style("font-weight", "600");

  const mGrp = ctl.append("span").attr("class", "tree-lvl");
  mGrp.append("span").attr("class", "lvl-tag").text("Parity m");
  mGrp.append("input").attr("type", "range").attr("min", 1).attr("max", 4).attr("step", 1).property("value", m)
    .style("width", "75px").on("input", function () { m = +this.value; failed.clear(); render(); });
  const mOut = mGrp.append("span").style("font-weight", "600");

  ctl.append("button").attr("class", "mini-btn").text("Restore nodes").on("click", () => { failed.clear(); render(); });
  const status = ctl.append("span").attr("class", "status").style("margin-left", "auto");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    kOut.text(k);
    mOut.text(m);
    svgWrap.html("");

    const total = k + m;
    const lost = failed.size;
    const alive = lost <= m;
    const eff = Math.round((100 * k) / total);
    const rawRatio = (total / k).toFixed(2);

    const W = 680, H = 132;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const gap = 8;
    const nw = Math.min(54, Math.floor((W - 24 - (total - 1) * gap) / total));
    const x0 = (W - (total * nw + (total - 1) * gap)) / 2;

    for (let i = 0; i < total; i++) {
      const isParity = i >= k;
      const isDead = failed.has(i);
      const x = x0 + i * (nw + gap), y = 18;
      const g = svg.append("g").style("cursor", "pointer").on("click", () => {
        if (failed.has(i)) failed.delete(i); else failed.add(i);
        render();
      });
      g.append("rect").attr("x", x).attr("y", y).attr("width", nw).attr("height", 64).attr("rx", 5)
        .attr("fill", isDead ? "#fafaf7" : isParity ? "var(--parity)" : "var(--data)")
        .attr("stroke", isDead ? "var(--fail)" : "none").attr("stroke-dasharray", isDead ? "3 2" : null);
      g.append("text").attr("x", x + nw / 2).attr("y", y + 25).attr("text-anchor", "middle")
        .style("font", "600 11.5px var(--mono)").attr("fill", isDead ? "var(--fail)" : "#fff")
        .text(isParity ? `P${i - k}` : `D${i}`);
      g.append("text").attr("x", x + nw / 2).attr("y", y + 46).attr("text-anchor", "middle")
        .style("font", "10px var(--mono)").attr("fill", isDead ? "var(--fail)" : "rgba(255,255,255,0.85)")
        .text(isDead ? "DOWN" : `srv${i}`);
    }

    // Bottom comparison line
    const rep3Savings = Math.round(100 * (1 - (total / k) / 3));
    svg.append("text").attr("x", W / 2).attr("y", H - 14).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--ink)")
      .text(`EC ${k}+${m}: ${rawRatio}× raw (${eff}% usable, survives ${m})   vs   3× Replication: 3.00× raw (33% usable, survives 2)`);

    const stCls = !alive ? "bad" : lost > 0 ? "warn" : "ok";
    status.attr("class", "status " + stCls)
      .text(!alive ? `OBJECT LOST (${lost} > ${m})` : lost > 0 ? `Degraded (${lost}/${m} down — readable)` : `Healthy (${k}+${m})`);

    explain.text(
      `Any ${k} of ${total} servers can reconstruct the full object (click servers above to test).\n` +
      `${k}+${m} uses ${rawRatio}× raw storage (${rep3Savings > 0 ? rep3Savings + "% less raw disk" : "more raw disk"} than 3× replication) while tolerating ${m} simultaneous node/rack failures.`
    );
  }
  render();
}

// --- 7.4 SSDs: TRIM, write amplification & simultaneous wear-out ---
function ssdView(el) {
  let raid = "raid5"; // "raid10" | "raid5" | "raid6"
  let trimOn = false;
  let staggered = false;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const rBtns = [
    ["raid10", "RAID 10 (2 writes)"],
    ["raid5", "RAID 5 (D+P)"],
    ["raid6", "RAID 6 (D+P+Q)"],
  ].map(([k, lbl]) => bar.append("button").text(lbl).on("click", () => { raid = k; render(); }));
  const bTrim = bar.append("button").on("click", () => { trimOn = !trimOn; render(); });
  const bStag = bar.append("button").on("click", () => { staggered = !staggered; render(); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    rBtns.forEach((b, i) => b.classed("active", ["raid10", "raid5", "raid6"][i] === raid));
    bTrim.classed("active", trimOn).text(trimOn ? "TRIM: ON (WAF 1.4×)" : "TRIM: OFF (WAF 2.8×)");
    bStag.classed("active", staggered).text(staggered ? "Batches: Staggered" : "Batches: Identical");
    svgWrap.html("");

    // 4-disk SSD array, 300 TBW rated endurance per disk, 200 TB logical random writes
    const n = 4, ratedTBW = 300, logicalTB = 200;
    const waf = trimOn ? 1.4 : 2.8;
    const physWrites = raid === "raid10" ? 2 : raid === "raid5" ? 2.4 : 3.4;
    const baseTBW = (logicalTB * physWrites / n) * waf;
    const mults = staggered ? [0.45, 0.62, 0.80, 1.05] : [1.0, 0.99, 1.01, 0.98];
    const disks = mults.map((mult, i) => ({ id: i, tbw: baseTBW * mult }));

    const W = 680, H = 168, LEFT = 62, RIGHT = 135, TOP = 20, ROW = 32, BH = 20;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const maxTBW = Math.max(ratedTBW * 1.25, ...disks.map(d => d.tbw * 1.05));
    const x = d3.scaleLinear().domain([0, maxTBW]).range([LEFT, W - RIGHT]);

    // 100% TBW endurance cliff line
    svg.append("line").attr("x1", x(ratedTBW)).attr("x2", x(ratedTBW)).attr("y1", TOP - 4).attr("y2", TOP + n * ROW)
      .attr("stroke", "var(--fail)").attr("stroke-width", 1.8).attr("stroke-dasharray", "4 3");
    svg.append("text").attr("x", x(ratedTBW)).attr("y", 11).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--fail)").text(`100% TBW (${ratedTBW} TB)`);

    let wornOut = 0;
    disks.forEach((d, i) => {
      const y = TOP + i * ROW;
      const pct = Math.round((100 * d.tbw) / ratedTBW);
      if (pct >= 100) wornOut++;
      const col = pct >= 100 ? "var(--fail)" : pct >= 75 ? "var(--parity)" : "var(--rec)";
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 8).attr("y", y + 14).attr("text-anchor", "end")
        .text(`SSD ${i}`);
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", Math.max(3, x(d.tbw) - LEFT)).attr("height", BH)
        .attr("rx", 3).attr("fill", col);
      svg.append("text").attr("x", x(d.tbw) + 8).attr("y", y + 14).style("font", "11px var(--mono)").attr("fill", "var(--ink)")
        .text(`${Math.round(d.tbw)} TBW (${pct}%)`);
    });

    const stCls = wornOut >= 2 ? "bad" : wornOut === 1 ? "warn" : "ok";
    status.attr("class", "status " + stCls)
      .text(wornOut >= 2 ? `CORRELATED WEAR-OUT (${wornOut}/4 SSDs!)` : wornOut === 1 ? "1 SSD at endurance cliff (safe swap)" : "All SSDs within endurance");

    explain.text(
      `After ${logicalTB} TB of logical random writes (${raid.toUpperCase()}, TRIM ${trimOn ? "ON" : "OFF"} → WAF ${waf}×):\n` +
      (wornOut >= 2
        ? `${wornOut} identical SSDs cross 100% TBW simultaneously! Toggle 'TRIM: ON' or 'Batches: Staggered' to prevent correlated multi-disk failure.`
        : wornOut === 1
          ? `Only 1 staggered SSD reaches 100% TBW while the other 3 still have healthy endurance margin for a safe rebuild.`
          : `All 4 SSDs remain below rated TBW — keeping TRIM enabled cuts flash wear in half.`)
    );
  }
  render();
}

implView(document.getElementById("impl-viz"));
stackView(document.getElementById("stack-viz"));
ecView(document.getElementById("ec-viz"));
ssdView(document.getElementById("ssd-viz"));
