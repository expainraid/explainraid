// Chapter 10: ZFS Deep Dive

// --- 10.1 Click-to-fail 12-disk zpool Topology Builder ---
function topoView(el) {
  const TOPOS = [
    {
      id: "mirrors6",
      label: "6 × 2-way mirror",
      vdevs: Array.from({ length: 6 }, (_, v) => ({
        name: `mirror-${v}`, kind: "mirror", tol: 1, disks: [v * 2, v * 2 + 1],
      })),
      usableTB: 60, effPct: 50, randWrite: "~6 R (6 vdevs)", randRead: "~12 R", seqWrite: "6× disk",
      survives: "1–6 disks (1/vdev)",
      note: "6 mirror vdevs trade half the raw capacity for the highest random IOPS (~6× single-disk write, ~12× read), fastest resilvers (1:1 copy, no parity math), and easy 2-disk expansion. Losing any 2 disks in the SAME mirror kills the entire pool.",
    },
    {
      id: "rz2_2x6",
      label: "2 × 6-disk raidz2",
      vdevs: [
        { name: "raidz2-0 (4D+2P)", kind: "raidz2", tol: 2, disks: [0, 1, 2, 3, 4, 5] },
        { name: "raidz2-1 (4D+2P)", kind: "raidz2", tol: 2, disks: [6, 7, 8, 9, 10, 11] },
      ],
      usableTB: 80, effPct: 67, randWrite: "~2 R (2 vdevs)", randRead: "~2 R", seqWrite: "8× disk",
      survives: "2–4 disks (2/vdev)",
      note: "Balanced general-purpose layout: 67% usable capacity, 2 disks of parity per vdev, and double the random IOPS of a single wide RAID-Z2. Any 3 failures inside the SAME 6-disk vdev still destroy the entire pool.",
    },
    {
      id: "rz2_1x12",
      label: "1 × 12-disk raidz2",
      vdevs: [
        { name: "raidz2-0 (10D+2P)", kind: "raidz2", tol: 2, disks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
      ],
      usableTB: 100, effPct: 83, randWrite: "~1 R (1 vdev)", randRead: "~1 R", seqWrite: "10× disk",
      survives: "any 2 disks",
      note: "Maximum usable capacity (83%) and high sequential throughput (10 data disks), ideal for bulk media or cold backups — but only ~1 disk's random IOPS and slower resilvers because 10 data disks must be read to reconstruct a failure.",
    },
    {
      id: "rz3_1x12",
      label: "1 × 12-disk raidz3",
      vdevs: [
        { name: "raidz3-0 (9D+3P)", kind: "raidz3", tol: 3, disks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
      ],
      usableTB: 90, effPct: 75, randWrite: "~1 R (1 vdev)", randRead: "~1 R", seqWrite: "9× disk",
      survives: "any 3 disks",
      note: "Triple parity tolerates ANY 3 simultaneous disk failures across all 12 drives with 75% usable capacity — strong protection for large-capacity HDD archive arrays, at the same ~1 R single-vdev random IOPS ceiling.",
    },
    {
      id: "trap_stray",
      label: "Trap: raidz2 + 1 stray disk",
      vdevs: [
        { name: "raidz2-0 (9D+2P)", kind: "raidz2", tol: 2, disks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        { name: "stripe-1 (tol 0)", kind: "stripe", tol: 0, disks: [11] },
      ],
      usableTB: 100, effPct: 83, randWrite: "~2 R (2 vdevs)", randRead: "~2 R", seqWrite: "10× disk",
      survives: "0 on disk 11!",
      note: "Classic fatal mistake: accidentally adding a single unmirrored disk as a data vdev. Click disk 11 to see what happens — losing that single stray vdev kills the ENTIRE 120 TB zpool even while all 11 RAID-Z2 disks remain healthy.",
    },
  ];

  let curId = TOPOS[0].id;
  const failed = new Set();

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = TOPOS.map(t =>
    bar.append("button").text(t.label).on("click", () => {
      curId = t.id;
      failed.clear();
      render();
    })
  );
  bar.append("button").text("Reset disks").on("click", () => { failed.clear(); render(); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    const topo = TOPOS.find(t => t.id === curId);
    btns.forEach((b, i) => b.classed("active", TOPOS[i].id === curId));
    svgWrap.html("");

    const vStates = topo.vdevs.map(v => {
      const fCnt = v.disks.filter(d => failed.has(d)).length;
      const dead = fCnt > v.tol;
      const deg = !dead && fCnt > 0;
      return { ...v, fCnt, dead, deg };
    });
    const deadVdevs = vStates.filter(v => v.dead);
    const degVdevs = vStates.filter(v => v.deg);
    const poolDead = deadVdevs.length > 0;
    const poolDeg = !poolDead && degVdevs.length > 0;

    const W = 700, padX = 18;
    const poolY = 8, poolH = 34, vTop = 54;
    let vZoneH = 0;

    // Layout geometry per topology
    const vBoxes = [];
    if (curId === "mirrors6") {
      const vw = 212, vh = 88, gx = 14, gy = 12;
      vStates.forEach((v, i) => {
        const row = Math.floor(i / 3), col = i % 3;
        vBoxes.push({ v, x: padX + col * (vw + gx), y: vTop + row * (vh + gy), w: vw, h: vh, cols: 2, dw: 88, dh: 46, dgx: 12, dgy: 8 });
      });
      vZoneH = 2 * vh + gy;
    } else if (curId === "rz2_2x6") {
      const vw = 664, vh = 86, gy = 12;
      vStates.forEach((v, i) => {
        vBoxes.push({ v, x: padX, y: vTop + i * (vh + gy), w: vw, h: vh, cols: 6, dw: 96, dh: 44, dgx: 12, dgy: 8 });
      });
      vZoneH = 2 * vh + gy;
    } else if (curId === "trap_stray") {
      const vh = 150;
      vBoxes.push({ v: vStates[0], x: padX, y: vTop, w: 526, h: vh, cols: 6, dw: 76, dh: 48, dgx: 10, dgy: 10 });
      vBoxes.push({ v: vStates[1], x: padX + 540, y: vTop, w: 124, h: vh, cols: 1, dw: 96, dh: 54, dgx: 0, dgy: 0 });
      vZoneH = vh;
    } else {
      const vh = 150;
      vBoxes.push({ v: vStates[0], x: padX, y: vTop, w: 664, h: vh, cols: 6, dw: 96, dh: 48, dgx: 12, dgy: 10 });
      vZoneH = vh;
    }

    const kpiY = vTop + vZoneH + 14, kpiH = 48;
    const H = kpiY + kpiH + 10;

    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Top zpool banner
    const poolCol = poolDead ? "var(--fail)" : poolDeg ? "var(--parity)" : "var(--rec)";
    const poolFill = poolDead ? "rgba(201,42,42,0.09)" : poolDeg ? "rgba(217,130,43,0.09)" : "rgba(47,158,68,0.08)";
    svg.append("rect").attr("x", padX).attr("y", poolY).attr("width", W - 2 * padX).attr("height", poolH).attr("rx", 6)
      .attr("fill", poolFill).attr("stroke", poolCol).attr("stroke-width", 2);
    svg.append("text").attr("x", padX + 12).attr("y", poolY + 21)
      .style("font", "600 12px var(--mono)").attr("fill", poolCol)
      .text(poolDead ? `zpool: OFFLINE / LOST (${deadVdevs[0].name} failed)` : poolDeg ? `zpool: DEGRADED (${failed.size} disk${failed.size > 1 ? "s" : ""} failed — pool still online)` : `zpool: ONLINE (${topo.vdevs.length} vdev${topo.vdevs.length > 1 ? "s" : ""} · 12 × 10 TB = 120 TB raw)`);
    svg.append("text").attr("x", W - padX - 12).attr("y", poolY + 21).attr("text-anchor", "end")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--muted)")
      .text("Click any disk to toggle failure");

    // Vdev boxes and clickable disks
    vBoxes.forEach(b => {
      const { v } = b;
      const isTrapStray = v.kind === "stripe";
      const vStroke = v.dead ? "var(--fail)" : v.deg ? "var(--parity)" : isTrapStray ? "var(--parity)" : "#c6c4bc";
      const vFill = v.dead ? "rgba(201,42,42,0.06)" : v.deg ? "rgba(217,130,43,0.06)" : isTrapStray ? "rgba(217,130,43,0.05)" : "#fafaf7";

      svg.append("rect").attr("x", b.x).attr("y", b.y).attr("width", b.w).attr("height", b.h).attr("rx", 6)
        .attr("fill", vFill).attr("stroke", vStroke).attr("stroke-width", v.dead || isTrapStray ? 1.8 : 1.3)
        .attr("stroke-dasharray", v.dead || isTrapStray ? "5 3" : null);

      const stateTxt = v.dead ? "FAILED" : v.deg ? `${v.fCnt}/${v.tol} failed` : `tol ${v.tol}`;
      svg.append("text")
        .attr("x", b.w > 180 ? b.x + 10 : b.x + b.w / 2)
        .attr("y", b.y + 18)
        .attr("text-anchor", b.w > 180 ? "start" : "middle")
        .style("font", b.w > 180 ? "600 10.8px var(--mono)" : "600 10px var(--mono)")
        .attr("fill", v.dead ? "var(--fail)" : isTrapStray ? "var(--parity)" : "var(--ink)")
        .text(v.name);
      if (b.w > 180) {
        svg.append("text").attr("x", b.x + b.w - 10).attr("y", b.y + 18).attr("text-anchor", "end")
          .style("font", "600 10px var(--mono)")
          .attr("fill", v.dead ? "var(--fail)" : v.deg ? "var(--parity)" : "var(--muted)")
          .text(stateTxt);
      }

      const rowWidth = b.cols * b.dw + (b.cols - 1) * b.dgx;
      const startX = b.x + (b.w - rowWidth) / 2;
      const startY = isTrapStray ? b.y + 56 : b.y + 30;

      v.disks.forEach((dIdx, idx) => {
        const r = Math.floor(idx / b.cols), c = idx % b.cols;
        const dx = startX + c * (b.dw + b.dgx);
        const dy = startY + r * (b.dh + b.dgy);
        const isFailed = failed.has(dIdx);
        const isParityRole = (v.kind === "raidz2" && idx >= v.disks.length - 2)
          || (v.kind === "raidz3" && idx >= v.disks.length - 3);
        const roleTxt = v.kind === "mirror" ? (idx === 0 ? "data" : "mirror")
          : isTrapStray ? "SINGLE!"
          : isParityRole ? "parity" : "data";
        const roleCol = isFailed ? "var(--fail)"
          : isTrapStray ? "var(--fail)"
          : v.kind === "mirror" && idx === 1 ? "var(--mirror)"
          : isParityRole ? "var(--parity)" : "var(--data)";

        const g = svg.append("g").attr("class", "disk").style("cursor", "pointer")
          .on("click", () => {
            if (failed.has(dIdx)) failed.delete(dIdx); else failed.add(dIdx);
            render();
          });

        g.append("rect").attr("class", "disk-body").attr("x", dx).attr("y", dy).attr("width", b.dw).attr("height", b.dh).attr("rx", 4)
          .attr("fill", isFailed ? "#fbecec" : "#fff")
          .attr("stroke", isFailed ? "var(--fail)" : "#c9c7be")
          .attr("stroke-dasharray", isFailed ? "4 2" : null);

        g.append("text").attr("x", dx + b.dw / 2).attr("y", dy + 18).attr("text-anchor", "middle")
          .style("font", "600 11px var(--mono)").attr("fill", isFailed ? "var(--fail)" : "var(--ink)")
          .text(`disk ${dIdx}`);
        g.append("text").attr("x", dx + b.dw / 2).attr("y", dy + 35).attr("text-anchor", "middle")
          .style("font", "600 9.8px var(--mono)").attr("fill", roleCol)
          .text(isFailed ? "FAILED" : roleTxt);

        // Transparent red cross drawn on top of failed disk
        if (isFailed) {
          g.append("line").attr("class", "xmark").attr("x1", dx + 8).attr("y1", dy + 6).attr("x2", dx + b.dw - 8).attr("y2", dy + b.dh - 6);
          g.append("line").attr("class", "xmark").attr("x1", dx + b.dw - 8).attr("y1", dy + 6).attr("x2", dx + 8).attr("y2", dy + b.dh - 6);
        }
      });
    });

    // Bottom KPI cards
    const kpis = [
      { k: "USABLE (12×10 TB)", v: `${topo.usableTB} TB (${topo.effPct}%)`, col: "var(--data)" },
      { k: "RANDOM WRITE IOPS", v: topo.randWrite, col: topo.vdevs.length >= 4 ? "var(--rec)" : "var(--ink)" },
      { k: "SEQ WRITE SPEED", v: topo.seqWrite, col: "var(--ink)" },
      { k: "POOL SURVIVES", v: topo.survives, col: curId === "trap_stray" ? "var(--fail)" : "var(--rec)" },
    ];
    const kw = 158, kg = 10.6;
    kpis.forEach((m, i) => {
      const kx = padX + i * (kw + kg);
      svg.append("rect").attr("x", kx).attr("y", kpiY).attr("width", kw).attr("height", kpiH).attr("rx", 5)
        .attr("fill", "#fafaf7").attr("stroke", "#dedcd4");
      svg.append("text").attr("x", kx + 10).attr("y", kpiY + 17)
        .style("font", "600 9.5px var(--mono)").attr("fill", "var(--muted)").text(m.k);
      svg.append("text").attr("x", kx + 10).attr("y", kpiY + 36)
        .style("font", "600 12px var(--mono)").attr("fill", m.col).text(m.v);
    });

    status.attr("class", "status " + (poolDead ? "bad" : poolDeg ? "warn" : "ok"))
      .text(poolDead ? `POOL LOST (${deadVdevs[0].name} exceeded fault tolerance)`
        : poolDeg ? `DEGRADED (${failed.size} failed, all vdevs alive)`
        : `OPTIMAL (${topo.usableTB} TB usable · ${topo.randWrite})`);

    explain.text(
      poolDead
        ? `POOL LOST: ${deadVdevs[0].name} suffered ${deadVdevs[0].fCnt} failure(s), exceeding its tolerance of ${deadVdevs[0].tol}. Because a zpool stripes across every vdev, losing even one vdev takes the entire pool offline — restore from backups.`
        : topo.note
    );
  }
  render();
}

// --- 10.2 CoW, Merkle Trees, Snapshots, Clones & Incremental zfs send ---
function merkleView(el) {
  let hasSnap = false;
  let modified = false;
  let deleted = false;
  let hasClone = false;
  let showSend = false;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const snapBtn = bar.append("button").text("1. Take @snap1").on("click", () => {
    hasSnap = !hasSnap;
    if (!hasSnap) { hasClone = false; showSend = false; }
    render();
  });
  const modBtn = bar.append("button").text("2. Modify B2 (CoW)").on("click", () => {
    modified = true; deleted = false; render();
  });
  const delBtn = bar.append("button").text("3. Delete B2 in live").on("click", () => {
    deleted = true; render();
  });
  const cloneBtn = bar.append("button").text("4. Clone @snap1").on("click", () => {
    if (!hasSnap) hasSnap = true;
    hasClone = !hasClone;
    render();
  });
  const sendBtn = bar.append("button").text("5. zfs send -i").on("click", () => {
    if (!hasSnap) hasSnap = true;
    if (!modified && !deleted) modified = true;
    showSend = !showSend;
    render();
  });
  bar.append("button").text("Reset").on("click", () => {
    hasSnap = false; modified = false; deleted = false; hasClone = false; showSend = false;
    render();
  });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    snapBtn.classed("active", hasSnap).text(hasSnap ? "Destroy @snap1" : "1. Take @snap1");
    modBtn.classed("active", modified && !deleted);
    delBtn.classed("active", deleted);
    cloneBtn.classed("active", hasClone);
    sendBtn.classed("active", showSend);
    svgWrap.html("");

    const diverged = modified || deleted;
    const liveTxg = deleted ? (modified ? 102 : 101) : (modified ? 101 : 100);
    const oldPinned = hasSnap;
    const oldB2Alive = !diverged || oldPinned;

    const W = 720, H = 306;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const drawLink = (x1, y1, x2, y2, col, dashed = false, width = 1.8) => {
      svg.append("path")
        .attr("d", `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`)
        .attr("fill", "none").attr("stroke", col).attr("stroke-width", width)
        .attr("stroke-dasharray", dashed ? "4 3" : null);
    };

    const drawBox = (x, y, w, h, title, sub, fill, stroke, textCol, dashed = false, thick = false) => {
      svg.append("rect").attr("x", x).attr("y", y).attr("width", w).attr("height", h).attr("rx", 5)
        .attr("fill", fill).attr("stroke", stroke).attr("stroke-width", thick ? 2.4 : 1.5)
        .attr("stroke-dasharray", dashed ? "4 3" : null);
      svg.append("text").attr("x", x + w / 2).attr("y", y + 18).attr("text-anchor", "middle")
        .style("font", "600 11px var(--mono)").attr("fill", textCol).text(title);
      svg.append("text").attr("x", x + w / 2).attr("y", y + 34).attr("text-anchor", "middle")
        .style("font", "10px var(--mono)").attr("fill", textCol === "#fff" ? "rgba(255,255,255,0.88)" : "var(--muted)").text(sub);
    };

    // Coordinates
    const r100 = diverged ? { x: 162, y: 18, w: 168, h: 44 } : { x: 276, y: 18, w: 168, h: 44 };
    const rLive = { x: 422, y: 18, w: 194, h: 44 };
    const m0 = { x: 122, y: 108, w: 150, h: 44 };
    const m1 = { x: 318, y: 108, w: 150, h: 44 };
    const m1New = { x: 514, y: 108, w: 168, h: 44 };

    const bw = 116, bg = 22, bx0 = 26, by = 198, bh = 46;
    const bx = i => bx0 + i * (bw + bg);
    const bcx = i => bx(i) + bw / 2;

    // --- Edges (drawn behind boxes) ---
    // Old root TXG #100 -> M0, M1
    const oldEdgeCol = !diverged ? "var(--rec)" : oldPinned ? "var(--parity)" : "#d4d2c9";
    drawLink(r100.x + r100.w / 2, r100.y + r100.h, m0.x + m0.w / 2, m0.y, oldEdgeCol, diverged && !oldPinned);
    drawLink(r100.x + r100.w / 2, r100.y + r100.h, m1.x + m1.w / 2, m1.y, oldEdgeCol, diverged && !oldPinned);

    // M0 -> B0, B1
    const m0Col = showSend ? "#c8c6bd" : "var(--data)";
    drawLink(m0.x + m0.w / 2, m0.y + m0.h, bcx(0), by, m0Col, showSend);
    drawLink(m0.x + m0.w / 2, m0.y + m0.h, bcx(1), by, m0Col, showSend);

    // Old M1 -> B2, B3
    drawLink(m1.x + m1.w / 2, m1.y + m1.h, bcx(2), by, oldEdgeCol, diverged && !oldPinned);
    drawLink(m1.x + m1.w / 2, m1.y + m1.h, bcx(4), by, oldEdgeCol, diverged && !oldPinned);

    // New live root -> shared M0 + new M1'
    if (diverged) {
      drawLink(rLive.x + rLive.w / 2, rLive.y + rLive.h, m0.x + m0.w / 2, m0.y, showSend ? "#c8c6bd" : "var(--rec)", showSend, 2);
      drawLink(rLive.x + rLive.w / 2, rLive.y + rLive.h, m1New.x + m1New.w / 2, m1New.y, showSend ? "var(--q)" : "var(--rec)", false, showSend ? 2.6 : 2);
      if (!deleted) {
        drawLink(m1New.x + m1New.w / 2, m1New.y + m1New.h, bcx(3), by, showSend ? "var(--q)" : "var(--rec)", false, showSend ? 2.6 : 2);
      }
      drawLink(m1New.x + m1New.w / 2, m1New.y + m1New.h, bcx(4), by, showSend ? "#c8c6bd" : "var(--rec)", showSend, 2);
    }

    // Snapshot & clone pins pointing to TXG #100
    if (hasSnap) {
      const sx = r100.x - 134, sy = 18;
      svg.append("line").attr("x1", sx + 114).attr("x2", r100.x - 2).attr("y1", sy + 16).attr("y2", r100.y + 18)
        .attr("stroke", "var(--parity)").attr("stroke-width", 2);
      svg.append("rect").attr("x", sx).attr("y", sy + 3).attr("width", 114).attr("height", 26).attr("rx", 4)
        .attr("fill", "var(--parity)");
      svg.append("text").attr("x", sx + 57).attr("y", sy + 20).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "#fff").text("@snap1 (RO)");
    }
    if (hasClone) {
      const cx = r100.x - 134, cy = 52;
      svg.append("line").attr("x1", cx + 114).attr("x2", r100.x - 2).attr("y1", cy + 12).attr("y2", r100.y + 34)
        .attr("stroke", "var(--q)").attr("stroke-width", 1.8).attr("stroke-dasharray", "3 2");
      svg.append("rect").attr("x", cx).attr("y", cy).attr("width", 114).attr("height", 24).attr("rx", 4)
        .attr("fill", "var(--q)");
      svg.append("text").attr("x", cx + 57).attr("y", cy + 16).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "#fff").text("clone/dev (RW)");
    }

    // --- Tier 1: Uberblocks ---
    drawBox(
      r100.x, r100.y, r100.w, r100.h,
      diverged ? "Uberblock TXG #100" : "Uberblock TXG #100",
      !diverged ? "LIVE root · h:9B" : oldPinned ? "PINNED by @snap1" : "FREED (superseded)",
      !diverged ? "rgba(47,158,68,0.09)" : oldPinned ? "rgba(217,130,43,0.10)" : "#f3f2ed",
      !diverged ? "var(--rec)" : oldPinned ? "var(--parity)" : "#c9c7be",
      !diverged ? "var(--rec)" : oldPinned ? "var(--parity)" : "var(--muted)",
      diverged && !oldPinned, !diverged
    );

    if (diverged) {
      drawBox(
        rLive.x, rLive.y, rLive.w, rLive.h,
        `Uberblock TXG #${liveTxg} (LIVE)`,
        deleted ? "atomic flip · h:D2" : "atomic flip · h:E7",
        showSend ? "rgba(142,91,181,0.10)" : "rgba(47,158,68,0.10)",
        showSend ? "var(--q)" : "var(--rec)",
        showSend ? "var(--q)" : "var(--rec)",
        false, true
      );
    }

    // --- Tier 2: Indirect Merkle nodes ---
    drawBox(
      m0.x, m0.y, m0.w, m0.h,
      "M0 [hash: A4]",
      showSend ? "same hash → SKIPPED" : diverged ? "unchanged (shared)" : "hashes B0 + B1",
      showSend ? "#f5f4ef" : "#fff",
      showSend ? "#c9c7be" : "var(--data)",
      showSend ? "var(--muted)" : "var(--ink)",
      showSend, false
    );

    drawBox(
      m1.x, m1.y, m1.w, m1.h,
      "M1 [hash: 7C]",
      !diverged ? "hashes B2 + B3" : oldPinned ? "pinned by @snap1" : "freed metadata",
      !diverged ? "#fff" : oldPinned ? "rgba(217,130,43,0.07)" : "#f3f2ed",
      !diverged ? "var(--data)" : oldPinned ? "var(--parity)" : "#d4d2c9",
      !diverged ? "var(--ink)" : oldPinned ? "var(--parity)" : "var(--muted)",
      diverged && !oldPinned, false
    );

    if (diverged) {
      drawBox(
        m1New.x, m1New.y, m1New.w, m1New.h,
        deleted ? "M1' [hash: 3A]" : "M1' [hash: F1]",
        deleted ? "unlinked B2 · keeps B3" : showSend ? "SEND DELTA (new hash)" : "new CoW · B2' + B3",
        showSend ? "rgba(142,91,181,0.10)" : "rgba(47,158,68,0.08)",
        showSend ? "var(--q)" : "var(--rec)",
        showSend ? "var(--q)" : "var(--rec)",
        false, showSend
      );
    }

    // --- Tier 3: Leaf data blocks ---
    drawBox(bx(0), by, bw, bh, "B0 [0x11]", showSend ? "skipped" : "shared data",
      showSend ? "#f5f4ef" : "var(--data)", showSend ? "#c9c7be" : "var(--data)", showSend ? "var(--muted)" : "#fff", showSend);
    drawBox(bx(1), by, bw, bh, "B1 [0x27]", showSend ? "skipped" : "shared data",
      showSend ? "#f5f4ef" : "var(--data)", showSend ? "#c9c7be" : "var(--data)", showSend ? "var(--muted)" : "#fff", showSend);

    // Old B2
    drawBox(
      bx(2), by, bw, bh,
      "B2 [0x42]",
      !diverged ? "live data" : oldPinned ? "PINNED (@snap1)" : "FREED (reclaimed)",
      !diverged ? "var(--data)" : oldPinned ? "var(--parity)" : "#f3f2ed",
      !diverged ? "var(--data)" : oldPinned ? "var(--parity)" : "#c9c7be",
      !diverged || oldPinned ? "#fff" : "var(--muted)",
      diverged && !oldPinned
    );

    // Slot 3: Free space or new B2'
    if (modified && !deleted) {
      drawBox(
        bx(3), by, bw, bh,
        "B2' [0x9E]",
        showSend ? "SHIPPED (1 blk!)" : "new CoW block",
        showSend ? "var(--q)" : "var(--rec)",
        showSend ? "var(--q)" : "var(--rec)",
        "#fff", false, showSend
      );
    } else if (deleted) {
      drawBox(
        bx(3), by, bw, bh,
        "B2 unlinked",
        oldPinned ? "0 bytes freed!" : "space freed",
        "#fafaf7",
        oldPinned ? "var(--fail)" : "var(--rec)",
        oldPinned ? "var(--fail)" : "var(--rec)",
        true
      );
    } else {
      drawBox(bx(3), by, bw, bh, "free space", "ready for CoW", "#fafaf7", "#d4d2c9", "var(--muted)", true);
    }

    // B3 (always shared)
    drawBox(bx(4), by, bw, bh, "B3 [0x88]", showSend ? "skipped" : diverged ? "shared (0 copy)" : "live data",
      showSend ? "#f5f4ef" : "var(--data)", showSend ? "#c9c7be" : "var(--data)", showSend ? "var(--muted)" : "#fff", showSend);

    // --- Bottom block accounting bar ---
    const liveDataBlks = deleted ? 3 : 4;
    const pinnedOnlyBlks = diverged && oldPinned ? 1 : 0;
    const totalOnDisk = liveDataBlks + pinnedOnlyBlks;
    const freedBlks = diverged && !oldPinned ? 1 : 0;

    svg.append("rect").attr("x", 26).attr("y", 262).attr("width", 668).attr("height", 30).attr("rx", 5)
      .attr("fill", "#fafaf7").attr("stroke", "#dedcd4");
    svg.append("text").attr("x", W / 2).attr("y", 281).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)")
      .text(`Data blocks on disk: ${totalOnDisk}  |  Live: ${liveDataBlks}  |  Pinned only by @snap1: ${pinnedOnlyBlks}  |  Freed: ${freedBlks}  ${hasClone ? " |  clone/dev: +0 blks" : ""}`);

    // Status & explanation
    if (showSend) {
      status.attr("class", "status ok").text(deleted ? "zfs send -i: ships unlink metadata only (0 data blks)" : "zfs send -i: skips M0, ships ONLY B2' (1 block)");
      explain.text(
        deleted
          ? "Incremental replication (zfs send -i @snap1 live): ZFS compares the root Merkle trees of TXG #100 and the live TXG. M0's hash (A4) is identical, so that entire subtree is pruned instantly without scanning files — only the B2 unlink delta is sent."
          : "Incremental replication (zfs send -i @snap1 live): ZFS walks from the two uberblocks. Because M0's hash (A4) matches on both sides, ZFS skips B0 and B1 completely — and inside M1', B3's hash matches too. Only the single changed block B2' (plus metadata) crosses the wire."
      );
    } else if (deleted) {
      status.attr("class", "status " + (oldPinned ? "warn" : "ok"))
        .text(oldPinned ? "Deleted in live — 0 bytes freed (@snap1 pins B2)" : "Deleted in live — B2 freed immediately");
      explain.text(
        oldPinned
          ? "Classic ZFS surprise: B2 was unlinked from the live dataset, yet total data blocks on disk did NOT drop (still 4 blocks)! Because @snap1 still references TXG #100 → M1 → B2, that space cannot be reclaimed until @snap1 is destroyed (try clicking 'Destroy @snap1')."
          : "With no snapshot pinning TXG #100, unlinking B2 drops its reference count to zero so ZFS immediately returns B2's space to the free pool (3 blocks on disk)."
      );
    } else if (modified) {
      status.attr("class", "status ok")
        .text(oldPinned ? "CoW commit: +1 block (B2'), old B2 pinned by @snap1" : "CoW commit: B2' written to free space, old B2 freed");
      explain.text(
        oldPinned
          ? "Copy-on-Write commit: ZFS wrote B2' into free space, hashed a new parent M1' (reusing unchanged B3), and atomically flipped Uberblock TXG #101. Because @snap1 pins TXG #100, old B2 stays intact for instant rollback (5 data blocks on disk instead of 8 — B0, B1, B3 are shared)."
          : "Copy-on-Write commit: ZFS wrote B2' into free space, created M1' pointing to B2' + unchanged B3, and flipped Uberblock TXG #101 atomically — zero write hole. Because no snapshot pins TXG #100, old B2 and M1 are freed."
      );
    } else if (hasClone) {
      status.attr("class", "status ok").text("Writable clone/dev branched off @snap1 (+0 bytes)");
      explain.text("A ZFS clone is a writable dataset branched off a read-only snapshot (@snap1). It starts by pointing directly at TXG #100 (0 extra bytes!) and only allocates CoW blocks when the clone or live dataset diverges.");
    } else if (hasSnap) {
      status.attr("class", "status ok").text("@snap1 created in milliseconds (+0 extra data blocks)");
      explain.text("Taking @snap1 simply saves a read-only reference to Uberblock TXG #100 (0 extra data blocks copied). Now click 'Modify B2 (CoW)' or 'Delete B2 in live' to watch CoW divergence and space pinning.");
    } else {
      status.attr("class", "status ok").text("Initial Merkle tree (TXG #100 · 4 live blocks)");
      explain.text("Every parent node stores the checksum of its children up to the root Uberblock. Start by clicking '1. Take @snap1', then '2. Modify B2 (CoW)' to see how ZFS commits atomically while sharing unchanged blocks.");
    }
  }
  render();
}

// --- 10.3 Caching & Write Pipeline (ARC, L2ARC, ZIL, SLOG) ---
function pipeView(el) {
  let mode = "read"; // "read" | "async" | "sync_no_slog" | "sync_slog"
  let readHit = "arc"; // "arc" | "l2arc" | "disk"
  let crashReplay = false;

  const MODES = [
    ["read", "1. Read Path"],
    ["async", "2. Async Write (TXG)"],
    ["sync_no_slog", "3. Sync Write (no SLOG)"],
    ["sync_slog", "4. Sync Write (with PLP SLOG)"],
  ];

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const mBtns = MODES.map(([id, lbl]) =>
    bar.append("button").text(lbl).on("click", () => {
      mode = id;
      crashReplay = false;
      render(true);
    })
  );
  const status = bar.append("span").attr("class", "status");
  const subBar = root.append("div").attr("class", "tree-controls");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render(animate) {
    mBtns.forEach((b, i) => b.classed("active", MODES[i][0] === mode));
    subBar.html("");
    svgWrap.html("");

    if (mode === "read") {
      subBar.append("span").attr("class", "lvl-tag").text("Read hits in:");
      [
        ["arc", "RAM ARC (~100 ns)"],
        ["l2arc", "SSD L2ARC (~100 µs)"],
        ["disk", "Pool Disks (~8 ms)"],
      ].forEach(([k, lbl]) => {
        subBar.append("button").attr("class", "mini-btn").classed("active", readHit === k).text(lbl)
          .on("click", () => { readHit = k; render(true); });
      });
      subBar.append("span").attr("class", "lvl-count").text("L2ARC headers consume ~70–100 B each inside RAM ARC");
    } else if (mode === "sync_slog") {
      subBar.append("span").attr("class", "lvl-tag").text("Scenario:");
      subBar.append("button").attr("class", "mini-btn").classed("active", !crashReplay).text("Normal fsync + TXG flush")
        .on("click", () => { crashReplay = false; render(true); });
      subBar.append("button").attr("class", "mini-btn").classed("active", crashReplay).text("Power Cut → Crash Replay")
        .on("click", () => { crashReplay = true; render(true); });
      subBar.append("span").attr("class", "lvl-count").text("SLOG is NEVER read during normal operation");
    } else if (mode === "async") {
      subBar.append("span").attr("class", "lvl-tag").text("Pipeline:");
      subBar.append("span").text("App write() → RAM Dirty Buffer → instant ACK (~5 µs) → batched TXG flush every ~5s (SLOG bypassed)");
    } else {
      subBar.append("span").attr("class", "lvl-tag").text("Pipeline:");
      subBar.append("span").text("App fsync() → RAM + On-Pool ZIL (main pool disks!) → slow ACK (~10 ms) → written AGAIN in next TXG");
    }

    const W = 720, H = 294;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Arrowhead marker defs
    const defs = svg.append("defs");
    [["arr-r", "#2f9e44"], ["arr-w", "#1c1d1f"], ["arr-o", "#d9822b"]].forEach(([id, col]) => {
      defs.append("marker").attr("id", id).attr("viewBox", "0 -4 8 8").attr("refX", 6.5).attr("refY", 0)
        .attr("markerWidth", 6).attr("markerHeight", 6).attr("orient", "auto")
        .append("path").attr("d", "M0,-3.5 L7,0 L0,3.5 Z").attr("fill", col);
    });

    // Active box highlights
    const activeBoxes = new Set(["app"]);
    if (mode === "read") {
      activeBoxes.add("arc");
      if (readHit === "l2arc") activeBoxes.add("l2arc");
      if (readHit === "disk") { activeBoxes.add("l2arc"); activeBoxes.add("pool"); }
    } else if (mode === "async") {
      activeBoxes.add("txg"); activeBoxes.add("pool");
    } else if (mode === "sync_no_slog") {
      activeBoxes.add("txg"); activeBoxes.add("pool");
    } else if (mode === "sync_slog") {
      activeBoxes.add("txg"); activeBoxes.add("slog"); activeBoxes.add("pool");
    }

    const boxStyle = (key, hiCol) => ({
      fill: activeBoxes.has(key) ? "#fff" : "#f5f4ef",
      stroke: activeBoxes.has(key) ? hiCol : "#d8d6ce",
      sw: activeBoxes.has(key) ? 2 : 1.2,
    });

    // Column 1: Application (spans read + write lanes cleanly)
    const appS = boxStyle("app", "var(--ink)");
    svg.append("rect").attr("x", 14).attr("y", 26).attr("width", 122).attr("height", 236).attr("rx", 6)
      .attr("fill", appS.fill).attr("stroke", appS.stroke).attr("stroke-width", appS.sw);
    svg.append("text").attr("x", 75).attr("y", 118).attr("text-anchor", "middle")
      .style("font", "600 12.5px var(--sans)").attr("fill", "var(--ink)").text("Application");
    svg.append("text").attr("x", 75).attr("y", 142).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", mode === "read" ? "var(--rec)" : "var(--ink)")
      .text(mode === "read" ? "read()" : mode === "async" ? "write() async" : "write()+fsync()");
    svg.append("text").attr("x", 75).attr("y", 164).attr("text-anchor", "middle")
      .style("font", "600 10px var(--mono)")
      .attr("fill", mode === "sync_no_slog" || (mode === "read" && readHit === "disk") ? "var(--parity)" : "var(--rec)")
      .text(mode === "read" ? (readHit === "arc" ? "ACK: ~100 ns" : readHit === "l2arc" ? "ACK: ~100 µs" : "ACK: ~8 ms")
        : mode === "async" ? "ACK: ~5 µs"
        : mode === "sync_no_slog" ? "ACK: ~10 ms!"
        : crashReplay ? "BOOT REPLAY" : "ACK: ~80 µs");

    // Column 2, Tier 1 (Read lane): RAM ARC + NVMe L2ARC side-by-side
    const arcS = boxStyle("arc", "var(--rec)");
    svg.append("rect").attr("x", 204).attr("y", 26).attr("width", 132).attr("height", 76).attr("rx", 6)
      .attr("fill", arcS.fill).attr("stroke", arcS.stroke).attr("stroke-width", arcS.sw);
    svg.append("text").attr("x", 270).attr("y", 45).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", activeBoxes.has("arc") ? "var(--rec)" : "var(--muted)").text("RAM: ARC");
    svg.append("text").attr("x", 270).attr("y", 62).attr("text-anchor", "middle")
      .style("font", "9.5px var(--mono)").attr("fill", "var(--muted)").text("Read cache + L2 hdrs");
    svg.append("text").attr("x", 270).attr("y", 82).attr("text-anchor", "middle")
      .style("font", "600 9.8px var(--mono)").attr("fill", mode === "read" && readHit === "arc" ? "var(--rec)" : "var(--muted)")
      .text(mode === "read" ? (readHit === "arc" ? "HIT (~100 ns)" : "MISS → check L2") : "idle");

    const l2S = boxStyle("l2arc", "var(--data)");
    svg.append("rect").attr("x", 364).attr("y", 26).attr("width", 132).attr("height", 76).attr("rx", 6)
      .attr("fill", l2S.fill).attr("stroke", l2S.stroke).attr("stroke-width", l2S.sw);
    svg.append("text").attr("x", 430).attr("y", 45).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", activeBoxes.has("l2arc") ? "var(--data)" : "var(--muted)").text("L2ARC (NVMe)");
    svg.append("text").attr("x", 430).attr("y", 62).attr("text-anchor", "middle")
      .style("font", "9.5px var(--mono)").attr("fill", "var(--muted)").text("Optional read SSD");
    svg.append("text").attr("x", 430).attr("y", 82).attr("text-anchor", "middle")
      .style("font", "600 9.8px var(--mono)").attr("fill", mode === "read" && readHit === "l2arc" ? "var(--rec)" : "var(--muted)")
      .text(mode === "read" && readHit === "l2arc" ? "HIT (~100 µs)" : mode === "read" && readHit === "disk" ? "MISS → pool" : "unused");

    // Column 2, Tier 2 (Write RAM lane): Dirty TXG Buffer
    const txgS = boxStyle("txg", crashReplay ? "var(--fail)" : "var(--ink)");
    svg.append("rect").attr("x", 204).attr("y", 118).attr("width", 292).attr("height", 58).attr("rx", 6)
      .attr("fill", crashReplay ? "#fbecec" : txgS.fill).attr("stroke", txgS.stroke).attr("stroke-width", txgS.sw)
      .attr("stroke-dasharray", crashReplay ? "4 2" : null);
    svg.append("text").attr("x", 350).attr("y", 139).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", crashReplay ? "var(--fail)" : activeBoxes.has("txg") ? "var(--ink)" : "var(--muted)")
      .text("RAM: Dirty TXG Buffer (volatile)");
    svg.append("text").attr("x", 350).attr("y", 159).attr("text-anchor", "middle")
      .style("font", "9.5px var(--mono)").attr("fill", crashReplay ? "var(--fail)" : mode === "async" ? "var(--rec)" : "var(--muted)")
      .text(crashReplay ? "WIPED ON POWER LOSS (unflushed TXG lost)"
        : mode === "async" ? "instant ACK (~5 µs) · batches ~5s CoW flush"
        : mode.startsWith("sync") ? "batches ~5s TXG flush (cannot ack fsync)"
        : "idle during reads");

    // Column 2, Tier 3 (Sync log lane): SLOG PLP SSD
    const slS = boxStyle("slog", crashReplay ? "var(--parity)" : "var(--rec)");
    svg.append("rect").attr("x", 204).attr("y", 204).attr("width", 292).attr("height", 58).attr("rx", 6)
      .attr("fill", slS.fill).attr("stroke", slS.stroke).attr("stroke-width", slS.sw)
      .attr("stroke-dasharray", mode === "sync_no_slog" ? "4 3" : null);
    svg.append("text").attr("x", 350).attr("y", 224).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)")
      .attr("fill", activeBoxes.has("slog") ? (crashReplay ? "var(--parity)" : "var(--rec)") : "var(--muted)")
      .text("SLOG — Dedicated ZIL (PLP NVMe SSD)");
    svg.append("text").attr("x", 350).attr("y", 244).attr("text-anchor", "middle")
      .style("font", "600 9.5px var(--mono)")
      .attr("fill", mode === "async" ? "var(--parity)" : mode === "sync_slog" ? (crashReplay ? "var(--parity)" : "var(--rec)") : "var(--muted)")
      .text(mode === "read" ? "unused on reads"
        : mode === "async" ? "BYPASSED (async writes skip SLOG)"
        : mode === "sync_no_slog" ? "not installed (falls back to on-pool ZIL)"
        : crashReplay ? "SURVIVES POWER CUT → REPLAYS ON BOOT"
        : "durable ACK (~80 µs) · discarded after TXG");

    // Column 3: Main Pool Disks
    const plS = boxStyle("pool", mode === "sync_no_slog" ? "var(--fail)" : "var(--data)");
    svg.append("rect").attr("x", 564).attr("y", 26).attr("width", 142).attr("height", 236).attr("rx", 6)
      .attr("fill", plS.fill).attr("stroke", plS.stroke).attr("stroke-width", plS.sw);
    svg.append("text").attr("x", 635).attr("y", 48).attr("text-anchor", "middle")
      .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text("Main Pool Disks");
    svg.append("text").attr("x", 635).attr("y", 64).attr("text-anchor", "middle")
      .style("font", "9.5px var(--mono)").attr("fill", "var(--muted)").text("vdevs (HDD / SSD)");

    svg.append("rect").attr("x", 574).attr("y", 76).attr("width", 122).attr("height", 96).attr("rx", 4)
      .attr("fill", "#fafaf7").attr("stroke", "#d8d6ce");
    svg.append("text").attr("x", 635).attr("y", 112).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--data)").text("CoW Data");
    svg.append("text").attr("x", 635).attr("y", 128).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--data)").text("Stripes");
    svg.append("text").attr("x", 635).attr("y", 148).attr("text-anchor", "middle")
      .style("font", "9.3px var(--mono)").attr("fill", "var(--muted)")
      .text(crashReplay ? "replayed safely" : mode === "read" ? "~8 ms seek" : "sequential TXG");

    svg.append("rect").attr("x", 574).attr("y", 184).attr("width", 122).attr("height", 66).attr("rx", 4)
      .attr("fill", mode === "sync_no_slog" ? "rgba(201,42,42,0.08)" : "#fafaf7")
      .attr("stroke", mode === "sync_no_slog" ? "var(--fail)" : "#d8d6ce");
    svg.append("text").attr("x", 635).attr("y", 206).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", mode === "sync_no_slog" ? "var(--fail)" : "var(--muted)").text("On-Pool ZIL");
    svg.append("text").attr("x", 635).attr("y", 224).attr("text-anchor", "middle")
      .style("font", "600 9.3px var(--mono)").attr("fill", mode === "sync_no_slog" ? "var(--fail)" : "var(--muted)")
      .text(mode === "sync_no_slog" ? "DOUBLE WRITE!" : "unused");
    svg.append("text").attr("x", 635).attr("y", 239).attr("text-anchor", "middle")
      .style("font", "9px var(--mono)").attr("fill", "var(--muted)")
      .text(mode === "sync_no_slog" ? "(stalls fsync)" : "(SLOG or async)");

    // Helper: draw arrow + optional animated dot along clean open corridors
    const flow = (dStr, col, markerId, delayMs, durMs, label, lx, ly, dashed = false) => {
      const p = svg.append("path").attr("d", dStr).attr("fill", "none")
        .attr("stroke", col).attr("stroke-width", 2.2)
        .attr("stroke-dasharray", dashed ? "5 3" : null)
        .attr("marker-end", `url(#${markerId})`);
      if (label) {
        svg.append("text").attr("x", lx).attr("y", ly).attr("text-anchor", "middle")
          .style("font", "600 9.5px var(--mono)").attr("fill", col).text(label);
      }
      if (animate) {
        const node = p.node();
        const len = node.getTotalLength();
        const dot = svg.append("circle").attr("r", 4.5).attr("fill", col).attr("opacity", 0);
        dot.transition().delay(delayMs).duration(20).attr("opacity", 1)
          .transition().duration(durMs).ease(d3.easeLinear)
          .attrTween("transform", () => t => {
            const pt = node.getPointAtLength(t * len);
            return `translate(${pt.x},${pt.y})`;
          })
          .transition().duration(80).attr("opacity", 0);
      }
    };

    // Draw completely unobstructed paths in dedicated corridors
    if (mode === "read") {
      flow("M136,54 L202,54", "var(--rec)", "arr-r", 0, 300, "1. lookup", 170, 47);
      if (readHit === "arc") {
        flow("M202,76 L138,76", "var(--rec)", "arr-r", 320, 300, "2. HIT!", 170, 91);
      } else if (readHit === "l2arc") {
        flow("M336,64 L362,64", "var(--rec)", "arr-r", 320, 260, "2", 349, 56);
        flow("M430,26 L430,12 L270,12 L270,24", "var(--rec)", "arr-r", 620, 480, "3. L2ARC hit → populate ARC", 350, 9);
        flow("M202,76 L138,76", "var(--rec)", "arr-r", 1140, 300, "4. return", 170, 91);
      } else {
        flow("M336,64 L362,64", "var(--rec)", "arr-r", 320, 220, "miss", 349, 56, true);
        flow("M496,86 L572,86", "var(--rec)", "arr-r", 560, 420, "2. seek", 530, 78);
        flow("M635,26 L635,12 L270,12 L270,24", "var(--rec)", "arr-r", 1020, 720, "3. disk read (~8 ms) → fill ARC", 452, 9);
        flow("M202,76 L138,76", "var(--rec)", "arr-r", 1780, 300, "4. return", 170, 91);
      }
    } else if (mode === "async") {
      flow("M136,138 L202,138", "var(--ink)", "arr-w", 0, 360, "1. write", 170, 131);
      flow("M202,158 L138,158", "var(--rec)", "arr-r", 380, 340, "2. ~5 µs", 170, 173);
      flow("M496,144 L572,144", "var(--ink)", "arr-w", 800, 620, "3. TXG", 530, 136, true);
    } else if (mode === "sync_no_slog") {
      flow("M136,138 L202,138", "var(--ink)", "arr-w", 0, 320, "1. fsync", 170, 131);
      flow("M496,162 L528,162 L528,214 L572,214", "var(--ink)", "arr-w", 340, 680, "2. ZIL", 548, 206);
      flow("M572,230 L516,230 L516,188 L170,188 L170,162 L138,162", "var(--parity)", "arr-o", 1060, 740, "3. slow ACK (~10 ms)", 350, 198);
      flow("M496,136 L572,136", "var(--ink)", "arr-w", 1860, 600, "4. TXG", 530, 128, true);
    } else if (mode === "sync_slog" && !crashReplay) {
      flow("M136,138 L202,138", "var(--ink)", "arr-w", 0, 300, "1. fsync", 170, 131);
      flow("M330,176 L330,202", "var(--ink)", "arr-w", 320, 260, "2. ZIL", 304, 194);
      flow("M370,202 L370,176", "var(--rec)", "arr-r", 600, 260, "3. ~80 µs", 405, 194);
      flow("M202,158 L138,158", "var(--rec)", "arr-r", 880, 300, "4. ACK!", 170, 173);
      flow("M496,144 L572,144", "var(--ink)", "arr-w", 1240, 600, "5. TXG", 530, 136, true);
    } else {
      // Crash replay cleanly from SLOG -> Main Pool CoW Data Stripes
      flow("M496,232 L530,232 L530,144 L572,144", "var(--parity)", "arr-o", 120, 920, "REPLAY!", 530, 248);
    }

    // Bottom legend
    const footerTxt = mode === "read"
      ? "Read latency: RAM ARC (~100 ns)  <<  NVMe L2ARC (~100 µs)  <<  Pool HDDs (~8 ms)"
      : mode === "async"
        ? "Async write: acknowledged from RAM (~5 µs); flushed sequentially to pool in TXGs — SLOG never touched"
        : mode === "sync_no_slog"
          ? "Sync write without SLOG: double write to main pool disks (random ZIL + sequential TXG) stalls fsync (~10 ms)"
          : crashReplay
            ? "Power-loss recovery: volatile RAM TXG lost, but PLP SLOG preserved committed fsyncs and replays them to pool"
            : "Sync write with PLP SLOG: fast fsync ACK (~80 µs); data still flushes in TXG, then SLOG block is discarded";
    svg.append("text").attr("x", W / 2).attr("y", H - 8).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "var(--muted)").text(footerTxt);

    // Status & explanation
    const meta = {
      read: {
        cls: readHit === "disk" ? "warn" : "ok",
        st: readHit === "arc" ? "RAM ARC hit (~100 ns)" : readHit === "l2arc" ? "NVMe L2ARC hit (~100 µs)" : "Pool disk read (~8 ms) + populate ARC",
        txt: readHit === "arc"
          ? "ARC serves hot reads directly from RAM (~100 ns), balancing recently used (MRU) and frequently used (MFU) lists so one-time sequential scans do not evict your working set."
          : readHit === "l2arc"
            ? "On an ARC miss, ZFS checks L2ARC (~100 µs NVMe). Watch the RAM trade-off: every block indexed in L2ARC consumes ~70–100 bytes of header inside RAM ARC, so add RAM before adding L2ARC."
            : "When both ARC and L2ARC miss, ZFS reads from the main pool vdevs (~8 ms on HDDs), verifies the Merkle checksum, returns the data, and caches it into ARC.",
      },
      async: {
        cls: "ok",
        st: "Async write: ~5 µs ACK (SLOG bypassed)",
        txt: "Asynchronous writes accumulate in RAM and return immediately. Every ~5 seconds ZFS sorts and flushes them as one sequential CoW Transaction Group (TXG) to the main pool disks. A SLOG does nothing for async writes.",
      },
      sync_no_slog: {
        cls: "warn",
        st: "Sync write (no SLOG): ~10 ms ACK + double pool write",
        txt: "When a database or NFS client calls fsync(), ZFS cannot wait 5 seconds for the next TXG. Without a SLOG, ZFS writes the ZIL record to the slow main pool disks before acknowledging, then writes the same data a SECOND time when the TXG flushes — crushing sync IOPS.",
      },
      sync_slog: crashReplay
        ? {
            cls: "warn",
            st: "Crash recovery: PLP SLOG replays uncommitted fsyncs",
            txt: "Power died before the 5-second TXG flushed RAM to the main pool. Because the SLOG SSD has hardware Power-Loss Protection (PLP) capacitors, every acknowledged fsync() survived on the SLOG; on reboot ZFS reads the SLOG (the ONLY time SLOG is ever read) and replays those records cleanly into the pool.",
          }
        : {
            cls: "ok",
            st: "Sync write + PLP SLOG: ~80 µs ACK (~100× faster)",
            txt: "With a dedicated PLP NVMe SLOG, fsync() logs synchronously to the SLOG (~80 µs) and acknowledges immediately. The actual data still flushes sequentially from RAM to the main pool in the next TXG, after which the SLOG entry is discarded without ever being read.",
          },
    }[mode];

    status.attr("class", "status " + meta.cls).text(meta.st);
    explain.text(meta.txt);
  }
  render(true);
}

// --- 10.4 ZFS Compression: Sector Rounding & Effective Throughput Lab ---
function compView(el) {
  const DRIVES = [
    { id: "hdd", label: "HDD 180 MB/s", bw: 180 },
    { id: "sata", label: "SATA 500 MB/s", bw: 500 },
    { id: "nvme", label: "NVMe 3.5 GB/s", bw: 3500 },
  ];
  const CODECS = [
    { id: "lz4", label: "LZ4", writeMBs: 2000, readMBs: 6000, abortMBs: 3600 },
    { id: "zstd3", label: "ZSTD-3", writeMBs: 700, readMBs: 2400, abortMBs: 1600 },
    { id: "zstd12", label: "ZSTD-12", writeMBs: 140, readMBs: 2400, abortMBs: 1100 },
  ];
  const PRESETS = [
    { id: "hole", label: "0 B (Hole)" },
    { id: "embedded", label: "96 B (Embedded)" },
    { id: "sub", label: "< 1 sector" },
    { id: "multi", label: "> 1 sector" },
    { id: "incomp", label: "Incompressible" },
  ];

  let recKB = 16;
  let ashift = 12;
  let csize = 9216; // 9.0 KB (> 1 sector on 16 KB / 4 KB -> rounds to 3s = 12 KB)
  let driveId = "hdd";
  let codecId = "lz4";
  let pickedPreset = "multi";

  const fmtBytes = b => {
    if (b === 0) return "0 B";
    if (b < 1024) return `${b} B`;
    if (b % 1024 === 0) return `${b / 1024} KB`;
    return `${(b / 1024).toFixed(1)} KB`;
  };
  const fmtBW = v => v >= 1000 ? `${(v / 1000).toFixed(2)} GB/s` : `${Math.round(v)} MB/s`;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const pBtns = PRESETS.map(p =>
    bar.append("button").text(p.label).on("click", () => {
      const sector = 1 << ashift;
      let lsize = recKB * 1024;
      if (p.id === "hole") {
        csize = 0;
      } else if (p.id === "embedded") {
        csize = 96;
      } else if (p.id === "sub") {
        csize = Math.min(lsize, Math.round(sector * 0.6)); // 2458 B @ 4K, 307 B @ 512B
      } else if (p.id === "multi") {
        if (lsize <= sector) {
          recKB = 16;
          lsize = 16384;
          recSel.property("value", "16");
        }
        if (lsize === sector * 2) {
          // e.g. 8 KB @ 4 KB: 5.0 KB (> 1 sector) rounds to 2s and demonstrates abort
          csize = Math.round(sector * 1.25);
        } else if (lsize >= 65536) {
          // e.g. 128 KB @ 4 KB: 69.8 KB (17.44s) -> rounds to 18s (72 KB) with visible tail pad
          csize = Math.round(lsize * 0.545);
        } else {
          csize = Math.round(lsize * 0.5625); // 9.0 KB on 16 KB -> 3s (12 KB)
        }
      } else {
        csize = Math.round(lsize * 0.92); // fails 12.5% gate
      }
      pickedPreset = p.id;
      syncInputs();
      render();
    })
  );
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  const makeSel = (lbl, opts, onChange) => {
    const wrap = ctl.append("span").attr("class", "tree-lvl");
    wrap.append("span").attr("class", "lvl-tag").text(lbl);
    const sel = wrap.append("select").on("change", function () { onChange(this.value); syncInputs(); render(); });
    opts.forEach(([val, txt]) => sel.append("option").attr("value", val).text(txt));
    return sel;
  };
  const recSel = makeSel("recsize", [
    [4, "4 KB"], [8, "8 KB"], [16, "16 KB"], [128, "128 KB"],
  ], v => {
    const oldL = recKB * 1024;
    recKB = +v;
    const newL = recKB * 1024;
    if (csize > 112) csize = Math.min(newL, Math.round((csize / oldL) * newL));
    pickedPreset = null;
  });
  const ashSel = makeSel("ashift", [
    [12, "12 (4 KB)"], [9, "9 (512 B)"],
  ], v => { ashift = +v; pickedPreset = null; });

  const cWrap = ctl.append("span").attr("class", "tree-lvl");
  cWrap.append("span").attr("class", "lvl-tag").text("csize");
  const cIn = cWrap.append("input").attr("type", "range").attr("min", 0).attr("step", 1)
    .style("width", "64px").on("input", function () {
      csize = +this.value;
      pickedPreset = null;
      render();
    });
  const cOut = cWrap.append("span").style("font-weight", "600").style("min-width", "44px");

  const drvSel = makeSel("drive", DRIVES.map(d => [d.id, d.label]), v => { driveId = v; });
  const codSel = makeSel("codec", CODECS.map(c => [c.id, c.label]), v => { codecId = v; });

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function syncInputs() {
    const lsize = recKB * 1024;
    recSel.property("value", String(recKB));
    ashSel.property("value", String(ashift));
    drvSel.property("value", driveId);
    codSel.property("value", codecId);
    cIn.attr("max", lsize).property("value", String(Math.min(csize, lsize)));
  }
  syncInputs();

  function render() {
    const sector = 1 << ashift;
    const lsize = recKB * 1024;
    csize = Math.max(0, Math.min(lsize, csize));
    const totalSec = lsize / sector;
    const rawBudget = lsize - (lsize >> 3); // 87.5% (min 12.5% saving)
    const maxCsize = Math.floor(rawBudget / sector) * sector;
    const drive = DRIVES.find(d => d.id === driveId);
    const codec = CODECS.find(c => c.id === codecId);

    // Exact OpenZFS zio_write_compress() decision tree
    let outcome, psize, allocSec, padBytes, abortReason = "";
    if (csize === 0) {
      outcome = "hole";
      psize = 0; allocSec = 0; padBytes = 0;
    } else if (csize <= 112) {
      outcome = "embedded";
      psize = csize; allocSec = 0; padBytes = 0;
    } else {
      const ceilSec = Math.ceil(csize / sector);
      const rounded = ceilSec * sector;
      if (rounded >= lsize) {
        outcome = "uncompressed";
        psize = lsize; allocSec = totalSec; padBytes = 0;
        abortReason = `rounds up to ${fmtBytes(rounded)} (= lsize, 0 sectors saved)`;
      } else if (csize > maxCsize) {
        outcome = "uncompressed";
        psize = lsize; allocSec = totalSec; padBytes = 0;
        const pct = ((1 - rounded / lsize) * 100).toFixed(1);
        abortReason = `saves ${pct}% < 12.5% gate (exceeds ${fmtBytes(maxCsize)} budget)`;
      } else {
        outcome = "compressed";
        allocSec = ceilSec;
        psize = rounded;
        padBytes = psize - csize;
      }
    }

    const activeId = pickedPreset || (
      outcome === "hole" ? "hole"
        : outcome === "embedded" ? "embedded"
        : csize < sector ? "sub"
        : outcome === "compressed" ? "multi" : "incomp"
    );
    pBtns.forEach((b, i) => b.classed("active", PRESETS[i].id === activeId));
    cOut.text(fmtBytes(csize));

    // Throughput model (4-thread ZIO compression pipeline vs raw sequential drive bandwidth)
    const uncompMBs = drive.bw;
    const effRatio = outcome === "compressed" ? lsize / psize : 1;
    let effWrite, effRead, wTag, rTag;
    if (outcome === "hole") {
      effWrite = Math.min(codec.abortMBs, 4000);
      effRead = Math.min(codec.readMBs, 6000);
      wTag = "0 data I/O";
      rTag = "RAM zero-fill";
    } else if (outcome === "embedded") {
      effWrite = codec.writeMBs;
      effRead = codec.readMBs;
      wTag = "inline in BP";
      rTag = "inline in BP";
    } else if (outcome === "uncompressed") {
      // OpenZFS zstd_earlyabort_pass runs on records >= 128 KB (zstd_abort_size)
      const abortRate = (codec.id === "zstd12" && lsize < 131072) ? codec.writeMBs : codec.abortMBs;
      effWrite = Math.round(Math.min(drive.bw, abortRate));
      effRead = drive.bw;
      wTag = effWrite < drive.bw ? "CPU abort" : "aborted, raw";
      rTag = "0 decode CPU";
    } else {
      const diskLogical = drive.bw * effRatio;
      effWrite = Math.round(Math.min(codec.writeMBs, diskLogical));
      effRead = Math.round(Math.min(codec.readMBs, diskLogical));
      wTag = codec.writeMBs < diskLogical ? "CPU bound" : "I/O bound";
      rTag = codec.readMBs < diskLogical ? "CPU decode" : "I/O bound";
    }

    svgWrap.html("");
    const W = 780, H = 406;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("--min-w", "660px");

    // Diagonal hatch pattern for zero-padded sector tail
    const defs = svg.append("defs");
    const pat = defs.append("pattern").attr("id", "comp-pad-hatch")
      .attr("width", 7).attr("height", 7).attr("patternUnits", "userSpaceOnUse")
      .attr("patternTransform", "rotate(45)");
    pat.append("rect").attr("width", 7).attr("height", 7).attr("fill", "#f8e4cd");
    pat.append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 7)
      .attr("stroke", "var(--parity)").attr("stroke-width", 2.2);

    // Top verdict banner
    let banFill = "#edf7ef", banStroke = "var(--rec)", banCol = "var(--rec)", banTxt = "";
    if (outcome === "hole") {
      banTxt = `ALL ZEROS (0 B) → SPARSE HOLE (BP_IS_HOLE) · 0 of ${totalSec} sectors allocated · 0 data I/O`;
    } else if (outcome === "embedded") {
      banTxt = `≤ 112 B (${fmtBytes(csize)}) → EMBEDDED IN blkptr_t · 0 disk sectors allocated · 0 extra data I/O`;
    } else if (outcome === "uncompressed") {
      banFill = "#fff5eb"; banStroke = "var(--parity)"; banCol = "#a8560a";
      const side = csize < sector ? "< 1 SECTOR" : "> 1 SECTOR";
      banTxt = `${side} (${fmtBytes(csize)}) → ABORTED (${abortReason}) · stored uncompressed`;
    } else {
      const side = csize < sector ? "< 1 SECTOR" : "> 1 SECTOR";
      banTxt = `${side} (${fmtBytes(csize)}) → ROUNDED TO ${allocSec} SECTOR${allocSec > 1 ? "S" : ""} (${fmtBytes(psize)}) · ${fmtBytes(padBytes)} zero-padded tail · ${effRatio.toFixed(2)}×`;
    }
    svg.append("rect").attr("x", 12).attr("y", 6).attr("width", W - 24).attr("height", 30).attr("rx", 5)
      .attr("fill", banFill).attr("stroke", banStroke).attr("stroke-width", 1.3);
    svg.append("text").attr("x", W / 2).attr("y", 25).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", banCol).text(banTxt);

    // --- BAND 1: SECTOR ALLOCATION MAP ---
    const BAR_X = 154, BAR_W = 446, RIGHT_X = BAR_X + BAR_W + 12;
    const ROW_A_Y = 64, ROW_B_Y = 124, ROW_H = 32;

    // Sector boundary ticks above Row A
    let tickIdx = [];
    if (totalSec <= 8) {
      for (let i = 0; i <= totalSec; i++) tickIdx.push(i);
    } else {
      tickIdx = [0];
      if (1 / totalSec >= 0.09) tickIdx.push(1);
      tickIdx.push(Math.round(totalSec / 2), totalSec);
    }
    tickIdx.forEach(i => {
      const tx = BAR_X + (i / totalSec) * BAR_W;
      const lbl = i === 0 ? "0" : (i === 1 && totalSec <= 4 ? `1s (${fmtBytes(sector)})` : `${i}s`);
      svg.append("text").attr("x", tx).attr("y", 56)
        .attr("text-anchor", i === 0 ? "start" : i === totalSec ? "end" : "middle")
        .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text(lbl);
      svg.append("line").attr("x1", tx).attr("x2", tx).attr("y1", 59).attr("y2", ROW_A_Y)
        .attr("stroke", "#cfcdc5");
    });

    // Row A: Logical record (lsize)
    svg.append("text").attr("x", 12).attr("y", ROW_A_Y + 13)
      .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text("Logical record");
    svg.append("text").attr("x", 12).attr("y", ROW_A_Y + 28)
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(`lsize = ${fmtBytes(lsize)} (${totalSec}s)`);

    if (totalSec <= 16) {
      const sw = BAR_W / totalSec;
      for (let i = 0; i < totalSec; i++) {
        svg.append("rect").attr("x", BAR_X + i * sw + 1).attr("y", ROW_A_Y)
          .attr("width", Math.max(2, sw - 2)).attr("height", ROW_H).attr("rx", 3)
          .attr("fill", "#6c8ec0");
        if (sw >= 44) {
          svg.append("text").attr("x", BAR_X + i * sw + sw / 2).attr("y", ROW_A_Y + 20)
            .attr("text-anchor", "middle").style("font", "600 10px var(--mono)").attr("fill", "#fff")
            .text(`S${i}`);
        }
      }
    } else {
      svg.append("rect").attr("x", BAR_X).attr("y", ROW_A_Y).attr("width", BAR_W).attr("height", ROW_H).attr("rx", 3)
        .attr("fill", "#6c8ec0");
      const step = totalSec <= 32 ? 1 : Math.ceil(totalSec / 32);
      for (let i = step; i < totalSec; i += step) {
        const lx = BAR_X + (i / totalSec) * BAR_W;
        svg.append("line").attr("x1", lx).attr("x2", lx).attr("y1", ROW_A_Y).attr("y2", ROW_A_Y + ROW_H)
          .attr("stroke", "rgba(255,255,255,0.4)");
      }
      svg.append("text").attr("x", BAR_X + BAR_W / 2).attr("y", ROW_A_Y + 20).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "#fff")
        .text(`${totalSec} × ${fmtBytes(sector)} logical sectors`);
    }
    svg.append("text").attr("x", RIGHT_X).attr("y", ROW_A_Y + 13)
      .style("font", "600 11px var(--mono)").attr("fill", "var(--ink)").text(`${fmtBytes(lsize)} logical`);
    svg.append("text").attr("x", RIGHT_X).attr("y", ROW_A_Y + 28)
      .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text(`${totalSec} × ${fmtBytes(sector)} sectors`);

    // Row B: On-disk physical allocation (psize)
    svg.append("text").attr("x", 12).attr("y", ROW_B_Y + 13)
      .style("font", "600 12px var(--sans)").attr("fill", "var(--ink)").text("On-disk sectors");
    svg.append("text").attr("x", 12).attr("y", ROW_B_Y + 28)
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)")
      .text(outcome === "embedded" ? "0s (in blkptr_t)" : `psize = ${fmtBytes(psize)} (${allocSec}s)`);

    if (outcome === "hole") {
      svg.append("rect").attr("x", BAR_X).attr("y", ROW_B_Y).attr("width", BAR_W).attr("height", ROW_H).attr("rx", 3)
        .attr("fill", "#edf7ef").attr("stroke", "var(--rec)").attr("stroke-dasharray", "5 3");
      svg.append("text").attr("x", BAR_X + BAR_W / 2).attr("y", ROW_B_Y + 20).attr("text-anchor", "middle")
        .style("font", "600 11px var(--mono)").attr("fill", "var(--rec)")
        .text(`0 sectors allocated — all ${totalSec} sectors saved (sparse hole)`);
    } else if (outcome === "embedded") {
      svg.append("rect").attr("x", BAR_X).attr("y", ROW_B_Y).attr("width", BAR_W).attr("height", ROW_H).attr("rx", 3)
        .attr("fill", "#f5f0fa").attr("stroke", "var(--q)").attr("stroke-dasharray", "5 3");
      svg.append("rect").attr("x", BAR_X + 10).attr("y", ROW_B_Y + 5).attr("width", BAR_W - 20).attr("height", 22).attr("rx", 4)
        .attr("fill", "#fff").attr("stroke", "var(--q)").attr("stroke-width", 1.2);
      svg.append("text").attr("x", BAR_X + BAR_W / 2).attr("y", ROW_B_Y + 20).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "var(--q)")
        .text(`blkptr_t (128 B): ${csize} B / 112 B payload inline · 0 disk sectors`);
    } else if (outcome === "uncompressed") {
      svg.append("rect").attr("x", BAR_X).attr("y", ROW_B_Y).attr("width", BAR_W).attr("height", ROW_H).attr("rx", 3)
        .attr("fill", "var(--mirror)");
      if (totalSec <= 32) {
        for (let i = 1; i < totalSec; i++) {
          const lx = BAR_X + (i / totalSec) * BAR_W;
          svg.append("line").attr("x1", lx).attr("x2", lx).attr("y1", ROW_B_Y).attr("y2", ROW_B_Y + ROW_H)
            .attr("stroke", "rgba(255,255,255,0.35)");
        }
      }
      svg.append("text").attr("x", BAR_X + BAR_W / 2).attr("y", ROW_B_Y + 20).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "#fff")
        .text(`Stored uncompressed (${fmtBytes(lsize)}) — 0 decode CPU on read`);
    } else {
      const cW = Math.max(3, (csize / lsize) * BAR_W);
      const pW = (psize / lsize) * BAR_W;
      const savedW = BAR_W - pW;
      // Compressed payload (blue)
      svg.append("rect").attr("x", BAR_X).attr("y", ROW_B_Y).attr("width", cW).attr("height", ROW_H).attr("rx", 2)
        .attr("fill", "var(--data)");
      // Zero-padded tail (orange hatch)
      if (pW - cW > 1) {
        svg.append("rect").attr("x", BAR_X + cW).attr("y", ROW_B_Y).attr("width", pW - cW).attr("height", ROW_H)
          .attr("fill", "url(#comp-pad-hatch)").attr("stroke", "var(--parity)").attr("stroke-width", 1);
      }
      // Saved sectors (dashed green)
      if (savedW > 3) {
        svg.append("rect").attr("x", BAR_X + pW + 2).attr("y", ROW_B_Y).attr("width", savedW - 2).attr("height", ROW_H).attr("rx", 3)
          .attr("fill", "#edf7ef").attr("stroke", "var(--rec)").attr("stroke-dasharray", "4 3");
        if (savedW >= 78) {
          svg.append("text").attr("x", BAR_X + pW + savedW / 2 + 1).attr("y", ROW_B_Y + 20).attr("text-anchor", "middle")
            .style("font", "600 10px var(--mono)").attr("fill", "var(--rec)")
            .text(`SAVED ${fmtBytes(lsize - psize)}`);
        }
      }
      // Crisp sector dividers over allocated region
      if (totalSec <= 32) {
        for (let i = 1; i <= allocSec; i++) {
          const lx = BAR_X + (i / totalSec) * BAR_W;
          svg.append("line").attr("x1", lx).attr("x2", lx).attr("y1", ROW_B_Y).attr("y2", ROW_B_Y + ROW_H)
            .attr("stroke", i === allocSec ? "var(--ink)" : "rgba(255,255,255,0.65)")
            .attr("stroke-width", i === allocSec ? 1.5 : 1);
        }
      }
    }

    // Right-hand summary for Row B
    const rBCol = outcome === "uncompressed" ? "#a8560a" : (outcome === "embedded" ? "var(--q)" : "var(--rec)");
    const rBMain = outcome === "hole" ? "0 B (∞ ratio)"
      : outcome === "embedded" ? `${csize} B inline`
      : outcome === "uncompressed" ? `${fmtBytes(lsize)} (1.00×)`
      : `${fmtBytes(psize)} (${effRatio.toFixed(2)}×)`;
    const rBSub = outcome === "hole" ? `saved ${totalSec}/${totalSec}s`
      : outcome === "embedded" ? `saved ${totalSec}/${totalSec}s`
      : outcome === "uncompressed" ? "aborted · compress=off"
      : `${allocSec}/${totalSec}s · ${fmtBytes(padBytes)} pad`;
    svg.append("text").attr("x", RIGHT_X).attr("y", ROW_B_Y + 13)
      .style("font", "600 11px var(--mono)").attr("fill", rBCol).text(rBMain);
    svg.append("text").attr("x", RIGHT_X).attr("y", ROW_B_Y + 28)
      .style("font", "10px var(--mono)").attr("fill", "var(--muted)").text(rBSub);

    // Budget gate line spanning Row A -> Row B (drawn on top with opaque label pill in middle lane)
    if (maxCsize > 0) {
      const bx = BAR_X + (maxCsize / lsize) * BAR_W;
      svg.append("line").attr("x1", bx).attr("x2", bx).attr("y1", ROW_A_Y - 2).attr("y2", ROW_B_Y + ROW_H + 2)
        .attr("stroke", "#a8560a").attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
      const bLbl = `max kept budget: ${fmtBytes(maxCsize)}`;
      const lblW = bLbl.length * 6.3 + 10;
      const lx = Math.max(BAR_X, Math.min(BAR_X + BAR_W - lblW, bx - lblW / 2));
      svg.append("rect").attr("x", lx).attr("y", ROW_A_Y + ROW_H + 6).attr("width", lblW).attr("height", 16).attr("rx", 3)
        .attr("fill", "#fff5eb").attr("stroke", "#e3b788");
      svg.append("text").attr("x", lx + lblW / 2).attr("y", ROW_A_Y + ROW_H + 17.5).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "#a8560a").text(bLbl);
    } else {
      svg.append("text").attr("x", BAR_X + BAR_W / 2).attr("y", ROW_A_Y + ROW_H + 17.5).attr("text-anchor", "middle")
        .style("font", "600 10px var(--mono)").attr("fill", "#a8560a")
        .text("1-sector record → only 0 B (hole) or ≤ 112 B (embedded BP) saves disk space");
    }

    // Legend row under Band 1
    const legY = 178;
    const legItems = [
      { x: 12, type: "solid", col: "var(--data)", lbl: "Compressed payload" },
      { x: 174, type: "hatch", col: "var(--parity)", lbl: "Zero-padded tail" },
      { x: 326, type: "dashbox", col: "var(--rec)", lbl: "Saved sectors" },
      { x: 462, type: "dashline", col: "#a8560a", lbl: "Max kept budget (≥12.5% & ≥1s)" },
    ];
    legItems.forEach(it => {
      if (it.type === "solid") {
        svg.append("rect").attr("x", it.x).attr("y", legY - 9).attr("width", 11).attr("height", 11).attr("rx", 2).attr("fill", it.col);
      } else if (it.type === "hatch") {
        svg.append("rect").attr("x", it.x).attr("y", legY - 9).attr("width", 11).attr("height", 11).attr("rx", 2)
          .attr("fill", "url(#comp-pad-hatch)").attr("stroke", it.col);
      } else if (it.type === "dashbox") {
        svg.append("rect").attr("x", it.x).attr("y", legY - 9).attr("width", 11).attr("height", 11).attr("rx", 2)
          .attr("fill", "#edf7ef").attr("stroke", it.col).attr("stroke-dasharray", "3 2");
      } else {
        svg.append("line").attr("x1", it.x + 5).attr("x2", it.x + 5).attr("y1", legY - 10).attr("y2", legY + 3)
          .attr("stroke", it.col).attr("stroke-width", 1.8).attr("stroke-dasharray", "3 2");
      }
      svg.append("text").attr("x", it.x + 17).attr("y", legY).style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(it.lbl);
    });

    // Divider
    svg.append("line").attr("x1", 12).attr("x2", W - 12).attr("y1", 198).attr("y2", 198).attr("stroke", "#e6e4dd");

    // --- BAND 2: EFFECTIVE THROUGHPUT & COMPRESSED ARC ---
    svg.append("text").attr("x", 12).attr("y", 218)
      .style("font", "600 11.5px var(--mono)").attr("fill", "var(--ink)").text("EFFECTIVE THROUGHPUT");
    svg.append("text").attr("x", W - 12).attr("y", 218).attr("text-anchor", "end")
      .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)")
      .text(`${drive.label} · ${codec.label} (${fmtBW(codec.writeMBs)} enc / ${fmtBW(codec.readMBs)} dec, 4-thread ZIO)`);

    const T_BAR_X = 154, T_BAR_W = 350, T_VAL_X = T_BAR_X + T_BAR_W + 12;
    const maxMBs = Math.max(uncompMBs * 1.4, effWrite, effRead) * 1.05;
    const refX = T_BAR_X + (uncompMBs / maxMBs) * T_BAR_W;

    // 1x disk reference line
    svg.append("text").attr("x", Math.max(T_BAR_X + 26, Math.min(T_BAR_X + T_BAR_W - 26, refX))).attr("y", 240)
      .attr("text-anchor", "middle").style("font", "10px var(--mono)").attr("fill", "var(--muted)")
      .text(`1× disk (${fmtBW(uncompMBs)})`);
    svg.append("line").attr("x1", refX).attr("x2", refX).attr("y1", 245).attr("y2", 346)
      .attr("stroke", "#b9b7ae").attr("stroke-dasharray", "3 3");

    const tRows = [
      {
        lbl: "Uncompressed", val: uncompMBs, col: "var(--mirror)",
        txt: `${fmtBW(uncompMBs)}  (1.00× raw disk)`,
      },
      {
        lbl: "Compressed write", val: effWrite,
        col: effWrite > uncompMBs * 1.02 ? "var(--rec)" : effWrite < uncompMBs * 0.98 ? "var(--parity)" : "var(--data)",
        txt: `${fmtBW(effWrite)}  (${(effWrite / uncompMBs).toFixed(2)}× · ${wTag})`,
      },
      {
        lbl: "Compressed read", val: effRead,
        col: effRead > uncompMBs * 1.02 ? "var(--rec)" : "var(--data)",
        txt: `${fmtBW(effRead)}  (${(effRead / uncompMBs).toFixed(2)}× · ${rTag})`,
      },
    ];

    tRows.forEach((r, idx) => {
      const ry = 250 + idx * 33;
      svg.append("text").attr("x", 12).attr("y", ry + 15)
        .style("font", "600 11.5px var(--sans)").attr("fill", "var(--ink)").text(r.lbl);
      svg.append("rect").attr("x", T_BAR_X).attr("y", ry).attr("width", T_BAR_W).attr("height", 21).attr("rx", 3)
        .attr("fill", "#ecebe5");
      const wPx = Math.max(4, Math.min(T_BAR_W, (r.val / maxMBs) * T_BAR_W));
      svg.append("rect").attr("x", T_BAR_X).attr("y", ry).attr("width", wPx).attr("height", 21).attr("rx", 3)
        .attr("fill", r.col);
      svg.append("text").attr("x", T_VAL_X).attr("y", ry + 14.5)
        .style("font", "600 10.5px var(--mono)")
        .attr("fill", r.col === "var(--rec)" ? "var(--rec)" : r.col === "var(--parity)" ? "#a8560a" : "var(--ink)")
        .text(r.txt);
    });

    // Bottom Compressed ARC strip
    const arcTxt = outcome === "hole"
      ? "COMPRESSED ARC (RAM): sparse holes take 0 data bytes in ARC — reads synthesize zeros directly in RAM."
      : outcome === "embedded"
      ? `COMPRESSED ARC (RAM): ${csize} B payload lives inside parent metadata blkptr_t — no separate data buffer in ARC.`
      : outcome === "uncompressed"
      ? "COMPRESSED ARC (RAM): block stored uncompressed (1.00×) — 32 GB RAM ARC caches 32 GB logical data."
      : `COMPRESSED ARC (RAM): blocks stay compressed in RAM — 32 GB ARC caches ~${(32 * effRatio).toFixed(1)} GB logical data (${effRatio.toFixed(2)}×).`;
    svg.append("rect").attr("x", 12).attr("y", 362).attr("width", W - 24).attr("height", 30).attr("rx", 5)
      .attr("fill", "#f4f7fb").attr("stroke", "#c6d7ee");
    svg.append("text").attr("x", W / 2).attr("y", 381).attr("text-anchor", "middle")
      .style("font", "600 10.5px var(--mono)").attr("fill", "#2c548a").text(arcTxt);

    // Status + diagnostic bullets
    if (outcome === "hole" || outcome === "embedded") {
      status.attr("class", "status ok").text(outcome === "hole" ? "0s · Sparse hole" : `0s · Inline (${csize} B)`);
    } else if (outcome === "uncompressed") {
      status.attr("class", "status warn").text("Aborted · raw (1.00×)");
    } else {
      status.attr("class", "status ok").text(`Kept · ${allocSec}/${totalSec}s (${effRatio.toFixed(2)}×)`);
    }

    const lines = [];
    if (outcome === "hole") {
      lines.push(`• < 1 SECTOR (0 B): OpenZFS detects all-zero blocks before invoking the codec and records a sparse hole in blkptr_t — 0 sectors allocated on disk and 0 data I/O.`);
    } else if (outcome === "embedded") {
      lines.push(`• < 1 SECTOR (${csize} B ≤ 112 B): OpenZFS embedded_data stores the compressed bytes directly inside the 128-byte parent block pointer — 0 disk sectors allocated, 0 extra data I/O on read or write.`);
    } else if (outcome === "compressed" && csize < sector) {
      lines.push(`• < 1 SECTOR (${fmtBytes(csize)} < ${fmtBytes(sector)}): cannot allocate a partial sector, so ZFS rounds psize up to 1 full sector (${fmtBytes(sector)}) and zero-fills the ${fmtBytes(padBytes)} tail. Because lsize = ${fmtBytes(lsize)} (${totalSec}s), this saves ${totalSec - 1} whole sector${totalSec - 1 > 1 ? "s" : ""} (${effRatio.toFixed(2)}×).`);
    } else if (outcome === "compressed") {
      lines.push(`• > 1 SECTOR (${fmtBytes(csize)} = ${(csize / sector).toFixed(2)} sectors): ZFS rounds up to ${allocSec} whole sectors (${fmtBytes(psize)}) and zero-pads ${fmtBytes(padBytes)} at the end of sector ${allocSec}. Effective compressratio = ${fmtBytes(lsize)} / ${fmtBytes(psize)} = ${effRatio.toFixed(2)}× (counting tail padding).`);
    } else {
      lines.push(`• ABORTED (${fmtBytes(csize)}): ${abortReason}. OpenZFS frees the compressed buffer and writes the original ${fmtBytes(lsize)} uncompressed (compress=off) so future reads pay zero decompression CPU.`);
    }

    if (outcome === "compressed") {
      const pctCut = Math.round((1 - psize / lsize) * 100);
      if (effWrite > uncompMBs) {
        lines.push(`• THROUGHPUT GAIN: physical disk I/O drops by ${pctCut}%, while ${codec.label} (${fmtBW(codec.writeMBs)} enc) easily outruns ${drive.label} — effective write speed climbs from ${fmtBW(uncompMBs)} to ${fmtBW(effWrite)} (${(effWrite / uncompMBs).toFixed(2)}×).`);
      } else {
        lines.push(`• CPU BOTTLENECK: physical I/O drops by ${pctCut}%, but ${codec.label} write speed (${fmtBW(codec.writeMBs)}) caps writes below ${drive.label} (${fmtBW(effWrite)} vs ${fmtBW(uncompMBs)}). Reads still decode at ${fmtBW(effRead)} (${(effRead / uncompMBs).toFixed(2)}×).`);
      }
    } else if (outcome === "uncompressed") {
      lines.push(`• THROUGHPUT IMPACT: writes stay at full ${fmtBytes(lsize)} (${fmtBW(effWrite)}); ${codec.id === "lz4" ? "LZ4 early-abort bails out quickly on incompressible data" : codec.id === "zstd12" && lsize < 131072 ? "ZSTD-12 skips early-abort below 128 KB (zstd_abort_size), burning write CPU before aborting" : "ZSTD early-abort limits wasted CPU on ≥128 KB records"}. Reads run at full raw disk speed (${fmtBW(effRead)}).`);
    } else {
      lines.push(`• THROUGHPUT IMPACT: skipping physical data writes removes the disk bottleneck entirely — throughput is bounded only by CPU and parent metadata commits.`);
    }
    explain.text(lines.join("\n"));
  }
  render();
}

// --- 10.5 Workload Tuning & Operational Pitfalls Simulator ---
function tuneView(el) {
  const WORKLOADS = [
    {
      id: "pg", label: "PostgreSQL (8 KB OLTP)", ioKB: 8, random: true, lz4: 1.5, zstd: 1.85,
      bestRec: 8, bestComp: "lz4", bestTopo: "mirror",
      desc: "Random 8 KB database pages",
      whyBest: "3 mirror vdevs deliver 3× random write IOPS, lower write amp, and avoid RAID-Z2's 33% skip-sector cliff on 8 KB records.",
    },
    {
      id: "mysql", label: "MySQL InnoDB (16 KB)", ioKB: 16, random: true, lz4: 1.6, zstd: 2.0,
      bestRec: 16, bestComp: "lz4", bestTopo: "mirror",
      desc: "Random 16 KB InnoDB pages",
      whyBest: "3 mirror vdevs deliver 3× random IOPS at identical 67% effective space efficiency, with much faster resilvers.",
    },
    {
      id: "vm", label: "VM ZVOL (64 KB)", ioKB: 64, random: true, lz4: 1.7, zstd: 2.15,
      bestRec: 64, bestComp: "lz4", bestTopo: "mirror",
      desc: "Random 64 KB guest blocks (volblocksize)",
      whyBest: "3 mirror vdevs deliver ~2.7× higher random VM throughput and faster resilvers (trading ~9% less space efficiency vs RAID-Z2).",
    },
    {
      id: "backup", label: "Backups / Logs (1 MB+)", ioKB: 1024, random: false, lz4: 1.9, zstd: 2.6,
      bestRec: 1024, bestComp: "zstd", bestTopo: "raidz2",
      desc: "Large sequential multi-MB streams",
      whyBest: "large records fill all 4 data disks cleanly — 6-disk RAID-Z2 wins on sequential throughput, space efficiency (67% vs 50% raw), and write amp.",
    },
  ];

  let wlId = "pg";
  let recKB = 128; // intentionally starts at ZFS default 128 KB so PostgreSQL 16x trap is immediately visible
  let ashift = 12;
  let comp = "lz4";
  let fillPct = 55;
  let recApplied = false;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const wBtns = WORKLOADS.map(w =>
    bar.append("button").text(w.label).on("click", () => {
      wlId = w.id;
      recKB = 128; ashift = 12; comp = "lz4"; fillPct = 55;
      recApplied = false;
      syncInputs();
      render();
    })
  );
  const status = bar.append("span").attr("class", "status");

  const ctl = root.append("div").attr("class", "tree-controls");
  const makeSel = (lbl, opts, onChange) => {
    const wrap = ctl.append("span").attr("class", "tree-lvl");
    wrap.append("span").attr("class", "lvl-tag").text(lbl);
    const sel = wrap.append("select").on("change", function () { recApplied = false; onChange(this.value); render(); });
    opts.forEach(([val, txt]) => sel.append("option").attr("value", val).text(txt));
    return sel;
  };
  const recSel = makeSel("recordsize", [
    [8, "8 KB"], [16, "16 KB"], [64, "64 KB"], [128, "128 KB (default)"], [1024, "1 MB"],
  ], v => { recKB = +v; });
  const ashSel = makeSel("ashift", [
    [9, "9 (512 B)"], [12, "12 (4 KB)"], [13, "13 (8 KB)"],
  ], v => { ashift = +v; });
  const cmpSel = makeSel("comp", [
    ["off", "off"], ["lz4", "lz4 (default)"], ["zstd", "zstd"],
  ], v => { comp = v; });

  const fillWrap = ctl.append("span").attr("class", "tree-lvl");
  fillWrap.append("span").attr("class", "lvl-tag").text("fill");
  const fillIn = fillWrap.append("input").attr("type", "range").attr("min", 30).attr("max", 95).attr("step", 5)
    .style("width", "74px").on("input", function () { recApplied = false; fillPct = +this.value; render(); });
  const fillOut = fillWrap.append("span").style("font-weight", "600").style("min-width", "32px");

  const applyBtn = ctl.append("button").attr("class", "mini-btn").style("margin-left", "auto").text("Apply recommended")
    .on("click", () => {
      const w = WORKLOADS.find(x => x.id === wlId);
      recKB = w.bestRec; ashift = 12; comp = w.bestComp; fillPct = 55;
      recApplied = true;
      syncInputs();
      render();
    });

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function syncInputs() {
    recSel.property("value", String(recKB));
    ashSel.property("value", String(ashift));
    cmpSel.property("value", comp);
    fillIn.property("value", String(fillPct));
  }
  syncInputs();

  function render() {
    const w = WORKLOADS.find(x => x.id === wlId);
    wBtns.forEach((b, i) => b.classed("active", WORKLOADS[i].id === wlId));
    const isTuned = recKB === w.bestRec && ashift === 12 && comp === w.bestComp && fillPct <= 80;
    applyBtn.classed("active", recApplied && isTuned);
    fillOut.text(`${fillPct}%`);
    svgWrap.html("");

    // Compare 6 physical 4 KB drives as (A) 1x 6-disk RAID-Z2 (4D+2P) vs (B) 3x 2-way Mirror
    const evalBoth = (rKB, ash, cmp, fill) => {
      const sKB = Math.pow(2, ash) / 1024;
      const cRaw = cmp === "off" ? 1 : (cmp === "lz4" ? w.lz4 : w.zstd);
      const cEff = cmp === "off" ? 1 : Math.max(1.05, 1 + (cRaw - 1) * (rKB >= 64 ? 1 : rKB >= 16 ? 0.85 : 0.7));
      const pKB = Math.max(sKB, Math.ceil((rKB / cEff) / sKB) * sKB);
      const dS = pKB / sKB;
      const rAmp = w.random ? Math.max(1, rKB / w.ioKB) : (rKB < 128 ? 1.25 : 1);
      const ashPen = ash === 9 ? 2.5 : 1;
      const fragPen = fill <= 80 ? 1 : 1 + ((fill - 80) / 15) * 1.2;
      const cpuF = cmp === "zstd" ? 0.88 : cmp === "lz4" ? 0.99 : 1.0;
      const seqPen = !w.random && rKB < 128 ? (rKB === 8 ? 0.45 : rKB === 16 ? 0.6 : 0.82) : 1.0;

      // 6-disk RAID-Z2 (4D + 2P, allocation multiple nparity+1 = 3)
      const z2P = Math.ceil(dS / 4) * 2;
      const z2A = Math.ceil((dS + z2P) / 3) * 3;
      const z2AllocKB = z2A * sKB;
      const z2Amp = rAmp * (z2AllocKB / rKB) * ashPen * fragPen;
      const z2Vdev = w.random ? 1.0 : 4.0;
      const z2RawSpd = (z2Vdev / z2Amp) * cpuF * seqPen;

      // 3x 2-way Mirror (same 6 disks, 0 skip sectors, 3 vdevs)
      const mirM = dS;
      const mirA = dS * 2;
      const mirAllocKB = mirA * sKB;
      const mirAmp = rAmp * (mirAllocKB / rKB) * ashPen * fragPen;
      const mirVdev = 3.0; // 3 mirror pairs for both random write IOPS and sequential writes
      const mirRawSpd = (mirVdev / mirAmp) * cpuF * seqPen;

      return {
        sectorKB: sKB, fragPenalty: fragPen,
        raidz2: { dSec: dS, pSec: z2P, aSec: z2A, allocKB: z2AllocKB, effPct: (rKB / z2AllocKB) * 100, writeAmp: z2Amp, rawSpeed: z2RawSpd },
        mirror: { dSec: dS, mSec: mirM, aSec: mirA, allocKB: mirAllocKB, effPct: (rKB / mirAllocKB) * 100, writeAmp: mirAmp, rawSpeed: mirRawSpd },
      };
    };

    const cur = evalBoth(recKB, ashift, comp, fillPct);
    const opt = evalBoth(w.bestRec, 12, w.bestComp, 55);
    const optBestSpd = opt[w.bestTopo].rawSpeed;
    const z2Spd = Math.min(120, Math.max(3, Math.round((cur.raidz2.rawSpeed / optBestSpd) * 100)));
    const mirSpd = Math.min(120, Math.max(3, Math.round((cur.mirror.rawSpeed / optBestSpd) * 100)));

    const prefName = w.bestTopo === "mirror" ? "3×2-way Mirror" : "6-disk RAID-Z2";
    const prefStats = cur[w.bestTopo];
    const altTopo = w.bestTopo === "mirror" ? "raidz2" : "mirror";
    const altName = altTopo === "mirror" ? "3×2-way Mirror" : "6-disk RAID-Z2";
    const altStats = cur[altTopo];
    const prefSpd = w.bestTopo === "mirror" ? mirSpd : z2Spd;
    const altSpd = altTopo === "mirror" ? mirSpd : z2Spd;

    // Diagnostics / pitfall detector
    const issues = [];
    if (ashift === 9) {
      issues.push({ sev: "bad", msg: "TRAP: ashift=9 (512 B) on 4 KB physical drives causes permanent drive-firmware RMW (~2.5× slower on BOTH geometries). Cannot be fixed without destroying the vdev." });
    }
    if (w.random && recKB > w.ioKB) {
      issues.push({ sev: "bad", msg: `TRAP: recordsize (${recKB} KB) > ${w.ioKB} KB ${w.label.split(" ")[0]} page → updating 1 page rewrites all ${recKB} KB (${recKB / w.ioKB}× CoW record amp on BOTH geometries).` });
    }
    if (!w.random && recKB < 128) {
      issues.push({ sev: "warn", msg: `WARN: small recordsize (${recKB} KB) on 1 MB+ sequential streams increases metadata overhead and weakens compression — use 1 MB.` });
    }
    if (fillPct > 80) {
      issues.push({ sev: "bad", msg: `TRAP: Pool fill at ${fillPct}% (> 80%) forces the CoW allocator into fragmented free gaps (${cur.fragPenalty.toFixed(1)}× write slowdown).` });
    }
    if (cur.raidz2.effPct < 55) {
      issues.push({ sev: "warn", msg: `WARN: At ${recKB} KB (ashift=${ashift}), 6-disk RAID-Z2 efficiency drops to ${cur.raidz2.effPct.toFixed(0)}% (${cur.raidz2.writeAmp.toFixed(1)}× amp) due to parity + skip-sector padding — 3×2-way Mirror stays at ${cur.mirror.effPct.toFixed(0)}% (${cur.mirror.writeAmp.toFixed(1)}× amp).` });
    }
    if (comp === "off") {
      issues.push({ sev: "warn", msg: "TIP: Enabling lz4/zstd compression shrinks physical writes AND raises effective efficiency on both RAID-Z2 and mirrors." });
    }

    const hasBad = issues.some(i => i.sev === "bad");
    const hasWarn = issues.some(i => i.sev === "warn");
    const showStrongRec = recApplied || (isTuned && !hasBad);

    const W = 700, LEFT = 226, BAR_W = 282, H = 254;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    // Top preference / legend banner
    const banY = 6, banH = 32;
    svg.append("rect").attr("x", 12).attr("y", banY).attr("width", W - 24).attr("height", banH).attr("rx", 5)
      .attr("fill", showStrongRec ? "#edf7ef" : "#fafaf7")
      .attr("stroke", showStrongRec ? "var(--rec)" : "#dcdad3")
      .attr("stroke-width", showStrongRec ? 1.5 : 1);

    if (showStrongRec) {
      const banTxt = `★ PREFERRED: ${prefName}  —  ${prefSpd}% speed, ${prefStats.writeAmp.toFixed(1)}× amp, ${prefStats.effPct.toFixed(0)}% eff (vs ${altName}: ${altSpd}%, ${altStats.effPct.toFixed(0)}%)`;
      svg.append("text").attr("x", W / 2).attr("y", banY + 20).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)").attr("fill", "var(--rec)").text(banTxt);
    } else {
      svg.append("rect").attr("x", 24).attr("y", banY + 10).attr("width", 11).attr("height", 11).attr("rx", 2).attr("fill", "var(--data)");
      svg.append("text").attr("x", 40).attr("y", banY + 19.5).style("font", "600 10.5px var(--mono)").attr("fill", "var(--ink)").text("6-disk RAID-Z2 (4D+2P)");
      svg.append("rect").attr("x", 206).attr("y", banY + 10).attr("width", 11).attr("height", 11).attr("rx", 2).attr("fill", "var(--mirror)");
      svg.append("text").attr("x", 222).attr("y", banY + 19.5).style("font", "600 10.5px var(--mono)").attr("fill", "var(--ink)").text("3×2-way Mirror");
      svg.append("text").attr("x", W - 24).attr("y", banY + 19.5).attr("text-anchor", "end")
        .style("font", "600 10.5px var(--mono)").attr("fill", "var(--rec)").text(`★ Preferred: ${prefName}`);
    }

    const groups = [
      {
        title: "CoW Write Amp",
        sub: "(lower is better)",
        max: 24,
        bars: [
          {
            topo: "raidz2", lbl: "RAID-Z2", val: cur.raidz2.writeAmp,
            txt: `${cur.raidz2.writeAmp.toFixed(1)}× raw/logical`,
            col: cur.raidz2.writeAmp > 4 ? "var(--fail)" : (w.bestTopo === "raidz2" && showStrongRec ? "var(--rec)" : "var(--data)"),
          },
          {
            topo: "mirror", lbl: "3×Mirror", val: cur.mirror.writeAmp,
            txt: `${cur.mirror.writeAmp.toFixed(1)}× raw/logical`,
            col: cur.mirror.writeAmp > 4 ? "var(--fail)" : (w.bestTopo === "mirror" && showStrongRec ? "var(--rec)" : "var(--mirror)"),
          },
        ],
      },
      {
        title: "Space Efficiency",
        sub: "(6 disks, usable/raw)",
        max: 180,
        refs: [{ val: 50, lbl: "50%" }, { val: 66.7, lbl: "67%" }],
        bars: [
          {
            topo: "raidz2", lbl: "RAID-Z2", val: Math.min(180, cur.raidz2.effPct),
            txt: `${cur.raidz2.effPct.toFixed(0)}% (${cur.raidz2.dSec}D+${cur.raidz2.pSec}P→${cur.raidz2.aSec}s)`,
            col: cur.raidz2.effPct < 55 ? "var(--parity)" : (w.bestTopo === "raidz2" && showStrongRec ? "var(--rec)" : "var(--data)"),
          },
          {
            topo: "mirror", lbl: "3×Mirror", val: Math.min(180, cur.mirror.effPct),
            txt: `${cur.mirror.effPct.toFixed(0)}% (${cur.mirror.dSec}D+${cur.mirror.mSec}M→${cur.mirror.aSec}s)`,
            col: w.bestTopo === "mirror" && showStrongRec ? "var(--rec)" : "var(--mirror)",
          },
        ],
      },
      {
        title: "Rel. Throughput",
        sub: "(100% = tuned best)",
        max: 120,
        refs: [{ val: 100, lbl: "100%" }],
        bars: [
          {
            topo: "raidz2", lbl: "RAID-Z2", val: z2Spd,
            txt: `${z2Spd}%${w.bestTopo === "raidz2" && showStrongRec ? " ★ best" : ""}`,
            col: z2Spd < 20 ? "var(--fail)" : (w.bestTopo === "raidz2" && showStrongRec ? "var(--rec)" : "var(--data)"),
          },
          {
            topo: "mirror", lbl: "3×Mirror", val: mirSpd,
            txt: `${mirSpd}%${w.bestTopo === "mirror" && showStrongRec ? " ★ best" : ""}`,
            col: mirSpd < 20 ? "var(--fail)" : (w.bestTopo === "mirror" && showStrongRec ? "var(--rec)" : "var(--mirror)"),
          },
        ],
      },
    ];

    groups.forEach((g, gi) => {
      const gy = 56 + gi * 68;
      if (gi > 0) {
        svg.append("line").attr("x1", 12).attr("x2", W - 12).attr("y1", gy - 11).attr("y2", gy - 11)
          .attr("stroke", "#ecebe5").attr("stroke-width", 1);
      }

      // Metric title on far left
      svg.append("text").attr("class", "disk-label").attr("x", 12).attr("y", gy + 18).text(g.title);
      svg.append("text").attr("x", 12).attr("y", gy + 33).style("font", "9.5px var(--mono)").attr("fill", "var(--muted)").text(g.sub);

      // Reference vertical ticks spanning both bars in this group
      if (g.refs) {
        g.refs.forEach(rf => {
          const rx = LEFT + (rf.val / g.max) * BAR_W;
          svg.append("line").attr("x1", rx).attr("x2", rx).attr("y1", gy - 1).attr("y2", gy + 45)
            .attr("stroke", "#9a9c9e").attr("stroke-dasharray", "3 2").attr("stroke-width", 1);
          svg.append("text").attr("x", rx).attr("y", gy - 3).attr("text-anchor", "middle")
            .style("font", "8.5px var(--mono)").attr("fill", "var(--muted)").text(rf.lbl);
        });
      }

      g.bars.forEach((b, bi) => {
        const by = gy + bi * 24;
        const isPref = b.topo === w.bestTopo;

        // Subtle highlight backdrop behind the preferred geometry's row when recommended is active
        if (isPref && showStrongRec) {
          svg.append("rect").attr("x", 142).attr("y", by - 2).attr("width", W - 154).attr("height", 21).attr("rx", 3)
            .attr("fill", "rgba(47,158,68,0.08)");
        }

        // Sub-row topology label
        svg.append("text").attr("x", LEFT - 8).attr("y", by + 13).attr("text-anchor", "end")
          .style("font", `${isPref ? "600 " : ""}10.5px var(--mono)`)
          .attr("fill", isPref ? "var(--rec)" : "var(--muted)")
          .text(isPref ? `★ ${b.lbl}` : b.lbl);

        // Bar track + filled bar
        svg.append("rect").attr("x", LEFT).attr("y", by).attr("width", BAR_W).attr("height", 17).attr("rx", 3)
          .attr("fill", "#f0efe9");
        const wPx = Math.max(4, Math.min(BAR_W, (b.val / g.max) * BAR_W));
        svg.append("rect").attr("x", LEFT).attr("y", by).attr("width", wPx).attr("height", 17).attr("rx", 3)
          .attr("fill", b.col);

        // Value readout on right
        svg.append("text").attr("x", LEFT + BAR_W + 10).attr("y", by + 12.5)
          .style("font", "600 10.5px var(--mono)")
          .attr("fill", isPref && showStrongRec ? "var(--rec)" : "var(--ink)")
          .text(b.txt);
      });
    });

    const worstSev = hasBad ? "bad" : (hasWarn && !showStrongRec ? "warn" : "ok");
    status.attr("class", "status " + worstSev)
      .text(hasBad
        ? `Pitfall (Z2 ${cur.raidz2.writeAmp.toFixed(1)}× · Mirror ${cur.mirror.writeAmp.toFixed(1)}×)`
        : `Preferred: ${prefName} (${prefSpd}% vs ${altSpd}%)`);

    const lines = [
      `• PREFERRED GEOMETRY — ${prefName}: for ${w.label}, ${w.whyBest}`,
      ...issues.map(i => `• ${i.msg}`),
    ];
    explain.text(lines.join("\n"));
  }
  render();
}

topoView(document.getElementById("topo-viz"));
merkleView(document.getElementById("merkle-viz"));
pipeView(document.getElementById("pipe-viz"));
compView(document.getElementById("comp-viz"));
tuneView(document.getElementById("tune-viz"));
