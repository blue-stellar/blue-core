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
import { simulateAndParse } from './simulate.js';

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
    return simulateAndParse(tx, this.rpcServer, this.getNetworkPassphrase());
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
    if (!this.activeConnector) {
      throw new WalletRejectedError('No wallet connector is currently active. Call connect() first.');
    }

    let tx = TransactionBuilder.fromXDR(params.xdr, this.getNetworkPassphrase()) as Transaction;

    // 1. Pre-flight trustline resolution if requested
    if (params.autoPrependTrustline) {
      const checkResult = await this.ensureTrustline({
        account: tx.source,
        assetCode: params.autoPrependTrustline.assetCode,
        assetIssuer: params.autoPrependTrustline.assetIssuer,
      });

      tx = prependTrustlineIfMissing(tx, checkResult, this.getNetworkPassphrase());
    }

    // 2. Simulate transaction & extract balance diffs
    let balanceDiffs: SimulationResult['balanceDiffs'] = [];
    if (!params.skipSimulation) {
      const simResult = await this.simulate(tx);
      balanceDiffs = simResult.balanceDiffs;
    }

    // 3. Sign inner transaction with active connector
    const signedInnerXdr = await this.activeConnector.signTransaction(tx.toXDR(), {
      networkPassphrase: this.getNetworkPassphrase(),
    });

    // 4. Fee-bump sponsorship if enabled
    let finalTxXdr = signedInnerXdr;
    const shouldSponsor = params.sponsor === true || (params.sponsor !== false && (!!this.config.sponsorUrl || !!this.config.sponsorSigner));

    if (shouldSponsor) {
      const sponsorOpts = typeof params.sponsor === 'object' ? params.sponsor : undefined;
      finalTxXdr = await this.withFeeSponsorship(signedInnerXdr, sponsorOpts);
    }

    // 5. Submit transaction to RPC
    const finalTx = TransactionBuilder.fromXDR(finalTxXdr, this.getNetworkPassphrase());
    const sendResponse = await this.rpcServer.sendTransaction(finalTx);

    if (sendResponse.status === 'ERROR') {
      const errMsg = sendResponse.errorResult?.toXDR('base64') || 'Unknown error';
      throw new BlueError(`Transaction submission failed: ${errMsg}`);
    }

    const txHash = sendResponse.hash;

    // 6. Poll for ledger finality
    let status: 'SUCCESS' | 'FAILED' | 'PENDING' = 'PENDING';
    let ledger: number | undefined;
    let resultMetaXdr: string | undefined;

    const maxAttempts = 15;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const txStatus = await this.rpcServer.getTransaction(txHash);
      if (txStatus.status === 'SUCCESS') {
        status = 'SUCCESS';
        ledger = txStatus.ledger;
        resultMetaXdr = txStatus.resultMetaXdr?.toXDR('base64');
        break;
      } else if (txStatus.status === 'FAILED') {
        status = 'FAILED';
        resultMetaXdr = txStatus.resultMetaXdr?.toXDR('base64');
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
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
