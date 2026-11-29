import { describe, it, expect, vi } from 'vitest';
import { Keypair, Account, TransactionBuilder, Networks, Operation, Asset } from '@stellar/stellar-sdk';
import { BlueClient } from '../src/client.js';
import { MockConnector } from '../src/connectors/mock.js';
import { ConnectorNotFoundError } from '../src/errors.js';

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
});
