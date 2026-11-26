# Experiments and faculty demonstration

## Reproduce the experiments

From the extracted project directory, run `.\.venv\Scripts\python.exe tools\experiments.py` on Windows, or `.venv/bin/python tools/experiments.py` on Linux. The script takes an optional `--out <directory>` argument. Open `results/charts.html` in a browser. The JSON retains each tested configuration and the interval series. The CSV provides one summary row per run.

All experiments use seeds 42, 73 and 101. Policy comparisons preserve trace order and initial residency. The capacity experiment uses the same trace for each ratio and changes only available frames and the resulting Bloom sizing.

| Group | Question | Compare |
|---|---|---|
| 1. Static hotness | Does historical frequency help when the hot set stays stable? | LRU, frequency only, blocked HybridTier |
| 2. Changing hotness | What happens to latency and hot-set placement after access 8,000? | Static, LRU, frequency only, momentum only, blocked HybridTier |
| 3. Metadata | How much state does each tracker allocate and how many logical lines does it touch? | Exact, standard CBF and blocked CBF |
| 4. Cooling | How do short and long cooling periods change placement, adaptation, and tracker error? | Short 3,000/160, default 8,000/300, long 15,000/1,200 samples |
| 5. Capacity | Can the fast tier fit enough of the hot set? | 1:4, approximately 1:8, and 1:16 capacity |
| 6. Filter accuracy | How often does the estimate differ from independently maintained exact scores? | Exact control, standard, blocked, blocked with a 1-counter minimum for nominal 128× sizing |
| 7. Second chance | How do retention and metadata change when the policy is toggled? | Blocked HybridTier with the policy enabled and disabled |

## Metrics

- **Accesses and ratios.** Every trace record is charged to the tier holding the page before any policy action for that access. Fast-tier hit and slow-tier ratios divide the respective counters by total accesses.
- **Modeled access latency.** Mean is total access-only cost divided by accesses. Median is the middle observation, or the average of the two middle observations for an even count.
- **Modeled migration cost.** Per-page migration cost times pages moved, plus optional bandwidth serialization, rounded up to an integer number of nanoseconds per transaction. A swap transfers two pages. The bandwidth option permits a new migration only after the previous transfer becomes available on the logical clock. Migration charges are included in total service cost, separate from access-only latency.
- **Promotions, demotions, second chances and occupancy.** Each direction of a swap counts separately. A second-chance event counts the initial marking. Occupancy is the live number of pages resident in each tier.
- **Hot-page placement accuracy.** Among the top fast-capacity distinct pages with a nonzero access count within each recorded interval, report the fraction resident in fast memory at interval end. Ties use smaller page ID. The summary reports the final interval. These ranks use every trace access and do not influence the policy.
- **Adaptation.** The earliest access ordinal after the shift when at least 80% of phase B's designated hot set is in fast memory. Null means the threshold was not reached or the workload has no marked shift. If 80% of the hot set cannot fit, the threshold is unreachable.
- **Tracker bytes and slots.** C++ vector allocated capacity multiplied by element size. Standard CBF hashes across its configured counter count and stores the counters in a backing buffer rounded to 64 bytes. Blocked CBF also rounds the effective counter count. Exact counters use a byte each, with effective values 0–15. Unused trackers allocate zero counter bytes.
- **Policy bytes.** Tracker allocation, pending candidates and membership flags, second-chance records, victim scratch storage, recency, and page residency/migration state. This is allocated container payload capacity at the end of the run, excluding small object headers and allocator overhead. Workload storage, independent evaluation and playback output are instrumentation.
- **Tracking error.** At each frame, compare scores for all page IDs with exact reference arrays that see the same samples, saturation, and cooling. Report the mismatch rate and mean absolute difference separately for each tracker. `reference_observations=0` marks results where CBF error is inapplicable.
- **Logical metadata lines.** Sum the distinct 64-byte locations for each CBF GET or INCREMENT and each line streamed during cooling. Count policy operations only, including histogram lookups. The counter covers CBFs, so it is inapplicable to exact and LRU. There is no cache miss estimate or hardware measurement.
- **Execution time.** Measured C++ simulation and JSON output wall-clock time. The generator, Flask and playback are outside this timer.

## Seven-minute faculty demonstration

1. **0:00–1:00.** Open Simulation. Explain the 80 ns DRAM model, 160 ns CXL model, 4 KiB pages and limited fast capacity. Point to the software simulation label.
2. **1:00–2:30.** Choose the default dynamic workload and blocked HybridTier. Start and pause playback. Step through a frame, select a page, and show the estimated scores, virtual address, event history and movement colors.
3. **2:30–3:30.** Resume at 5×. Find the marked shift, watch new hot-set coverage, and inspect second-chance, cooling, and migration events. Explain why two decays can recognize cases that one decay overlooks.
4. **3:30–5:00.** Run the Comparison benchmark or open the packaged experiment plots. Compare access-only latency with migration cost. Point out a case where LRU adapts faster and a case where blocked lookup touches fewer logical lines.
5. **5:00–6:00.** Use Education with page 104, 18 increments and two cooling passes. Explain GET as a minimum over the hash positions, saturation at 15, then halving to 7 and 3.
6. **6:00–7:00.** Open `core/bloom.hpp` and `core/simulator.hpp`. Trace a sampled access, candidate, second chance and atomic swap. Use the mapping document to connect these decisions to Table 1 and Figures 6–8.

