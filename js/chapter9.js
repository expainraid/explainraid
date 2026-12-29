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

// --- 9.3 Fixed-width RAID 5 vs Variable-width RAID-Z1 ---
function raidzView(el) {
  let writeKB = 16; // 4 | 16 | 128
  const sizes = [4, 16, 128];

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = sizes.map(sz => bar.append("button").text(`${sz} KB write`).on("click", () => { writeKB = sz; render(true); }));
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render(animate) {
    btns.forEach((b, i) => b.classed("active", sizes[i] === writeKB));
    svgWrap.html("");

    // 5 disks, 4 KB physical sectors (ashift=12), constant per-disk transfer rate: 45 ms per KB
    const n = 5, MS_PER_KB = 45;
    const r5 = writeKB === 4
      ? { io: "4 I/Os (RMW: 2R + 2W)", hole: "WRITE HOLE", readKB: 4, writePerDiskKB: 4,
          readDisks: [0, 4], writeDisks: [0, 4], cells: ["D0 (4K/64K)", "D1 (idle)", "D2 (idle)", "D3 (idle)", "P (update)"] }
      : writeKB === 16
        ? { io: "4 I/Os (RMW: 2R + 2W)", hole: "WRITE HOLE", readKB: 16, writePerDiskKB: 16,
            readDisks: [0, 4], writeDisks: [0, 4], cells: ["D0 (16K/64K)", "D1 (idle)", "D2 (idle)", "D3 (idle)", "P (update)"] }
        : { io: "5 I/Os (RCW: 2R + 3W)", hole: "WRITE HOLE", readKB: 64, writePerDiskKB: 64,
            readDisks: [2, 3], writeDisks: [0, 1, 4], cells: ["D0 (64K W)", "D1 (64K W)", "D2 (64K R)", "D3 (64K R)", "P (64K W)"] };

    const rz = writeKB === 4
      ? { io: "2 writes (0 reads)", hole: "NO WRITE HOLE", eff: "50% (1D + 1P!)", writePerDiskKB: 4,
          writeDisks: [0, 1], cols: ["var(--data)", "var(--parity)", null, null, null], cells: ["D (4K)", "P (4K)", "free", "free", "free"] }
      : writeKB === 16
        ? { io: "5 writes (0 reads)", hole: "NO WRITE HOLE", eff: "80% (4D + 1P)", writePerDiskKB: 4,
            writeDisks: [0, 1, 2, 3, 4], cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"], cells: ["D0 (4K)", "D1 (4K)", "D2 (4K)", "D3 (4K)", "P (4K)"] }
        : { io: "5 writes (0 reads)", hole: "NO WRITE HOLE", eff: "80% (32D + 8P)", writePerDiskKB: 32,
            writeDisks: [0, 1, 2, 3, 4], cols: ["var(--data)", "var(--data)", "var(--data)", "var(--data)", "var(--parity)"], cells: ["8×4K D", "8×4K D", "8×4K D", "8×4K D", "8×4K P"] };

    const W = 680, H = 292;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const cw = 114, gap = 14, x0 = (W - (n * cw + (n - 1) * gap)) / 2;

    const animArrow = (x, yFrom, yTo, col, delay, dur) => {
      const link = svg.append("line").attr("x1", x).attr("x2", x).attr("y1", yFrom).attr("y2", yTo)
        .attr("stroke", col).attr("stroke-width", 2).attr("opacity", 0);
      link.transition().delay(delay).duration(60).attr("opacity", 0.9)
        .transition().delay(Math.max(40, dur - 80)).duration(120).attr("opacity", 0.18);

      const dir = yTo > yFrom ? 1 : -1;
      const tri = svg.append("path")
        .attr("d", dir > 0 ? "M-4.5,-5 L4.5,-5 L0,2 Z" : "M-4.5,5 L4.5,5 L0,-2 Z")
        .attr("fill", col).attr("transform", `translate(${x},${yFrom})`).attr("opacity", 0);
      tri.transition().delay(delay).duration(40).attr("opacity", 1)
        .transition().duration(Math.max(120, dur)).ease(d3.easeLinear)
        .attr("transform", `translate(${x},${yTo})`)
        .transition().duration(80).attr("opacity", 0);
    };

    // --- Panel 1: RAID 5 (2 phases: green Read old -> black Write new) ---
    const r5BusY = 36, r5DiskY = 62, bh = 54;
    const r5ReadDur = r5.readKB * MS_PER_KB;
    const r5WriteDur = r5.writePerDiskKB * MS_PER_KB;

    svg.append("text").attr("x", x0).attr("y", 17).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text("RAID 5 (fixed 64 KB chunks — overwrite in place)");
    const r5Badge = svg.append("text").attr("x", W - x0).attr("y", 17).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--fail)")
      .text(`${r5.io} · ${r5.hole}`);

    // Host bus bar for RAID 5
    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", W - x0 - cw / 2).attr("y1", r5BusY).attr("y2", r5BusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      const isWrite = r5.writeDisks.includes(d);
      const isRead = r5.readDisks.includes(d);
      const isReadOnly = !isWrite && isRead;
      const finalFill = isWrite ? (d === 4 ? "var(--parity)" : "var(--data)") : isReadOnly ? "var(--rec)" : "#f2f1ec";

      // Static connector tick
      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", r5BusY).attr("y2", r5DiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);

      // Base background box
      svg.append("rect").attr("x", x).attr("y", r5DiskY).attr("width", cw).attr("height", bh).attr("rx", 5)
        .attr("fill", "#f2f1ec").attr("stroke", "#d8d6ce");

      if (animate && isRead) {
        // Phase 1: green read sweep (disk -> host)
        animArrow(cx, r5DiskY - 2, r5BusY + 2, "var(--rec)", 0, r5ReadDur);
        const rBar = svg.append("rect").attr("x", x).attr("y", r5DiskY).attr("width", 0).attr("height", bh).attr("rx", 5)
          .attr("fill", "var(--rec)").attr("opacity", 0.88);
        rBar.transition().duration(r5ReadDur).ease(d3.easeLinear).attr("width", cw);
      }

      if (isWrite || isReadOnly) {
        const wBar = svg.append("rect").attr("x", x).attr("y", r5DiskY)
          .attr("width", animate ? 0 : cw).attr("height", bh).attr("rx", 5).attr("fill", finalFill);
        if (animate && isWrite) {
          // Phase 2: black write arrow (host -> disk) after Phase 1 reads complete
          animArrow(cx, r5BusY + 2, r5DiskY - 2, "var(--ink)", r5ReadDur + 80, r5WriteDur);
          wBar.transition().delay(r5ReadDur + 80).duration(r5WriteDur).ease(d3.easeLinear).attr("width", cw);
        } else if (animate && isReadOnly) {
          wBar.attr("width", 0); // green rBar above already fills to cw
        }
      }

      const txtCol = isWrite || isReadOnly ? "#fff" : "var(--muted)";
      const subCol = isWrite || isReadOnly ? "rgba(255,255,255,0.88)" : "var(--muted)";
      const txtDelay = animate ? (isRead ? 60 : r5ReadDur + 120) : 0;
      svg.append("text").attr("x", cx).attr("y", r5DiskY + 19).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", animate && (isWrite || isReadOnly) ? "var(--ink)" : subCol)
        .text(`disk ${d}`)
        .transition().delay(txtDelay).duration(80).attr("fill", subCol);
      svg.append("text").attr("x", cx).attr("y", r5DiskY + 38).attr("text-anchor", "middle")
        .style("font", "600 11.5px var(--mono)").attr("fill", animate && (isWrite || isReadOnly) ? "var(--ink)" : txtCol)
        .text(r5.cells[d])
        .transition().delay(txtDelay).duration(80).attr("fill", txtCol);
    }

    if (animate) {
      r5Badge.text(`Phase 1: reading ${r5.readKB} KB/disk...`)
        .transition().delay(r5ReadDur + 80).text(`Phase 2: writing ${r5.writePerDiskKB} KB/disk...`)
        .transition().delay(r5WriteDur + 60).text(`${r5.io} · ${r5.hole}`);
    }

    // --- Panel 2: RAID-Z1 (1 phase: zero reads, immediate parallel CoW writes!) ---
    const y2Hdr = 152, rzBusY = 171, rzDiskY = 197;
    const rzWriteDur = rz.writePerDiskKB * MS_PER_KB;

    svg.append("text").attr("x", x0).attr("y", y2Hdr).style("font", "600 12px var(--sans)").attr("fill", "var(--ink)")
      .text("RAID-Z1 (variable-width CoW stripe — fresh free space)");
    const rzBadge = svg.append("text").attr("x", W - x0).attr("y", y2Hdr).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", writeKB === 4 ? "var(--parity)" : "var(--rec)")
      .text(`${rz.io} · ${rz.eff}`);

    svg.append("line").attr("x1", x0 + cw / 2).attr("x2", W - x0 - cw / 2).attr("y1", rzBusY).attr("y2", rzBusY)
      .attr("stroke", "#d5d3ca").attr("stroke-width", 2);

    for (let d = 0; d < n; d++) {
      const x = x0 + d * (cw + gap), cx = x + cw / 2;
      const col = rz.cols[d];

      svg.append("line").attr("x1", cx).attr("x2", cx).attr("y1", rzBusY).attr("y2", rzDiskY)
        .attr("stroke", "#e2e0d8").attr("stroke-width", 1.2);

      svg.append("rect").attr("x", x).attr("y", rzDiskY).attr("width", cw).attr("height", bh).attr("rx", 5)
        .attr("fill", "#fafaf7").attr("stroke", "#d8d6ce").attr("stroke-dasharray", col ? null : "4 3");

      if (col) {
        const wBar = svg.append("rect").attr("x", x).attr("y", rzDiskY)
          .attr("width", animate ? 0 : cw).attr("height", bh).attr("rx", 5).attr("fill", col);
        if (animate) {
          animArrow(cx, rzBusY + 2, rzDiskY - 2, "var(--ink)", 0, rzWriteDur);
          wBar.transition().duration(rzWriteDur).ease(d3.easeLinear).attr("width", cw);
        }
      }

      const txtCol = col ? "#fff" : "var(--muted)";
      const subCol = col ? "rgba(255,255,255,0.88)" : "var(--muted)";
      svg.append("text").attr("x", cx).attr("y", rzDiskY + 19).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", animate && col ? "var(--ink)" : subCol)
        .text(`disk ${d}`)
        .transition().delay(animate ? 80 : 0).duration(80).attr("fill", subCol);
      svg.append("text").attr("x", cx).attr("y", rzDiskY + 38).attr("text-anchor", "middle")
        .style("font", "600 11.5px var(--mono)").attr("fill", animate && col ? "var(--ink)" : txtCol)
        .text(rz.cells[d])
        .transition().delay(animate ? 80 : 0).duration(80).attr("fill", txtCol);
    }

    if (animate) {
      rzBadge.text(`Writing ${rz.writePerDiskKB} KB/disk (0 reads)...`)
        .transition().delay(rzWriteDur + 60).text(`✓ Done · ${rz.io} · ${rz.eff}`);
    }

    // Bottom legend / timing summary
    svg.append("text").attr("x", W / 2).attr("y", H - 10).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--muted)")
      .text(`Green ↑ = RMW/RCW read · Black ↓ = write   |   RAID 5: ${r5.readKB}K R + ${r5.writePerDiskKB}K W/disk   vs   RAID-Z1: ${rz.writePerDiskKB}K W/disk (0 R)`);

    status.attr("class", "status " + (writeKB === 4 ? "warn" : "ok"))
      .text(writeKB === 4 ? "4 KB trap: 0 reads, but 50% efficiency!" : `Full-width CoW stripe: ${rz.eff}`);

    const notes = {
      4: "A 4 KB write on 5-disk RAID-Z1 avoids RAID 5's 4-I/O RMW and write hole (only 2 writes, finishes 2× sooner!), BUT pays 1 parity sector for 1 data sector = 50% efficiency — mirror-level space overhead! That is why tiny-block workloads (e.g. 4–8 KB DBs) belong on ZFS mirror vdevs.",
      16: "At 16 KB (4 × 4 KB sectors), RAID-Z1 spreads 4 KB/disk across all 5 disks with 0 reads (finishing 8× faster per disk than RAID 5's 16 KB read + 16 KB write RMW!) and reaches full 80% space efficiency.",
      128: "At 128 KB (default ZFS recordsize), RAID-Z1 streams 32 KB/disk across all 5 disks with zero reads and 80% efficiency — while 64 KB-chunk RAID 5 must read 64 KB from two untouched disks before writing 64 KB to three disks (4× longer transfer time!).",
    };
    explain.text(notes[writeKB]);
  }
  render(false);
}

// --- 9.4 Strengths, weaknesses & constraint picker ---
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
raidzView(document.getElementById("raidz-viz"));
fitView(document.getElementById("fit-viz"));
