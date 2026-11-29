import { describe, it, expect } from 'vitest';
import { Keypair, Account, TransactionBuilder, Networks, Operation, Asset } from '@stellar/stellar-sdk';
import { ensureTrustline, prependTrustlineIfMissing } from '../src/trustline.js';
import { InsufficientReserveError } from '../src/errors.js';

describe('Trustline Pre-flight & Prepend Middleware', () => {
  it('returns exists: true for native XLM without network calls', async () => {
    const result = await ensureTrustline(
      {
        account: Keypair.random().publicKey(),
        assetCode: 'XLM',
      },
      {}
    );

    expect(result.exists).toBe(true);
    expect(result.isNative).toBe(true);
    expect(result.canAffordTrustline).toBe(true);
  });

  it('prepends changeTrust operation when trustline is missing and account can afford reserve', () => {
    const kp = Keypair.random();
    const issuer = Keypair.random();

    const account = new Account(kp.publicKey(), '100');
    const originalTx = new TransactionBuilder(account, {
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

    expect(originalTx.operations.length).toBe(1);
    expect(originalTx.operations[0]?.type).toBe('payment');

    const checkResult = {
      exists: false,
      isNative: false,
      assetCode: 'USDC',
      assetIssuer: issuer.publicKey(),
      accountBalanceXlm: '10.0000000',
      minReserveRequiredXlm: '1.5000000',
      canAffordTrustline: true,
      deficitXlm: '0',
      trustlineOperation: Operation.changeTrust({
        asset: new Asset('USDC', issuer.publicKey()),
      }),
    };

    const modifiedTx = prependTrustlineIfMissing(originalTx, checkResult, Networks.TESTNET);
    expect(modifiedTx.operations.length).toBe(2);
    expect(modifiedTx.operations[0]?.type).toBe('changeTrust');
    expect(modifiedTx.operations[1]?.type).toBe('payment');
  });

  it('throws InsufficientReserveError when account cannot afford required reserve', () => {
    const kp = Keypair.random();
    const issuer = Keypair.random();

    const account = new Account(kp.publicKey(), '100');
    const originalTx = new TransactionBuilder(account, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: '1',
        })
      )
      .setTimeout(30)
      .build();

    const checkResult = {
      exists: false,
      isNative: false,
      assetCode: 'USDC',
      assetIssuer: issuer.publicKey(),
      accountBalanceXlm: '1.1000000',
      minReserveRequiredXlm: '1.5000000',
      canAffordTrustline: false,
      deficitXlm: '0.4000000',
      trustlineOperation: Operation.changeTrust({
        asset: new Asset('USDC', issuer.publicKey()),
      }),
    };

    expect(() => prependTrustlineIfMissing(originalTx, checkResult, Networks.TESTNET)).toThrow(
      InsufficientReserveError
    );
  });
});
