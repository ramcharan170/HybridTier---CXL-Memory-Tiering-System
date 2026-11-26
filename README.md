# HybridTier · Adaptive CXL Memory Tiering Simulator

An operating systems project for studying page placement across simulated DRAM and CXL memory. The C++17 engine handles the full memory management policy. Flask runs the engine as a subprocess and a local browser plays the resulting timeline.

## Windows

Use Windows 10 or 11, Python 3.10 or newer with pip and venv, and a C++17 compiler. The Windows script uses MSYS2 UCRT64 GCC, tested with GCC 16.1. GCC 9 or newer supports the C++ features used here. A modern browser with Canvas is required for the dashboard. A laptop with 8 GB RAM is sufficient for the supplied presets.

1. Install Python from [python.org](https://www.python.org/downloads/windows/) and enable its launcher or add Python to your user PATH.
2. Install [MSYS2](https://www.msys2.org/). In its **UCRT64** shell run `pacman -S --needed mingw-w64-ucrt-x86_64-gcc`. Follow the MSYS2 update instructions if prompted by its package manager.
3. Open PowerShell in the extracted `HybridTier` directory. The PATH line below applies to that terminal. Adjust it if MSYS2 is installed elsewhere.

```powershell
$env:Path = "C:\msys64\ucrt64\bin;$env:Path"
python --version
g++ --version
.\setup.bat
.\run.bat
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000). The setup creates a virtual environment, installs Flask, compiles both binaries and runs the core and API tests. Setup needs access to the Python package index or a local wheel mirror. Startup and simulation operate offline. For an offline dependency install, provide wheels through pip's standard `PIP_NO_INDEX` and `PIP_FIND_LINKS` environment variables.

Linux alternative with GCC, Python 3.10+ and venv installed:

```sh
sh setup.sh
sh run.sh
```

CMake 3.16+ is an alternative for the portable C++ targets. `cmake -S . -B cmake-build`, `cmake --build cmake-build --config Release`, and `ctest --test-dir cmake-build -C Release` compile and test the targets. The Flask adapter expects the engine under `build/` as installed by the setup scripts.

## Use the simulator

- **Simulation** starts a C++ run and plays recorded frames. Pause, Resume, Step, Reset and speed operate on playback. Step advances one frame containing a group of accesses. Reset discards playback and any in-flight response associated with that playback.
- **Comparison** runs seven policies on the same deterministic workload and initial placement. Benchmark exports include the summary and trace fingerprint. Timeline series are included in the JSON.
- **Education** runs the real C++ filter. Try 18 increments and two cooling passes to see scores of 15, 7, and 3. Repeat with the standard filter to compare locations.
- **Trace CSV** files accept `page_id` or `address`, optionally followed by `,timestamp`. Use decimal IDs, or decimal and `0x` hexadecimal byte addresses. IDs start at 0. Addresses map to page IDs by integer division. Timestamps are nonnegative, nondecreasing nanoseconds and default to consecutive integers. Sample traces are under `workloads/`.

A terminal run also works without Flask. The engine emits JSON on standard output.

```powershell
.\build\hybridtier.exe --pages 200 --fast 40 --accesses 8000 --algorithm blocked --batch 100 > run.json
.\build\hybridtier.exe --bloom blocked 104 18 2
.\.venv\Scripts\python.exe tools\experiments.py
```

## Configuration

| Settings | Meaning |
|---|---|
| `pages`, `fast`, `slow`, `page_size` | Page population, capacities, and bytes per page. Two to 50,000 pages. Capacities must cover the population. Fast starts with the lowest IDs; slow starts with the rest. |
| `workload`, `accesses`, `shift`, `seed`, `skew` | Uniform, Zipfian, static or dynamic hot-set, sequential, bursty, or trace. Maximum 250,000 accesses. The hot set contains 10% of pages, with a minimum of one. Static/dynamic hot sets receive 90% of draws plus their share of the uniform draws. |
| `fast_ns`, `slow_ns`, `migration_ns`, `bandwidth` | Modeled per-access and per-page costs. Bandwidth in B/ns, 0 disables transfer pacing. |
| `sample`, `batch`, `frequency_period`, `momentum_period` | Access sampling interval and three sample-count parameters. A period of 1 cools before every sample. Frequency period must be at least momentum period. |
| `momentum_threshold`, `second_chance`, `second_interval` | Momentum cutoff from 1 to 15, flag 0/1, access-ordinal revisit interval. |
| `promo`, `demote` | Free-frame watermarks. Require 0 ≤ promo ≤ demote ≤ fast. |
| `hashes`, `error`, `counters`, `momentum_min` | 1–8 hash positions; sizing p between 0.000001 and 0.5; explicit frequency slots (0 uses sizing formula); lower bound for momentum slots. |
| `algorithm` | `static`, `lru`, `frequency`, `momentum`, `exact`, `standard`, `blocked`. |

CLI options use `--field value`. Omit slow capacity to derive it from total and fast pages. Omit shift to use halfway and demote to use the lesser of 8 and capacity. When using the dashboard, adjust all dependent fields explicitly.

## Architecture and REST API

```text
Seeded generator / CSV → software sampler → C++ trackers and residency policy
                                           → playback frames, events and metrics
                                                               ↓
                                                Flask JSON → local dashboard
```

The adapter validates JSON shape and invokes a fixed executable using argument vectors and sends the validated flat JSON configuration through standard input. For CSV it creates an ephemeral local file. The C++ entry point validates numeric and cross-field constraints. One child runs at a time with a 60-second subprocess timeout. The dashboard exposes about 160 interval frames, retains migration and policy events within the bounded trace, and displays a recent window of activity. Page inspection is limited to displayed IDs plus a sample of the second hot set. Full run data is returned by the start endpoint.

| Method and route | Payload or response |
|---|---|
| GET `/api/health` | Engine file presence and simulation mode |
| GET `/api/default-config` | All default parameters |
| POST `/api/simulation/start` | JSON object with optional `config` and CSV text `trace`. Returns frames with following events and final metrics. |
| POST `/api/benchmark` | Same config and trace plus optional `algorithms` list. Returns summary and time series per policy. |
| POST `/api/trace/upload` | Multipart field `file`. Returns normalized CSV text and row count. |
| POST `/api/bloom/demo` | `type`, `page`, `increments`, `coolings`. Returns positions and every intermediate score. |

Playback state is browser-local, so its pause, resume, step and reset controls do not need REST endpoints. The server stores no personal data or benchmark history.

## Metrics and experiments

See [experiment guide](docs/EXPERIMENTS.md) for exact definitions, plots, and faculty demo steps. The packaged results contain JSON, CSV and an offline charts page generated by the experiment runner. [PAPER_MAPPING.md](PAPER_MAPPING.md) documents paper fidelity. [PROJECT_REPORT.md](docs/PROJECT_REPORT.md) and [VIVA.md](docs/VIVA.md) cover the academic deliverables.

## Troubleshooting and limitations

- If Windows reports that `g++` is unavailable, check `Get-Command g++` and set the UCRT64 path for the same PowerShell session. If Python is missing, verify `python --version` or `py -3 --version`.
- If setup cannot install Flask, check package-index connectivity or use local wheels. If `venv` reports that ensurepip is unavailable on Linux, install your distribution's Python venv package.
- If the port is already in use, stop the process on port 5000 or run `.\.venv\Scripts\python.exe -m flask --app backend.app run --port 5001`.
- A browser timeout, engine busy response, or overly slow run can be addressed by increasing the batch interval or shrinking page/access counts. Builds and runs require write access to the extracted directory.
- The simulator models tier residency, latency and serialized migration availability. It has no workload CPU model, actual PEBS sampling, physical migration, hardware cache misses or multi-process contention.
- Small filters, abrupt bursts, counter saturation and aggressive thresholds can increase collisions or migrations. Educational LRU may react faster on the supplied synthetic trace, while paying more modeled migration cost.

## Reference

Kevin Song, Jiacheng Yang, Zixuan Wang, Jishen Zhao, Sihang Liu, and Gennady Pekhimenko. *HybridTier: an Adaptive and Lightweight CXL-Memory Tiering System*. ASPLOS 2025. [Paper](https://doi.org/10.1145/3676642.3736119) · [Authors' artifact](https://github.com/kevins981/hybridtier-asplos25-artifact).

