import {
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
  scValToNative,
} from '@stellar/stellar-sdk';
import { SimulationFailedError } from './errors.js';
import type { BalanceDiff, SimulationResult } from './types.js';

/**
 * Runs Soroban simulation and decodes classic operations & Soroban token events
 * into human-readable balance diffs.
 */
export async function simulateAndParse(
  txInput: Transaction | string,
  server: rpc.Server,
  networkPassphrase = 'Test SDF Network ; September 2015'
): Promise<SimulationResult> {
  const tx =
    typeof txInput === 'string'
      ? (TransactionBuilder.fromXDR(txInput, networkPassphrase) as Transaction)
      : txInput;

  // 1. Parse classic operations
  const diffs: BalanceDiff[] = [];

  for (const op of tx.operations) {
    if (op.type === 'payment') {
      const paymentOp = op as any;
      const assetStr = paymentOp.asset.isNative()
        ? 'XLM'
        : `${paymentOp.asset.getCode()}:${paymentOp.asset.getIssuer()}`;
      const code = paymentOp.asset.isNative() ? 'XLM' : paymentOp.asset.getCode();
      const issuer = paymentOp.asset.isNative() ? undefined : paymentOp.asset.getIssuer();
      const amount = paymentOp.amount;
      const sender = op.source || tx.source;

      diffs.push({
        asset: assetStr,
        code,
        issuer,
        delta: `-${amount}`,
        direction: 'OUT',
        from: sender,
        to: paymentOp.destination,
      });

      diffs.push({
        asset: assetStr,
        code,
        issuer,
        delta: `+${amount}`,
        direction: 'IN',
        from: sender,
        to: paymentOp.destination,
      });
    } else if (op.type === 'changeTrust') {
      const changeTrustOp = op as any;
      const asset = changeTrustOp.line;
      const assetStr = `${asset.getCode()}:${asset.getIssuer()}`;
      diffs.push({
        asset: assetStr,
        code: asset.getCode(),
        issuer: asset.getIssuer(),
        delta: '0.00',
        direction: 'NEUTRAL',
        to: op.source || tx.source,
      });
    }
  }

  // 2. Run RPC simulation
  let sim: rpc.Api.SimulateTransactionResponse;
  try {
    sim = await server.simulateTransaction(tx);
  } catch (err: any) {
    throw new SimulationFailedError([err?.message || 'RPC connection error during simulation'], err);
  }

  if (rpc.Api.isSimulationError(sim)) {
    const errorDetails = [sim.error];
    throw new SimulationFailedError(errorDetails, sim);
  }

  // 3. Parse Soroban events from simulation
  const rawEvents = (sim as any).events || [];
  const eventStrings: string[] = [];

  for (const ev of rawEvents) {
    try {
      const eventXdr: any =
        typeof ev === 'string' ? xdr.DiagnosticEvent.fromXDR(ev, 'base64') : ev;
      const contractEvent = eventXdr.event;
      const bodyV0 = contractEvent?.body?.v0 || contractEvent?.body?.value;

      if (bodyV0) {
        const rawTopics: any[] = bodyV0.topics || [];
        const topics = rawTopics.map((t) => {
          try {
            return String(scValToNative(t));
          } catch {
            return '<scval>';
          }
        });
        const dataVal = bodyV0.data ? scValToNative(bodyV0.data) : null;
        eventStrings.push(`${topics.join(' / ')}: ${JSON.stringify(dataVal)}`);

        // Check if topic indicates token transfer: ["transfer", from, to]
        if (topics[0]?.toLowerCase() === 'transfer' && topics.length >= 3) {
          const from = topics[1];
          const to = topics[2];
          const rawAmount = typeof dataVal === 'bigint' ? dataVal.toString() : String(dataVal);
          const formattedAmount = (Number(rawAmount) / 1e7).toFixed(7);

          diffs.push({
            asset: 'TOKEN',
            code: 'TOKEN',
            delta: `-${formattedAmount}`,
            direction: 'OUT',
            from,
            to,
          });

          diffs.push({
            asset: 'TOKEN',
            code: 'TOKEN',
            delta: `+${formattedAmount}`,
            direction: 'IN',
            from,
            to,
          });
        }
      }
    } catch {
      // Ignore unparseable individual diagnostic event
    }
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
