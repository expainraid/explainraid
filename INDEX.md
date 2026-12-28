# ExplainRAID — Concept Index (draft)

Audience: developers vaguely familiar with RAID who want a solid grasp of the fundamentals.
Tone: rigorous, fast-paced. One idea per section, one interactive visual per idea.

Legend: [V] = key visual/interaction idea. Mark edits with `>` comments or just rewrite freely.

---

## 0. Why RAID
- 0.1 The problem: disks are slow, small, and they fail
  [V] A single disk: throughput bar + failure "dice roll" (AFR / MTTF)
- 0.2 Three goals that trade off: capacity, performance, reliability
  [V] Triangle slider showing where each RAID level sits
- 0.3 RAID is not backup (deletes, corruption, ransomware replicate instantly)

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
- 7.1 Hardware RAID controllers vs software RAID (Linux md, Windows Storage Spaces) vs "fake RAID"
- 7.2 Integrated volume manager + filesystem: ZFS (RAID-Z, checksums, variable stripe — closes the write hole), Btrfs
- 7.3 Erasure coding at scale (k+m, distributed storage like Ceph/object stores) as RAID's descendant
- 7.4 SSDs change the picture: TRIM, write amplification, simultaneous wear-out

## 8. Choosing a Level (wrap-up)
- 8.1 Decision guide by workload (DB, VM host, media archive, home NAS)
- 8.2 Common misconceptions checklist

## Glossary (`glossary.html`)
- Alphabetical reference of all storage, RAID, and reliability acronyms introduced across chapters, with cross-links to their first appearance.

---

## Open questions
- Depth of Reed–Solomon math in 1.5: intuition only, or optional deep dive?
- Include RAID 2/3 at all, or a single "historical" sidebar?
- Linux `mdadm` hands-on examples, or stay implementation-agnostic until §7?
- Single long scrolling page vs. chaptered navigation?
