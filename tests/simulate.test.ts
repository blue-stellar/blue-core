import { describe, it, expect, vi } from 'vitest';
import { Keypair, Account, TransactionBuilder, Networks, Operation, Asset, rpc } from '@stellar/stellar-sdk';
import { simulateAndParse } from '../src/simulate.js';
import { SimulationFailedError } from '../src/errors.js';

describe('Human-Readable XDR Simulation Parser', () => {
  it('parses classic payments into structured balance diffs', async () => {
    const senderKp = Keypair.random();
    const destKp = Keypair.random();

    const account = new Account(senderKp.publicKey(), '100');
    const tx = new TransactionBuilder(account, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: destKp.publicKey(),
          asset: Asset.native(),
          amount: '25.5000000',
        })
      )
      .setTimeout(30)
      .build();

    const mockRpcServer = {
      simulateTransaction: vi.fn().mockResolvedValue({
        id: 'sim-1',
        latestLedger: 12345,
        minResourceFee: '1000',
        cost: { cpuInsns: '100', memBytes: '50' },
        events: [],
      }),
    } as unknown as rpc.Server;

    const result = await simulateAndParse(tx, mockRpcServer, Networks.TESTNET);

    expect(result.success).toBe(true);
    expect(result.balanceDiffs.length).toBe(2);

    const outDiff = result.balanceDiffs.find((d) => d.direction === 'OUT');
    expect(outDiff).toBeDefined();
    expect(outDiff?.asset).toBe('XLM');
    expect(outDiff?.delta).toBe('-25.5000000');
    expect(outDiff?.from).toBe(senderKp.publicKey());

    const inDiff = result.balanceDiffs.find((d) => d.direction === 'IN');
    expect(inDiff).toBeDefined();
    expect(inDiff?.asset).toBe('XLM');
    expect(inDiff?.delta).toBe('+25.5000000');
    expect(inDiff?.to).toBe(destKp.publicKey());
  });

  it('throws SimulationFailedError when RPC returns simulation error', async () => {
    const senderKp = Keypair.random();
    const account = new Account(senderKp.publicKey(), '100');
    const tx = new TransactionBuilder(account, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: '10',
        })
      )
      .setTimeout(30)
      .build();

    const mockRpcServer = {
      simulateTransaction: vi.fn().mockResolvedValue({
        id: 'sim-2',
        latestLedger: 12345,
        error: 'Host function invoked invalid trap',
        events: [],
      }),
    } as unknown as rpc.Server;

    await expect(simulateAndParse(tx, mockRpcServer, Networks.TESTNET)).rejects.toThrow(
      SimulationFailedError
    );
  });
});
