import { describe, it, expect, vi } from 'vitest';
import {
  Keypair,
  Account,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  FeeBumpTransaction,
} from '@stellar/stellar-sdk';
import { createFeeBumpTransaction, withFeeSponsorship } from '../src/fee-bump.js';
import { SponsorRejectedError } from '../src/errors.js';

describe('Fee Bump Sponsorship', () => {
  it('creates and signs a valid FeeBumpTransaction envelope', () => {
    const userKp = Keypair.random();
    const sponsorKp = Keypair.random();

    const account = new Account(userKp.publicKey(), '100');
    const innerTx = new TransactionBuilder(account, {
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

    innerTx.sign(userKp);

    const feeBump = createFeeBumpTransaction({
      innerTx,
      sponsorKeypair: sponsorKp,
      fee: '500',
      networkPassphrase: Networks.TESTNET,
    });

    expect(feeBump).toBeInstanceOf(FeeBumpTransaction);
    expect(feeBump.feeSource).toBe(sponsorKp.publicKey());
    // Total max fee = (innerOps + 1) * fee = 2 * 500 = 1000
    expect(feeBump.fee).toBe('1000');
    expect(feeBump.signatures.length).toBe(1);
  });

  it('delegates to custom sponsorSigner callback', async () => {
    const userKp = Keypair.random();
    const sponsorKp = Keypair.random();

    const account = new Account(userKp.publicKey(), '100');
    const innerTx = new TransactionBuilder(account, {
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

    innerTx.sign(userKp);

    const sponsorSigner = vi.fn().mockImplementation(async (innerXdr: string) => {
      const fb = createFeeBumpTransaction({
        innerTx: innerXdr,
        sponsorKeypair: sponsorKp,
        fee: '400',
        networkPassphrase: Networks.TESTNET,
      });
      return fb.toXDR();
    });

    const resultXdr = await withFeeSponsorship(
      innerTx.toXDR(),
      { sponsorSigner },
      Networks.TESTNET
    );

    expect(sponsorSigner).toHaveBeenCalled();
    const parsed = TransactionBuilder.fromXDR(resultXdr, Networks.TESTNET);
    expect(parsed).toBeInstanceOf(FeeBumpTransaction);
  });

  it('throws SponsorRejectedError if sponsorSigner fails or rejects', async () => {
    const sponsorSigner = vi.fn().mockRejectedValue(new Error('Sponsor balance depleted'));

    await expect(
      withFeeSponsorship('AAAA...', { sponsorSigner }, Networks.TESTNET)
    ).rejects.toThrow(SponsorRejectedError);
  });
});
