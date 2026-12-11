import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  Keypair,
  Account,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  Memo,
  Contract,
  rpc,
} from '@stellar/stellar-sdk';
import { ensureTrustline, prependTrustlineIfMissing } from '../src/trustline.js';
import { InsufficientReserveError, NetworkError, AccountNotFoundError } from '../src/errors.js';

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

  it('keeps memo and time bounds when prepending', () => {
    const issuer = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '100'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
      memo: Memo.text('invoice-42'),
    })
      .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '1' }))
      .setTimeout(60)
      .build();

    const out = prependTrustlineIfMissing(tx, missing(issuer), Networks.TESTNET);
    expect(Buffer.from(out.memo.value as Uint8Array).toString()).toBe('invoice-42');
    expect(out.timeBounds).toEqual(tx.timeBounds);
    expect(out.sequence).toBe(tx.sequence);
    expect(out.fee).toBe('200');
  });

  it('refuses to add a trustline to a Soroban transaction', () => {
    const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '1'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(new Contract(Asset.native().contractId(Networks.TESTNET)).call('transfer'))
      .setTimeout(30)
      .build();
    expect(() => prependTrustlineIfMissing(tx, missing(Keypair.random().publicKey()), Networks.TESTNET)).toThrow(
      /separate transaction/
    );
  });
});

function missing(issuer: string) {
  return {
    exists: false,
    isNative: false,
    assetCode: 'USDC',
    assetIssuer: issuer,
    accountBalanceXlm: '10.0000000',
    minReserveRequiredXlm: '1.5000000',
    canAffordTrustline: true,
    deficitXlm: '0',
    trustlineOperation: Operation.changeTrust({ asset: new Asset('USDC', issuer) }),
  };
}

function accountEntry(opts: { balance: bigint; subEntries?: number; selling?: bigint; sponsoring?: number; sponsored?: number }) {
  return {
    val: {
      type: 'account',
      account: {
        balance: opts.balance,
        numSubEntries: opts.subEntries ?? 0,
        ext: {
          type: 'v1',
          v1: {
            liabilities: { buying: 0n, selling: opts.selling ?? 0n },
            ext: { type: 'v2', v2: { numSponsoring: opts.sponsoring ?? 0, numSponsored: opts.sponsored ?? 0 } },
          },
        },
      },
    },
  };
}

describe('ensureTrustline over RPC', () => {
  afterEach(() => vi.restoreAllMocks());
  const ctx = { rpcUrl: 'https://rpc.example' };
  const params = () => ({ account: Keypair.random().publicKey(), assetCode: 'USDC', assetIssuer: Keypair.random().publicKey() });

  it('detects an existing trustline', async () => {
    vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({
      entries: [accountEntry({ balance: 100_000_000n }), { val: { type: 'trustline' } }],
    } as any);
    const res = await ensureTrustline(params(), ctx);
    expect(res.exists).toBe(true);
    expect(res.trustlineOperation).toBeUndefined();
  });

  it('counts liabilities and sponsorships in the reserve', async () => {
    // 2 subentries + 1 sponsoring - 0 sponsored + 2 base + 1 new = 6 * 0.5 = 3 XLM required.
    // Balance 5 XLM but 2.5 XLM locked in selling liabilities -> 2.5 available.
    vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({
      entries: [accountEntry({ balance: 50_000_000n, subEntries: 2, selling: 25_000_000n, sponsoring: 1 })],
    } as any);
    const res = await ensureTrustline(params(), ctx);
    expect(res.exists).toBe(false);
    expect(res.minReserveRequiredXlm).toBe('3.0000000');
    expect(res.canAffordTrustline).toBe(false);
    expect(res.deficitXlm).toBe('0.5000000');
  });

  it('throws AccountNotFoundError for unfunded accounts', async () => {
    vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({ entries: [] } as any);
    await expect(ensureTrustline(params(), ctx)).rejects.toBeInstanceOf(AccountNotFoundError);
  });

  it('surfaces RPC failures instead of assuming a zero balance', async () => {
    vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockRejectedValue(new Error('503'));
    await expect(ensureTrustline(params(), ctx)).rejects.toBeInstanceOf(NetworkError);
  });

  it('treats contract accounts as not needing trustlines', async () => {
    const res = await ensureTrustline(
      { account: Asset.native().contractId(Networks.TESTNET), assetCode: 'USDC', assetIssuer: Keypair.random().publicKey() },
      ctx
    );
    expect(res.exists).toBe(true);
  });
});
