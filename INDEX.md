# ExplainRAID — Concept Index (draft)

Audience: developers vaguely familiar with RAID who want a solid grasp of the fundamentals.
Tone: rigorous, fast-paced. One idea per section, one interactive visual per idea.

Legend: [V] = key visual/interaction idea. Mark edits with `>` comments or just rewrite freely.

---

## 0. Why RAID
- 0.1 The problem: disks are slow, small, and they fail (1988 Patterson/Gibson/Katz origin, HDD/SATA/NVMe throughput & IOPS gap vs 10 GbE/RAM, single-drive capacity ceiling, fleet failure scaling `1 − (1 − AFR)^N`, and busting the `MTTF = 1,000,000 h` datasheet myth + bathtub curve)
  [V] Interactive single-disk vs N-disk fleet simulator: drive class selector (`HDD`, `SATA SSD`, `NVMe SSD`), `N` (1–24) and `AFR` sliders, throughput/IOPS bars vs 10 GbE, and live 1-year / 5-year failure "dice roll" rack + analytical probability panel
- 0.2 Three goals that trade off: capacity, performance, reliability (usable space vs small-write penalty vs fault tolerance across `JBOD`, `RAID 0`, `RAID 1`, `RAID 5`, `RAID 6 / Z2`, and `RAID 10`)
  [V] Interactive draggable barycentric triangle explorer with priority presets, live weight bars, closest-match 6-disk spec card, and runner-up comparison
- 0.3 RAID is not backup (availability vs durability; why `rm -rf`, bugs, and ransomware replicate instantaneously; shared hardware/site failure domains; where local CoW snapshots help vs the 3-2-1 immutable offsite backup rule)
  [V] Interactive Threat-Propagation Simulator comparing Live RAID Array vs Local CoW Snapshot vs Offsite 3-2-1 Backup across 6 failure events (`Disk dies`, `rm -rf / DROP`, `Ransomware`, `Silent bit rot`, `2nd disk fails`, `Fire / surge`)

## 1. Building Blocks
- 1.1 Blocks, sectors, and the logical address space
  [V] Logical block addresses mapping onto physical disks
- 1.2 Striping: stripe unit (chunk), stripe width, stripe
  [V] Animated write of a file split into chunks across N disks; chunk size slider
- 1.3 Mirroring: identical copies
  [V] Write fans out to all mirrors; read served by any
- 1.4 Parity: XOR as the core trick
  [V] Interactive bit grid: flip bits, watch parity update; delete a disk, rebuild it
  - Incremental XOR update (`P' = P ⊕ D_old ⊕ D_new`), byte-to-chunk granularity, fail-stop erasure assumption vs silent corruption
- 1.5 Beyond XOR: why two failures need a second, independent equation (Reed–Solomon / Galois field intuition, no heavy math)

## 2. The Standard Levels
For each: layout, usable capacity, fault tolerance, read/write cost, typical use.
- 2.1 RAID 0 — striping, zero redundancy
- 2.2 RAID 1 — mirroring
- 2.3 RAID 2 & 3 — historical (bit/byte striping, dedicated ECC/parity); why they died
- 2.4 RAID 4 — block striping + dedicated parity disk; the parity bottleneck
- 2.5 RAID 5 — distributed (rotating) parity
  [V] Parity rotation layouts: left/right, symmetric/asymmetric
- 2.6 RAID 6 — dual parity (P + Q)
- 2.7 Comparison table
  [V] Pick N disks + size → live table of capacity, tolerance, IOPS factors

## 3. Nested & Hybrid Levels
- 3.1 RAID 10 vs RAID 01 — same disks, different failure survival
  [V] Kill disks interactively; compare which survive
- 3.2 RAID 50 / RAID 60
- 3.3 Generalizing: "RAID as a tree of operators"

## 4. Performance Model
- 4.1 Sequential vs random I/O; throughput vs IOPS vs latency; queue depth & tail latency ("slowest disk wins")
  [V] Interactive QD=1 vs QD=4 vs parallel-write latency timeline
- 4.2 Sequential throughput vs random read IOPS per level (and degraded-mode reads)
  [V] Live optimal vs degraded bar chart separating data-disk throughput from all-disk random reads
- 4.3 The three write paths: Read-Modify-Write vs Reconstruct-Write vs Full-Stripe Write (+ write-back cache coalescing)
  [V] Click 1–4 data blocks on a 5-disk RAID 5 stripe to compare RMW, RCW, and Full-Stripe I/O cost
- 4.4 Mixed-workload effective IOPS (`n·R / (r + w·penalty)`)
  [V] Interactive calculator with disk count, drive type (HDD/SSD/NVMe), and read/write mix slider
- 4.5 Chunk size trade-off: small random concurrency vs large sequential parallelism
  [V] Interactive chunk-size selector (16–256 KB) comparing a 64 KB random request vs a 256 KB sequential stream across 4 data disks
- 4.6 Stripe alignment: why misaligned partitions or filesystems double physical I/Os
  [V] Interactive aligned vs misaligned write crossing chunk/stripe boundaries on RAID 5

## 5. Failure, Degradation, Rebuild
- 5.1 Array lifecycle & failure states: optimal → degraded → rebuilding → optimal (or failed), plus TLER/ERC
  [V] Interactive state machine (RAID 5 vs RAID 6) with disk-fail, spare/rebuild, and 2nd-failure transitions
- 5.2 Rebuild time, foreground contention & hot spares: bandwidth split, throttling, manual swap vs hot spare vs declustered spares
  [V] Interactive rebuild-duration & contention simulator (disk size, drive class, foreground load %, replacement mode)
- 5.3 URE math during rebuild: clean-rebuild probability across levels and what a URE actually breaks
  [V] Interactive calculator comparing RAID 1, 5, 50, 6, and 60 across disk count, disk size, and URE rate
- 5.4 Rebuild-window risk & MTTDL (and why it lies): independent-failure math vs correlated failures (same batch, shock, rebuild stress)
  [V] Interactive MTTDL vs rebuild-window curve showing how MTTR and correlated stress collapse theoretical reliability

## 6. Consistency & Integrity
- 6.1 The RAID 5/6 write hole: how a mid-stripe power cut silently corrupts an unrelated, untouched block on a later failure
  [V] Interactive power-cut lab: write D0, cut power before P lands, then fail disk 1 to watch untouched D1 reconstruct to garbage
- 6.2 Closing the write hole: BBU/FBWC, write journals, Partial Parity Logs (PPL), and Copy-on-Write (CoW) — vs write-intent bitmaps
  [V] Interactive comparison running the same crash + disk-failure sequence through all five approaches
- 6.3 Silent data corruption (bit rot) & end-to-end checksums: why classic RAID cannot tell which disk lied
  [V] Interactive "Flip a byte" lab comparing RAID 1, RAID 5, and Checksummed RAID on normal reads vs parity checks
- 6.4 Scrubbing & latent sector errors (LSEs): catching bad sectors on cold data before a rebuild hits them (`check` vs `repair`)
  [V] Interactive 12-month timeline comparing No Scrub vs Quarterly vs Monthly vs Weekly scrubbing against a disk failure

## 7. Implementations
- 7.1 Hardware RAID controllers vs software RAID (Linux md, Windows Storage Spaces) vs motherboard "fake RAID" (controller lock-in, portability, recovery)
- 7.2 Limits of the 3-layer stack (`Filesystem → LVM → RAID`) — brief bridge pointing to integrated Copy-on-Write (CoW) filesystems (ZFS in Chapters 9–10, Btrfs)
- 7.3 Erasure coding at scale (`k + m` across servers in Ceph / object storage) as RAID's distributed descendant
- 7.4 SSDs change the picture: `TRIM`/discard, write amplification, simultaneous wear-out, and how flash shifts the RAID 5/6 vs RAID 10 trade-off

## 8. Choosing a Level
- 8.1 Decision guide by workload (DB, VM host, media archive, home NAS)
- 8.2 Common misconceptions checklist

## 9. From RAID to ZFS
- 9.1 What RAID issues ZFS solves (collapsing the 3-layer stack): how merging Filesystem + Volume Manager + RAID into one allocator resolves the 7.2 blind walls (atomic CoW commit, self-healing checksums, allocated-only resilvering, no fixed partitions)
  [V] Side-by-side interactive resolution (Classic 3-layer stack vs ZFS unified pool) under delete+rebuild, power cut, and silent bit flip
- 9.2 ZFS concepts mapped to RAID (familiar vs new): vdevs (`mirror`, `raidz1/2/3`) and zpool striping vs datasets/ZVOLs, Copy-on-Write (CoW), Merkle-tree checksums, allocated-only resilvering, and the vdev immutability trap (no in-place RAID-Z1 → Z2 reshape or RAID-Z vdev removal)
  [V] Interactive concept mapper: click a classic RAID concept (`RAID 10`, `RAID 50`, `Partition`, `Rebuild`, `BBU`, `Reshape`) to highlight its ZFS counterpart on a live zpool diagram
- 9.3 RAID 1 vs ZFS mirror: why two-disk mirroring looks identical on paper (50% capacity, 0-read writes, 2× random read IOPS) yet diverges in practice — in-place overwrites (split-mirror risk on power cut, silent bit-rot ambiguity, full-disk rebuilds) vs ZFS CoW filesystem records (`recordsize`, default 128 KB, `lsize` vs `psize`), Merkle checksum self-healing, inline LZ4 compression (eliminating the 129 KB zero-padding cliff), allocated-only resilvers, and live n-way attach/detach
  [V] Interactive animated writer comparing 4 KB / 16 KB / 128 KB / 129 KB writes with a ZFS compression (`OFF` / `ON (LZ4)`) toggle on 2-disk RAID 1 vs 2-disk ZFS mirror (showing uniform 4 KB sector tiles, `R0`/`R1` split, live `lsize → psize` readout, CoW + checksum commit, elapsed time, and real space efficiency)
- 9.4 Fixed-width RAID 5 vs Variable-width RAID-Z: how self-contained full-stripe writes of filesystem records (`recordsize`, default 128 KB) eliminate RMW and the write hole — and the catches (4 KB small-record 1D+1P = 50% efficiency trap, the 129 KB `recordsize` zero-padding cliff where `lsize` stays 128 KB while inline LZ4 compression shrinks `psize` to 4 KB, and ~1-disk random IOPS per RAID-Z vdev)
  [V] Interactive animated writer comparing 4 KB / 16 KB / 128 KB / 129 KB writes with a ZFS compression (`OFF` / `ON (LZ4)`) toggle on 5-disk RAID 5 vs 5-disk RAID-Z1 (showing uniform 4 KB sector tiles, live `lsize → psize` readout, I/O count, elapsed time, and actual space efficiency)
- 9.5 RAID-Z in detail: worked multi-write allocation example on 5-disk RAID-Z1 (`dcols=5`, `nparity=1`, `ashift=12`) showing exact `(disk, row)` placement for consecutive 4 KB writes and wrap-around, why a second 4 KB write never modifies the first parity sector, what CoW overwrites do to old `P1`/`D1` (freed vs snapshot-pinned), and how ZFS deterministically locates parity from `blkptr_t` (`DVA`, `psize`, `phys_birth`) via `vdev_raidz_map_alloc()` without a separate parity table; includes external references to OpenZFS docs, ZFS On-Disk Format, and `vdev_raidz.c`
  [V] Interactive 5-disk × 3-row RAID-Z1 sector map (`b = 0..14`) starting at Write 1 + Write 2: append consecutive 4 KB writes to observe row wrapping, trigger a CoW overwrite of W1 with Snapshot Pinning OFF / ON, and click any record to inspect its `blkptr_t` → `vdev_raidz_map_alloc()` disk/row math and read path
- 9.6 ZFS strengths, weaknesses & when classic RAID still wins: balanced trade-offs (integrity, snapshots, compression, fast resilver vs RAM appetite, ~80% headroom/fragmentation, rigid reshaping, single-vdev IOPS, out-of-tree Linux CDDL module)
  [V] Interactive constraint picker showing where ZFS wins vs where classic `mdadm` + ext4/XFS still fits better

## 10. ZFS Deep Dive
- 10.1 Pool topology & vdev design rules: why losing any single vdev loses the entire zpool; mirrors vs RAID-Z1/Z2/Z3; random IOPS scaling by vdev count; expanding pools (adding vdevs & free-space write imbalance vs OpenZFS 2.3+ RAID-Z width expansion and its old-ratio caveat)
  [V] Interactive click-to-fail zpool topology builder comparing 12-disk layouts (`6×mirror`, `2×6-disk raidz2`, `1×12-disk raidz2`, `1×12-disk raidz3`, and a `raidz2 + stray single disk` trap) across usable capacity, fault tolerance, random IOPS, and failure domains
- 10.2 CoW, Merkle trees, snapshots, clones & incremental replication: atomic TXG uberblock commits, zero-cost snapshots (and why deleting a snapshotted file frees 0 bytes), instant writable dataset clones (and how snapshot vs clone costs compare over time), physical block sharing across files (Merkle DAG via snapshots/clones, OpenZFS 2.2+ block cloning / plain `cp`, dedup `DDT`, and hard links), and O(changed blocks) `zfs send | zfs recv`
  [V] Interactive Merkle-tree CoW lab: edit a leaf block and watch new data + parent hashes + uberblock flip commit while a snapshot pins the old tree and highlights the incremental `zfs send` delta
- 10.3 Caching & write pipeline (ARC, L2ARC, ZIL, SLOG): RAM ARC + flash L2ARC read path (and L2ARC RAM-header overhead); async writes batched into Transaction Groups (TXGs) vs sync writes (`fsync`) logged to ZIL / SLOG (why SLOG is not a general write cache, is only read on crash replay, and requires PLP SSDs)
  [V] Interactive 4-path I/O flow diagram comparing Read (ARC / L2ARC / Disk), Async write, Sync write without SLOG, and Sync write with PLP SLOG
- 10.4 ZFS compression: inline per-record `lsize → psize` compression (`LZ4` default since OpenZFS 2.2, `ZSTD` for tighter ratios), how shrinking physical I/O improves both space efficiency and effective throughput (plus Compressed ARC multiplying RAM cache), and exact OpenZFS `zio_write_compress()` behavior below vs. above 1 sector (`2^ashift`) — all-zero holes (`0 B`), `embedded_data` inline inside `blkptr_t` (`≤ 112 B`), ceiling sector rounding with zero-padded tails, the 12.5% + 1-whole-sector abort threshold (and small-record compression cliff), and early abort on incompressible data
  [V] Interactive ZFS Compression & Sector-Rounding Lab (`0 B` hole, `96 B` embedded BP, `< 1 sector`, `> 1 sector`, `Incompressible` presets + `csize` slider, `recordsize`, `ashift`, drive class, and codec selectors) showing sector allocation, zero-padded tails, budget gate, effective write/read throughput vs raw disk, and Compressed ARC gain
- 10.5 Workload tuning & operational pitfalls (`recordsize`/`volblocksize`, `ashift`, compression, ~80% headroom, scrubs & dedup): matching record size to workload I/O to avoid CoW write amplification (including why `8 KB` records still hit `3.0×` raw/logical on 6-disk RAID-Z2 due to `2D + 2P + 2 skip` padding vs `2.0×` on mirrors), when to choose mirror vdevs over RAID-Z, permanent `ashift` mismatches, CoW fragmentation past ~80% pool fullness, scheduled self-healing scrubs, and the deduplication (`DDT`) RAM trap
  [V] Interactive Workload Tuning Simulator (`PostgreSQL 8 KB`, `MySQL 16 KB`, `VM ZVOL 64 KB`, `Backups / Logs 1 MB+`) adjusting `recordsize`, `ashift`, compression (`off`/`lz4`/`zstd`), and pool fill to compare write amplification, space efficiency, and throughput side by side for `6-disk RAID-Z2` vs `3×2-way ZFS Mirror` and highlight the preferred geometry on `Apply recommended`

## Glossary (`glossary.html`)
- Alphabetical reference of all storage, RAID, and reliability acronyms introduced across chapters, with cross-links to their first appearance.

---

## Open questions
- Depth of Reed–Solomon math in 1.5: intuition only, or optional deep dive?
- Include RAID 2/3 at all, or a single "historical" sidebar?
- Linux `mdadm` hands-on examples, or stay implementation-agnostic until §7?
- Single long scrolling page vs. chaptered navigation?
