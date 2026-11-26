# Project report · HybridTier on an ordinary laptop

## 1. Abstract

This project implements memory tiering as a C++17 discrete simulation. A virtual page population occupies two software-managed tiers. Two counting Bloom filters with different cooling periods estimate access history and recent intensity. The experimental harness compares placement, modeled costs, metadata and adaptation across seven policies.

## 2. Introduction

A system can extend main memory with a slower tier. Achieving a high fast-tier hit ratio requires deciding which pages merit scarce fast frames and how much migration work is justified. This project makes those decisions observable without specialized hardware.

## 3. Literature survey

Song et al. combine long-term frequency and short-term momentum with counting Bloom filters and compare their runtime with policies such as Memtis, AutoNUMA and TPP. The paper studies the lag of frequency-only cooling and how blocked layout reduces the dispersion of filter metadata accesses.

## 4. Existing system

Static placement is simple and predictable. Recency reacts rapidly but can move pages for transient accesses. Frequency retains information about long-running interests and can be slow to notice phase changes. Earlier OS tiering and cache policies informed these baselines.

## 5. Proposed system

Simulate a software sampler and a hybrid policy with a long and a short cooling timeline. Promote on either signal, protect high momentum, and give historically hot pages time to demonstrate renewed access before pressure can displace them.

## 6. System requirements

A Windows or Linux laptop, Python 3.10+, a C++17 compiler, Flask and a modern browser. For the demonstrated configuration, 8 GB of system RAM is sufficient. Tier contents are represented as metadata.

## 7. System architecture

C++ generates or ingests access traces, accounts for residency on each access, updates tracker scores and processes migrations. Flask exposes JSON endpoints around the executable. The frontend shows interval frames, event playback and comparison charts.

## 8. Algorithm design

Each CBF operation hashes a page to multiple nibble slots. GET uses their minimum. Increment raises only minimum slots, to a maximum of 15. The blocked version confines probes to one aligned 64-byte block. A histogram translates the available fast-tier budget into a frequency cutoff, and a batch queue coordinates placement. See [PAPER_MAPPING.md](../PAPER_MAPPING.md) for the implementation decisions.

## 9. Implementation

`core/workload.hpp` produces deterministic traces and reads CSV. `core/bloom.hpp` contains the filter and `core/simulator.hpp` owns tiering, evaluation and events. The backend launches the binary without shell interpolation. The browser requests runs and exposes playback, inspection, education and exports.

## 10. Testing

Core tests exercise packed storage, collisions, conservative updates, saturation, reset and alignment. Integration tests exercise the API, policy paths, tier invariants and workload fairness. See [TEST_RESULTS.md](../TEST_RESULTS.md) for execution details.

## 11. Experimental results

The packaged dataset covers seven experiments and three seeds. In the changing-hotness experiment, blocked HybridTier averaged 98.39 ns access-only latency and reached 80% placement after 3,200 post-shift accesses. LRU averaged 94.85 ns and reached the target in about 599 accesses, while accumulating about 4.75 million ns of modeled migration cost versus 1.53 million ns for blocked HybridTier. Frequency only was slightly faster on this preset at 98.08 ns. The relative ordering reflects the synthetic workload and selected parameters.

For the storage experiment, blocked and standard CBFs used 91,912 policy bytes on average and exact used 94,104. Standard CBF averaged 3.25 million logical line touches and blocked averaged 0.84 million. Blocking slightly increased the momentum mean absolute count error. The nominal 128× sizing variant produced substantially higher momentum error in this small simulation. See [offline charts](../results/charts.html) and [CSV results](../results/experiments.csv).

## 12. Limitations

The data describe this simulation. Costs use fixed latencies and a logical clock. Tracking errors depend on occupancy and sampling. Deterministic cutoff ties and the chosen demotion target can affect performance. The absolute policy sizes include educational page state and direct-addressed second-chance records.

## 13. Future scope

Study large and varied input traces, compact second-chance storage, measured migration costs, alternative hot-set thresholds, and workload-aware sensitivity to sampling. A separate native experiment could compare modeled outcomes with performance counters on dedicated hardware.

## 14. Conclusion

The project exposes the relationships between locality, residency, access history, counters, and page movement. Blocked metadata can be cheaper to probe while remaining approximate. Synthetic experiments show the cost of tuning a policy for competing objectives.

## 15. References

1. Song et al. *HybridTier: an Adaptive and Lightweight CXL-Memory Tiering System*. ASPLOS 2025. [DOI](https://doi.org/10.1145/3676642.3736119)
2. Song et al. *HybridTier artifact*. [Source repository](https://github.com/kevins981/hybridtier-asplos25-artifact)

