import {
  Asset,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  Horizon,
  Keypair,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { InsufficientReserveError, AccountNotFoundError, NetworkError, BlueError } from './errors.js';
import { formatStroops, isSorobanTransaction } from './simulate.js';
import type { EnsureTrustlineParams, TrustlineCheckResult } from './types.js';

/** Current network base reserve: 0.5 XLM. */
export const DEFAULT_BASE_RESERVE_STROOPS = 5_000_000n;

export interface TrustlineCheckerContext {
  horizonUrl?: string;
  rpcUrl?: string;
  /** Override the base reserve if the network changes it. */
  baseReserveStroops?: bigint;
}

interface AccountReserveState {
  balance: bigint;
  sellingLiabilities: bigint;
  numSubEntries: number;
  numSponsoring: number;
  numSponsored: number;
  hasTrustline: boolean;
}

/** Parses a decimal XLM amount ("12.3456789") into stroops. */
function toStroops(amount: string): bigint {
  const [whole = '0', frac = ''] = amount.split('.');
  return BigInt(whole) * 10_000_000n + BigInt((frac + '0000000').slice(0, 7));
}

async function loadFromHorizon(
  horizonUrl: string,
  account: string,
  asset: Asset
): Promise<AccountReserveState> {
  let res: Horizon.AccountResponse;
  try {
    res = await new Horizon.Server(horizonUrl).loadAccount(account);
  } catch (err: any) {
    if (err?.response?.status === 404 || err?.status === 404) {
      throw new AccountNotFoundError(account);
    }
    throw new NetworkError(`Failed to load account ${account} from Horizon: ${err?.message || err}`, err);
  }

  const native = res.balances.find((b) => b.asset_type === 'native');
  return {
    balance: native ? toStroops(native.balance) : 0n,
    sellingLiabilities: native && 'selling_liabilities' in native ? toStroops(native.selling_liabilities) : 0n,
    numSubEntries: res.subentry_count,
    numSponsoring: res.num_sponsoring ?? 0,
    numSponsored: res.num_sponsored ?? 0,
    hasTrustline: res.balances.some(
      (b: any) => b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer()
    ),
  };
}

async function loadFromRpc(rpcUrl: string, account: string, asset: Asset): Promise<AccountReserveState> {
  const accountId = Keypair.fromPublicKey(account).xdrAccountId();
  const accountKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
  const trustlineKey = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId, asset: asset.toTrustLineXDRObject() })
  );

  let res: rpc.Api.GetLedgerEntriesResponse;
  try {
    res = await new rpc.Server(rpcUrl).getLedgerEntries(accountKey, trustlineKey);
  } catch (err: any) {
    throw new NetworkError(`Failed to load account ${account} from RPC: ${err?.message || err}`, err);
  }

  const accountData = res.entries.find((e) => e.val.type === 'account')?.val;
  if (!accountData || accountData.type !== 'account') {
    throw new AccountNotFoundError(account);
  }
  const entry = accountData.account;

  let sellingLiabilities = 0n;
  let numSponsoring = 0;
  let numSponsored = 0;
  if (entry.ext.type === 'v1') {
    sellingLiabilities = entry.ext.v1.liabilities.selling;
    if (entry.ext.v1.ext.type === 'v2') {
      numSponsoring = entry.ext.v1.ext.v2.numSponsoring;
      numSponsored = entry.ext.v1.ext.v2.numSponsored;
    }
  }

  return {
    balance: entry.balance,
    sellingLiabilities,
    numSubEntries: entry.numSubEntries,
    numSponsoring,
    numSponsored,
    hasTrustline: res.entries.some((e) => e.val.type === 'trustline'),
  };
}

/**
 * Checks whether an account has a trustline for an asset and whether it can afford
 * the base reserve required to create one.
 *
 * Contract (C...) accounts hold Stellar Asset Contract balances without trustlines,
 * so they always report `exists: true`.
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

  if (StrKey.isValidContract(account)) {
    return {
      exists: true,
      isNative: false,
      assetCode,
      assetIssuer,
      accountBalanceXlm: '0',
      minReserveRequiredXlm: '0',
      canAffordTrustline: true,
      deficitXlm: '0',
    };
  }

  const asset = new Asset(assetCode, assetIssuer);
  let state: AccountReserveState;
  if (context.horizonUrl) {
    state = await loadFromHorizon(context.horizonUrl, account, asset);
  } else if (context.rpcUrl) {
    state = await loadFromRpc(context.rpcUrl, account, asset);
  } else {
    throw new BlueError('ensureTrustline needs a horizonUrl or rpcUrl.', 'CONFIG_ERROR');
  }

  const baseReserve = context.baseReserveStroops ?? DEFAULT_BASE_RESERVE_STROOPS;
  const reserveEntries = (extra: number) =>
    BigInt(2 + state.numSubEntries + state.numSponsoring - state.numSponsored + extra);
  const available = state.balance - state.sellingLiabilities;

  if (state.hasTrustline) {
    return {
      exists: true,
      isNative: false,
      assetCode,
      assetIssuer,
      accountBalanceXlm: formatStroops(state.balance),
      minReserveRequiredXlm: formatStroops(reserveEntries(0) * baseReserve),
      canAffordTrustline: true,
      deficitXlm: '0',
    };
  }

  // Trustline is missing: can the account lock one more base reserve?
  const required = reserveEntries(1) * baseReserve;
  const canAfford = available >= required;

  return {
    exists: false,
    isNative: false,
    assetCode,
    assetIssuer,
    accountBalanceXlm: formatStroops(state.balance),
    minReserveRequiredXlm: formatStroops(required),
    canAffordTrustline: canAfford,
    deficitXlm: formatStroops(canAfford ? 0n : required - available),
    trustlineOperation: Operation.changeTrust({ asset, source: account }),
  };
}

/**
 * Validates reserve requirements, throwing InsufficientReserveError if deficit exists,
 * and prepends Operation.changeTrust to the transaction if the trustline is missing.
 * Memo, preconditions and per-operation fee are preserved.
 */
export function prependTrustlineIfMissing(
  tx: Transaction,
  checkResult: TrustlineCheckResult,
  networkPassphrase: string
): Transaction {
  if (checkResult.exists || checkResult.isNative || !checkResult.trustlineOperation) {
    return tx;
  }

  if (!checkResult.canAffordTrustline) {
    throw new InsufficientReserveError(
      checkResult.accountBalanceXlm,
      checkResult.minReserveRequiredXlm,
      checkResult.deficitXlm
    );
  }

  if (isSorobanTransaction(tx)) {
    // Soroban transactions may only contain a single operation.
    throw new BlueError(
      `Cannot add a ${checkResult.assetCode} trustline to a Soroban transaction. ` +
        'Submit Operation.changeTrust in a separate transaction first.',
      'TRUSTLINE_REQUIRES_SEPARATE_TX'
    );
  }

  const opCount = Math.max(tx.operations.length, 1);
  const feePerOp = (BigInt(tx.fee) / BigInt(opCount)).toString();
  const builder = TransactionBuilder.cloneFrom(tx, { fee: feePerOp, networkPassphrase });
  const existingOps = (tx.toEnvelope() as xdr.TransactionEnvelopeTx).v1.tx.operations;
  builder.clearOperations();
  builder.addOperation(checkResult.trustlineOperation);
  for (const op of existingOps) builder.addOperation(op);
  return builder.build();
}
