# Coffer historical TVL observations

Review data for the existing Coffer listing on Solana, protocol ID 7798. The listed daily TVL rounds to zero from November 27, 2026. Coffer’s public indexer recorded $80,711.46 at 00:00 UTC that day and $57,273.00 at 00:00 UTC on December 3. [DefiLlama series](https://api.llama.fi/protocol/coffer) · [Coffer source series](https://api.coffer.so/api/stats/tvl?window=all)

![Daily TVL series from Coffer and DefiLlama, including the November 27 reporting gap](protocol-tvl.png)

| File | Contents |
| --- | --- |
| [protocol-daily.csv](protocol-daily.csv) | 216 USD observations at 00:00 UTC, May 2 through December 3, 2026. Each row is the value of the source’s ten-minute bucket labelled with that timestamp. |
| [pool-observations.csv](pool-observations.csv) | 32,768 recorded USD observations for the 30 pool addresses in the Coffer yield feed at export time. Timestamp is the original bucket start in Unix seconds. |
| [defillama-published.csv](defillama-published.csv) | DefiLlama’s existing daily observations as retrieved December 3, 2026. This freezes the comparison used in the chart. |
| [pool-coverage.csv](pool-coverage.csv) | Count, first and last observed bucket per pool through the cutoff. The pool address identifies each series across symbol and name changes. |

The protocol series starts on May 1 at 20:30 UTC, after the first daily sampling time. The May 8 midnight value falls in a run of 64 zero buckets. The source endpoint also encodes a missing valuation as zero. Treat this point as unverified. Pool records can be sparse. A missing row means there was no recorded pool observation at that time. The exporter applies no interpolation.

These are indexer USD valuations for historical reconciliation. The indexer can freeze a paused pool’s latest valuation and uses its own token price coverage. Check disputed dates against chain state before replacing published observations. DefiLlama’s current TVL adapter values vault-backed token amounts with its own pricing. The public pools feed can omit old on-chain accounts, so summing the sparse pool file does not reconstruct the protocol series.

## Migration checkpoint

The November 26 deployment recorded on-chain pool and vault reads for 43 pools on the original program at 22:01 UTC (reported slot 474308114). Across 187 pool/mint pairs, every positive book reserve has a vault balance. A second capture at 22:52 UTC (reported slot 474322391) had identical actual reserves, vault amounts and accrued protocol fees for all 187 pairs. During that interval 27 pools migrated to the v6.1 layout. These captures span RPC reads and cover only the original program. [Solana program](https://explorer.solana.com/address/8iQtGj9mcUfFUGaiCpPy89swC3s8YTC8FhVZWfgeZhwu)

The pre-upgrade LP reserve per mint is the smaller of the book reserve and the vault balance after accrued protocol fees, floored at zero. Of 27 funded underlying mints, DefiLlama returned historical prices for 18, totalling **$41,157.13** on this program alone. Blank price fields denote missing quotes. The price request used Unix time 1795730496 and a one-hour search window. The CSV includes the timestamp of each returned quote. [Recorded reserves](migration-reserves.csv) · [Priced balances](migration-prices.csv) · [Example historical quote](https://coins.llama.fi/prices/historical/1795730496/solana:So11111111111111111111111111111111111111112?searchWidth=1h)

## Reproduce

Run from this directory with Python 3.9 or later.

```sh
python3 export.py --through 2026-12-03 --inventory pool-coverage.csv --out /tmp/coffer-history
```

The cutoff includes the bucket labelled 00:00 UTC on the selected date. Omit `--inventory` to discover the currently indexed pool addresses. Source series may change if Coffer corrects historical data. [Pool inventory](https://api.coffer.so/api/defillama/yields) · [Example pool series](https://api.coffer.so/api/stats/tvl?window=all&pool=6NjpZAqu5BHnNf9xMKgesVS6WBGE4ZLT8DvrdsGCjLg5)


To render the comparison again, run `python3 plot.py` with Matplotlib installed. It reads the two daily CSVs and leaves the unverified Coffer observation on May 8 blank.

## Verify on-chain reserves for a date

The optional Node.js exporter runs the exact TVL adapter from [the tested commit](https://github.com/coffer-so/DefiLlama-Adapters/blob/11afe7e39a9e72edda8fedd7145205ce88ad0f0a/projects/cube/index.js). Install that checkout’s dependencies. Supply a Solana mainnet archive RPC in `SOLANA_ARCHIVE_RPC_URL` that supports slot-pinned `getProgramAccounts` and `getMultipleAccounts` with a returned context slot. Standard latest-state RPCs cannot reconstruct past reserves.

```sh
node export-reserves.js --date 2026-11-27 \
  --adapter /path/to/DefiLlama-Adapters/projects/cube/index.js \
  --out 2026-11-27-reserves.json
```

The exporter verifies the UTC boundary using adjacent finalized block times and rejects responses with a different context slot. It records pool and vault account bytes and integer balances by mint for pricing at the historical timestamp. The November 27 midnight cutoff resolves to slot 474341152. An archive with these historical reads was unavailable for this export. The CSVs above contain Coffer’s published USD observations.
