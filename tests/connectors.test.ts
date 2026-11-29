import { describe, it, expect, vi } from 'vitest';
import { Keypair, TransactionBuilder, Networks, Account, Operation, Asset } from '@stellar/stellar-sdk';
import { MockConnector } from '../src/connectors/mock.js';
import { StellarWalletsKitAdapter } from '../src/connectors/stellar-wallets-kit.js';
import { WalletRejectedError, BlueError } from '../src/errors.js';

describe('Connectors', () => {
  describe('MockConnector', () => {
    it('connects and returns address and passphrase', async () => {
      const kp = Keypair.random();
      const connector = new MockConnector({ keypair: kp });

      expect(await connector.isConnected()).toBe(false);
      const res = await connector.connect();
      expect(res.address).toBe(kp.publicKey());
      expect(res.networkPassphrase).toBe(Networks.TESTNET);
      expect(await connector.isConnected()).toBe(true);
      expect(await connector.getPublicKey()).toBe(kp.publicKey());
    });

    it('signs transaction correctly', async () => {
      const kp = Keypair.random();
      const connector = new MockConnector({ keypair: kp });
      await connector.connect();

      const account = new Account(kp.publicKey(), '100');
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

      const signedXdr = await connector.signTransaction(tx.toXDR());
      expect(signedXdr).toBeDefined();

      const parsed = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
      expect(parsed.signatures.length).toBe(1);
    });

    it('handles account change listener and emission', async () => {
      const kp1 = Keypair.random();
      const kp2 = Keypair.random();
      const connector = new MockConnector({ keypair: kp1 });
      await connector.connect();

      const listener = vi.fn();
      const unsubscribe = connector.onAccountChange(listener);

      connector.setKeypair(kp2);
      expect(listener).toHaveBeenCalledWith(kp2.publicKey());

      unsubscribe();
      connector.setKeypair(kp1);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('rejects connection when configured to reject', async () => {
      const connector = new MockConnector({ shouldRejectConnect: true });
      await expect(connector.connect()).rejects.toThrow(WalletRejectedError);
    });

    it('rejects signing when configured to reject', async () => {
      const kp = Keypair.random();
      const connector = new MockConnector({ keypair: kp, shouldRejectSign: true });
      await connector.connect();

      const account = new Account(kp.publicKey(), '100');
      const tx = new TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          Operation.payment({
            destination: Keypair.random().publicKey(),
            asset: Asset.native(),
            amount: '5',
          })
        )
        .setTimeout(30)
        .build();

      await expect(connector.signTransaction(tx.toXDR())).rejects.toThrow(WalletRejectedError);
    });
  });

  describe('StellarWalletsKitAdapter SSR Safety', () => {
    it('throws friendly BlueError when connecting in SSR environment', async () => {
      const adapter = new StellarWalletsKitAdapter();
      await expect(adapter.connect()).rejects.toThrow(BlueError);
      await expect(adapter.connect()).rejects.toThrow(/server-side environment/);
    });
  });
});
