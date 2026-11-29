import { Keypair, TransactionBuilder, Networks } from '@stellar/stellar-sdk';
import { BaseBlueConnector } from './base.js';
import { WalletRejectedError } from '../errors.js';

export interface MockConnectorOptions {
  id?: string;
  name?: string;
  keypair?: Keypair;
  networkPassphrase?: string;
  shouldRejectConnect?: boolean;
  shouldRejectSign?: boolean;
}

export class MockConnector extends BaseBlueConnector {
  readonly id: string;
  readonly name: string;
  readonly type = 'custom' as const;
  private keypair: Keypair;
  private connected = false;
  private networkPassphrase: string;
  private shouldRejectConnect: boolean;
  private shouldRejectSign: boolean;

  constructor(options: MockConnectorOptions = {}) {
    super();
    this.id = options.id ?? 'mock-connector';
    this.name = options.name ?? 'Mock Test Connector';
    this.keypair = options.keypair ?? Keypair.random();
    this.networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;
    this.shouldRejectConnect = options.shouldRejectConnect ?? false;
    this.shouldRejectSign = options.shouldRejectSign ?? false;
  }

  async connect(): Promise<{ address: string; networkPassphrase: string }> {
    if (this.shouldRejectConnect) {
      throw new WalletRejectedError('Mock connection rejected by user.');
    }
    this.connected = true;
    return {
      address: this.keypair.publicKey(),
      networkPassphrase: this.networkPassphrase,
    };
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async isConnected(): Promise<boolean> {
    return this.connected;
  }

  async getPublicKey(): Promise<string> {
    return this.keypair.publicKey();
  }

  async signTransaction(xdr: string, opts?: { networkPassphrase?: string }): Promise<string> {
    if (!this.connected) {
      throw new WalletRejectedError('Cannot sign transaction: mock connector is not connected.');
    }
    if (this.shouldRejectSign) {
      throw new WalletRejectedError('Mock signing rejected by user.');
    }

    const passphrase = opts?.networkPassphrase ?? this.networkPassphrase;
    const tx = TransactionBuilder.fromXDR(xdr, passphrase);
    tx.sign(this.keypair);
    return tx.toXDR();
  }

  async signAuthEntry(entryXdr: string): Promise<string> {
    if (!this.connected) {
      throw new WalletRejectedError('Cannot sign auth entry: mock connector is not connected.');
    }
    if (this.shouldRejectSign) {
      throw new WalletRejectedError('Mock signing rejected by user.');
    }
    // Return original or mock signed auth entry
    return entryXdr;
  }

  setKeypair(newKeypair: Keypair): void {
    this.keypair = newKeypair;
    if (this.connected) {
      this.emitAccountChange(newKeypair.publicKey());
    }
  }

  setRejection(options: { connect?: boolean; sign?: boolean }): void {
    if (options.connect !== undefined) this.shouldRejectConnect = options.connect;
    if (options.sign !== undefined) this.shouldRejectSign = options.sign;
  }
}
