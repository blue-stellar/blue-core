import type { BlueConnector } from '../types.js';

export abstract class BaseBlueConnector implements BlueConnector {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly type: 'extension' | 'passkey' | 'hardware' | 'custom';
  readonly icon?: string;

  abstract connect(): Promise<{ address: string; networkPassphrase?: string }>;
  abstract disconnect(): Promise<void>;
  abstract isConnected(): Promise<boolean>;
  abstract getPublicKey(): Promise<string>;
  abstract signTransaction(xdr: string, opts?: { networkPassphrase?: string }): Promise<string>;
  abstract signAuthEntry(entryXdr: string, opts?: { networkPassphrase?: string }): Promise<string>;

  protected accountChangeListeners: Set<(address: string) => void> = new Set();

  onAccountChange(callback: (address: string) => void): () => void {
    this.accountChangeListeners.add(callback);
    return () => {
      this.accountChangeListeners.delete(callback);
    };
  }

  protected emitAccountChange(address: string): void {
    for (const listener of this.accountChangeListeners) {
      try {
        listener(address);
      } catch (err) {
        console.error('Error in onAccountChange listener:', err);
      }
    }
  }
}
