import { describe, it, expect, vi } from 'vitest';
import {
  Keypair,
  Account,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  Contract,
  SorobanDataBuilder,
  Transaction,
  xdr,
} from '@stellar/stellar-sdk';
import { BlueClient } from '../src/client.js';
import { MockConnector } from '../src/connectors/mock.js';
import { ConnectorNotFoundError, NetworkError } from '../src/errors.js';

describe('BlueClient', () => {
  it('registers connectors and manages active connector', () => {
    const connector = new MockConnector({ id: 'mock-1' });
    const client = new BlueClient({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      connectors: [connector],
    });

    expect(client.getConnectors().length).toBe(1);
    expect(client.getConnector('mock-1')).toBe(connector);
    expect(client.getActiveConnector()).toBe(connector);
  });

  it('throws ConnectorNotFoundError when connecting without valid connector', async () => {
    const client = new BlueClient({
      rpcUrl: 'https://soroban-testnet.stellar.org',
    });

    await expect(client.connect('non-existent')).rejects.toThrow(ConnectorNotFoundError);
  });

  it('connects, tracks account state, and disconnects', async () => {
    const kp = Keypair.random();
    const connector = new MockConnector({ id: 'mock-test', keypair: kp });
    const client = new BlueClient({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      connectors: [connector],
    });

    const account = await client.connect('mock-test');
    expect(account.address).toBe(kp.publicKey());
    expect(account.isConnected).toBe(true);
    expect(client.getAccount()?.address).toBe(kp.publicKey());

    await client.disconnect();
    expect(client.getAccount()).toBeUndefined();
  });

  it('orchestrates transaction signing and fee bump sponsorship', async () => {
    const userKp = Keypair.random();
    const sponsorKp = Keypair.random();
    const connector = new MockConnector({ id: 'wallet', keypair: userKp });

    const client = new BlueClient({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      connectors: [connector],
      sponsorSigner: async (innerXdr) => {
        const { createFeeBumpTransaction } = await import('../src/fee-bump.js');
        const fb = createFeeBumpTransaction({
          innerTx: innerXdr,
          sponsorKeypair: sponsorKp,
          networkPassphrase: Networks.TESTNET,
        });
        return fb.toXDR();
      },
    });

    // Mock RPC methods
    const rpcServer = client.getRpc();
    rpcServer.simulateTransaction = vi.fn().mockResolvedValue({
      id: 'sim-1',
      latestLedger: 100,
      minResourceFee: '100',
      events: [],
    });
    rpcServer.sendTransaction = vi.fn().mockResolvedValue({
      status: 'PENDING',
      hash: 'mock-hash-1234',
    });
    rpcServer.getTransaction = vi.fn().mockResolvedValue({
      status: 'SUCCESS',
      ledger: 101,
      resultMetaXdr: undefined,
    });

    await client.connect();

    const account = new Account(userKp.publicKey(), '100');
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

    const res = await client.sendTransaction({
      xdr: tx.toXDR(),
      sponsor: true,
    });

    expect(res.status).toBe('SUCCESS');
    expect(res.hash).toBe('mock-hash-1234');
    expect(res.ledger).toBe(101);
  });

  async function setup(opts: { type?: 'passkey' } = {}) {
    const kp = Keypair.random();
    const connector = new MockConnector({ id: 'wallet', keypair: kp });
    if (opts.type) (connector as any).type = opts.type;
    const signSpy = vi.spyOn(connector, 'signTransaction');
    const client = new BlueClient({ rpcUrl: 'https://rpc.example', connectors: [connector], pollIntervalMs: 1 });
    const rpcServer = client.getRpc();
    rpcServer.simulateTransaction = vi.fn().mockResolvedValue({
      _parsed: true,
      id: 'sim',
      latestLedger: 100,
      minResourceFee: '5000',
      transactionData: new SorobanDataBuilder().setResourceFee(5000),
      result: { auth: [], retval: xdr.ScVal.scvVoid() },
      events: [],
      cost: { cpuInsns: '1', memBytes: '1' },
    });
    rpcServer.sendTransaction = vi.fn().mockResolvedValue({ status: 'PENDING', hash: 'h' });
    rpcServer.getTransaction = vi.fn().mockResolvedValue({ status: 'SUCCESS', ledger: 101 });
    await client.connect('wallet');
    return { kp, client, rpcServer, signSpy };
  }

  const sorobanXdr = (source: string) =>
    new TransactionBuilder(new Account(source, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
      .addOperation(new Contract(Asset.native().contractId(Networks.TESTNET)).call('transfer'))
      .setTimeout(30)
      .build()
      .toXDR();

  const paymentXdr = (source: string) =>
    new TransactionBuilder(new Account(source, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '1' }))
      .setTimeout(30)
      .build()
      .toXDR();

  it('applies simulated resources and fees to Soroban transactions before signing', async () => {
    const { kp, client, signSpy } = await setup();
    await client.sendTransaction({ xdr: sorobanXdr(kp.publicKey()) });

    const signed = TransactionBuilder.fromXDR(signSpy.mock.calls[0]![0], Networks.TESTNET) as Transaction;
    expect(BigInt(signed.fee)).toBe(5100n);
    expect((signed.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.ext.type).toBe('sorobanData');
  });

  it('does not send classic transactions to RPC simulation', async () => {
    const { kp, client, rpcServer } = await setup();
    const res = await client.sendTransaction({ xdr: paymentXdr(kp.publicKey()) });
    expect(rpcServer.simulateTransaction).not.toHaveBeenCalled();
    expect(res.balanceDiffs).toEqual([expect.objectContaining({ direction: 'OUT', delta: '-1.0000000' })]);
  });

  it('raises NetworkError when the network asks to try again later', async () => {
    const { kp, client, rpcServer } = await setup();
    rpcServer.sendTransaction = vi.fn().mockResolvedValue({ status: 'TRY_AGAIN_LATER', hash: 'h' });
    await expect(client.sendTransaction({ xdr: paymentXdr(kp.publicKey()) })).rejects.toBeInstanceOf(NetworkError);
  });

  it('keeps polling a DUPLICATE submission and returns PENDING after the timeout', async () => {
    const { kp, client, rpcServer } = await setup();
    rpcServer.sendTransaction = vi.fn().mockResolvedValue({ status: 'DUPLICATE', hash: 'h' });
    rpcServer.getTransaction = vi.fn().mockResolvedValue({ status: 'NOT_FOUND' });
    const res = await client.sendTransaction({ xdr: paymentXdr(kp.publicKey()), timeoutMs: 20 });
    expect(res.status).toBe('PENDING');
    expect((rpcServer.getTransaction as any).mock.calls.length).toBeGreaterThan(1);
  });

  it('requires a sponsor for passkey accounts', async () => {
    const { kp, client } = await setup({ type: 'passkey' });
    await expect(client.sendTransaction({ xdr: sorobanXdr(kp.publicKey()) })).rejects.toMatchObject({
      code: 'PASSKEY_REQUIRES_SPONSOR',
    });
  });
});
