import {
  Transaction,
  TransactionBuilder,
  StrKey,
  rpc,
  xdr,
  scValToNative,
} from '@stellar/stellar-sdk';
import { SimulationFailedError } from './errors.js';
import type { BalanceDiff, SimulationResult } from './types.js';

const SOROBAN_OP_TYPES = new Set(['invokeHostFunction', 'extendFootprintTtl', 'restoreFootprint']);

export interface SimulateAndParseOptions {
  /**
   * Show diffs from this account's point of view: only movements in or out of
   * it are returned. Without it, every transfer yields an OUT and an IN diff.
   */
  account?: string;
}

/** True if the transaction contains a Soroban operation and must be simulated. */
export function isSorobanTransaction(tx: Transaction): boolean {
  return tx.operations.some((op) => SOROBAN_OP_TYPES.has(op.type));
}

/** Formats an integer amount with 7 decimals (stroops) without losing precision. */
export function formatStroops(amount: bigint): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

function pushTransfer(
  diffs: BalanceDiff[],
  t: Omit<BalanceDiff, 'delta' | 'direction'> & { amount: string },
  account?: string
): void {
  const { amount, ...rest } = t;
  if (!account || t.from === account) {
    diffs.push({ ...rest, delta: `-${amount}`, direction: 'OUT' });
  }
  if (!account || t.to === account) {
    diffs.push({ ...rest, delta: `+${amount}`, direction: 'IN' });
  }
}

/** Parses a SEP-41 asset topic ("native" or "CODE:ISSUER"). */
function parseAssetTopic(name: string | undefined): { code: string; issuer?: string } | undefined {
  if (!name) return undefined;
  if (name === 'native') return { code: 'XLM' };
  const [code, issuer] = name.split(':');
  return code && issuer ? { code, issuer } : undefined;
}

function toDiagnosticEvent(ev: unknown): xdr.DiagnosticEvent {
  return typeof ev === 'string' ? xdr.DiagnosticEvent.fromXDR(ev, 'base64') : (ev as xdr.DiagnosticEvent);
}

/**
 * Runs Soroban simulation and decodes classic operations & Soroban token events
 * into human-readable balance diffs. Classic-only transactions are parsed
 * locally; RPC simulation only accepts Soroban operations.
 */
export async function simulateAndParse(
  txInput: Transaction | string,
  server: rpc.Server,
  networkPassphrase = 'Test SDF Network ; September 2015',
  options: SimulateAndParseOptions = {}
): Promise<SimulationResult> {
  const tx =
    typeof txInput === 'string'
      ? (TransactionBuilder.fromXDR(txInput, networkPassphrase) as Transaction)
      : txInput;
  const { account } = options;

  // 1. Parse classic operations
  const diffs: BalanceDiff[] = [];

  for (const op of tx.operations) {
    const source = op.source || tx.source;
    if (op.type === 'payment') {
      const asset = op.asset;
      const code = asset.isNative() ? 'XLM' : asset.getCode();
      const issuer = asset.isNative() ? undefined : asset.getIssuer();
      pushTransfer(
        diffs,
        {
          asset: issuer ? `${code}:${issuer}` : 'XLM',
          code,
          issuer,
          amount: op.amount,
          from: source,
          to: op.destination,
        },
        account
      );
    } else if (op.type === 'changeTrust' && 'getCode' in op.line) {
      const line = op.line;
      if (!account || source === account) {
        diffs.push({
          asset: `${line.getCode()}:${line.getIssuer()}`,
          code: line.getCode(),
          issuer: line.getIssuer(),
          delta: '0.0000000',
          direction: 'NEUTRAL',
          to: source,
        });
      }
    }
  }

  if (!isSorobanTransaction(tx)) {
    return {
      success: true,
      minResourceFee: '0',
      cost: { cpuInstructions: '0', memoryBytes: '0' },
      balanceDiffs: diffs,
      events: [],
    };
  }

  // 2. Run RPC simulation
  let sim: rpc.Api.SimulateTransactionResponse;
  try {
    sim = await server.simulateTransaction(tx);
  } catch (err: any) {
    throw new SimulationFailedError([err?.message || 'RPC connection error during simulation'], err);
  }

  if (rpc.Api.isSimulationError(sim)) {
    throw new SimulationFailedError([sim.error], sim);
  }

  // 3. Parse Soroban events from simulation
  const eventStrings: string[] = [];

  for (const raw of (sim as any).events ?? []) {
    let topics: unknown[];
    let data: unknown;
    let contractId: string | undefined;
    try {
      const event = toDiagnosticEvent(raw).event;
      if (event.body.type !== 'v0') continue;
      topics = event.body.v0.topics.map((t) => {
        try {
          return scValToNative(t);
        } catch {
          return '<scval>';
        }
      });
      data = scValToNative(event.body.v0.data);
      contractId = event.contractId ? StrKey.encodeContract(Buffer.from(event.contractId.value)) : undefined;
    } catch {
      continue; // Ignore unparseable diagnostic events
    }

    eventStrings.push(
      `${topics.map(String).join(' / ')}: ${JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`
    );

    // SEP-41 transfer: topics ["transfer", from, to, (asset)], data i128 or { amount, ... }
    if (topics[0] !== 'transfer' || topics.length < 3) continue;
    const rawAmount =
      typeof data === 'bigint'
        ? data
        : data && typeof data === 'object' && typeof (data as any).amount === 'bigint'
          ? ((data as any).amount as bigint)
          : undefined;
    if (rawAmount === undefined) continue;

    const parsedAsset = parseAssetTopic(typeof topics[3] === 'string' ? topics[3] : undefined);
    const code = parsedAsset?.code ?? contractId ?? 'TOKEN';
    pushTransfer(
      diffs,
      {
        asset: parsedAsset ? (parsedAsset.issuer ? `${code}:${parsedAsset.issuer}` : 'XLM') : code,
        code,
        issuer: parsedAsset?.issuer,
        contractId,
        amount: formatStroops(rawAmount),
        from: String(topics[1]),
        to: String(topics[2]),
      },
      account
    );
  }

  const txData =
    typeof (sim as any).transactionData?.build === 'function'
      ? (sim as any).transactionData.build()
      : (sim as any).transactionData;

  return {
    success: true,
    minResourceFee: sim.minResourceFee || '0',
    cost: {
      cpuInstructions: (sim as any).cost?.cpuInsns || '0',
      memoryBytes: (sim as any).cost?.memBytes || '0',
    },
    balanceDiffs: diffs,
    rawSimulation: sim,
    transactionData: txData,
    events: eventStrings,
  };
}
