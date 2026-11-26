"""Run the seven experiment groups and write JSON, CSV, and offline charts."""
import argparse
import csv
import html
import json
import os
from pathlib import Path
from statistics import mean
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "build" / ("hybridtier.exe" if os.name == "nt" else "hybridtier")
SEEDS = (42, 73, 101)
BASE = dict(pages=3400, fast=400, slow=3000, accesses=16000, batch=100,
            frequency_period=8000, momentum_period=300, second_interval=700,
            momentum_threshold=3, workload="dynamic", algorithm="blocked")


def variants():
    def policies(group, names, **changes):
        return [(group, name, dict(changes, algorithm=name)) for name in names]
    return [
        *policies("1_static_hotness", ("lru", "frequency", "blocked"), workload="static"),
        *policies("2_changing_hotness", ("static", "lru", "frequency", "momentum", "blocked")),
        *policies("3_metadata", ("exact", "standard", "blocked")),
        ("4_cooling", "short", dict(frequency_period=3000, momentum_period=160)),
        ("4_cooling", "default", {}),
        ("4_cooling", "long", dict(frequency_period=15000, momentum_period=1200)),
        *(("5_capacity", f"1:{ratio}", dict(fast=3400//(1+ratio),slow=3400-3400//(1+ratio)))
          for ratio in (4, 8, 16)),
        *policies("6_filter_accuracy", ("exact", "standard", "blocked")),
        ("6_filter_accuracy", "blocked_128x", dict(momentum_min=1)),
        ("7_second_chance", "enabled", {}),
        ("7_second_chance", "disabled", dict(second_chance=0)),
    ]


def simulate(config):
    args = [part for key, value in config.items() for part in ("--"+key, str(value))]
    child = subprocess.run([str(ENGINE), *args], capture_output=True, check=True, timeout=60)
    run = json.loads(child.stdout)
    run["frames"] = [{k:f[k] for k in ("at","hit_ratio","latency_ns","phase_coverage","placement")}
                     for f in run["frames"]]
    return run


def write_charts(path, rows):
    panels = [
        ("1_static_hotness","average_ns","Mean modeled latency (ns)"),
        ("2_changing_hotness","adaptation_accesses","Accesses to 80% placement (reached runs)"),
        ("3_metadata","policy_bytes","Total policy metadata (bytes)"),
        ("3_metadata","metadata_lines","Logical CBF lines touched"),
        ("4_cooling","average_ns","Cooling and mean modeled latency (ns)"),
        ("5_capacity","hit_ratio","Fast hit ratio by capacity"),
        ("6_filter_accuracy","momentum_mae","Momentum mean absolute count error"),
        ("7_second_chance","average_ns","Second chance and mean modeled latency (ns)")
    ]
    blocks = []
    for group, key, title in panels:
        selected = [row for row in rows if row["experiment"] == group]
        bars=[]
        for label in dict.fromkeys(row["variant"] for row in selected):
            values=[row["metrics"][key] for row in selected if row["variant"]==label]
            if group=="6_filter_accuracy" and label=="exact":
                continue
            available=[v for v in values if v is not None]
            bars.append((label,mean(available) if available else None,len(available),len(values)))
        max_value=max((v or 0 for _,v,_,_ in bars),default=1) or 1
        lines=[]
        for label,value,reached,total in bars:
            size=100*(value or 0)/max_value
            reading=f"{value:,.5g}" if value is not None else "—"
            lines.append(f'<div class="row"><b>{html.escape(label)}</b><div class="track">'
                         f'<div class="bar" style="width:{size:.3f}%"></div></div>'
                         f'<span>{reading} ({reached}/{total})</span></div>')
        blocks.append(f'<article><h2>{title}</h2>{"".join(lines)}</article>')
    # Use one deterministic seed to show the actual phase transition.
    series=[r for r in rows if r["experiment"]=="2_changing_hotness" and r["config"]["seed"]==SEEDS[0]]
    if series:
        points=[]
        for i,row in enumerate(series):
            values=" ".join(f"{50+f['at']/16000*660:.1f},{200-f['phase_coverage']*160:.1f}" for f in row["frames"])
            color=("#63d9c2","#f1c06c","#bd9eff","#83b4f5","#ec9293")[i%5]
            points.append(f'<polyline points="{values}" fill="none" stroke="{color}" stroke-width="2"/>')
            points.append(f'<text x="{55+i*133}" y="230" fill="{color}">{row["variant"]}</text>')
        blocks.append('<article><h2>New hot-set placement over access count · Seed 42</h2>'
                      '<svg viewBox="0 0 730 240" role="img" aria-label="New hot-set placement history">'
                      '<path d="M50 40V200H710 M380 35V202" fill="none" stroke="#7a91a8"/>'
                      '<text x="365" y="30" fill="#ccc">Shift</text><text x="5" y="45" fill="#ccc">100%</text>'
                      '<text x="15" y="200" fill="#ccc">0%</text>'+''.join(points)+'</svg></article>')
    path.write_text(
        '<!doctype html><meta charset="utf-8"><title>HybridTier experiment charts</title>'
        '<style>body{max-width:850px;margin:30px auto;padding:0 12px;background:#0a1119;color:#e7f0f8;font:15px system-ui}'
        'article{padding:12px 18px;background:#101c29;border-radius:10px;margin:16px 0}'
        '.row{display:grid;grid-template-columns:110px 1fr 130px;align-items:center;gap:10px;margin:8px 0}'
        '.track{background:#24384a}.bar{background:#54dfc0;height:13px}svg{display:block;width:100%}</style>'
        '<h1>HybridTier experiments</h1><p>Generated from simulator output. Bars show means and '
        'the number of available runs out of three seeds.</p>'+''.join(blocks), encoding="utf-8")


def main():
    args=argparse.ArgumentParser()
    args.add_argument("--out", type=Path, default=ROOT/"results")
    args=args.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    rows=[]
    for experiment, variant, changes in variants():
        for seed in SEEDS:
            config=BASE | changes | {"seed":seed}
            run=simulate(config)
            rows.append(dict(experiment=experiment,variant=variant,config=config,**run))
    (args.out/"experiments.json").write_text(json.dumps(rows,separators=(",",":")),encoding="utf-8")
    with (args.out/"experiments.csv").open("w",encoding="utf-8",newline="") as file:
        keys=list(rows[0]["metrics"])
        writer=csv.writer(file)
        writer.writerow(["experiment","variant","seed","algorithm",*keys])
        for row in rows:
            writer.writerow([row["experiment"],row["variant"],row["config"]["seed"],row["algorithm"],
                             *(row["metrics"][key] for key in keys)])
    write_charts(args.out/"charts.html",rows)
    print(f"Wrote {len(rows)} measured simulation runs to {args.out}")


if __name__=="__main__":
    main()

