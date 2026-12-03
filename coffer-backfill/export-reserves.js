#!/usr/bin/env node
// Run with Node 20+ and a checkout of the Coffer TVL PR with pnpm dependencies installed.
// SOLANA_ARCHIVE_RPC_URL must support slot-pinned getProgramAccounts and getMultipleAccounts.
// SOLANA_TIME_RPC_URL optionally overrides the public finalized ledger used to verify midnight.
// node export-reserves.js --date 2026-11-27 [--slot N] --adapter /path/to/DefiLlama-Adapters/projects/cube/index.js --out 2026-11-27.json
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { parseArgs } = require('node:util')

const ADAPTER_SHA256 = '4e3349774190a406b53dd7e19e9c85bd773c7bd0a042dbecf206854ac92f6085'
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'

function rpc(url) {
  return async (method, params) => {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(60000),
    }).catch(() => { throw new Error(`${method} transport failed`) })
    if (!response.ok) throw new Error(`${method} returned HTTP ${response.status}`)
    const { error, result } = await response.json().catch(() => { throw new Error(`${method} returned invalid JSON`) })
    if (error) throw new Error(`${method} returned RPC error ${error.code}`)
    return result
  }
}

async function midnightBoundary(call, cutoff, slotHint) {
  const commitment = { commitment: 'finalized' }
  const time = async slot => {
    const ts = await call('getBlockTime', [slot])
    if (!Number.isSafeInteger(ts)) throw new Error(`Missing block time at slot ${slot}`)
    return ts
  }
  const nextBlock = async slot => {
    const [block] = await call('getBlocksWithLimit', [slot, 1, commitment])
    if (!Number.isSafeInteger(block) || block < slot) throw new Error(`Missing finalized block at or after slot ${slot}`)
    return block
  }

  let slot = slotHint
  if (slot === undefined) {
    const head = await call('getSlot', [commitment])
    const headTime = await time(head)
    if (headTime <= cutoff) throw new Error('Midnight cutoff is newer than the finalized ledger')
    let low = 0, high = head
    let previousSlot = head, previousTime = headTime, secondsPerSlot = 0.4
    while (low <= high) {
      // Interpolate to reduce archive calls. Only verified block times narrow the bounds.
      const estimate = previousSlot + Math.round((cutoff - previousTime) / secondsPerSlot)
      const probe = Math.min(high, Math.max(low, estimate))
      const block = await nextBlock(probe)
      const blockTime = await time(block)
      if (blockTime <= cutoff) {
        slot = block
        low = block + 1
      } else {
        high = probe - 1
      }
      const rate = (blockTime - previousTime) / (block - previousSlot)
      if (rate > 0 && Number.isFinite(rate)) secondsPerSlot = rate
      previousSlot = block
      previousTime = blockTime
    }
  }

  if (!Number.isSafeInteger(slot) || slot < 0) throw new Error('Invalid cutoff slot')
  const blockTime = await time(slot)
  const nextSlot = await nextBlock(slot + 1)
  const nextBlockTime = await time(nextSlot)
  if (blockTime > cutoff || nextBlockTime <= cutoff) throw new Error('Supplied slot does not bracket the UTC cutoff')
  return { slot, blockTime, nextSlot, nextBlockTime }
}

async function exportReserves(adapterPath, archive, slot) {
  const sourceHash = createHash('sha256').update(fs.readFileSync(adapterPath)).digest('hex')
  if (sourceHash !== ADAPTER_SHA256) throw new Error('Use the Coffer TVL adapter matching the pinned SHA-256')
  const fromAdapter = createRequire(adapterPath)
  const { PublicKey } = fromAdapter('@solana/web3.js')
  const helperPath = fromAdapter.resolve('../helper/solana')
  const { getAssociatedTokenAddress } = fromAdapter(helperPath)
  const original = require.cache[helperPath]
  const balances = new Map()
  const programs = {}
  const pools = []
  const vaults = []

  async function atSlot(method, keys, options = {}) {
    const result = await archive(method, [keys, { ...options, encoding: 'base64', commitment: 'finalized', slot }])
    if (result?.context?.slot !== slot || !Array.isArray(result.value))
      throw new Error(`${method} failed to return the requested context.slot ${slot}`)
    return result.value
  }

  function account(info) {
    if (!Array.isArray(info?.data) || info.data[1] !== 'base64') throw new Error('Expected base64 account data')
    return { owner: new PublicKey(info.owner), data: Buffer.from(info.data[0], 'base64') }
  }

  // Load the verified adapter once in this CLI with its two live RPC reads
  // replaced by strict archive reads. The ATA derivation and TVL logic run unchanged.
  const helpers = {
    getAssociatedTokenAddress,
    getConnection: () => ({
      async getProgramAccounts(key, options) {
        const programId = key.toBase58()
        const entries = await atSlot('getProgramAccounts', programId, { ...options, withContext: true })
        programs[programId] = entries.length
        return entries.map(row => {
          if (row.account.owner !== programId) throw new Error(`Unexpected owner for pool ${row.pubkey}`)
          pools.push({ programId, pubkey: row.pubkey, data: row.account.data[0] })
          return { pubkey: new PublicKey(row.pubkey), account: account(row.account) }
        })
      },
    }),
    async getMultipleAccounts(keys) {
      const result = []
      for (let i = 0; i < keys.length; i += 100) {
        const chunk = keys.slice(i, i + 100)
        const entries = await atSlot('getMultipleAccounts', chunk)
        if (entries.length !== chunk.length) throw new Error('Incomplete vault batch')
        entries.forEach((info, j) => {
          vaults.push({ pubkey: chunk[j], owner: info?.owner ?? null, data: info?.data[0] ?? null })
          result.push(info ? account(info) : null)
        })
      }
      return result
    },
  }

  try {
    require.cache[helperPath] = { ...original, exports: helpers }
    await fromAdapter(adapterPath).solana.tvl({
      add(mint, amount) { balances.set(mint, (balances.get(mint) ?? 0n) + amount) },
    })
  } finally {
    require.cache[helperPath] = original
  }

  return {
    adapterSha256: sourceHash,
    programs,
    rawBalances: Object.fromEntries([...balances].sort(([a], [b]) => a.localeCompare(b)).map(([mint, raw]) => [mint, raw.toString()])),
    pools: pools.sort((a, b) => a.pubkey.localeCompare(b.pubkey)),
    vaults: vaults.sort((a, b) => a.pubkey.localeCompare(b.pubkey)),
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    date: { type: 'string' }, slot: { type: 'string' }, adapter: { type: 'string' }, out: { type: 'string' },
  } })
  if (!values.date || !values.adapter || !values.out || !process.env.SOLANA_ARCHIVE_RPC_URL)
    throw new Error('Required: SOLANA_ARCHIVE_RPC_URL and --date YYYY-MM-DD --adapter /path/to/projects/cube/index.js --out snapshot.json')
  const cutoff = Date.parse(values.date + 'T00:00:00Z') / 1000
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date) || !Number.isSafeInteger(cutoff) || new Date(cutoff * 1000).toISOString().slice(0, 10) !== values.date)
    throw new Error('Invalid UTC date')
  if (values.slot !== undefined && !/^\d+$/.test(values.slot)) throw new Error('Invalid slot')
  const clock = rpc(process.env.SOLANA_TIME_RPC_URL || 'https://api.mainnet-beta.solana.com')
  const archive = rpc(process.env.SOLANA_ARCHIVE_RPC_URL)
  const genesis = await Promise.all([clock('getGenesisHash', []), archive('getGenesisHash', [])])
  if (genesis.some(hash => hash !== MAINNET_GENESIS)) throw new Error('Both RPCs must return the Solana mainnet genesis hash')
  const boundary = await midnightBoundary(clock, cutoff, values.slot === undefined ? undefined : Number(values.slot))
  const state = await exportReserves(path.resolve(values.adapter), archive, boundary.slot)
  const record = { date: values.date, cutoff, genesisHash: MAINNET_GENESIS, ...boundary, ...state }
  fs.writeFileSync(values.out, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
