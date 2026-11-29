import { describe, it, expect } from 'vitest';
import {
  BlueError,
  WalletRejectedError,
  TrustlineMissingError,
  InsufficientReserveError,
  SimulationFailedError,
  SponsorRejectedError,
  ConnectorNotFoundError,
  AccountNotFoundError,
} from '../src/errors.js';

describe('Error Taxonomy', () => {
  it('instantiates BlueError with code', () => {
    const err = new BlueError('Something broke', 'CUSTOM_CODE', { foo: 'bar' });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(BlueError);
    expect(err.code).toBe('CUSTOM_CODE');
    expect(err.details).toEqual({ foo: 'bar' });
  });

  it('instantiates WalletRejectedError', () => {
    const err = new WalletRejectedError();
    expect(err.code).toBe('WALLET_REJECTED');
    expect(err.message).toContain('rejected');
  });

  it('instantiates TrustlineMissingError', () => {
    const err = new TrustlineMissingError('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
    expect(err.code).toBe('TRUSTLINE_MISSING');
    expect(err.assetCode).toBe('USDC');
  });

  it('instantiates InsufficientReserveError with deficit calculations', () => {
    const err = new InsufficientReserveError('1.2000000', '1.5000000', '0.3000000');
    expect(err.code).toBe('INSUFFICIENT_RESERVE');
    expect(err.currentBalance).toBe('1.2000000');
    expect(err.requiredReserve).toBe('1.5000000');
    expect(err.deficit).toBe('0.3000000');
  });

  it('instantiates SimulationFailedError and SponsorRejectedError', () => {
    const simErr = new SimulationFailedError(['Host function failed']);
    expect(simErr.code).toBe('SIMULATION_FAILED');

    const sponsorErr = new SponsorRejectedError('Quota exceeded', 429);
    expect(sponsorErr.code).toBe('SPONSOR_REJECTED');
    expect(sponsorErr.statusCode).toBe(429);

    const connErr = new ConnectorNotFoundError('freighter');
    expect(connErr.code).toBe('CONNECTOR_NOT_FOUND');

    const accErr = new AccountNotFoundError('GABC123');
    expect(accErr.code).toBe('ACCOUNT_NOT_FOUND');
  });
});
