import {
  rpc,
  Horizon,
  Networks,
  TransactionBuilder,
  Transaction,
} from '@stellar/stellar-sdk';
import {
  ConnectorNotFoundError,
  WalletRejectedError,
  BlueError,
  NetworkError,
  SimulationFailedError,
} from './errors.js';
import type {
  BlueClientConfig,
  BlueConnector,
  AccountState,
  EnsureTrustlineParams,
  TrustlineCheckResult,
  SimulationResult,
  SendTransactionParams,
  SendTransactionResult,
  FeeSponsorshipOptions,
} from './types.js';
import { ensureTrustline, prependTrustlineIfMissing } from './trustline.js';
import { withFeeSponsorship } from './fee-bump.js';
import { simulateAndParse, isSorobanTransaction } from './simulate.js';

const DEFAULT_CONFIRMATION_TIMEOUT_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;

export class BlueClient {
  private config: BlueClientConfig;
  private connectors: Map<string, BlueConnector> = new Map();
  private activeConnector?: BlueConnector;
  private activeAccount?: AccountState;
  private rpcServer: rpc.Server;
  private horizonServer?: Horizon.Server;

  constructor(config: BlueClientConfig) {
    this.config = {
      networkPassphrase: Networks.TESTNET,
      ...config,
    };

    this.rpcServer = new rpc.Server(this.config.rpcUrl);

    if (this.config.horizonUrl) {
      this.horizonServer = new Horizon.Server(this.config.horizonUrl);
    }

    if (config.connectors) {
      for (const connector of config.connectors) {
        this.registerConnector(connector);
      }
    }
  }

  getRpc(): rpc.Server {
    return this.rpcServer;
  }

  getHorizon(): Horizon.Server | undefined {
    return this.horizonServer;
  }

  getNetworkPassphrase(): string {
    return this.config.networkPassphrase || Networks.TESTNET;
  }

  registerConnector(connector: BlueConnector): void {
    this.connectors.set(connector.id, connector);
    if (!this.activeConnector && (!this.config.defaultConnectorId || this.config.defaultConnectorId === connector.id)) {
      this.activeConnector = connector;
    }
  }

  getConnectors(): BlueConnector[] {
    return Array.from(this.connectors.values());
  }

  getConnector(id: string): BlueConnector | undefined {
    return this.connectors.get(id);
  }

  getActiveConnector(): BlueConnector | undefined {
    return this.activeConnector;
  }

  getAccount(): AccountState | undefined {
    return this.activeAccount;
  }

  async connect(connectorId?: string): Promise<AccountState> {
    const targetId = connectorId || this.activeConnector?.id || this.config.defaultConnectorId;
    if (!targetId) {
      throw new ConnectorNotFoundError('No connector ID provided and no default connector registered.');
    }

    const connector = this.connectors.get(targetId);
    if (!connector) {
      throw new ConnectorNotFoundError(targetId);
    }

    const connection = await connector.connect();
    this.activeConnector = connector;

    const accountType = connector.type === 'passkey' ? 'smart-passkey' : 'classic';

    this.activeAccount = {
      address: connection.address,
      accountType,
      isConnected: true,
      connectorId: connector.id,
      networkPassphrase: connection.networkPassphrase || this.getNetworkPassphrase(),
    };

    if (connector.onAccountChange) {
      connector.onAccountChange((newAddress) => {
        if (this.activeAccount) {
          this.activeAccount = {
            ...this.activeAccount,
            address: newAddress,
          };
        }
      });
    }

    return this.activeAccount;
  }

  async disconnect(): Promise<void> {
    if (this.activeConnector) {
      await this.activeConnector.disconnect();
    }
    this.activeAccount = undefined;
  }

  async ensureTrustline(params: EnsureTrustlineParams): Promise<TrustlineCheckResult> {
    return ensureTrustline(params, {
      horizonUrl: this.config.horizonUrl,
      rpcUrl: this.config.rpcUrl,
    });
  }

  async simulate(tx: Transaction | string): Promise<SimulationResult> {
    return simulateAndParse(tx, this.rpcServer, this.getNetworkPassphrase(), {
      account: this.activeAccount?.address,
    });
  }

  async withFeeSponsorship(
    innerTxXdr: string,
    options?: FeeSponsorshipOptions
  ): Promise<string> {
    const sponsorshipOpts: FeeSponsorshipOptions = {
      sponsorUrl: options?.sponsorUrl || this.config.sponsorUrl,
      sponsorSigner: options?.sponsorSigner || this.config.sponsorSigner,
      sponsorHeaders: options?.sponsorHeaders || this.config.sponsorHeaders,
    };
    return withFeeSponsorship(innerTxXdr, sponsorshipOpts, this.getNetworkPassphrase());
  }

  async sendTransaction(params: SendTransactionParams): Promise<SendTransactionResult> {
    const connector = this.activeConnector;
    if (!connector) {
      throw new WalletRejectedError('No wallet connector is currently active. Call connect() first.');
    }
    const passphrase = this.getNetworkPassphrase();

    const parsed = TransactionBuilder.fromXDR(params.xdr, passphrase);
    if (!(parsed instanceof Transaction)) {
      throw new BlueError('sendTransaction expects an inner transaction, not a fee-bump envelope.', 'INVALID_TRANSACTION');
    }
    let tx = parsed;

    // 1. Pre-flight trustline resolution if requested
    if (params.autoPrependTrustline) {
      const checkResult = await this.ensureTrustline({
        account: tx.source,
        assetCode: params.autoPrependTrustline.assetCode,
        assetIssuer: params.autoPrependTrustline.assetIssuer,
      });
      tx = prependTrustlineIfMissing(tx, checkResult, passphrase);
    }

    const isSoroban = isSorobanTransaction(tx);
    const isPasskey = connector.type === 'passkey';
    const shouldSponsor =
      params.sponsor === true ||
      typeof params.sponsor === 'object' ||
      (params.sponsor !== false && (!!this.config.sponsorUrl || !!this.config.sponsorSigner));

    if (isPasskey && !shouldSponsor) {
      // A contract account cannot sign the envelope; a relayer must be its source.
      throw new BlueError(
        'Passkey accounts need fee sponsorship: configure sponsorUrl or sponsorSigner with a relayer ' +
          'that signs as the transaction source.',
        'PASSKEY_REQUIRES_SPONSOR'
      );
    }

    // 2. Simulate, extract balance diffs, and apply Soroban resources/auth/fees
    let balanceDiffs: SimulationResult['balanceDiffs'] = [];
    if (!params.skipSimulation) {
      const sim = await simulateAndParse(tx, this.rpcServer, passphrase, {
        account: this.activeAccount?.address,
      });
      balanceDiffs = sim.balanceDiffs;
      if (isSoroban && sim.rawSimulation) {
        tx = rpc.assembleTransaction(tx, sim.rawSimulation).build();
      }
    }

    // 3. Sign with active connector. Wallets sign the envelope; passkeys sign
    //    their Soroban auth entries, after which resources are re-estimated
    //    because __check_auth adds cost.
    let signedInnerXdr = await connector.signTransaction(tx.toXDR(), { networkPassphrase: passphrase });
    if (isPasskey && isSoroban) {
      const signedTx = TransactionBuilder.fromXDR(signedInnerXdr, passphrase) as Transaction;
      const resim = await this.rpcServer.simulateTransaction(signedTx);
      if (rpc.Api.isSimulationError(resim)) {
        throw new SimulationFailedError([resim.error], resim);
      }
      signedInnerXdr = rpc.assembleTransaction(signedTx, resim).build().toXDR();
    }

    // 4. Fee-bump sponsorship if enabled
    let finalTxXdr = signedInnerXdr;
    if (shouldSponsor) {
      const sponsorOpts = typeof params.sponsor === 'object' ? params.sponsor : undefined;
      finalTxXdr = await this.withFeeSponsorship(signedInnerXdr, sponsorOpts);
    }

    // 5. Submit transaction to RPC
    const finalTx = TransactionBuilder.fromXDR(finalTxXdr, passphrase);
    const sendResponse = await this.rpcServer.sendTransaction(finalTx);

    if (sendResponse.status === 'ERROR') {
      const errMsg = sendResponse.errorResult?.toXDR('base64') || 'Unknown error';
      throw new BlueError(`Transaction submission failed: ${errMsg}`, 'SUBMISSION_FAILED', sendResponse);
    }
    if (sendResponse.status === 'TRY_AGAIN_LATER') {
      throw new NetworkError('The network is congested and did not accept the transaction. Try again.', sendResponse);
    }
    // PENDING and DUPLICATE both mean the transaction is in flight.

    // 6. Poll for ledger finality
    const txHash = sendResponse.hash;
    let status: SendTransactionResult['status'] = 'PENDING';
    let ledger: number | undefined;
    let resultMetaXdr: string | undefined;

    const timeoutMs = params.timeoutMs ?? this.config.confirmationTimeoutMs ?? DEFAULT_CONFIRMATION_TIMEOUT_MS;
    const pollMs = this.config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const txStatus = await this.rpcServer.getTransaction(txHash);
      if (txStatus.status === 'SUCCESS' || txStatus.status === 'FAILED') {
        status = txStatus.status;
        ledger = txStatus.ledger;
        resultMetaXdr = txStatus.resultMetaXdr?.toXDR('base64');
        break;
      }
      if (Date.now() + pollMs > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }

    return {
      status,
      hash: txHash,
      ledger,
      balanceDiffs,
      envelopeXdr: finalTxXdr,
      resultMetaXdr,
    };
  }
}
