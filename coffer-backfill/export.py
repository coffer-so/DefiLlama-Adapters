"""Export recorded Coffer USD TVL buckets through a selected UTC midnight."""
import argparse
import csv
import json
import math
import re
from time import sleep
from datetime import date, datetime, time, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API = "https://api.coffer.so/api/"
BUCKET_SECONDS = 600


def fetch(path, **params):
    url = API + path + ("?" + urlencode(params) if params else "")
    request = Request(url, headers={"User-Agent": "Coffer-TVL-history/1.0"})
    for attempt in range(6):
        try:
            with urlopen(request, timeout=45) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code not in (429, 502, 503, 504) or attempt == 5:
                raise
            delay = error.headers.get("Retry-After")
            sleep(int(delay) if delay and delay.isdigit() else 2 ** (attempt + 1))


def observations(cutoff, pool=None):
    query = {"window": "all"}
    if pool:
        query["pool"] = pool
    previous_ms = -1
    for point in fetch("stats/tvl", **query)["points"]:
        ms = point["t"]
        value = point["v"]
        if not isinstance(ms, int) or ms <= previous_ms or ms % (BUCKET_SECONDS * 1000):
            raise ValueError(f"Unordered or unaligned timestamp in {pool or 'protocol'}")
        if not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise ValueError(f"Invalid TVL at {ms} in {pool or 'protocol'}")
        previous_ms = ms
        timestamp = ms // 1000
        if timestamp <= cutoff:
            yield timestamp, value


def write_csv(path, header, rows):
    with path.open("w", newline="", encoding="utf-8") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through", required=True, type=date.fromisoformat)
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--inventory", type=Path, help="Reuse a previously exported pool-coverage.csv")
    args = parser.parse_args()
    cutoff = int(datetime.combine(args.through, time.min, timezone.utc).timestamp())
    if cutoff > datetime.now(timezone.utc).timestamp():
        parser.error("--through is a UTC date in the future")

    points = list(observations(cutoff))
    if not points or points[-1][0] != cutoff:
        raise ValueError("The protocol archive does not cover the requested cutoff")
    if args.inventory:
        with args.inventory.open(newline="", encoding="utf-8") as inventory:
            addresses = sorted(row["pool"] for row in csv.DictReader(inventory))
    else:
        addresses = sorted(pool["pool"] for pool in fetch("defillama/yields")["pools"])
    if not addresses or len(addresses) != len(set(addresses)):
        raise ValueError("Invalid pool address inventory")
    if any(not re.fullmatch(r"[1-9A-HJ-NP-Za-km-z]{32,44}", addr) for addr in addresses):
        raise ValueError("Invalid Solana pool address")

    # Individual pool buckets may be sparse. Keep their original timestamps.
    series = []
    for address in addresses:
        series.append(list(observations(cutoff, address)))
        sleep(0.5)

    args.out.mkdir(parents=True, exist_ok=True)
    daily = [(datetime.fromtimestamp(ts, timezone.utc).date(), ts, value)
             for ts, value in points if ts % 86400 == 0]
    write_csv(args.out / "protocol-daily.csv", ["utc_date", "timestamp", "tvl_usd"], daily)
    write_csv(args.out / "pool-observations.csv", ["pool", "timestamp", "tvl_usd"],
              ((addr, ts, value) for addr, rows in zip(addresses, series) for ts, value in rows))
    write_csv(args.out / "pool-coverage.csv", ["pool", "count", "first_timestamp", "last_timestamp"],
              ((addr, len(rows), rows[0][0] if rows else "", rows[-1][0] if rows else "")
               for addr, rows in zip(addresses, series)))
    print(f"{len(daily)} midnights, {sum(map(len, series))} pool observations, "
          f"{sum(bool(rows) for rows in series)}/{len(addresses)} pools with observations")


if __name__ == "__main__":
    main()
