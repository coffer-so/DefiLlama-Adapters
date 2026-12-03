"""Replot the evidence chart from the two committed daily CSVs."""
import csv
from datetime import date
from pathlib import Path

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter, MultipleLocator

root = Path(__file__).resolve().parent
fig, (history, detail) = plt.subplots(1, 2, figsize=(11, 3.8), width_ratios=(2, 1))
fig.subplots_adjust(left=0.075, right=0.962, top=0.79, bottom=0.16, wspace=0.20)

for filename, label, color in [
    ("protocol-daily.csv", "Coffer indexer", "#087970"),
    ("defillama-published.csv", "DefiLlama as published", "#7154a3"),
]:
    with (root / filename).open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    dates = [date.fromisoformat(r["utc_date"]) for r in rows]
    values = [float(r["tvl_usd"]) for r in rows]
    if filename == "protocol-daily.csv":
        values[dates.index(date(2026, 5, 8))] = float("nan")
    history.plot(dates, values, color=color, linewidth=1.5, label=label)
    detail.plot(dates, values, ".-", color=color, linewidth=1.7, markersize=5)

for axis in (history, detail):
    axis.spines[["top", "right", "left"]].set_visible(False)
    axis.spines["bottom"].set_color("#bcc5c8")
    axis.grid(axis="y", color="#e1e6e8")
    axis.tick_params(length=0, pad=6, labelsize=9, colors="#3a4548")
    axis.yaxis.set_major_formatter(FuncFormatter(lambda n, _: f"${n/1000:g}k"))
    axis.set_ylim(bottom=-4000)

history.set_title("Daily protocol TVL", loc="left", fontsize=14, fontweight="bold")
history.xaxis.set_major_locator(mdates.MonthLocator(interval=1))
history.xaxis.set_major_formatter(mdates.DateFormatter("%b"))
history.yaxis.set_major_locator(MultipleLocator(50_000))
detail.set_title("Nov 25 – Dec 3, 2026", loc="left", fontsize=12)
detail.set_xlim(date(2026, 11, 25), date(2026, 12, 3))
detail.set_ylim(-4000, 90_000)
detail.set_xticks([date(2026, 11, 25), date(2026, 11, 28), date(2026, 12, 1), date(2026, 12, 3)])
detail.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
detail.yaxis.set_major_locator(MultipleLocator(25_000))
fig.legend(*history.get_legend_handles_labels(), loc="upper left", bbox_to_anchor=(0.065, 1), ncol=2, frameon=False, fontsize=10)
fig.savefig(root / "protocol-tvl.png", dpi=150, facecolor="white")
