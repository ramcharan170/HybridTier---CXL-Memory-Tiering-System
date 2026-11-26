# Research paper mapping

Song et al., *HybridTier: an Adaptive and Lightweight CXL-Memory Tiering System*, ASPLOS 2025, DOI [10.1145/3676642.3736119](https://doi.org/10.1145/3676642.3736119). The implementation was developed from the supplied paper and checked against the [authors' artifact](https://github.com/kevins981/hybridtier-asplos25-artifact), especially `tiering_runtime/hybridtier.cpp`. The simulator source is independently authored.

| Paper feature | Simulator implementation | Scope and interpretation |
|---|---|---|
| §2, Figure 3 | `Simulator::sample`, `Bloom::cool` | Independent sample-count cooling clocks halve counts before the boundary sample. Integer rounding and saturation modify the ideal exponential decay. |
| §2, Figure 4 | `core/workload.hpp`, `tools/experiments.py` | Synthetic hot sets replace approximately two-thirds of the initial hot set. Access counts are used for the experiment axis. |
| §3.1, Table 1 | `Simulator::enqueue`, `process` | Promote when frequency or momentum is hot. Under pressure, protect high momentum, mark high-frequency/low-momentum residents, and consider low/low residents as immediate victims. |
| §3.1 and §4.3 | `Simulator::histogram` | Threshold is the cutoff of an estimated 16-bin histogram over all simulated pages. Rank up to fast capacity, subtracting the demotion reserve under watermark pressure, with a floor of one slot and a minimum hotness of 2. Ties favor smaller page IDs. |
| §4.1, Figure 6 | `core/workload.hpp`, `Simulator::run` | Software trace sampling replaces PEBS. Virtual addresses derive from page ID and size. The C++ engine receives one address space. |
| §4.2, Figures 7 and 8 | `core/bloom.hpp` | Packed four-bit saturating counters, minimum lookup, conservative increment, shared storage, independent hash mixing, standard and 64-byte aligned blocked layouts. |
| §4.3 promotion | `Simulator::sample`, `process` | Deduplicated sampled candidates are reconsidered at each batch and ordered by their first qualifying sample. Deferred candidates must qualify again in a later batch. |
| §4.3 demotion | `Simulator::process`, `markMove` | Watermarks are free frame counts. Demote to the target when slow frames exist. A full slow tier uses paired migration with a promotion. A full fast tier also requests a victim when pending promotions exist, including at a zero trigger watermark. |
| §4.3 second chance | `Chance`, `Simulator::process` | Revisit after a configured number of access ordinals and adjust the saved count for every intervening frequency cooling. A sampled-access bit handles saturation and an increased estimate is treated as evidence of reuse. Collision-induced increases can delay eviction. Strong momentum clears a pending record. |
| §§5–6 | `tests/`, `tools/experiments.py`, `results/` | Reproducible synthetic workloads, capacity ratios, exact-counter ablation, filter variants and independent reference counts. Adaptation uses 80% placement of the new hot set. The paper uses time to within 1% of steady-state median latency. |

The artifact uses a starting frequency threshold of 5 with an online heuristic for lowering or resetting it. Its cold scan treats momentum below 1 as cold, while promotion defaults to a momentum threshold of 3. This implementation uses the configurable threshold on both paths to apply the requested Table 1 rules consistently. The artifact's saturated second-chance bookkeeping and equality-only comparison informed the simulator's explicit cooling and saturation handling.

## Parameters

- Paper-derived. Four hashes, sizing parameter 0.001, expected tracked count equal to fast-tier capacity, four-bit saturation at 15, 64-byte blocks, nominal 128× momentum-size reduction, default 4 KiB page size, default momentum threshold 3. The paper's 100,000-sample promotion batch is supported. The paper's revisit time is approximately one real minute.
- Simulator defaults. Batch 250 samples, cool frequency every 20,000 and momentum every 800 samples, revisit after 1,500 accesses, watermarks 1 and 8 frames, 80/160 ns tiers, 800 ns migration per page and optional bandwidth. The momentum minimum is 1,024 counters by default. Set it to 1 for paper-oriented sizing, subject to block and allocation rounding. The CLI reports actual frequency and momentum slots and bytes separately.
- Hardware and OS scope. Tier residency, physical movement, transfer timing and metadata cache lines are modeled. PEBS, per-process kernel introspection, Linux NUMA migration APIs, real cache miss counters, transparent huge-page mode, LD_PRELOAD injection and multitenant scheduling are outside this simulator. A larger configured page size changes alignment and migration serialization while retaining four-bit trackers.
- Baselines. Static, per-access LRU, frequency only, momentum only and a dual-metric exact ablation are educational policies. The exact ablation uses the same effective four-bit score range for comparability. Frequency-only policies retain hot historical residents. With second chance disabled in a dual-metric policy, a low-momentum resident is immediately eligible.

