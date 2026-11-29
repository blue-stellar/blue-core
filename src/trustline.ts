import {
  Asset,
  Operation,
  Transaction,
  TransactionBuilder,
  Horizon,
  Keypair,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { InsufficientReserveError, AccountNotFoundError } from './errors.js';
import type { EnsureTrustlineParams, TrustlineCheckResult } from './types.js';

const BASE_RESERVE_XLM = 0.5;

export interface TrustlineCheckerContext {
  horizonUrl?: string;
  rpcUrl?: string;
}

/**
 * Checks whether an account has a trustline for an asset and whether it can afford
 * the 0.5 XLM base reserve required to create one.
 */
export async function ensureTrustline(
  params: EnsureTrustlineParams,
  context: TrustlineCheckerContext
): Promise<TrustlineCheckResult> {
  const { account, assetCode, assetIssuer } = params;
  const isNative = assetCode.toUpperCase() === 'XLM' || !assetIssuer;

  if (isNative) {
    return {
      exists: true,
      isNative: true,
      assetCode: 'XLM',
      accountBalanceXlm: '0',
      minReserveRequiredXlm: '0',
      canAffordTrustline: true,
      deficitXlm: '0',
    };
  }

  // Fetch account data via Horizon if available, else Soroban RPC
  let accountBalances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }> = [];
  let subentryCount = 0;
  let nativeXlmBalance = 0;

  if (context.horizonUrl) {
    const horizon = new Horizon.Server(context.horizonUrl);
    try {
      const res = await horizon.loadAccount(account);
      subentryCount = res.subentry_count;
      accountBalances = res.balances;
      const native = res.balances.find((b) => b.asset_type === 'native');
      nativeXlmBalance = native ? parseFloat(native.balance) : 0;
    } catch (err: any) {
      if (err?.response?.status === 404 || err?.status === 404) {
        throw new AccountNotFoundError(account);
      }
      throw err;
    }
  } else if (context.rpcUrl) {
    // Soroban RPC account lookup
    const rpcServer = new rpc.Server(context.rpcUrl);
    try {
      const accountId = Keypair.fromPublicKey(account).xdrAccountId();
      const accountLedgerKey = xdr.LedgerKey.account(
        new xdr.LedgerKeyAccount({ accountId })
      );
      const ledgerEntries = await rpcServer.getLedgerEntries(accountLedgerKey);
      if (!ledgerEntries.entries || ledgerEntries.entries.length === 0) {
        throw new AccountNotFoundError(account);
      }
      const entry = ledgerEntries.entries[0];
      if (entry?.val && (entry.val as any).type === 'account') {
        const acc = (entry.val as any).account;
        subentryCount = Number(acc.numSubEntries);
        const balBigInt = BigInt(acc.balance);
        nativeXlmBalance = Number(balBigInt) / 1e7;
      }
    } catch (err: any) {
      if (err instanceof AccountNotFoundError) throw err;
      // Fallback: default to 0 balance if cannot be read
      nativeXlmBalance = 0;
      subentryCount = 0;
    }
  }

  // Check if trustline already exists
  const hasTrustline = accountBalances.some(
    (b) => b.asset_code === assetCode && b.asset_issuer === assetIssuer
  );

  if (hasTrustline) {
    return {
      exists: true,
      isNative: false,
      assetCode,
      assetIssuer,
      accountBalanceXlm: nativeXlmBalance.toFixed(7),
      minReserveRequiredXlm: ((2 + subentryCount) * BASE_RESERVE_XLM).toFixed(7),
      canAffordTrustline: true,
      deficitXlm: '0',
    };
  }

  // Trustline is missing, calculate if account can afford the additional 0.5 XLM reserve
  const requiredReserveWithNewTrustline = (2 + subentryCount + 1) * BASE_RESERVE_XLM;
  const canAfford = nativeXlmBalance >= requiredReserveWithNewTrustline;
  const deficit = canAfford ? 0 : requiredReserveWithNewTrustline - nativeXlmBalance;

  const trustlineOp = Operation.changeTrust({
    asset: new Asset(assetCode, assetIssuer!),
  });

  return {
    exists: false,
    isNative: false,
    assetCode,
    assetIssuer,
    accountBalanceXlm: nativeXlmBalance.toFixed(7),
    minReserveRequiredXlm: requiredReserveWithNewTrustline.toFixed(7),
    canAffordTrustline: canAfford,
    deficitXlm: deficit.toFixed(7),
    trustlineOperation: trustlineOp,
  };
}

/**
 * Validates reserve requirements, throwing InsufficientReserveError if deficit exists,
 * and prepends Operation.changeTrust to the transaction builder if trustline is missing.
 */
export function prependTrustlineIfMissing(
  tx: Transaction,
  checkResult: TrustlineCheckResult,
  networkPassphrase: string
): Transaction {
  if (checkResult.exists || checkResult.isNative) {
    return tx;
  }

  if (!checkResult.canAffordTrustline) {
    throw new InsufficientReserveError(
      checkResult.accountBalanceXlm,
      checkResult.minReserveRequiredXlm,
      checkResult.deficitXlm
    );
  }

  if (!checkResult.trustlineOperation) {
    return tx;
  }

  const sourceAccount = tx.source;
  const envelope = tx.toEnvelope();
  const existingRawOps =
    (envelope as any).v1?.tx?.operations ||
    (envelope as any).v0?.tx?.operations ||
    [];

  const newOps = [checkResult.trustlineOperation, ...existingRawOps];

  const txBuilder = new TransactionBuilder(
    {
      accountId: () => sourceAccount,
      sequenceNumber: () => (BigInt(tx.sequence) - 1n).toString(),
      incrementSequenceNumber: () => {},
    },
    {
      fee: (parseInt(tx.fee, 10) + 100).toString(),
      networkPassphrase,
      timebounds: tx.timeBounds
        ? {
            minTime: parseInt(tx.timeBounds.minTime, 10),
            maxTime: parseInt(tx.timeBounds.maxTime, 10),
          }
        : undefined,
    }
  );

  for (const op of newOps) {
    txBuilder.addOperation(op);
  }

  return txBuilder.build();
}
