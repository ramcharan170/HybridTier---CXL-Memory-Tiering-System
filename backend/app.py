"""Local HTTP adapter. Simulation and Bloom operations run in C++."""
import csv
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from threading import BoundedSemaphore

from flask import Flask, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "build" / ("hybridtier.exe" if os.name == "nt" else "hybridtier")
DEFAULT = dict(pages=10000, fast=2000, slow=8000, accesses=100000, page_size=4096,
               fast_ns=80, slow_ns=160, migration_ns=800, bandwidth=0, sample=1,
               batch=250, frequency_period=20000, momentum_period=800, momentum_threshold=3,
               second_interval=1500, second_chance=1, promo=1, demote=8, shift=50000,
               hashes=4, counters=0, momentum_min=1024, seed=42, error=.001, skew=1.15,
               workload="dynamic", algorithm="blocked")
PRESETS = {
    "quick": {
        "name": "Quick Demo (Default)",
        "config": dict(pages=10000, fast=2000, slow=8000, accesses=100000, page_size=4096,
                       fast_ns=80, slow_ns=160, migration_ns=800, bandwidth=0, sample=1,
                       batch=250, frequency_period=20000, momentum_period=800, momentum_threshold=3,
                       second_interval=1500, second_chance=1, promo=1, demote=8, shift=50000,
                       hashes=4, counters=0, momentum_min=1024, seed=42, error=.001, skew=1.15,
                       workload="dynamic", algorithm="blocked")
    },
    "realistic": {
        "name": "Realistic CXL Tiering (High Penalty)",
        "config": dict(pages=10000, fast=2000, slow=8000, accesses=100000, page_size=4096,
                       fast_ns=80, slow_ns=300, migration_ns=4000, bandwidth=32, sample=1,
                       batch=250, frequency_period=20000, momentum_period=800, momentum_threshold=3,
                       second_interval=1500, second_chance=1, promo=1, demote=8, shift=50000,
                       hashes=4, counters=0, momentum_min=1024, seed=42, error=.001, skew=1.15,
                       workload="dynamic", algorithm="blocked")
    },
    "sparse": {
        "name": "Sparse PEBS Sampling (1-in-16)",
        "config": dict(pages=10000, fast=2000, slow=8000, accesses=100000, page_size=4096,
                       fast_ns=80, slow_ns=300, migration_ns=4000, bandwidth=32, sample=16,
                       batch=64, frequency_period=1250, momentum_period=50, momentum_threshold=3,
                       second_interval=1500, second_chance=1, promo=1, demote=8, shift=50000,
                       hashes=4, counters=0, momentum_min=1024, seed=42, error=.001, skew=1.15,
                       workload="dynamic", algorithm="blocked")
    }
}
ALGORITHMS = ("static", "lru", "frequency", "momentum", "exact", "standard", "blocked")
WORKLOADS = ("uniform", "zipf", "static", "dynamic", "sequential", "bursty", "trace")
GATE = BoundedSemaphore(1)
app = Flask(__name__, static_folder=str(ROOT / "frontend"), static_url_path="/assets")
app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024


class EngineUnavailable(RuntimeError):
    pass


@app.errorhandler(ValueError)
def invalid(error):
    return jsonify(error=str(error)), 400


@app.errorhandler(413)
def too_large(_error):
    return jsonify(error="Request exceeds the 6 MiB limit"), 413


@app.errorhandler(EngineUnavailable)
def unavailable(error):
    return jsonify(error=str(error)), 503


def object_body():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise ValueError("Expected a JSON object")
    return body


def run_engine(args, config=None):
    stdin = None if config is None else json.dumps(config, allow_nan=False)
    if not ENGINE.is_file():
        raise EngineUnavailable("Run the setup script to build the C++ engine")
    if not GATE.acquire(blocking=False):
        raise EngineUnavailable("The engine is busy")
    try:
        result = subprocess.run([str(ENGINE), *map(str, args)], cwd=ROOT, shell=False,
                                input=stdin, capture_output=True, encoding="utf-8", timeout=60, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise EngineUnavailable("Engine could not finish within the allotted time") from error
    finally:
        GATE.release()
    if result.returncode == 2:
        raise ValueError(result.stderr.strip()[:300] or "Invalid simulation settings")
    if result.returncode:
        raise EngineUnavailable("Engine exited unexpectedly")
    try:
        return json.loads(result.stdout)
    except ValueError as error:
        raise EngineUnavailable("Engine returned malformed output") from error


def clean_config(data):
    if not isinstance(data, dict):
        raise ValueError("Config must be an object")
    if set(data) - DEFAULT.keys():
        raise ValueError("Unknown configuration field")
    for key, value in data.items():
        expected = type(DEFAULT[key])
        if (expected is float and type(value) not in (float, int)) or (
            expected is not float and type(value) is not expected
        ):
            raise ValueError(f"Invalid type for {key}")
        if expected is str and value not in (ALGORITHMS if key == "algorithm" else WORKLOADS):
            raise ValueError(f"Invalid {key}")
    return data.copy()


def validate_trace(content):
    if not isinstance(content, str) or len(content) > 5_000_000:
        raise ValueError("Trace must be CSV text within 5 MB")
    reader = csv.reader(io.StringIO(content))
    header = next(reader, [])
    if header not in (["page_id"], ["address"], ["page_id", "timestamp"], ["address", "timestamp"]):
        raise ValueError("CSV header must be page_id or address, optionally followed by timestamp")
    number = r"(?:[0-9]{1,20}|0x[0-9A-Fa-f]{1,16})" if header[0] == "address" else r"[0-9]{1,10}"
    output = [",".join(header)]
    previous = 0
    for row in reader:
        if not row:
            continue
        if len(row) != len(header) or not re.fullmatch(number, row[0]):
            raise ValueError(f"Invalid CSV row {reader.line_num}")
        if len(row) == 2:
            if not re.fullmatch(r"[0-9]{1,13}", row[1]) or not previous <= int(row[1]) <= 10**12:
                raise ValueError(f"Invalid timestamp at row {reader.line_num}")
            previous = int(row[1])
        output.append(",".join(row))
        if len(output) > 250001:
            raise ValueError("Trace exceeds 250,000 rows")
    if len(output) == 1:
        raise ValueError("Trace has no accesses")
    return "\n".join(output) + "\n", len(output)-1


def simulate(data, trace=None):
    config = clean_config(data)
    if config.get("workload") != "trace":
        return run_engine(["--json"], config)
    cleaned, _ = validate_trace(trace)
    # The client cannot supply paths. Close the file before Windows starts the child.
    with tempfile.TemporaryDirectory(prefix="hybridtier-") as folder:
        path = Path(folder) / "trace.csv"
        path.write_text(cleaned, encoding="ascii")
        return run_engine(["--json", "--trace", path], config)


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/api/health")
def health():
    return jsonify(engine_ready=ENGINE.is_file(), mode="software simulation")


@app.get("/api/default-config")
def defaults():
    return jsonify(DEFAULT)


@app.get("/api/presets")
def presets():
    return jsonify(PRESETS)


@app.post("/api/simulation/start")
def start():
    body = object_body()
    return jsonify(simulate(body.get("config", {}), body.get("trace")))


@app.post("/api/trace/upload")
def upload():
    if "file" not in request.files:
        raise ValueError("Expected multipart field file")
    try:
        content = request.files["file"].read().decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("Trace must be UTF-8 CSV") from None
    normalized, rows = validate_trace(content)
    return jsonify(trace=normalized, rows=rows)


@app.post("/api/bloom/demo")
def bloom():
    body = object_body()
    params = (body.get("type", "blocked"), body.get("page", 0),
              body.get("increments", 1), body.get("coolings", 0))
    if params[0] not in ("standard", "blocked") or any(type(x) is not int for x in params[1:]):
        raise ValueError("Expected a filter type and three integer inputs")
    return jsonify(run_engine(["--bloom", *params]))


@app.post("/api/benchmark")
def benchmark():
    body = object_body()
    config = clean_config(body.get("config", {}))
    algorithms = body.get("algorithms", list(ALGORITHMS))
    if not isinstance(algorithms, list) or not 1 <= len(algorithms) <= 7 or any(
        algorithm not in ALGORITHMS for algorithm in algorithms
    ):
        raise ValueError("Select one to seven valid algorithms")
    frames = []
    for algorithm in dict.fromkeys(algorithms):
        run = simulate({**config, "algorithm": algorithm}, body.get("trace"))
        frames.append(dict(algorithm=algorithm, metrics=run["metrics"], shift=run["shift"],
                           series=[{k: frame[k] for k in ("at", "hit_ratio", "latency_ns", "phase_coverage")}
                                   for frame in run["frames"]]))
    return jsonify(runs=frames)


if __name__ == "__main__":
    print("HybridTier dashboard at http://127.0.0.1:5000", flush=True)
    app.run(host="127.0.0.1", port=5000, debug=False)

