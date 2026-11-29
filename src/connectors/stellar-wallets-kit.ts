import { StellarWalletsKit, KitEventType, Networks as KitNetworks } from '@creit.tech/stellar-wallets-kit';
import { BaseBlueConnector } from './base.js';
import { WalletRejectedError, BlueError } from '../errors.js';

export interface StellarWalletsKitAdapterOptions {
  id?: string;
  name?: string;
  network?: KitNetworks;
  selectedWalletId?: string;
  modules?: any[];
  authModal?: {
    showInstallLabel?: boolean;
    hideUnsupportedWallets?: boolean;
  };
}

export class StellarWalletsKitAdapter extends BaseBlueConnector {
  readonly id: string;
  readonly name: string;
  readonly type = 'extension' as const;

  private network: KitNetworks;
  private selectedWalletId?: string;
  private modules?: any[];
  private connectedAddress?: string;
  private initialized = false;
  private unsubscribeEvents?: () => void;

  constructor(options: StellarWalletsKitAdapterOptions = {}) {
    super();
    this.id = options.id ?? 'stellar-wallets-kit';
    this.name = options.name ?? 'Stellar Wallets';
    this.network = options.network ?? KitNetworks.TESTNET;
    this.selectedWalletId = options.selectedWalletId;
    this.modules = options.modules;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (typeof window === 'undefined') {
      return;
    }

    try {
      const modules = this.modules ?? (await import('@creit.tech/stellar-wallets-kit/modules/utils')).defaultModules();
      StellarWalletsKit.init({
        modules,
        selectedWalletId: this.selectedWalletId,
        network: this.network,
      });

      const unsubUpdated = StellarWalletsKit.on(KitEventType.STATE_UPDATED, (event) => {
        const addr = (event as any)?.payload?.address || (event as any)?.address;
        if (addr && addr !== this.connectedAddress) {
          this.connectedAddress = addr;
          this.emitAccountChange(addr);
        }
      });

      const unsubDisconnect = StellarWalletsKit.on(KitEventType.DISCONNECT, () => {
        this.connectedAddress = undefined;
      });

      this.unsubscribeEvents = () => {
        unsubUpdated();
        unsubDisconnect();
      };

      this.initialized = true;
    } catch (err) {
      console.warn('Failed to initialize StellarWalletsKit:', err);
      throw new BlueError(`Failed to initialize Stellar Wallets Kit: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async connect(): Promise<{ address: string; networkPassphrase?: string }> {
    if (typeof window === 'undefined') {
      throw new BlueError('StellarWalletsKit cannot connect in a server-side environment (window is undefined).');
    }

    await this.ensureInitialized();

    try {
      let address: string | undefined;

      if (this.selectedWalletId) {
        StellarWalletsKit.setWallet(this.selectedWalletId);
        const res = await StellarWalletsKit.getAddress();
        address = res.address;
      } else {
        const modalRes = await StellarWalletsKit.authModal();
        address = modalRes.address;
      }

      if (!address) {
        throw new WalletRejectedError('No account address was returned from wallet.');
      }

      this.connectedAddress = address;

      const networkInfo = await StellarWalletsKit.getNetwork().catch(() => ({
        networkPassphrase: undefined,
      }));

      return {
        address,
        networkPassphrase: networkInfo.networkPassphrase,
      };
    } catch (err: any) {
      if (err instanceof BlueError) throw err;
      if (err?.message?.toLowerCase().includes('reject') || err?.message?.toLowerCase().includes('cancel')) {
        throw new WalletRejectedError(err.message, err);
      }
      throw new WalletRejectedError(`Connection to Stellar wallet failed: ${err?.message || err}`, err);
    }
  }

  async disconnect(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      await StellarWalletsKit.disconnect();
    } catch {
      // Ignore disconnect errors
    } finally {
      this.connectedAddress = undefined;
      if (this.unsubscribeEvents) {
        this.unsubscribeEvents();
        this.unsubscribeEvents = undefined;
      }
      this.initialized = false;
    }
  }

  async isConnected(): Promise<boolean> {
    return !!this.connectedAddress;
  }

  async getPublicKey(): Promise<string> {
    if (this.connectedAddress) {
      return this.connectedAddress;
    }
    if (typeof window === 'undefined') {
      throw new BlueError('Window is undefined.');
    }
    await this.ensureInitialized();
    const res = await StellarWalletsKit.getAddress();
    this.connectedAddress = res.address;
    return res.address;
  }

  async signTransaction(xdr: string, opts?: { networkPassphrase?: string }): Promise<string> {
    if (typeof window === 'undefined') {
      throw new BlueError('Window is undefined.');
    }
    await this.ensureInitialized();
    try {
      const res = await StellarWalletsKit.signTransaction(xdr, {
        networkPassphrase: opts?.networkPassphrase,
      });
      return res.signedTxXdr;
    } catch (err: any) {
      if (err instanceof BlueError) throw err;
      if (err?.message?.toLowerCase().includes('reject') || err?.message?.toLowerCase().includes('cancel')) {
        throw new WalletRejectedError(err.message, err);
      }
      throw new WalletRejectedError(`Wallet failed to sign transaction: ${err?.message || err}`, err);
    }
  }

  async signAuthEntry(entryXdr: string, opts?: { networkPassphrase?: string }): Promise<string> {
    if (typeof window === 'undefined') {
      throw new BlueError('Window is undefined.');
    }
    await this.ensureInitialized();
    try {
      const res = await StellarWalletsKit.signAuthEntry(entryXdr, {
        networkPassphrase: opts?.networkPassphrase,
      });
      return res.signedAuthEntry;
    } catch (err: any) {
      if (err instanceof BlueError) throw err;
      throw new WalletRejectedError(`Wallet failed to sign auth entry: ${err?.message || err}`, err);
    }
  }
}
