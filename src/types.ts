import type { rpc, xdr } from '@stellar/stellar-sdk';

export type StellarNetwork = 'TESTNET' | 'PUBLIC' | 'FUTURENET' | 'STANDALONE' | string;

export interface BlueConnector {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly type: 'extension' | 'passkey' | 'hardware' | 'custom';

  connect(): Promise<{ address: string; networkPassphrase?: string }>;
  disconnect(): Promise<void>;
  isConnected(): Promise<boolean>;
  getPublicKey(): Promise<string>;
  signTransaction(xdr: string, opts?: { networkPassphrase?: string }): Promise<string>;
  signAuthEntry(entryXdr: string, opts?: { networkPassphrase?: string }): Promise<string>;
  onAccountChange?(callback: (address: string) => void): () => void;
}

export interface AccountState {
  address: string;
  accountType: 'classic' | 'smart-passkey' | 'custom';
  isConnected: boolean;
  connectorId: string;
  networkPassphrase: string;
}

export interface EnsureTrustlineParams {
  account: string;
  assetCode: string;
  assetIssuer?: string;
}

export interface TrustlineCheckResult {
  exists: boolean;
  isNative: boolean;
  assetCode: string;
  assetIssuer?: string;
  accountBalanceXlm: string;
  minReserveRequiredXlm: string;
  canAffordTrustline: boolean;
  deficitXlm: string;
  trustlineOperation?: xdr.Operation;
}

export interface BalanceDiff {
  asset: string;
  code: string;
  issuer?: string;
  delta: string;
  direction: 'IN' | 'OUT' | 'NEUTRAL';
  /** Token contract (C...) that emitted the transfer, for Soroban token movements. */
  contractId?: string;
  from?: string;
  to?: string;
}

export interface SimulationResult {
  success: boolean;
  minResourceFee: string;
  cost: {
    cpuInstructions: string;
    memoryBytes: string;
  };
  balanceDiffs: BalanceDiff[];
  /** Absent for classic-only transactions, which are not sent to RPC. */
  rawSimulation?: rpc.Api.SimulateTransactionResponse;
  transactionData?: xdr.SorobanTransactionData;
  events?: string[];
}

export interface FeeSponsorshipOptions {
  sponsorUrl?: string;
  sponsorSigner?: (innerTxXdr: string) => Promise<string>;
  sponsorHeaders?: Record<string, string>;
}

export interface BlueClientConfig {
  rpcUrl: string;
  networkPassphrase?: string;
  network?: StellarNetwork;
  horizonUrl?: string;
  sponsorUrl?: string;
  sponsorSigner?: (innerTxXdr: string) => Promise<string>;
  sponsorHeaders?: Record<string, string>;
  connectors?: BlueConnector[];
  defaultConnectorId?: string;
  /** How long sendTransaction waits for a result before returning PENDING. Default 60000. */
  confirmationTimeoutMs?: number;
  /** Delay between getTransaction polls. Default 1000. */
  pollIntervalMs?: number;
}

export interface SendTransactionParams {
  xdr: string;
  autoPrependTrustline?: {
    assetCode: string;
    assetIssuer: string;
  };
  sponsor?: boolean | FeeSponsorshipOptions;
  /**
   * Skip simulation. Soroban transactions must then already be prepared
   * (footprint, resource fee and auth applied).
   */
  skipSimulation?: boolean;
  /** Overrides confirmationTimeoutMs for this transaction. */
  timeoutMs?: number;
}

export interface SendTransactionResult {
  /** PENDING means the transaction was accepted but not seen in a ledger before the timeout. */
  status: 'SUCCESS' | 'FAILED' | 'PENDING';
  hash: string;
  ledger?: number;
  balanceDiffs: BalanceDiff[];
  envelopeXdr: string;
  resultMetaXdr?: string;
}
