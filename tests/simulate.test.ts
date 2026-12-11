import { describe, it, expect, vi } from 'vitest';
import {
  Keypair,
  Account,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  Contract,
  Address,
  xdr,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { simulateAndParse, formatStroops } from '../src/simulate.js';
import { SimulationFailedError } from '../src/errors.js';

const SAC = Asset.native().contractId(Networks.TESTNET);

function transferEvent(from: string, to: string, amount: bigint, assetTopic?: string) {
  const topics = [
    nativeToScVal('transfer', { type: 'symbol' }),
    nativeToScVal(from, { type: 'address' }),
    nativeToScVal(to, { type: 'address' }),
  ];
  if (assetTopic) topics.push(nativeToScVal(assetTopic));
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: true,
    event: new xdr.ContractEvent({
      ext: (xdr.ExtensionPoint as any).v0(),
      contractId: (Address.fromString(SAC).toScAddress() as xdr.ScAddressContract).contractId,
      type: xdr.ContractEventType.contract,
      body: xdr.ContractEventBody.v0(
        new xdr.ContractEventV0({ topics, data: nativeToScVal(amount, { type: 'i128' }) })
      ),
    }),
  });
}

function sorobanTx(source: string) {
  return new TransactionBuilder(new Account(source, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(SAC).call('transfer'))
    .setTimeout(30)
    .build();
}

describe('Human-Readable XDR Simulation Parser', () => {
  it('decodes SEP-41 transfer events without losing precision', async () => {
    const from = Keypair.random().publicKey();
    const to = Keypair.random().publicKey();
    const event = transferEvent(from, to, 12345678901234567890n, 'native');
    const server = {
      simulateTransaction: vi.fn().mockResolvedValue({ latestLedger: 1, minResourceFee: '1', events: [event] }),
    } as unknown as rpc.Server;

    const result = await simulateAndParse(sorobanTx(from), server, Networks.TESTNET);

    expect(result.balanceDiffs).toEqual([
      expect.objectContaining({ asset: 'XLM', contractId: SAC, delta: '-1234567890123.4567890', direction: 'OUT', from, to }),
      expect.objectContaining({ asset: 'XLM', contractId: SAC, delta: '+1234567890123.4567890', direction: 'IN', from, to }),
    ]);
    expect(result.events).toHaveLength(1);
  });

  it('decodes base64 events and falls back to the contract id for the asset', async () => {
    const from = Keypair.random().publicKey();
    const event = transferEvent(from, Keypair.random().publicKey(), 10_000_000n);
    const server = {
      simulateTransaction: vi.fn().mockResolvedValue({ latestLedger: 1, events: [event.toXDR('base64')] }),
    } as unknown as rpc.Server;

    const result = await simulateAndParse(sorobanTx(from), server, Networks.TESTNET);
    expect(result.balanceDiffs[0]).toMatchObject({ asset: SAC, code: SAC, delta: '-1.0000000' });
  });

  it('returns only the connected account\'s side when an account is given', async () => {
    const me = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(me, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '5' }))
      .setTimeout(30)
      .build();

    const result = await simulateAndParse(tx, {} as rpc.Server, Networks.TESTNET, { account: me });
    expect(result.balanceDiffs).toEqual([expect.objectContaining({ delta: '-5.0000000', direction: 'OUT' })]);
  });

  it('formats stroop amounts exactly', () => {
    expect(formatStroops(0n)).toBe('0.0000000');
    expect(formatStroops(1n)).toBe('0.0000001');
    expect(formatStroops(-25_5000000n)).toBe('-25.5000000');
  });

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
    // Classic-only transactions are not sent to RPC, which rejects them.
    expect(mockRpcServer.simulateTransaction).not.toHaveBeenCalled();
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
      .addOperation(new Contract(SAC).call('transfer'))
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
