# Test results

## Environment

Native Windows x64, OS build 26300, MSYS2 UCRT64 GCC 16.1.0, CPython 3.11.15, Flask 3.1.3 and Chromium-based Chrome 158. The simulator and API tests use the real C++ executable and no CXL hardware.

| Verification | Result |
|---|---|
| C++ Bloom executable | Passed duplicate positions, collisions, conservative updates, min lookup, packed nibble isolation, saturation, cooling, reset, 64-byte alignment and allocation rounding. |
| Windows Flask integration suite | Six tests passed. Covered configuration and watermark validation, static and LRU behavior, coordinated swaps, per-frame conservation, historical promotion, momentum promotion, cold demotion, timed second chance, workload parity across all seven policies, blocked locality, CSV parsing and Bloom API results. |
| Browser smoke test | Passed start, playback, pause, step, resume, speed selection, reset, page inspection, seven-policy benchmark, JSON and CSV downloads, real Bloom demo, CSV upload and mobile-width layout. |
| Experiment suite | Completed 69 runs in seven groups across three seeds. The capacity variants use the same trace within each seed. |
| Clean Windows extraction | Ran setup.bat from a path containing spaces, built both executables, reran all six integration tests and the Bloom executable, then verified run.bat served the dashboard and /api/health on localhost. |
| Full-size CLI runs | Valid JSON and conserved capacity for default blocked, blocked with the paper-sized 100,000-sample batch, and LRU on 100,000 accesses. |
| JavaScript | Both modules passed syntax checks under Node.js. |

Two development failures were corrected. The shifted-workload test initially used a demotion reserve of eight frames in a ten-frame tier, which exercised a different cutoff from the intended second-chance scenario. The test now sets a one-frame reserve explicitly, with a separate deterministic trace that verifies chance marking and expiry. The browser smoke test also exposed an ambiguous speed label; the select now has an explicit accessible name. All listed checks pass after these corrections.

Linux scripts, other browsers, external Windows installations, and real hardware were outside the test environment. Measurements in the result files describe logical costs or simulator execution as identified by each metric.

