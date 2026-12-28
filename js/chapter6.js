// Chapter 6: Consistency & Integrity
const hex = v => "0x" + (v & 0xff).toString(16).toUpperCase().padStart(2, "0");

// --- 6.1 The RAID 5/6 write hole ---
function writeHoleView(el) {
  // Initial stripe: D0=0x12, D1=0x45 (untouched file), D2=0x80 -> P = 0x12^0x45^0x80 = 0xD7
  // New D0 = 0x3A -> P_new = 0x3A^0x45^0x80 = 0xFF
  // Torn state (D0=0x3A, P=0xD7) + disk 1 fails -> D1_rec = 0x3A^0x80^0xD7 = 0x6D (!= 0x45!)
  let phase = "clean"; // "clean" | "midwrite" | "torn" | "clean_done" | "corrupt_d1" | "ok_d1"

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const bStart = bar.append("button").text("1. Write D0 = 0x3A").on("click", () => { phase = "midwrite"; render(); });
  const bCut = bar.append("button").text("2. Cut power mid-write").on("click", () => { phase = "torn"; render(); });
  const bClean = bar.append("button").text("Complete write cleanly").on("click", () => { phase = "clean_done"; render(); });
  const bFail = bar.append("button").text("3. Fail disk 1 (reconstruct D1)").on("click", () => {
    phase = phase === "torn" ? "corrupt_d1" : "ok_d1"; render();
  });
  bar.append("button").text("Reset").on("click", () => { phase = "clean"; render(); });
  const status = bar.append("span").attr("class", "status");

  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    bStart.property("disabled", phase !== "clean");
    bCut.property("disabled", phase !== "midwrite");
    bClean.property("disabled", phase !== "midwrite");
    bFail.property("disabled", phase !== "torn" && phase !== "clean_done");
    svgWrap.html("");

    const d0 = phase === "clean" ? 0x12 : 0x3A;
    const d1True = 0x45;
    const d2 = 0x80;
    const p = (phase === "clean_done" || phase === "ok_d1") ? 0xFF : 0xD7;
    const d1Failed = phase === "corrupt_d1" || phase === "ok_d1";
    const d1Val = d1Failed ? (d0 ^ d2 ^ p) : d1True;
    const d1Corrupt = d1Failed && d1Val !== d1True;
    const parityOk = (d0 ^ d1True ^ d2) === p;

    const W = 680, H = 160;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");

    const cols = [
      { disk: "disk 0", lbl: "D0 (written)", val: d0, col: "var(--data)", tag: phase === "clean" ? "old" : "NEW on disk" },
      { disk: "disk 1", lbl: "D1 (untouched file)", val: d1Val, col: d1Corrupt ? "var(--fail)" : d1Failed ? "var(--rec)" : "var(--data)",
        tag: d1Corrupt ? "CORRUPT! (was 0x45)" : d1Failed ? "reconstructed OK" : "untouched" },
      { disk: "disk 2", lbl: "D2 (untouched)", val: d2, col: "var(--data)", tag: "untouched" },
      { disk: "disk 3", lbl: "P (parity)", val: p, col: "var(--parity)",
        tag: phase === "midwrite" ? "pending 0xFF..." : !parityOk ? "STALE (0xD7 ≠ 0xFF)" : phase === "clean" ? "consistent" : "updated OK" },
    ];

    const cw = 142, gap = 20, x0 = (W - (4 * cw + 3 * gap)) / 2;
    cols.forEach((c, i) => {
      const x = x0 + i * (cw + gap), y = 26;
      svg.append("text").attr("class", "disk-label").attr("x", x + cw / 2).attr("y", 16)
        .attr("text-anchor", "middle").attr("fill", i === 1 && d1Failed ? "var(--fail)" : "var(--ink)")
        .text(i === 1 && d1Failed ? `${c.disk} (FAILED)` : c.disk);

      svg.append("rect").attr("x", x).attr("y", y).attr("width", cw).attr("height", 84).attr("rx", 6)
        .attr("fill", "#fafaf7").attr("stroke", i === 1 && d1Failed ? "var(--fail)" : "#d8d6ce")
        .attr("stroke-dasharray", i === 1 && d1Failed ? "4 3" : null);

      svg.append("rect").attr("x", x + 10).attr("y", y + 10).attr("width", cw - 20).attr("height", 44).attr("rx", 5)
        .attr("fill", c.col).attr("opacity", phase === "midwrite" && i === 3 ? 0.45 : 1);

      svg.append("text").attr("x", x + cw / 2).attr("y", y + 28).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--sans)").attr("fill", "rgba(255,255,255,0.9)").text(c.lbl);
      svg.append("text").attr("x", x + cw / 2).attr("y", y + 46).attr("text-anchor", "middle")
        .style("font", "600 14px var(--mono)").attr("fill", "#fff").text(hex(c.val));

      // Transparent red X over failed disk 1
      if (i === 1 && d1Failed) {
        svg.append("line").attr("x1", x + 16).attr("y1", y + 12).attr("x2", x + cw - 16).attr("y2", y + 52)
          .attr("stroke", "var(--fail)").attr("stroke-width", 2.5).attr("opacity", 0.35);
        svg.append("line").attr("x1", x + cw - 16).attr("y1", y + 12).attr("x2", x + 16).attr("y2", y + 52)
          .attr("stroke", "var(--fail)").attr("stroke-width", 2.5).attr("opacity", 0.35);
      }

      svg.append("text").attr("x", x + cw / 2).attr("y", y + 72).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--mono)")
        .attr("fill", (d1Corrupt && i === 1) || (!parityOk && i === 3 && phase !== "midwrite") ? "var(--fail)" : "var(--muted)")
        .text(c.tag);
    });

    // Bottom XOR check line
    const xorAll = d0 ^ d1Val ^ d2;
    const eqText = d1Failed
      ? `Reconstructed D1 = D0 ⊕ D2 ⊕ P = ${hex(d0)} ⊕ ${hex(d2)} ⊕ ${hex(p)} = ${hex(d1Val)}  ${d1Corrupt ? "≠ 0x45 (SILENT CORRUPTION!)" : "= 0x45 (EXACT MATCH)"}`
      : `Stripe parity check: D0 ⊕ D1 ⊕ D2 = ${hex(xorAll)}   vs   stored P = ${hex(p)}  ${xorAll === p ? "(consistent)" : "(MISMATCH — torn stripe!)"}`;
    svg.append("text").attr("x", W / 2).attr("y", H - 14).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)")
      .attr("fill", d1Corrupt || (!parityOk && phase !== "midwrite") ? "var(--fail)" : "var(--ink)")
      .text(eqText);

    const stCls = d1Corrupt || phase === "torn" ? "bad" : phase === "midwrite" ? "warn" : "ok";
    const stTxt = {
      clean: "Consistent stripe",
      midwrite: "Vulnerable window (D0 written, P pending)",
      torn: "Torn stripe (D0 new, P stale)",
      clean_done: "Write committed cleanly",
      corrupt_d1: "Untouched D1 silently corrupted!",
      ok_d1: "D1 reconstructed cleanly (0x45)",
    }[phase];
    status.attr("class", "status " + stCls).text(stTxt);

    const notes = {
      clean: "Stripe is consistent: 0x12 ⊕ 0x45 ⊕ 0x80 = 0xD7. Click '1. Write D0 = 0x3A' to start updating D0.",
      midwrite: "D0 = 0x3A has reached disk 0, while P = 0xFF is still in flight to disk 3. Now cut power — or complete cleanly.",
      torn: "Power failed before P landed! On reboot the array looks healthy and normal reads to D1 return 0x45 — until disk 1 fails. Click '3. Fail disk 1'.",
      clean_done: "Both D0 = 0x3A and P = 0xFF landed before any crash. Click '3. Fail disk 1' to verify clean reconstruction.",
      corrupt_d1: "Disk 1 failed after the torn write. RAID 5 computes D1 = 0x3A ⊕ 0x80 ⊕ 0xD7 = 0x6D instead of 0x45 — silently corrupting an untouched file with zero error reported!",
      ok_d1: "Disk 1 failed, and RAID 5 computes D1 = 0x3A ⊕ 0x80 ⊕ 0xFF = 0x45 — untouched file D1 is 100% intact.",
    };
    explain.text(notes[phase]);
  }
  render();
}

// --- 6.2 Closing the write hole: mitigations comparison ---
function mitigationView(el) {
  const MODES = [
    {
      id: "none", label: "Unprotected RAID 5", safe: false, badge: "VULNERABLE — D1 → 0x6D",
      boxes: [
        { title: "Disk 0 (D0)", val: "0x3A (new)", col: "var(--data)" },
        { title: "Disk 1 (D1)", val: "FAILED", col: "var(--fail)" },
        { title: "Disk 2 (D2)", val: "0x80", col: "var(--data)" },
        { title: "Disk 3 (P)", val: "0xD7 (stale)", col: "var(--fail)" },
      ],
      recovery: "Recovery: D0_new ⊕ D2 ⊕ P_old = 0x3A ⊕ 0x80 ⊕ 0xD7 = 0x6D (WRONG!)",
      note: "No record of the interrupted write exists. Reconstructing D1 mixes new D0 with old P, silently corrupting D1.",
    },
    {
      id: "bitmap", label: "Write-Intent Bitmap", safe: false, badge: "STILL VULNERABLE — D1 → 0x6D",
      boxes: [
        { title: "Bitmap", val: "stripe 0 = DIRTY", col: "var(--parity)" },
        { title: "Disk 0 (D0)", val: "0x3A (new)", col: "var(--data)" },
        { title: "Disk 1 (D1)", val: "FAILED", col: "var(--fail)" },
        { title: "Disk 3 (P)", val: "0xD7 (stale)", col: "var(--fail)" },
      ],
      recovery: "Recovery: Bitmap knows stripe 0 was dirty, but cannot recompute P without D1 → D1 = 0x6D (WRONG!)",
      note: "A write-intent bitmap speeds up post-crash resync when all disks survive, but if disk 1 is also dead on reboot it lacks the missing data to fix P.",
    },
    {
      id: "journal", label: "BBU / Write Journal", safe: true, badge: "CLOSED — D1 = 0x45",
      boxes: [
        { title: "BBU / Journal", val: "D0=0x3A, P=0xFF", col: "var(--rec)" },
        { title: "Replay on boot", val: "flush P → 0xFF", col: "var(--rec)" },
        { title: "Disk 1 (D1)", val: "FAILED", col: "var(--fail)" },
        { title: "Disk 3 (P)", val: "0xFF (replayed)", col: "var(--parity)" },
      ],
      recovery: "Recovery: Replay P = 0xFF from BBU/journal, then D1 = 0x3A ⊕ 0x80 ⊕ 0xFF = 0x45 (INTACT)",
      note: "Both D0_new and P_new were safely persisted in battery/flash-backed RAM or a write-ahead journal before acknowledgment, so boot replay restores parity before reconstruction.",
    },
    {
      id: "ppl", label: "Partial Parity Log (PPL)", safe: true, badge: "CLOSED — D1 = 0x45",
      boxes: [
        { title: "PPL on disk", val: "D1⊕D2 = 0xC5", col: "var(--rec)" },
        { title: "Disk 0 (D0)", val: "0x3A (mid-write)", col: "var(--data)" },
        { title: "Disk 1 (D1)", val: "FAILED", col: "var(--fail)" },
        { title: "Disk 2 (D2)", val: "0x80", col: "var(--data)" },
      ],
      recovery: "Recovery: Ignore stale P; compute D1 = PPL ⊕ D2 = 0xC5 ⊕ 0x80 = 0x45 (INTACT)",
      note: "Before writing D0, Linux md PPL logs the XOR of the untouched blocks (D1 ⊕ D2 = 0xC5). Even with D0 torn and disk 1 dead, D1 recovers directly from PPL ⊕ D2 — no BBU or extra journal disk required.",
    },
    {
      id: "cow", label: "Copy-on-Write (CoW)", safe: true, badge: "CLOSED — D1 = 0x45",
      boxes: [
        { title: "Old stripe (live)", val: "D0=0x12 D1=0x45 P=0xD7", col: "var(--rec)" },
        { title: "New stripe (free)", val: "D0=0x3A (unlinked)", col: "var(--muted)" },
        { title: "Root pointer", val: "still → old stripe", col: "var(--rec)" },
        { title: "Disk 1 (D1)", val: "FAILED", col: "var(--fail)" },
      ],
      recovery: "Recovery: Old stripe untouched → D1 = 0x12 ⊕ 0x80 ⊕ 0xD7 = 0x45 (INTACT)",
      note: "ZFS RAID-Z and Btrfs never overwrite live stripes in place. Because power failed before the atomic root-pointer swap, the half-written new stripe is simply discarded and the old stripe remains 100% consistent.",
    },
  ];

  let cur = MODES[0].id;
  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const btns = MODES.map(m =>
    bar.append("button").text(m.label).on("click", () => { cur = m.id; render(); })
  );
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    const m = MODES.find(x => x.id === cur);
    btns.forEach((b, i) => b.classed("active", MODES[i].id === cur));
    svgWrap.html("");

    const W = 680, H = 128;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const cw = 152, gap = 14, x0 = (W - (4 * cw + 3 * gap)) / 2;

    m.boxes.forEach((b, i) => {
      const x = x0 + i * (cw + gap), y = 14;
      svg.append("rect").attr("x", x).attr("y", y).attr("width", cw).attr("height", 62).attr("rx", 6)
        .attr("fill", "#fff").attr("stroke", b.col).attr("stroke-width", 1.8);
      svg.append("text").attr("x", x + cw / 2).attr("y", y + 22).attr("text-anchor", "middle")
        .style("font", "600 11px var(--sans)").attr("fill", "var(--muted)").text(b.title);
      svg.append("text").attr("x", x + cw / 2).attr("y", y + 44).attr("text-anchor", "middle")
        .style("font", "600 12px var(--mono)").attr("fill", b.col).text(b.val);
    });

    svg.append("text").attr("x", W / 2).attr("y", H - 18).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)").attr("fill", m.safe ? "var(--rec)" : "var(--fail)")
      .text(m.recovery);

    status.attr("class", "status " + (m.safe ? "ok" : "bad")).text(m.badge);
    explain.text(m.note);
  }
  render();
}

// --- 6.3 Silent data corruption (bit rot) & checksums ---
function bitRotView(el) {
  let mode = "raid5"; // "raid1" | "raid5" | "csum"
  let flipped = 1;    // index of silently corrupted disk (-1 = none)
  let action = null;  // null | "read" | "verify"

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const mBtns = [
    ["raid1", "RAID 1 (no checksum)"],
    ["raid5", "RAID 5 (no checksum)"],
    ["csum", "Checksummed RAID (ZFS / T10-PI)"],
  ].map(([k, lbl]) => bar.append("button").text(lbl).on("click", () => {
    mode = k; flipped = (k === "raid1" ? 0 : 1); action = null; render();
  }));
  bar.append("button").text("Normal read").on("click", () => { action = "read"; render(); });
  bar.append("button").text("Verify / Scrub").on("click", () => { action = "verify"; render(); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  // Simple visible 8-bit CRC tag for display
  const csum = v => "crc:" + (((v * 37 + 11) & 0xff).toString(16).toUpperCase().padStart(2, "0"));

  function render() {
    mBtns.forEach((b, i) => b.classed("active", ["raid1", "raid5", "csum"][i] === mode));
    svgWrap.html("");

    const trueBlocks = mode === "raid1"
      ? [{ lbl: "D0 (copy 0)", v: 0x45, col: "var(--data)" }, { lbl: "D0 (mirror)", v: 0x45, col: "var(--mirror)" }]
      : [
          { lbl: "D0", v: 0x12, col: "var(--data)" },
          { lbl: "D1", v: 0x45, col: "var(--data)" },
          { lbl: "D2", v: 0x80, col: "var(--data)" },
          { lbl: "P (XOR)", v: 0xD7, col: "var(--parity)" },
        ];

    const blocks = trueBlocks.map((b, i) => {
      const bad = i === flipped;
      const curV = bad ? (b.v ^ 0x01) : b.v;
      return { ...b, idx: i, curV, bad, storedCsum: csum(b.v), actualCsum: csum(curV) };
    });

    const W = 680, H = 165;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const cw = mode === "raid1" ? 210 : 142, gap = 20;
    const x0 = (W - (blocks.length * cw + (blocks.length - 1) * gap)) / 2;

    blocks.forEach((b, i) => {
      const x = x0 + i * (cw + gap), y = 24;
      const g = svg.append("g").style("cursor", "pointer").on("click", () => {
        flipped = (flipped === i ? -1 : i);
        action = null;
        render();
      });

      g.append("text").attr("class", "disk-label").attr("x", x + cw / 2).attr("y", 15).attr("text-anchor", "middle")
        .text(`disk ${i}`);
      g.append("rect").attr("x", x).attr("y", y).attr("width", cw).attr("height", 96).attr("rx", 6)
        .attr("fill", "#fafaf7").attr("stroke", b.bad ? "var(--fail)" : "#d8d6ce").attr("stroke-width", b.bad ? 2 : 1);

      const healed = mode === "csum" && action && b.bad;
      g.append("rect").attr("x", x + 10).attr("y", y + 10).attr("width", cw - 20).attr("height", 44).attr("rx", 5)
        .attr("fill", healed ? "var(--rec)" : b.bad ? "var(--fail)" : b.col);

      g.append("text").attr("x", x + cw / 2).attr("y", y + 27).attr("text-anchor", "middle")
        .style("font", "600 10.5px var(--sans)").attr("fill", "rgba(255,255,255,0.9)").text(b.lbl);
      g.append("text").attr("x", x + cw / 2).attr("y", y + 45).attr("text-anchor", "middle")
        .style("font", "600 14px var(--mono)").attr("fill", "#fff").text(hex(healed ? b.v : b.curV));

      if (mode === "csum") {
        g.append("text").attr("x", x + cw / 2).attr("y", y + 70).attr("text-anchor", "middle")
          .style("font", "10.5px var(--mono)").attr("fill", "var(--muted)").text(`stored ${b.storedCsum}`);
        g.append("text").attr("x", x + cw / 2).attr("y", y + 86).attr("text-anchor", "middle")
          .style("font", "600 10.5px var(--mono)").attr("fill", healed ? "var(--rec)" : b.bad ? "var(--fail)" : "var(--rec)")
          .text(healed ? "HEALED from parity" : b.bad ? `got ${b.actualCsum} ✗` : "checksum OK ✓");
      } else {
        g.append("text").attr("x", x + cw / 2).attr("y", y + 75).attr("text-anchor", "middle")
          .style("font", "600 10.5px var(--mono)").attr("fill", b.bad ? "var(--fail)" : "var(--muted)")
          .text(b.bad ? `bit flipped (true ${hex(b.v)})` : "click to flip bit");
      }
    });

    // Outcome line
    let stCls = "ok", stTxt = "Click a block to flip a bit, then Read or Verify", msg = "";
    const hasFlip = flipped >= 0;
    if (!hasFlip) {
      msg = "All blocks match their true values. Click any disk block to inject a silent 1-bit flip.";
    } else if (!action) {
      stCls = "warn";
      stTxt = `Silent bit flip on disk ${flipped} (no drive error reported)`;
      msg = `Disk ${flipped} silently flipped ${hex(blocks[flipped].v)} → ${hex(blocks[flipped].curV)}. Click 'Normal read' or 'Verify / Scrub' to see how this array reacts.`;
    } else if (mode === "csum") {
      stCls = "ok";
      stTxt = `Detected & self-healed disk ${flipped}!`;
      msg = `Checksum mismatch on disk ${flipped} (got ${blocks[flipped].actualCsum}, expected ${blocks[flipped].storedCsum}). The array reconstructs ${hex(blocks[flipped].v)} from parity, verifies its checksum, returns good data, and overwrites the bad sector.`;
    } else if (action === "read") {
      const target = mode === "raid1" ? 0 : (flipped < 3 ? flipped : 1);
      if (flipped === target) {
        stCls = "bad";
        stTxt = `Silent corruption returned (${hex(blocks[flipped].curV)})!`;
        msg = `Normal reads on classic ${mode.toUpperCase()} read only disk ${flipped} without checking ${mode === "raid1" ? "the mirror" : "parity"}. The application silently receives corrupted ${hex(blocks[flipped].curV)} instead of ${hex(blocks[flipped].v)}!`;
      } else {
        stCls = "warn";
        stTxt = `Read hit healthy disk ${target} (corruption still hidden)`;
        msg = `This read touched healthy disk ${target}, so the bit flip on disk ${flipped} remains completely undetected.`;
      }
    } else {
      stCls = "bad";
      stTxt = "Mismatch detected — CANNOT tell which disk lied!";
      msg = mode === "raid1"
        ? `Verify sees disk 0 (${hex(blocks[0].curV)}) ≠ disk 1 (${hex(blocks[1].curV)}). Without checksums, RAID 1 has no way to know which copy is right!`
        : `Verify sees D0 ⊕ D1 ⊕ D2 (${hex(blocks[0].curV ^ blocks[1].curV ^ blocks[2].curV)}) ≠ P (${hex(blocks[3].curV)}). Classic RAID 5 knows one of the 4 disks flipped, but cannot tell which one!`;
    }

    svg.append("text").attr("x", W / 2).attr("y", H - 14).attr("text-anchor", "middle")
      .style("font", "600 11.5px var(--mono)")
      .attr("fill", stCls === "bad" ? "var(--fail)" : stCls === "ok" && action ? "var(--rec)" : "var(--ink)")
      .text(stTxt);

    status.attr("class", "status " + stCls).text(stTxt);
    explain.text(msg);
  }
  render();
}

// --- 6.4 Scrubbing & latent sector errors (LSEs) ---
function scrubView(el) {
  let sched = "never"; // "never" | "quarterly" | "monthly" | "weekly"
  // Default events across 12 months: LSEs on cold data + disk 2 failure at month 9.0
  const PRESETS = [
    { failDisk: 2, failM: 9.0, lses: [{ d: 0, m: 3.2 }, { d: 1, m: 7.4 }, { d: 3, m: 10.6 }] },
    { failDisk: 0, failM: 8.5, lses: [{ d: 2, m: 2.1 }, { d: 3, m: 6.8 }, { d: 1, m: 8.1 }] },
    { failDisk: 3, failM: 10.2, lses: [{ d: 1, m: 4.5 }, { d: 0, m: 9.7 }] },
  ];
  let pIdx = 0;

  const root = d3.select(el);
  const bar = root.append("div").attr("class", "toolbar");
  const scheds = [
    ["never", "Never scrub"],
    ["quarterly", "Quarterly (every 3 mo)"],
    ["monthly", "Monthly"],
    ["weekly", "Weekly"],
  ];
  const sBtns = scheds.map(([k, lbl]) =>
    bar.append("button").text(lbl).on("click", () => { sched = k; render(); })
  );
  bar.append("button").text("Next scenario").on("click", () => { pIdx = (pIdx + 1) % PRESETS.length; render(); });
  const status = bar.append("span").attr("class", "status");
  const svgWrap = root.append("div").attr("class", "svg-scroll");
  const explain = root.append("div").attr("class", "explain");

  function render() {
    sBtns.forEach((b, i) => b.classed("active", scheds[i][0] === sched));
    svgWrap.html("");

    const ev = PRESETS[pIdx];
    const scrubTimes = sched === "never" ? []
      : sched === "quarterly" ? [3, 6, 9, 12]
      : sched === "monthly" ? d3.range(1, 13, 1)
      : d3.range(0.25, 12.01, 0.25);

    const W = 680, H = 188, LEFT = 58, RIGHT = 24, TOP = 26, ROW = 32, BH = 22;
    const svg = svgWrap.append("svg").attr("viewBox", `0 0 ${W} ${H}`).style("max-width", W * 1.15 + "px");
    const x = d3.scaleLinear().domain([0, 12]).range([LEFT, W - RIGHT]);

    // Scrub vertical lines
    scrubTimes.forEach(t => {
      svg.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", TOP - 4).attr("y2", TOP + 4 * ROW)
        .attr("stroke", "var(--rec)").attr("stroke-width", sched === "weekly" ? 0.8 : 1.3)
        .attr("opacity", sched === "weekly" ? 0.3 : 0.45).attr("stroke-dasharray", "3 2");
    });

    // Disk tracks
    for (let d = 0; d < 4; d++) {
      const y = TOP + d * ROW;
      svg.append("text").attr("class", "disk-label").attr("x", LEFT - 8).attr("y", y + BH / 2 + 4)
        .attr("text-anchor", "end").text(`disk ${d}`);
      svg.append("rect").attr("x", LEFT).attr("y", y).attr("width", W - LEFT - RIGHT).attr("height", BH)
        .attr("rx", 3).attr("fill", "#fafaf7").attr("stroke", "#e4e2da");
    }

    // Evaluate each LSE: healed by a scrub before failM, or still latent at failM?
    let unhealedAtFail = 0, healedCount = 0;
    ev.lses.forEach(lse => {
      const healT = scrubTimes.find(t => t > lse.m && t < ev.failM);
      const afterFail = lse.m > ev.failM;
      const y = TOP + lse.d * ROW + BH / 2;
      const endT = healT ?? (afterFail ? (scrubTimes.find(t => t > lse.m) ?? 12) : ev.failM);

      // Latent exposure bar
      svg.append("rect").attr("x", x(lse.m)).attr("y", TOP + lse.d * ROW + 4)
        .attr("width", Math.max(4, x(endT) - x(lse.m))).attr("height", BH - 8).attr("rx", 2)
        .attr("fill", healT ? "var(--parity)" : afterFail ? "var(--parity)" : "var(--fail)").attr("opacity", 0.55);

      // LSE start dot
      svg.append("circle").attr("cx", x(lse.m)).attr("cy", y).attr("r", 4.5).attr("fill", "var(--parity)");

      if (healT) {
        healedCount++;
        svg.append("circle").attr("cx", x(healT)).attr("cy", y).attr("r", 4.5).attr("fill", "var(--rec)");
      } else if (!afterFail) {
        unhealedAtFail++;
        svg.append("circle").attr("cx", x(ev.failM)).attr("cy", y).attr("r", 5.5).attr("fill", "var(--fail)");
      }
    });

    // Disk failure vertical line
    const fy = TOP + ev.failDisk * ROW + BH / 2;
    svg.append("line").attr("x1", x(ev.failM)).attr("x2", x(ev.failM)).attr("y1", TOP - 6).attr("y2", TOP + 4 * ROW + 2)
      .attr("stroke", "var(--fail)").attr("stroke-width", 2);
    svg.append("circle").attr("cx", x(ev.failM)).attr("cy", fy).attr("r", 6).attr("fill", "var(--fail)");
    svg.append("text").attr("x", x(ev.failM)).attr("y", 14).attr("text-anchor", "middle")
      .style("font", "600 11px var(--mono)").attr("fill", "var(--fail)")
      .text(`disk ${ev.failDisk} fails (mo ${ev.failM})`);

    // Month axis
    d3.range(0, 13, 2).forEach(m => {
      svg.append("text").attr("class", "stripe-label").attr("x", x(m)).attr("y", TOP + 4 * ROW + 18)
        .attr("text-anchor", "middle").text(`Mo ${m}`);
    });

    const clean = unhealedAtFail === 0;
    status.attr("class", "status " + (clean ? "ok" : "bad"))
      .text(clean ? "Rebuild clean (0 latent LSEs)" : `Rebuild URE! (${unhealedAtFail} unhealed LSE)`);
    explain.text(
      clean
        ? `All ${healedCount} latent bad sector(s) before Month ${ev.failM} were caught and healed by periodic scrubs (green dots). When disk ${ev.failDisk} fails, every surviving disk reads cleanly.`
        : `${unhealedAtFail} latent bad sector(s) sat undetected on surviving disk(s) until disk ${ev.failDisk} failed at Month ${ev.failM} — colliding with the rebuild and causing a URE stripe loss!`
    );
  }
  render();
}

writeHoleView(document.getElementById("writehole-viz"));
mitigationView(document.getElementById("mitigation-viz"));
bitRotView(document.getElementById("bitrot-viz"));
scrubView(document.getElementById("scrub-viz"));
