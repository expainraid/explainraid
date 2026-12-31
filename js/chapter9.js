// Chapter 9: From RAID to ZFS

// --- 9.1 Collapsing the 3-layer stack: Classic vs ZFS ---
function collapseView(el) {
  const SCENARIOS = [
    {
      id: "rebuild", label: "1. Delete + Disk Rebuild",
      classic: [
        { k: "Filesystem (ext4)", v: "Only 20% full (3.2 TB live)", col: "var(--data)" },
        { k: "Volume Manager (LVM)", v: "Opaque extents", col: "var(--muted)" },
        { k: "Block RAID (md)", v: "Rebuilds ALL 16 TB (blind to free space)", col: "var(--fail)" },
      ],
      zfsTitle: "Allocated-only resilver",
      zfsSteps: ["Allocator walks live metadata tree", "Skips 12.8 TB of unallocated space", "Copies only 3.2 TB (~5× faster recovery)"],
      note: "Classic block RAID copies empty/deleted sectors blindly. Because ZFS owns both the filesystem and redundancy, resilvering only reconstructs allocated blocks.",
    },
    {
      id: "crash", label: "2. Power Cut Mid-Write",
      classic: [
        { k: "Filesystem (ext4)", v: "Journals FS metadata only", col: "var(--data)" },
        { k: "Volume Manager (LVM)", v: "Passes partial writes through", col: "var(--muted)" },
        { k: "Block RAID (md)", v: "Torn stripe (D_new + P_old) → WRITE HOLE", col: "var(--fail)" },
      ],
      zfsTitle: "Atomic CoW commit",
      zfsSteps: ["Writes new data + parity to FREE space", "Old stripe untouched on disk", "Crash before pointer flip → discards partial write cleanly"],
      note: "Because ZFS never overwrites live stripes in place, a power outage mid-write can never tear an existing stripe's parity — no BBU card required.",
    },
    {
      id: "rot", label: "3. Silent Bit Flip",
      classic: [
        { k: "Filesystem (ext4)", v: "No data checksums → returns bad bytes!", col: "var(--fail)" },
        { k: "Volume Manager (LVM)", v: "No integrity layer", col: "var(--muted)" },
        { k: "Block RAID (md)", v: "Mismatch found on scrub, cannot tell who lied", col: "var(--fail)" },
      ],
      zfsTitle: "Merkle checksum + self-heal",
      zfsSteps: ["Parent pointer verifies child block hash on read", "Detects corrupted disk immediately", "Reconstructs good block from parity & overwrites bad disk"],
      note: "Storing checksums in parent metadata above the RAID layer lets ZFS pinpoint the exact lying disk and heal it silently on the fly.",
    },
    {
      id: "resize", label: "4. Resize Filesystems",
      classic: [
        { k: "Filesystem (ext4)", v: "Fixed 500 GB partition full!", col: "var(--fail)" },
        { k: "Volume Manager (LVM)", v: "Manual lvextend / risky shrink offline", col: "var(--parity)" },
        { k: "Block RAID (md)", v: "Static block device underneath", col: "var(--muted)" },
      ],
      zfsTitle: "Shared pool + datasets",
      zfsSteps: ["All datasets draw from one shared zpool", "Create / snapshot / set quotas in milliseconds", "Zero partition tables or offline resizes"],
      note: "Datasets eliminate static partition math: /home, /var/lib/postgres, and backups share one pool with instant per-dataset policies.",
    },
  ];

  let cur = SCENARIOS[0].id;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = SCENARIOS.map(s => bar.append("button").text(s.label).on("click", () => { cur = s.id; render(); }));
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function wrapLines(str, maxChars) {
    const words = str.split(" ");
    const lines = [];
    let line = "";
    for (const w of words) {
      if (line && (line.length + 1 + w.length) > maxChars) {
        lines.push(line);
        line = w;
      } else {
        line = line ? line + " " + w : w;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function render() {
    const s = SCENARIOS.find(x => x.id === cur);
    btns.forEach((b, i) => b.classed("active", SCENARIOS[i].id === cur));
    svgWrap.html("");

    const W = 740, H = 244;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Left panel: Classic 3-layer stack
    const lw = 344, lx = 8, boxH = 56, gapY = 14;
    svg.append("text").attr("x", lx + lw / 2).attr("y", 16).attr("text-anchor", "middle")
      .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text("Classic 3-Layer Stack (Blind Layers)");

    s.classic.forEach((c, i) => {
      const y = 26 + i * (boxH + gapY);
      svg.append("rect").attr("x", lx).attr("y", y).attr("width", lw).attr("height", boxH).attr("rx", 5)
        .attr("fill", "#fff").attr("stroke", c.col).attr("stroke-width", 1.6);
      svg.append("text").attr("x", lx + 12).attr("y", y + 17)
        .style("font", "600 11px var(--sans)").attr("fill", "var(--ink)").text(c.k);
      const lines = wrapLines(c.v, 44);
      const t = svg.append("text").attr("x", lx + 12).attr("y", y + (lines.length > 1 ? 33 : 38))
        .style("font", "11px var(--mono)").attr("fill", c.col);
      lines.forEach((ln, li) => t.append("tspan").attr("x", lx + 12).attr("dy", li === 0 ? 0 : 14).text(ln));
      if (i < 2) {
        svg.append("line").attr("x1", lx + 24).attr("x2", lx + lw - 24).attr("y1", y + boxH + gapY / 2).attr("y2", y + boxH + gapY / 2)
          .attr("stroke", "#d5d3ca").attr("stroke-dasharray", "3 3");
      }
    });

    // Divider arrow
    svg.append("text").attr("x", W / 2).attr("y", 128).attr("text-anchor", "middle")
      .style("font", "600 18px var(--mono)").attr("fill", "var(--muted)").text("→");

    // Right panel: Unified ZFS Pool
    const rx = W - lw - 8, panelH = 3 * boxH + 2 * gapY;
    svg.append("text").attr("x", rx + lw / 2).attr("y", 16).attr("text-anchor", "middle")
      .style("font", "600 12px var(--sans)").attr("fill", "var(--rec)").text("ZFS Unified Pool (One Allocator)");

    svg.append("rect").attr("x", rx).attr("y", 26).attr("width", lw).attr("height", panelH).attr("rx", 7)
      .attr("fill", "rgba(47,158,68,0.06)").attr("stroke", "var(--rec)").attr("stroke-width", 2);

    svg.append("text").attr("x", rx + lw / 2).attr("y", 50).attr("text-anchor", "middle")
      .style("font", "600 12.5px var(--mono)").attr("fill", "var(--rec)").text(`✓ ${s.zfsTitle}`);

    s.zfsSteps.forEach((st, i) => {
      const sy = 64 + i * 50, sh = 42;
      svg.append("rect").attr("x", rx + 12).attr("y", sy).attr("width", lw - 24).attr("height", sh).attr("rx", 4)
        .attr("fill", "#fff").attr("stroke", "#cfe6d4");
      const lines = wrapLines(`${i + 1}. ${st}`, 42);
      const t = svg.append("text").attr("x", rx + 20).attr("y", sy + (lines.length > 1 ? 17 : 25))
        .style("font", "11px var(--mono)").attr("fill", "var(--ink)");
      lines.forEach((ln, li) => t.append("tspan").attr("x", rx + 20).attr("dy", li === 0 ? 0 : 15).text(ln));
    });

    explain.text(s.note);
  }
  render();
}

// --- 9.2 ZFS concepts mapped to RAID ---
function conceptMapView(el) {
  const MAPS = [
    {
      id: "r10", raid: "RAID 10", zfs: "zpool of mirror vdevs", focus: ["pool", "vdevs"],
      badge: "Direct equivalent", cls: "ok",
      detail: "Striping across 2-way (or 3-way) mirror vdevs gives the exact same capacity (50%), fast random IOPS (scales with number of mirror vdevs), and fast resilvering as RAID 10 — plus checksums and snapshots.",
    },
    {
      id: "r50", raid: "RAID 50 / 60", zfs: "zpool of raidz1 / raidz2 vdevs", focus: ["pool", "vdevs"],
      badge: "Direct equivalent + variable stripes", cls: "ok",
      detail: "Each raidz1 (single parity) or raidz2 (dual parity) vdev behaves like a sub-array, and the zpool stripes across vdevs — except every write uses variable-width CoW stripes (no write hole) and there is also raidz3 (triple parity).",
    },
    {
      id: "part", raid: "Partitions / LVM", zfs: "Datasets & ZVOLs", focus: ["datasets"],
      badge: "Genuinely new (thin-provisioned)", cls: "ok",
      detail: "Instead of carving fixed-size partitions or LVM logical volumes, ZFS creates lightweight datasets (filesystems) and ZVOLs (block devices) sharing the entire pool dynamically, each with its own compression, recordsize, and snapshots.",
    },
    {
      id: "reb", raid: "Full-disk Rebuild", zfs: "Allocated-only Resilver", focus: ["disks", "txg"],
      badge: "Faster & metadata-aware", cls: "ok",
      detail: "ZFS walks the live block tree and only copies allocated blocks onto the replacement disk — turning a 30-hour blind copy into a few hours when the pool is not full.",
    },
    {
      id: "bbu", raid: "BBU / Write Journal", zfs: "CoW TXGs (+ optional SLOG)", focus: ["txg"],
      badge: "Eliminates write hole in software", cls: "ok",
      detail: "Async writes batch into sequential CoW Transaction Groups (TXGs) that commit atomically — no BBU needed for crash consistency. Only heavy synchronous writes (fsync / NFS / DB) benefit from a dedicated PLP SSD log (SLOG, Ch 10.3).",
    },
    {
      id: "grow", raid: "mdadm --grow (Reshape)", zfs: "Add vdev (vdev topology is fixed!)", focus: ["vdevs"],
      badge: "TRAP: no in-place Z1 → Z2 reshape", cls: "warn",
      detail: "Biggest trap for mdadm veterans: you CANNOT convert raidz1 into raidz2 in place or remove a RAID-Z vdev from a pool. You grow capacity by adding another vdev (or OpenZFS 2.3+ single-disk RAID-Z width expansion).",
    },
  ];

  let cur = MAPS[0].id;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = MAPS.map(m => bar.append("button").text(m.raid).on("click", () => { cur = m.id; render(); }));
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    const m = MAPS.find(x => x.id === cur);
    btns.forEach((b, i) => b.classed("active", MAPS[i].id === cur));
    svgWrap.html("");

    const W = 680, H = 224;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const hi = k => m.focus.includes(k);
    const strokeCol = k => hi(k) ? (m.cls === "warn" ? "var(--parity)" : "var(--rec)") : "#d6d4cc";
    const fillCol = k => hi(k) ? (m.cls === "warn" ? "rgba(217,130,43,0.10)" : "rgba(47,158,68,0.09)") : "#fafaf7";

    // Top row: Datasets & ZVOLs
    svg.append("rect").attr("x", 40).attr("y", 10).attr("width", 600).attr("height", 42).attr("rx", 6)
      .attr("fill", fillCol("datasets")).attr("stroke", strokeCol("datasets")).attr("stroke-width", hi("datasets") ? 2.2 : 1.3);
    svg.append("text").attr("x", 54).attr("y", 27).style("font", "600 11px var(--mono)").attr("fill", "var(--muted)").text("DATASETS & ZVOLS");
    ["pool/home", "pool/postgres", "pool/backups", "zvol/vm0"].forEach((ds, i) => {
      const dx = 185 + i * 110;
      svg.append("rect").attr("x", dx).attr("y", 18).attr("width", 100).attr("height", 26).attr("rx", 4)
        .attr("fill", hi("datasets") ? "var(--rec)" : "var(--data)");
      svg.append("text").attr("x", dx + 50).attr("y", 35).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "#fff").text(ds);
    });

    // Middle row: zpool + CoW TXG / Merkle badge
    svg.append("rect").attr("x", 40).attr("y", 64).attr("width", 390).attr("height", 38).attr("rx", 6)
      .attr("fill", fillCol("pool")).attr("stroke", strokeCol("pool")).attr("stroke-width", hi("pool") ? 2.2 : 1.3);
    svg.append("text").attr("x", 235).attr("y", 87).attr("text-anchor", "middle")
      .style("font", "600 12px var(--mono)").attr("fill", hi("pool") ? "var(--rec)" : "var(--ink)")
      .text("zpool (dynamic stripe across vdevs)");

    svg.append("rect").attr("x", 442).attr("y", 64).attr("width", 198).attr("height", 38).attr("rx", 6)
      .attr("fill", fillCol("txg")).attr("stroke", strokeCol("txg")).attr("stroke-width", hi("txg") ? 2.2 : 1.3);
    svg.append("text").attr("x", 541).attr("y", 87).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", hi("txg") ? "var(--rec)" : "var(--ink)")
      .text("CoW TXGs + Merkle Checksums");

    // Bottom row: two vdevs containing disks
    [0, 1].forEach(v => {
      const vx = 40 + v * 310, vw = 290;
      svg.append("rect").attr("x", vx).attr("y", 116).attr("width", vw).attr("height", 96).attr("rx", 6)
        .attr("fill", fillCol("vdevs")).attr("stroke", strokeCol("vdevs")).attr("stroke-width", hi("vdevs") ? 2.2 : 1.3);
      svg.append("text").attr("x", vx + vw / 2).attr("y", 134).attr("text-anchor", "middle")
        .style("font", "600 11.5px var(--mono)").attr("fill", hi("vdevs") ? (m.cls === "warn" ? "var(--parity)" : "var(--rec)") : "var(--ink)")
        .text(`vdev ${v}  (mirror or raidz1/2/3)`);

      for (let d = 0; d < 4; d++) {
        const dx = vx + 14 + d * 68;
        svg.append("rect").attr("x", dx).attr("y", 146).attr("width", 58).attr("height", 54).attr("rx", 4)
          .attr("fill", hi("disks") ? "var(--rec)" : "#fff")
          .attr("stroke", hi("disks") ? "var(--rec)" : "#c6c4bc");
        svg.append("text").attr("x", dx + 29).attr("y", 170).attr("text-anchor", "middle")
          .style("font", "600 11px var(--mono)").attr("fill", hi("disks") ? "#fff" : "var(--ink)")
          .text(`disk ${v * 4 + d}`);
        svg.append("text").attr("x", dx + 29).attr("y", 188).attr("text-anchor", "middle")
          .style("font", "9.5px var(--mono)").attr("fill", hi("disks") ? "rgba(255,255,255,0.88)" : "var(--muted)")
          .text(hi("disks") ? "live only" : "4K raw");
      }
    });

    status.attr("class", "status " + m.cls).text(`${m.raid} → ${m.zfs}`);
    explain.text(`${m.badge}: ${m.detail}`);
  }
  render();
}

// --- 9.3 RAID 1 vs ZFS mirror ---
function mirrorView(el) {
  let writeKB = 16; // 4 | 16 | 128 | 129
  let compress = false; // false = OFF, true = ON (LZ4)
  const sizes = [4, 16, 128, 129];

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = sizes.map(sz => bar.append("button").text(`${sz} KB write`).on("click", () => { writeKB = sz; render(true); }));
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  ctl.append("span").attr("class", "lvl-tag").text("ZFS compression:");
  const cOffBtn = ctl.append("button").attr("class", "mini-btn").text("OFF").on("click", () => { compress = false; render(true); });
  const cOnBtn = ctl.append("button").attr("class", "mini-btn").text("ON (LZ4)").on("click", () => { compress = true; render(true); });
  const bpInfo = ctl.append("span").attr("class", "lvl-count");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render(animate) {
    btns.forEach((b, i) => b.classed("active", sizes[i] === writeKB));
    cOffBtn.classed("active", !compress);
    cOnBtn.classed("active", compress);
    svgWrap.html("");

    // 2 disks, 4 KB physical sectors (ashift=12). STEP_MS = 100 ms per 4 KB sector so 64 tiles completes in 6.4s.
    const n = 2, STEP_MS = 100;
    const r1Blks = Math.ceil(writeKB / 4); // 1, 4, 32, 33
    const r1Eff = Math.round((writeKB / (r1Blks * 4 * 2)) * 100); // 50, 50, 50, 49
    const r1 = {
      blks: r1Blks,
      eff: `${r1Eff}%`,
      labels: [`D: ${r1Blks}×4K W`, `M: ${r1Blks}×4K W`],
    };

    const zm = writeKB === 4
      ? { blks: 1, eff: "50% (1D+1M)", bp: "lsize = 4 KB → psize = 4 KB (min 1 sector)",
          labels: ["D: 1×4K CoW", "M: 1×4K CoW"] }
      : writeKB === 16
        ? { blks: 4, eff: "50% (4D+4M)",
            bp: compress ? "lsize = 16 KB → psize = 16 KB (incompressible data)" : "lsize = 16 KB → psize = 16 KB (1 record)",
            labels: ["D: 4×4K CoW", "M: 4×4K CoW"] }
        : writeKB === 128
          ? { blks: 32, eff: "50% (32D+32M)",
              bp: compress ? "lsize = 128 KB → psize = 128 KB (incompressible data)" : "lsize = 128 KB → psize = 128 KB (1 record)",
              labels: ["D: 32×4K CoW", "M: 32×4K CoW"] }
          : !compress
            ? { blks: 64, eff: "25% (64D+64M)",
                bp: "Rec 0: lsize 128K → psize 128K · Rec 1: lsize 128K → psize 128K",
                padFrom: 33, // tile 0..31 = Rec 0; tile 32 = 1 KB live in Rec 1; tiles 33..63 = 127 KB zero-pad (faded)
                labels: ["D: 33 live + 31 pad", "M: 33 live + 31 pad"] }
            : { blks: 33, eff: "49% (33D+33M)",
                bp: "Rec 0: 128K → 128K · Rec 1: lsize 128K → psize 4K (zeros collapsed)",
                labels: ["D: 32+1×4K CoW", "M: 32+1×4K CoW"] };

    bpInfo.text(zm.bp);

    const zmHasSplit = writeKB === 129;
    const W = 680, cw = 224, gap = 36, x0 = (W - (n * cw + (n - 1) * gap)) / 2;
    const COLS = 8, PAD_X = 10, TG = 3, TH = 12, REC_GAP = 8;
    const TW = (cw - 2 * PAD_X - (COLS - 1) * TG) / COLS;
    const cardH = (blks, hasSplit = false) => {
      const rows = Math.max(1, Math.ceil(blks / COLS));
      return 30 + rows * TH + (rows - 1) * TG + (hasSplit ? REC_GAP : 0) + 8;
    };
    const r1Bh = cardH(r1.blks);
    const zmBh = cardH(zm.blks, zmHasSplit);
    const r1BusY = 36, r1DiskY = 62;
    const y2Hdr = r1DiskY + r1Bh + 36, zmBusY = y2Hdr + 19, zmDiskY = zmBusY + 26;
    const H = zmDiskY + zmBh + 34;

    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const pulseArrows = (x, yFrom, yTo, col, count) => {
      const totalMs = count * STEP_MS;
      const link = svg.append("line").attr("x1", x).attr("x2", x).attr("y1", yFrom).attr("y2", yTo)
        .attr("stroke", col).attr("stroke-width", 2).attr("opacity", 0);
      link.transition().duration(40).attr("opacity", 0.85)
        .transition().delay(Math.max(40, totalMs - 50)).duration(120).attr("opacity", 0.16);

      const arrows = count <= 8 ? count : Math.ceil(count / 2);
      const aStep = totalMs / arrows;
      for (let k = 0; k < arrows; k++) {
        const tri = svg.append("path").attr("d", "M-4,-4.5 L4,-4.5 L0,2 Z")
          .attr("fill", col).attr("transform", `translate(${x},${yFrom})`).attr("opacity", 0);
        tri.transition().delay(k * aStep).duration(20).attr("opacity", 1)
          .transition().duration(Math.max(80, aStep - 25)).ease(d3.easeLinear)
          .attr("transform", `translate(${x},${yTo})`)
          .transition().duration(20).attr("opacity", 0);
      }
    };

    const drawTiles = (x, y, count, fillCol, animateFlag, padFrom = Infinity, hasSplit = false) => {
      const topY = y + 30;
      for (let k = 0; k < count; k++) {
        const r = Math.floor(k / COLS), c = k % COLS;
        const tx = x + PAD_X + c * (TW + TG);
        const ty = topY + r * (TH + TG) + (hasSplit && r >= 4 ? REC_GAP : 0);
        const isPad = k >= padFrom;
        const tile = svg.append("rect").attr("x", tx).attr("y", ty)
          .attr("width", animateFlag ? 0 : TW).attr("height", TH).attr("rx", 2)
          .attr("fill", fillCol).attr("opacity", isPad ? 0.25 : 1);
        if (animateFlag) {
          tile.transition().delay(k * STEP_MS).duration(STEP_MS * 0.9).ease(d3.easeLinear)
            .attr("width", TW);
        }
      }
    };

    const r1Dur = r1.blks * STEP_MS;
    const zmDur = zm.blks * STEP_MS;
    const r1Tot = (r1Dur / 1000).toFixed(1);
    const zmTot = (zmDur / 1000).toFixed(1);

    // --- Panel 1: Classic RAID 1 ---
    svg.append("text").attr("x", 24).attr("y", 17).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text("RAID 1 (block-layer mirror — overwrite in place)");
    const r1Badge = svg.append("text").attr("x", W - 24).attr("y", 17).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--parity)")
      .text(`2W (0R) · ${r1.eff} · SPLIT RISK`);

    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", x0 + cw + gap + cw / 2).attr("y1", r1BusY).attr("y2", r1BusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    const diskCols = ["var(--data)", "var(--mirror)"];
    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", r1BusY).attr("y2", r1DiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);
      svg.append("rect").attr("x", x).attr("y", r1DiskY).attr("width", cw).attr("height", r1Bh).attr("rx", 5)
        .attr("fill", "#fff").attr("stroke", "#c9c7be");
      svg.append("text").attr("x", cx).attr("y", r1DiskY + 13).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text(`disk ${d} (${d === 0 ? "primary" : "mirror"})`);
      svg.append("text").attr("x", cx).attr("y", r1DiskY + 24).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", diskCols[d]).text(r1.labels[d]);

      if (animate) pulseArrows(cx, r1BusY + 2, r1DiskY - 2, "var(--ink)", r1.blks);
      drawTiles(x, r1DiskY, r1.blks, diskCols[d], animate);
    }

    if (animate) {
      r1Badge.text(`Writing ${r1.blks}×4K/disk (in-place)...`)
        .transition().delay(r1Dur).duration(1).text(`Done (${r1Tot}s) · 2W (0R) · ${r1.eff} · SPLIT RISK`);
    }

    // --- Panel 2: ZFS mirror vdev ---
    const zmWarn = writeKB === 129 && !compress;
    svg.append("text").attr("x", 24).attr("y", y2Hdr).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text(compress ? "ZFS mirror vdev (CoW + checksum · LZ4 ON)" : "ZFS mirror vdev (CoW + checksum · compression OFF)");
    const zmBadge = svg.append("text").attr("x", W - 24).attr("y", y2Hdr).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", zmWarn ? "var(--parity)" : "var(--rec)")
      .text(`2W (0R) · ${zm.eff} · TXG ATOMIC`);

    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", x0 + cw + gap + cw / 2).attr("y1", zmBusY).attr("y2", zmBusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    // Inline CoW + Merkle badge centered on the ZFS mirror bus
    svg.append("rect").attr("x", W / 2 - 78).attr("y", zmBusY - 9).attr("width", 156).attr("height", 18).attr("rx", 4)
      .attr("fill", "#edf7ef").attr("stroke", "var(--rec)").attr("stroke-width", 1);
    svg.append("text").attr("x", W / 2).attr("y", zmBusY + 3.5).attr("text-anchor", "middle")
      .style("font", "600 9.5px var(--mono)").attr("fill", "var(--rec)").text("CoW free space + hash");

    if (zmHasSplit) {
      const topY = zmDiskY + 30;
      svg.append("text").attr("x", x0 - 10).attr("y", topY + 32).attr("text-anchor", "end")
        .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text("R0");
      svg.append("text").attr("x", x0 - 10).attr("y", compress ? topY + 77.5 : topY + 100).attr("text-anchor", "end")
        .style("font", "600 10px var(--mono)").attr("fill", compress ? "var(--rec)" : "var(--parity)").text("R1");
    }

    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", zmBusY).attr("y2", zmDiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);
      svg.append("rect").attr("x", x).attr("y", zmDiskY).attr("width", cw).attr("height", zmBh).attr("rx", 5)
        .attr("fill", "#fff").attr("stroke", "#c9c7be");
      svg.append("text").attr("x", cx).attr("y", zmDiskY + 13).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text(`disk ${d} (${d === 0 ? "copy A" : "copy B"})`);
      svg.append("text").attr("x", cx).attr("y", zmDiskY + 24).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", diskCols[d]).text(zm.labels[d]);

      if (zmHasSplit) {
        const topY = zmDiskY + 30;
        const splitY = topY + 4 * TH + 3 * TG + (TG + REC_GAP) / 2;
        svg.append("line").attr("x1", x + PAD_X).attr("x2", x + cw - PAD_X).attr("y1", splitY).attr("y2", splitY)
          .attr("stroke", "#d5d3ca").attr("stroke-dasharray", "3 2").attr("stroke-width", 1);
      }

      if (animate) pulseArrows(cx, zmBusY + 2, zmDiskY - 2, "var(--ink)", zm.blks);
      drawTiles(x, zmDiskY, zm.blks, diskCols[d], animate, zm.padFrom ?? Infinity, zmHasSplit);
    }

    if (animate) {
      zmBadge.text(`Writing ${zm.blks}×4K/disk + Merkle hash...`)
        .transition().delay(zmDur).duration(1).text(`✓ Done (${zmTot}s) · ${zm.eff} · TXG ATOMIC`);
    }

    // Bottom legend / timing summary
    svg.append("text").attr("x", W / 2).attr("y", H - 10).attr("text-anchor", "middle")
      .style("font", "600 10.8px var(--mono)").attr("fill", "var(--muted)")
      .text(`Each tile = one 4 KB sector (${STEP_MS} ms) · Black ↓ = parallel mirror write  |  RAID 1: ${r1Tot}s vs ZFS mirror: ${zmTot}s`);

    status.attr("class", "status " + (zmWarn ? "warn" : "ok"))
      .text(writeKB === 4 ? "No small-record cliff: 50% (1D+1M)"
        : writeKB === 129 && !compress ? "129 KB cliff: 25% (512 KB raw)"
        : writeKB === 129 && compress ? "LZ4 tail: psize 4 KB → 49% (264 KB)"
        : `Same ${zm.blks}×4K/disk + CoW & checksums`);

    const notes = {
      4: compress
        ? "Unlike RAID-Z (Section 9.4), a ZFS mirror has NO small-record efficiency drop: a 4 KB write takes 1 sector per disk = 50% raw efficiency, identical to RAID 1 — plus atomic CoW commit and Merkle checksums. Because ashift=12 sets a 4 KB minimum allocation, LZ4 cannot shrink below 1 sector."
        : "At 4 KB (1 record: lsize = psize = 4 KB), both RAID 1 and ZFS mirror write 1 × 4 KB sector to each disk in parallel (0 reads, 50% efficiency). The difference is integrity: RAID 1 overwrites the LBA in place (split-write risk on power cut, no checksum), whereas ZFS writes to fresh free space and commits atomically via TXG.",
      16: compress
        ? "At 16 KB, LZ4 runs on the whole record before allocating sectors. For incompressible payload (shown here), lsize = psize = 16 KB (4 sectors/disk, matching RAID 1's 0.4s write time) with CoW crash safety and self-healing reads. For compressible data (JSON, logs, DB pages), LZ4 shrinks psize to 1–2 sectors, making ZFS mirror BOTH smaller and faster than RAID 1."
        : "At 16 KB (4 × 4 KB sectors/disk), RAID 1 and ZFS mirror issue the exact same 2 parallel writes (0 reads, 0.4s, 50% efficiency). ZFS writes into fresh free space and records the Merkle checksum in the parent pointer so future reads automatically heal silent bit rot.",
      128: compress
        ? "At 128 KB (1 full record: 32 × 4 KB sectors/disk), incompressible data keeps lsize = psize = 128 KB (3.2s, 50% efficiency, matching RAID 1) while adding CoW snapshots, atomic TXGs, and self-healing checksums. Compressible files shrink psize below 128 KB, cutting both disk space and write time directly."
        : "At 128 KB (32 × 4 KB sectors/disk), both arrays finish in 3.2s with 0 reads and 50% efficiency. If power cuts halfway through writing disk 1, RAID 1 leaves disk 0 and disk 1 silently out of sync; ZFS discards the uncommitted CoW record cleanly and preserves the previous TXG.",
      129: compress
        ? "With LZ4 compression ON (default since OpenZFS 2.2), crossing recordsize still creates two logical 128 KB records (lsize = 128 KB each), but ZFS compresses Record 1's 1 KB data + 127 KB trailing zeros down to one 4 KB sector (psize = 4 KB). Total on disk drops to 33 sectors/disk (264 KB raw, 49% efficiency, 3.3s) — matching RAID 1's footprint while keeping CoW and checksums."
        : "Crossing recordsize (128 KB → 129 KB) reveals how ZFS differs from block RAID 1: ext4/XFS on RAID 1 simply adds one 4 KB sector (33 sectors/disk = 264 KB raw, 49%, 3.3s). Because multi-record ZFS files fix every record's logical size at recordsize (lsize = 128 KB), turning compression OFF forces Record 1 (R1) to write 1 KB of data plus 127 KB of zero-padding (31 faded tiles/disk) — doubling raw space to 512 KB (25% efficiency, 6.4s). Toggle Compression ON (LZ4) above to eliminate that padding.",
    };
    explain.text(notes[writeKB]);
  }
  render(false);
}

// --- 9.4 Fixed-width RAID 5 vs Variable-width RAID-Z1 ---
function raidzView(el) {
  let writeKB = 16; // 4 | 16 | 128 | 129
  let compress = false; // false = OFF, true = ON (LZ4)
  const sizes = [4, 16, 128, 129];

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = sizes.map(sz => bar.append("button").text(`${sz} KB write`).on("click", () => { writeKB = sz; render(true); }));
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  ctl.append("span").attr("class", "lvl-tag").text("ZFS compression:");
  const cOffBtn = ctl.append("button").attr("class", "mini-btn").text("OFF").on("click", () => { compress = false; render(true); });
  const cOnBtn = ctl.append("button").attr("class", "mini-btn").text("ON (LZ4)").on("click", () => { compress = true; render(true); });
  const bpInfo = ctl.append("span").attr("class", "lvl-count");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render(animate) {
    btns.forEach((b, i) => b.classed("active", sizes[i] === writeKB));
    cOffBtn.classed("active", !compress);
    cOnBtn.classed("active", compress);
    svgWrap.html("");

    // 5 disks, 4 KB physical sectors (ashift=12). Every 4 KB sector block takes STEP_MS to read or write.
    const n = 5, STEP_MS = 200;
    const r5 = writeKB === 4
      ? { io: "4 I/Os (2R+2W)", hole: "WRITE HOLE", readBlks: 1, writeBlks: 1,
          readDisks: [0, 4], writeDisks: [0, 4], writePerDisk: { 0: 1, 4: 1 },
          labels: ["D0: 1×4K", "idle", "idle", "idle", "P: 1×4K"] }
      : writeKB === 16
        ? { io: "4 I/Os (2R+2W)", hole: "WRITE HOLE", readBlks: 4, writeBlks: 4,
            readDisks: [0, 4], writeDisks: [0, 4], writePerDisk: { 0: 4, 4: 4 },
            labels: ["D0: 4×4K", "idle", "idle", "idle", "P: 4×4K"] }
        : writeKB === 128
          ? { io: "5 I/Os (2R+3W)", hole: "WRITE HOLE", readBlks: 16, writeBlks: 16,
              readDisks: [2, 3], writeDisks: [0, 1, 4], writePerDisk: { 0: 16, 1: 16, 4: 16 },
              labels: ["D0: 16×4K W", "D1: 16×4K W", "D2: 16×4K R", "D3: 16×4K R", "P: 16×4K W"] }
          : { io: "6 I/Os (2R+4W)", hole: "WRITE HOLE", readBlks: 16, writeBlks: 16,
              readDisks: [2, 3], writeDisks: [0, 1, 2, 4], writePerDisk: { 0: 16, 1: 16, 2: 1, 4: 16 },
              labels: ["D0: 16×4K W", "D1: 16×4K W", "D2: 16R + 1W", "D3: 16×4K R", "P: 16×4K W"] };

    const rz = writeKB === 4
      ? { io: "2 writes (0 reads)", hole: "NO WRITE HOLE", eff: "50% (1D+1P)", writeBlks: 1,
          bp: "lsize = 4 KB → psize = 4 KB (min 1 sector)",
          cols: ["var(--data)", "var(--parity)", null, null, null], labels: ["D: 1×4K", "P: 1×4K", "free", "free", "free"] }
      : writeKB === 16
        ? { io: "5 writes (0 reads)", hole: "NO WRITE HOLE", eff: "80% (4D+1P)", writeBlks: 1,
            bp: compress ? "lsize = 16 KB → psize = 16 KB (incompressible data)" : "lsize = 16 KB → psize = 16 KB (1 record)",
            cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"], labels: ["D0: 1×4K", "D1: 1×4K", "D2: 1×4K", "D3: 1×4K", "P: 1×4K"] }
        : writeKB === 128
          ? { io: "5 writes (0 reads)", hole: "NO WRITE HOLE", eff: "80% (32D+8P)", writeBlks: 8,
              bp: compress ? "lsize = 128 KB → psize = 128 KB (incompressible data)" : "lsize = 128 KB → psize = 128 KB (1 record)",
              cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"], labels: ["D0: 8×4K", "D1: 8×4K", "D2: 8×4K", "D3: 8×4K", "P: 8×4K"] }
          : !compress
            ? { io: "2 records (0 reads)", hole: "NO WRITE HOLE", eff: "40% (64D+16P)", writeBlks: 16,
                bp: "Rec 0: lsize 128K → psize 128K · Rec 1: lsize 128K → psize 128K",
                // Rec 0 = 8 tiles/disk live; Rec 1 = tile 8 on disk 0 holds 1 KB live, remaining 31 data tiles are zero-pad (faded) + 8 parity tiles
                padFrom: [9, 8, 8, 8, 16],
                cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"],
                labels: ["D0: 9 live+7 pad", "D1: 8 live+8 pad", "D2: 8 live+8 pad", "D3: 8 live+8 pad", "P: 16×4K (2 rec)"] }
            : { io: "2 records (0 reads)", hole: "NO WRITE HOLE", eff: "77% (33D+9P)", writeBlks: 9,
                bp: "Rec 0: 128K → 128K · Rec 1: lsize 128K → psize 4K (zeros collapsed)",
                writePerDisk: { 0: 9, 1: 8, 2: 8, 3: 8, 4: 9 },
                cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"],
                labels: ["D0: 8+1×4K", "D1: 8×4K", "D2: 8×4K", "D3: 8×4K", "P: 8+1×4K"] };

    bpInfo.text(rz.bp);

    const rzHasSplit = writeKB === 129;
    const W = 680, cw = 114, gap = 14, x0 = (W - (n * cw + (n - 1) * gap)) / 2;
    const COLS = 4, PAD_X = 7, TG = 3, TH = 12, REC_GAP = 8;
    const TW = (cw - 2 * PAD_X - (COLS - 1) * TG) / COLS;
    const cardH = (maxBlks, hasSplit = false) => {
      const rows = Math.max(1, Math.ceil(maxBlks / COLS));
      return 30 + rows * TH + (rows - 1) * TG + (hasSplit ? REC_GAP : 0) + 8;
    };
    const r5Bh = cardH(Math.max(r5.readBlks, r5.writeBlks));
    const rzBh = cardH(rz.writeBlks, rzHasSplit);
    const r5BusY = 36, r5DiskY = 62;
    const y2Hdr = r5DiskY + r5Bh + 34, rzBusY = y2Hdr + 19, rzDiskY = rzBusY + 26;
    const H = rzDiskY + rzBh + 34;

    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Pulse one arrow per block so transfer activity stays alive for the whole duration
    const pulseArrows = (x, yFrom, yTo, col, startDelay, count, stepMs) => {
      const link = svg.append("line").attr("x1", x).attr("x2", x).attr("y1", yFrom).attr("y2", yTo)
        .attr("stroke", col).attr("stroke-width", 2).attr("opacity", 0);
      link.transition().delay(startDelay).duration(50).attr("opacity", 0.85)
        .transition().delay(Math.max(40, count * stepMs - 60)).duration(120).attr("opacity", 0.16);

      const dir = yTo > yFrom ? 1 : -1;
      for (let k = 0; k < count; k++) {
        const tri = svg.append("path")
          .attr("d", dir > 0 ? "M-4,-4.5 L4,-4.5 L0,2 Z" : "M-4,4.5 L4,4.5 L0,-2 Z")
          .attr("fill", col).attr("transform", `translate(${x},${yFrom})`).attr("opacity", 0);
        tri.transition().delay(startDelay + k * stepMs).duration(20).attr("opacity", 1)
          .transition().duration(Math.max(90, stepMs - 30)).ease(d3.easeLinear)
          .attr("transform", `translate(${x},${yTo})`)
          .transition().duration(20).attr("opacity", 0);
      }
    };

    // Draw fixed-size 4 KB sector tiles (always 4 per row = 1/4 disk width), adding rows as needed
    const drawTiles = (x, y, count, fillCol, startDelay, animateFlag, padFrom = Infinity, hasSplit = false) => {
      const topY = y + 30;
      for (let k = 0; k < count; k++) {
        const r = Math.floor(k / COLS), c = k % COLS;
        const tx = x + PAD_X + c * (TW + TG);
        const ty = topY + r * (TH + TG) + (hasSplit && r >= 2 ? REC_GAP : 0);
        const isPad = k >= padFrom;
        const tile = svg.append("rect").attr("x", tx).attr("y", ty)
          .attr("width", animateFlag ? 0 : TW).attr("height", TH).attr("rx", 2)
          .attr("fill", fillCol).attr("opacity", isPad ? 0.25 : 1);
        if (animateFlag) {
          tile.transition().delay(startDelay + k * STEP_MS).duration(STEP_MS * 0.9).ease(d3.easeLinear)
            .attr("width", TW);
        }
      }
    };

    // --- Panel 1: RAID 5 ---
    const r5ReadDur = r5.readBlks * STEP_MS;
    const r5WriteDur = r5.writeBlks * STEP_MS;

    svg.append("text").attr("x", x0).attr("y", 17).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text("RAID 5 (fixed 64 KB chunks — overwrite in place)");
    const r5Badge = svg.append("text").attr("x", W - x0).attr("y", 17).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--fail)")
      .text(`${r5.io} · ${r5.hole}`);

    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", W - x0 - cw / 2).attr("y1", r5BusY).attr("y2", r5BusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      const isWrite = r5.writeDisks.includes(d);
      const isRead = r5.readDisks.includes(d);
      const isReadOnly = !isWrite && isRead;
      const active = isWrite || isRead;

      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", r5BusY).attr("y2", r5DiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);
      svg.append("rect").attr("x", x).attr("y", r5DiskY).attr("width", cw).attr("height", r5Bh).attr("rx", 5)
        .attr("fill", active ? "#fff" : "#f2f1ec").attr("stroke", active ? "#c9c7be" : "#dedcd4");

      svg.append("text").attr("x", cx).attr("y", r5DiskY + 13).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text(`disk ${d}`);
      svg.append("text").attr("x", cx).attr("y", r5DiskY + 24).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)")
        .attr("fill", isWrite ? (d === 4 ? "var(--parity)" : "var(--data)") : isReadOnly ? "var(--rec)" : "var(--muted)")
        .text(r5.labels[d]);

      if (animate && isRead) {
        pulseArrows(cx, r5DiskY - 2, r5BusY + 2, "var(--rec)", 0, r5.readBlks, STEP_MS);
        drawTiles(x, r5DiskY, r5.readBlks, "var(--rec)", 0, true);
      } else if (!animate && isReadOnly) {
        drawTiles(x, r5DiskY, r5.readBlks, "var(--rec)", 0, false);
      }
      if (isWrite) {
        const wCol = d === 4 ? "var(--parity)" : "var(--data)";
        const wCnt = r5.writePerDisk[d] ?? r5.writeBlks;
        if (animate) pulseArrows(cx, r5BusY + 2, r5DiskY - 2, "var(--ink)", r5ReadDur + 120, wCnt, STEP_MS);
        drawTiles(x, r5DiskY, wCnt, wCol, r5ReadDur + 120, animate);
      }
    }

    const rzWriteDur = rz.writeBlks * STEP_MS;
    const r5Tot = ((r5ReadDur + r5WriteDur) / 1000).toFixed(1);
    const rzTot = (rzWriteDur / 1000).toFixed(1);

    if (animate) {
      r5Badge.text(`Phase 1: reading ${r5.readBlks}×4K/disk...`)
        .transition().delay(r5ReadDur + 120).duration(1).text(`Phase 2: writing ${r5.writeBlks}×4K/disk...`)
        .transition().delay(r5WriteDur).duration(1).text(`Done (${r5Tot}s) · ${r5.io} · ${r5.hole}`);
    }

    // --- Panel 2: RAID-Z1 ---
    const rzWarn = writeKB === 4 || (writeKB === 129 && !compress);

    svg.append("text").attr("x", x0).attr("y", y2Hdr).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text(compress ? "RAID-Z1 (variable-width CoW · LZ4 compression ON)" : "RAID-Z1 (variable-width CoW · compression OFF)");
    const rzBadge = svg.append("text").attr("x", W - x0).attr("y", y2Hdr).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", rzWarn ? "var(--parity)" : "var(--rec)")
      .text(`${rz.io} · ${rz.eff}`);

    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", W - x0 - cw / 2).attr("y1", rzBusY).attr("y2", rzBusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    if (rzHasSplit) {
      const topY = rzDiskY + 30;
      svg.append("text").attr("x", x0 - 6).attr("y", topY + 16.5).attr("text-anchor", "end")
        .style("font", "600 9.5px var(--mono)").attr("fill", "var(--muted)").text("R0");
      svg.append("text").attr("x", x0 - 6).attr("y", compress ? topY + 47 : topY + 54.5).attr("text-anchor", "end")
        .style("font", "600 9.5px var(--mono)").attr("fill", compress ? "var(--rec)" : "var(--parity)").text("R1");
    }

    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      const col = rz.cols[d];

      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", rzBusY).attr("y2", rzDiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);
      svg.append("rect").attr("x", x).attr("y", rzDiskY).attr("width", cw).attr("height", rzBh).attr("rx", 5)
        .attr("fill", col ? "#fff" : "#fafaf7").attr("stroke", col ? "#c9c7be" : "#dedcd4")
        .attr("stroke-dasharray", col ? null : "4 3");

      svg.append("text").attr("x", cx).attr("y", rzDiskY + 13).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "var(--muted)").text(`disk ${d}`);
      svg.append("text").attr("x", cx).attr("y", rzDiskY + 24).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", col || "var(--muted)").text(rz.labels[d]);

      if (rzHasSplit) {
        const topY = rzDiskY + 30;
        const splitY = topY + 2 * TH + TG + (TG + REC_GAP) / 2;
        svg.append("line").attr("x1", x + PAD_X).attr("x2", x + cw - PAD_X).attr("y1", splitY).attr("y2", splitY)
          .attr("stroke", "#d5d3ca").attr("stroke-dasharray", "3 2").attr("stroke-width", 1);
      }

      if (col) {
        const wCnt = rz.writePerDisk ? (rz.writePerDisk[d] ?? rz.writeBlks) : rz.writeBlks;
        if (animate) pulseArrows(cx, rzBusY + 2, rzDiskY - 2, "var(--ink)", 0, wCnt, STEP_MS);
        drawTiles(x, rzDiskY, wCnt, col, 0, animate, rz.padFrom ? rz.padFrom[d] : Infinity, rzHasSplit);
      }
    }

    if (animate) {
      const wLabel = rz.writePerDisk ? `8–${rz.writeBlks}` : `${rz.writeBlks}`;
      rzBadge.text(`Writing ${wLabel}×4K/disk (0 reads)...`)
        .transition().delay(rzWriteDur).duration(1).text(`✓ Done (${rzTot}s) · ${rz.eff}`);
    }

    // Bottom legend / timing summary
    svg.append("text").attr("x", W / 2).attr("y", H - 10).attr("text-anchor", "middle")
      .style("font", "600 10.8px var(--mono)").attr("fill", "var(--muted)")
      .text(`Each tile = one 4 KB sector (${STEP_MS} ms) · Green ↑ = read · Black ↓ = write  |  RAID 5: ${r5Tot}s vs RAID-Z1: ${rzTot}s`);

    status.attr("class", "status " + (rzWarn ? "warn" : "ok"))
      .text(writeKB === 4 ? "4 KB trap: 0 reads, 50% efficiency"
        : writeKB === 129 && !compress ? "129 KB cliff: 40% (320 KB raw)"
        : writeKB === 129 && compress ? "LZ4 tail: psize 4 KB → 77% (168 KB)"
        : `Full-width CoW stripe: ${rz.eff}`);

    const notes = {
      4: compress
        ? "LZ4 compression is active (default since OpenZFS 2.2), but a 4 KB record already fits in 1 physical sector (ashift=12): ZFS cannot allocate less than one 4 KB sector, so physical size (psize) stays 4 KB (1D + 1P = 50% efficiency) even for compressible data."
        : "A 4 KB single-record file (logical size lsize = physical size psize = 4 KB) on 5-disk RAID-Z1 avoids RAID 5's 4-I/O RMW and write hole (only 2 writes, finishes 2× sooner), BUT pays 1 parity sector for 1 data sector = 50% efficiency — mirror-level space overhead. That is why tiny-record workloads (e.g. 4–8 KB DBs) belong on ZFS mirror vdevs.",
      16: compress
        ? "LZ4 compresses each filesystem record independently before allocating disk sectors. Assuming incompressible user data (shown here), LZ4 aborts and stores the record raw (lsize = psize = 16 KB → 4D + 1P, 80%). Compressible data (text, JSON, logs) would shrink psize to 1–2 sectors — though shrinking below 16 KB also drops stripe width toward 50% parity overhead."
        : "At 16 KB (1 record: lsize = psize = 16 KB = 4 × 4 KB sectors), RAID-Z1 writes 1 × 4 KB sector to each of the 5 disks in parallel with 0 reads (0.2s vs 1.6s for RAID 5's 4-sector read + 4-sector write RMW) and reaches full 80% space efficiency.",
      128: compress
        ? "LZ4 compresses each record independently. Assuming incompressible user data (e.g. encrypted or media bytes, shown here), ZFS stores the record raw (lsize = psize = 128 KB → 32D + 8P = 160 KB, 80%). For compressible data, psize shrinks to a multiple of 4 KB and RAID-Z1 writes fewer full-width stripes."
        : "At 128 KB (1 full record: lsize = psize = 128 KB = 32 × 4 KB data sectors = 8 full-width stripes), RAID-Z1 writes 8 × 4 KB sectors sequentially to every disk in parallel (1.6s, zero reads, 80% efficiency) — while 64 KB-chunk RAID 5 must read 16 × 4 KB sectors from disks 2–3 before writing 16 × 4 KB sectors to disks 0, 1, and 4 (6.4s — 4× longer).",
      129: compress
        ? "With LZ4 compression ON (default since OpenZFS 2.2), Record 1 (R1) still has logical size lsize = 128 KB, but ZFS compresses the record's full payload (1 KB data + 127 KB trailing zeros) before allocating disk blocks. LZ4 collapses those 127 KB of zeros so Record 1's physical size shrinks to one 4 KB sector (psize = 4 KB) — a full 128 KB record does NOT have to be written to disk. RAID-Z1 allocates only 1D + 1P (8 KB) for R1 below the dashed split (total 33D + 9P = 168 KB raw → 129 / 168 ≈ 77% efficiency in 1.8s, assuming incompressible user data in R0)."
        : "Crossing recordsize (128 KB → 129 KB) triggers a sharp cliff: once a file needs more than one record, EVERY record has logical size lsize = recordsize (128 KB). With compression OFF, physical size equals logical size (psize = lsize = 128 KB), so Record 1 (R1) physically writes all 1 KB of user data plus 127 KB of trailing zero-padding (faded tiles below the dashed split) — doubling raw space from 160 KB to 320 KB (129 / 320 = 40% efficiency) and doubling write time to 3.2s. Toggle Compression ON (LZ4) above to see how OpenZFS's default eliminates that zero-padding.",
    };
    explain.text(notes[writeKB]);
  }
  render(false);
}

// --- 9.5 RAID-Z in detail: worked 4 KB multi-write + DVA mapping ---
function raidzDetailView(el) {
  const DCOLS = 5, NPARITY = 1, ROWS = 3, TOTAL_SECTORS = DCOLS * ROWS;
  let records = [], nextNum = 3, nextB = 4, w1Overwritten = false, snapPin = false;
  let selectedId = "w2", lastAction = "init";

  function map4KB(b) {
    const f = b % DCOLS;
    const oRow = Math.floor(b / DCOLS);
    const pCol = { disk: f, row: oRow, bIdx: b, offKB: oRow * 4 };
    const rawCol1 = f + 1;
    const wrapped = rawCol1 >= DCOLS;
    const dDisk = wrapped ? rawCol1 - DCOLS : rawCol1;
    const dRow = wrapped ? oRow + 1 : oRow;
    const dCol = { disk: dDisk, row: dRow, bIdx: b + 1, offKB: dRow * 4, wrapped };
    return { b, ioOffKB: b * 4, f, oRow, pCol, dCol, wrapped };
  }

  function resetState() {
    records = [
      { id: "w1", label: "W1", pLbl: "P1", dLbl: "D1", b: 0, state: "live" },
      { id: "w2", label: "W2", pLbl: "P2", dLbl: "D2", b: 2, state: "live" },
    ];
    nextNum = 3;
    nextB = 4;
    w1Overwritten = false;
    selectedId = "w2";
    lastAction = "init";
  }
  resetState();

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btnWrite = bar.append("button").text("Write next 4 KB").on("click", () => {
    if (nextB + 2 > TOTAL_SECTORS) return;
    const rec = {
      id: `w${nextNum}`, label: `W${nextNum}`,
      pLbl: `P${nextNum}`, dLbl: `D${nextNum}`,
      b: nextB, state: "live",
    };
    records.push(rec);
    selectedId = rec.id;
    lastAction = "append";
    nextNum += 1;
    nextB += 2;
    render();
  });
  const btnOverwrite = bar.append("button").text("Overwrite W1 (CoW)").on("click", () => {
    if (w1Overwritten || nextB + 2 > TOTAL_SECTORS) return;
    const w1 = records.find(r => r.id === "w1");
    if (w1) w1.state = "old";
    const rec = {
      id: "w1p", label: "W1'", pLbl: "P1'", dLbl: "D1'",
      b: nextB, state: "live", replaces: "w1",
    };
    records.push(rec);
    selectedId = rec.id;
    w1Overwritten = true;
    lastAction = "overwrite";
    nextB += 2;
    render();
  });
  bar.append("button").text("Reset (W1 + W2)").on("click", () => {
    resetState();
    render();
  });
  const status = bar.append("span").attr("class", "status");

  const snapBar = root.append("div").attr("class", "tree-controls");
  snapBar.append("span").attr("class", "lvl-tag").text("Snapshot pinning:");
  const snapBtns = [
    { val: false, lbl: "OFF" },
    { val: true,  lbl: "ON (@snap1)" },
  ].map(o => snapBar.append("button").attr("class", "mini-btn").text(o.lbl).on("click", () => {
    snapPin = o.val;
    lastAction = "snap";
    render();
  }));
  snapBar.append("span").attr("class", "lvl-count").text("dcols=5 · nparity=1 · ashift=12 (4 KB)");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    btnWrite.attr("disabled", nextB + 2 > TOTAL_SECTORS ? true : null);
    btnOverwrite.attr("disabled", (w1Overwritten || nextB + 2 > TOTAL_SECTORS) ? true : null);
    snapBtns.forEach((b, i) => b.classed("active", snapPin === (i === 1)));

    const sel = records.find(r => r.id === selectedId) || records[records.length - 1];
    const selMap = map4KB(sel.b);
    const liveCount = records.filter(r => r.state === "live").length;

    if (w1Overwritten && lastAction === "overwrite") {
      status.attr("class", snapPin ? "status warn" : "status ok")
        .text(snapPin ? "W1' written · old P1+D1 pinned" : "W1' written · old P1+D1 freed");
    } else if (sel.state === "old") {
      status.attr("class", snapPin ? "status warn" : "status")
        .text(snapPin ? `${liveCount} live · ${sel.label} (@snap1, b=${sel.b})` : `${liveCount} live · ${sel.label} (freed, b=${sel.b})`);
    } else if (selMap.wrapped) {
      status.attr("class", "status warn").text(`${liveCount} live · ${sel.label} wraps row ${selMap.pCol.row}→${selMap.dCol.row}`);
    } else {
      status.attr("class", "status ok").text(`${liveCount} live · ${sel.label} at b=${sel.b} (off ${selMap.ioOffKB} KB)`);
    }

    // Build lookup from logical sector b (0..14) -> { rec, role: "P"|"D" }
    const cellMap = new Map();
    records.forEach(rec => {
      const m = map4KB(rec.b);
      cellMap.set(m.pCol.bIdx, { rec, role: "P", m });
      cellMap.set(m.dCol.bIdx, { rec, role: "D", m });
    });

    svgWrap.html("");
    const W = 680, H = 336;
    const LEFT = 80, colW = 108, colGap = 10, cellH = 46, rowGap = 10, gridY = 30;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Disk column headers
    for (let d = 0; d < DCOLS; d++) {
      const cx = LEFT + d * (colW + colGap) + colW / 2;
      svg.append("text").attr("class", "disk-label").attr("x", cx).attr("y", 18)
        .attr("text-anchor", "middle").text(`disk ${d}`);
    }

    // Row labels + cells
    for (let r = 0; r < ROWS; r++) {
      const ry = gridY + r * (cellH + rowGap);
      svg.append("text").attr("x", LEFT - 10).attr("y", ry + 20).attr("text-anchor", "end")
        .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)").text(`row ${r}`);
      svg.append("text").attr("x", LEFT - 10).attr("y", ry + 34).attr("text-anchor", "end")
        .style("font", "9.5px var(--mono)").attr("fill", "var(--muted)").text(`off ${r * 4} KB`);

      for (let d = 0; d < DCOLS; d++) {
        const bIdx = r * DCOLS + d;
        const cx = LEFT + d * (colW + colGap);
        const hit = cellMap.get(bIdx);

        if (!hit) {
          svg.append("rect").attr("x", cx).attr("y", ry).attr("width", colW).attr("height", cellH).attr("rx", 5)
            .attr("fill", "#fafaf7").attr("stroke", "#d5d3ca").attr("stroke-dasharray", "4 3");
          svg.append("text").attr("x", cx + colW / 2).attr("y", ry + 21).attr("text-anchor", "middle")
            .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(`b = ${bIdx}`);
          svg.append("text").attr("x", cx + colW / 2).attr("y", ry + 35).attr("text-anchor", "middle")
            .style("font", "9px var(--mono)").attr("fill", "#9b9d9f").text("free (4 KB)");
          continue;
        }

        const { rec, role } = hit;
        const isSel = rec.id === sel.id;
        const isOld = rec.state === "old";
        const isFreed = isOld && !snapPin;
        const isPinned = isOld && snapPin;

        const g = svg.append("g").style("cursor", "pointer").on("click", () => {
          selectedId = rec.id;
          lastAction = "select";
          render();
        });

        let fill = role === "P" ? "var(--parity)" : "var(--data)";
        let stroke = isSel ? "var(--ink)" : "none";
        let sw = isSel ? 2.5 : 1;
        let dash = null;
        let txtCol = "#fff";
        let subCol = "rgba(255,255,255,0.88)";

        if (isFreed) {
          fill = "#f6f5f1";
          stroke = isSel ? "var(--ink)" : "#b9b7ae";
          sw = isSel ? 2.5 : 1.2;
          dash = isSel ? null : "4 3";
          txtCol = "var(--muted)";
          subCol = "#8a8c90";
        } else if (isPinned) {
          fill = "var(--mirror)";
          stroke = isSel ? "var(--ink)" : "#455266";
          sw = isSel ? 2.5 : 1;
        }

        const rect = g.append("rect").attr("x", cx).attr("y", ry).attr("width", colW).attr("height", cellH).attr("rx", 5)
          .attr("fill", fill).attr("stroke", stroke).attr("stroke-width", sw);
        if (dash) rect.attr("stroke-dasharray", dash);

        const mainLbl = isFreed
          ? `${role === "P" ? rec.pLbl : rec.dLbl} (freed)`
          : isPinned
            ? `${role === "P" ? rec.pLbl : rec.dLbl} @snap1`
            : role === "P"
              ? `${rec.pLbl} = ${rec.dLbl}`
              : `${rec.dLbl} (4 KB)`;
        const subLbl = isFreed
          ? `b=${bIdx} · space map`
          : `b=${bIdx} · col ${role === "P" ? 0 : 1} (${role})`;

        g.append("text").attr("x", cx + colW / 2).attr("y", ry + 20).attr("text-anchor", "middle")
          .style("font", "600 11.5px var(--mono)").attr("fill", txtCol).text(mainLbl);
        g.append("text").attr("x", cx + colW / 2).attr("y", ry + 35).attr("text-anchor", "middle")
          .style("font", "9.5px var(--mono)").attr("fill", subCol).text(subLbl);
      }
    }

    // Compact legend row between grid and inspector card
    const legY = 204;
    const legs = [
      { x: 80,  fill: "var(--parity)", stroke: "none", dash: null, lbl: "col 0: Parity" },
      { x: 200, fill: "var(--data)",   stroke: "none", dash: null, lbl: "col 1: Data" },
      { x: 308, fill: "#f6f5f1",       stroke: "#b9b7ae", dash: "3 2", lbl: "Freed" },
      { x: 384, fill: "var(--mirror)", stroke: "none", dash: null, lbl: "Pinned @snap1" },
      { x: 512, fill: "#fff",          stroke: "var(--ink)", dash: null, lbl: "Selected blkptr_t" },
    ];
    legs.forEach(l => {
      const r = svg.append("rect").attr("x", l.x).attr("y", legY - 9).attr("width", 11).attr("height", 11).attr("rx", 2)
        .attr("fill", l.fill).attr("stroke", l.stroke).attr("stroke-width", l.stroke === "var(--ink)" ? 2 : 1);
      if (l.dash) r.attr("stroke-dasharray", l.dash);
      svg.append("text").attr("x", l.x + 16).attr("y", legY).style("font", "10px var(--mono)")
        .attr("fill", "var(--muted)").text(l.lbl);
    });

    // Bottom blkptr_t -> vdev_raidz_map_alloc() inspector card
    const cardY = 220;
    svg.append("rect").attr("x", 18).attr("y", cardY).attr("width", W - 36).attr("height", 108).attr("rx", 6)
      .attr("fill", "#fafaf7").attr("stroke", "#dcdad3");

    const stateTag = sel.state === "live" ? "live" : (snapPin ? "pinned @snap1" : "freed");
    svg.append("text").attr("x", 32).attr("y", cardY + 20)
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--ink)")
      .text(`blkptr_t [${sel.label} · ${stateTag}]: DVA=(vdev 0, off ${selMap.ioOffKB} KB, asize 8 KB) · psize=4 KB · cksum=fletcher4`);

    svg.append("text").attr("x", 32).attr("y", cardY + 39)
      .style("font", "10.5px var(--mono)").attr("fill", "#3b3d40")
      .text(`vdev_raidz_map_alloc(): b = ${selMap.ioOffKB} KB / 4 KB = ${selMap.b} · s = 1 · f = ${selMap.b} % 5 = ${selMap.f} · o = floor(${selMap.b}/5) = row ${selMap.oRow}`);

    // Parity & Data placement pills
    const pillY = cardY + 51;
    svg.append("rect").attr("x", 32).attr("y", pillY).attr("width", 292).attr("height", 24).attr("rx", 4)
      .attr("fill", "#fdf2e6").attr("stroke", "var(--parity)");
    svg.append("text").attr("x", 32 + 146).attr("y", pillY + 15.5).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--parity)")
      .text(`col 0 (${sel.pLbl}): disk ${selMap.pCol.disk}, row ${selMap.pCol.row} (off ${selMap.pCol.offKB} KB)`);

    svg.append("rect").attr("x", 336).attr("y", pillY).attr("width", 312).attr("height", 24).attr("rx", 4)
      .attr("fill", "#edf3fa").attr("stroke", "var(--data)");
    const dPillTxt = selMap.wrapped
      ? `col 1 (${sel.dLbl}): disk ${selMap.dCol.disk}, row ${selMap.dCol.row} (wrapped)`
      : `col 1 (${sel.dLbl}): disk ${selMap.dCol.disk}, row ${selMap.dCol.row} (off ${selMap.dCol.offKB} KB)`;
    svg.append("text").attr("x", 336 + 156).attr("y", pillY + 15.5).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--data)").text(dPillTxt);

    // Read-path footer line
    const readLine = (sel.state === "old" && !snapPin)
      ? `Unreferenced extent: both ${sel.pLbl} and ${sel.dLbl} (8 KB) returned to vdev space map after TXG commit.`
      : `Healthy read: reads ONLY col 1 (disk ${selMap.dCol.disk}, row ${selMap.dCol.row}) + hash · col 0 (${sel.pLbl}) only on error/scrub`;
    svg.append("text").attr("x", 32).attr("y", cardY + 95)
      .style("font", "600 10px var(--mono)")
      .attr("fill", (sel.state === "old" && !snapPin) ? "var(--muted)" : "var(--rec)")
      .text(readLine);

    // Dynamic prose note below the diagram
    if (lastAction === "overwrite") {
      explain.text(
        `CoW overwrite of W1: ZFS never overwrote P1 or D1 in place. Instead it allocated a brand-new 8 KB extent at b=${selMap.b} (P1' on disk ${selMap.pCol.disk} row ${selMap.pCol.row}, D1' on disk ${selMap.dCol.disk} row ${selMap.dCol.row}) and flipped the live blkptr_t atomically in the next TXG. ` +
        (snapPin
          ? "Because @snap1 still references W1's old blkptr_t, both P1 and D1 on disk 0–1 (row 0) stay pinned on disk until @snap1 is destroyed."
          : "Because no snapshot references W1, the entire old 8 KB allocation (both P1 and D1 on disk 0–1, row 0) is returned to the vdev space map for future reuse.")
      );
    } else if (selMap.wrapped) {
      explain.text(
        `Row wrap on ${sel.label} (b=${selMap.b}): col 0 (${sel.pLbl}) lands on disk ${selMap.pCol.disk}, row ${selMap.pCol.row}. Adding 1 exceeds disk 4, so col 1 (${sel.dLbl}) wraps to (4+1)%5 = disk ${selMap.dCol.disk} and advances to row ${selMap.dCol.row} (offset ${selMap.dCol.offKB} KB). Because 5 disks and 2-sector allocations are coprime, parity automatically rotates across all 5 disks.`
      );
    } else if (sel.id === "w2") {
      explain.text(
        "Worked second 4 KB write (W2): rather than touching W1's stripe on disk 0–1, ZFS allocates a fresh 8 KB extent at b=2 (io_offset = 8 KB). vdev_raidz_map_alloc() places P2 on disk 2, row 0 and D2 on disk 3, row 0. P1 and D1 remain untouched, and future reads locate D2 (and P2 on error) deterministically from W2's blkptr_t."
      );
    } else if (sel.state === "old") {
      explain.text(
        snapPin
          ? `Pinned W1 (@snap1): still reachable via @snap1's block pointer (DVA offset 0 KB, psize 4 KB). Both P1 (disk 0, row 0) and D1 (disk 1, row 0) remain intact while live reads follow W1'.`
          : `Freed W1: after W1' committed in a new TXG with no snapshots referencing offset 0 KB, ZFS freed both P1 (disk 0, row 0) and D1 (disk 1, row 0) together as one 8 KB range in the space map.`
      );
    } else {
      explain.text(
        `${sel.label} at b=${selMap.b} (io_offset = ${selMap.ioOffKB} KB, asize = 8 KB): col 0 (${sel.pLbl}) lands on disk ${selMap.pCol.disk}, row ${selMap.pCol.row} and col 1 (${sel.dLbl}) on disk ${selMap.dCol.disk}, row ${selMap.dCol.row}. No parity lookup table is stored anywhere — ZFS recomputes these exact coordinates from blkptr_t on every read.`
      );
    }
  }
  render();
}

// --- 9.6 Strengths, weaknesses & constraint picker ---
function fitView(el) {
  const CONSTRAINTS = [
    { id: "rot",  lbl: "Zero bit-rot tolerance",     wZfs: 3, wRaid: 0, why: "ZFS Merkle checksums detect and self-heal silent corruption automatically." },
    { id: "snap", lbl: "Instant snapshots / send",   wZfs: 3, wRaid: 0, why: "CoW snapshots cost ~0 bytes and support incremental zfs send/recv backups." },
    { id: "reb",  lbl: "Fast partially-full rebuilds", wZfs: 2, wRaid: 0, why: "ZFS resilvers only allocated blocks instead of copying empty terabytes." },
    { id: "ram",  lbl: "Tight RAM (< 4 GB)",         wZfs: 0, wRaid: 3, why: "ZFS ARC thrives on RAM; Linux md + ext4/XFS runs happily on tiny hosts." },
    { id: "grow", lbl: "Add 1 disk / reshape freely", wZfs: 0, wRaid: 3, why: "mdadm --grow reshapes arrays and changes levels; ZFS vdev topology is rigid." },
    { id: "full", lbl: "Pool stays > 85% full",      wZfs: 0, wRaid: 2, why: "CoW allocators fragment badly past ~80% full; classic ext4/XFS tolerates high fill better." },
    { id: "kern", lbl: "Mainline Linux only (no CDDL)", wZfs: 0, wRaid: 3, why: "Linux md is built into mainline kernels; OpenZFS requires out-of-tree CDDL/DKMS packages." },
    { id: "iops", lbl: "High random IOPS on parity", wZfs: 1, wRaid: 2, why: "One RAID-Z vdev caps near 1 disk's random IOPS (use ZFS mirror vdevs if you need random IOPS)." },
  ];

  const active = new Set(["rot", "snap"]);
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = CONSTRAINTS.map(c =>
    bar.append("button").text(c.lbl).on("click", () => {
      if (active.has(c.id)) active.delete(c.id); else active.add(c.id);
      render();
    })
  );
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    btns.forEach((b, i) => b.classed("active", active.has(CONSTRAINTS[i].id)));
    svgWrap.html("");

    const picked = CONSTRAINTS.filter(c => active.has(c.id));
    const zScore = picked.reduce((a, c) => a + c.wZfs, 0);
    const rScore = picked.reduce((a, c) => a + c.wRaid, 0);
    const maxS = Math.max(zScore, rScore, 6);

    const W = 680, H = 104, LEFT = 226, RIGHT = 72;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, maxS]).range([LEFT, W - RIGHT]);

    const rows = [
      { lbl: "ZFS (unified CoW pool)", val: zScore, col: "var(--rec)" },
      { lbl: "Classic RAID (md + ext4/XFS)", val: rScore, col: "var(--data)" },
    ];
    rows.forEach((r, i) => {
      const y = 16 + i * 38;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 10).attr("y", y + 15).attr("text-anchor", "end").text(r.lbl);
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", Math.max(4, x(r.val) - LEFT)).attr("height", 22)
        .attr("rx", 3).attr("fill", r.col);
      svg.append("text").attr("x", x(r.val) + 8).attr("y", y + 15).style("font", "600 11.5px var(--mono)").attr("fill", "var(--ink)")
        .text(`${r.val} pts`);
    });

    const verdict = picked.length === 0
      ? "Select one or more constraints above to compare ZFS vs classic mdadm + ext4/XFS."
      : zScore > rScore
        ? `Verdict: ZFS is the stronger fit (${zScore} vs ${rScore}).`
        : rScore > zScore
          ? `Verdict: Classic Linux md + ext4/XFS fits better (${rScore} vs ${zScore}).`
          : `Verdict: Close trade-off (${zScore} vs ${rScore}) — consider ZFS mirror vdevs or evaluate RAM & kernel constraints.`;

    explain.text(verdict + (picked.length ? "\n" + picked.map(c => `• ${c.lbl}: ${c.why}`).join("\n") : ""));
  }
  render();
}

collapseView(document.getElementById("collapse-viz"));
conceptMapView(document.getElementById("map-viz"));
mirrorView(document.getElementById("mirror-viz"));
raidzView(document.getElementById("raidz-viz"));
raidzDetailView(document.getElementById("raidz-detail-viz"));
fitView(document.getElementById("fit-viz"));
