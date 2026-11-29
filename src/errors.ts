/**
 * Typed Error taxonomy for Blue Stellar SDK
 */

export class BlueError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, code = 'BLUE_ERROR', details?: unknown) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class WalletRejectedError extends BlueError {
  constructor(message = 'User rejected the wallet connection or signature request.', details?: unknown) {
    super(message, 'WALLET_REJECTED', details);
  }
}

export class TrustlineMissingError extends BlueError {
  public readonly assetCode: string;
  public readonly assetIssuer?: string;

  constructor(assetCode: string, assetIssuer?: string, message?: string) {
    const defaultMsg = `Account is missing required trustline for asset ${assetCode}${
      assetIssuer ? `:${assetIssuer}` : ''
    }.`;
    super(message ?? defaultMsg, 'TRUSTLINE_MISSING', { assetCode, assetIssuer });
    this.assetCode = assetCode;
    this.assetIssuer = assetIssuer;
  }
}

export class InsufficientReserveError extends BlueError {
  public readonly currentBalance: string;
  public readonly requiredReserve: string;
  public readonly deficit: string;

  constructor(currentBalance: string, requiredReserve: string, deficit: string, message?: string) {
    const defaultMsg = `Insufficient XLM reserve: current balance is ${currentBalance} XLM, requires ${requiredReserve} XLM (deficit: ${deficit} XLM).`;
    super(message ?? defaultMsg, 'INSUFFICIENT_RESERVE', { currentBalance, requiredReserve, deficit });
    this.currentBalance = currentBalance;
    this.requiredReserve = requiredReserve;
    this.deficit = deficit;
  }
}

export class SimulationFailedError extends BlueError {
  public readonly errorMessages: string[];
  public readonly rawResponse?: unknown;

  constructor(errorMessages: string[], rawResponse?: unknown, message?: string) {
    const defaultMsg = `Soroban transaction simulation failed: ${errorMessages.join('; ')}`;
    super(message ?? defaultMsg, 'SIMULATION_FAILED', { errorMessages, rawResponse });
    this.errorMessages = errorMessages;
    this.rawResponse = rawResponse;
  }
}

export class SponsorRejectedError extends BlueError {
  public readonly statusCode?: number;
  public readonly reason?: string;

  constructor(reason: string, statusCode?: number, details?: unknown) {
    super(`Fee-bump sponsorship rejected: ${reason}`, 'SPONSOR_REJECTED', {
      statusCode,
      reason,
      details,
    });
    this.statusCode = statusCode;
    this.reason = reason;
  }
}

export class ConnectorNotFoundError extends BlueError {
  public readonly connectorId: string;

  constructor(connectorId: string) {
    super(`Connector with ID '${connectorId}' was not found or is not registered.`, 'CONNECTOR_NOT_FOUND', {
      connectorId,
    });
    this.connectorId = connectorId;
  }
}

export class NetworkError extends BlueError {
  constructor(message: string, details?: unknown) {
    super(message, 'NETWORK_ERROR', details);
  }
}

export class AccountNotFoundError extends BlueError {
  public readonly address: string;

  constructor(address: string) {
    super(`Account '${address}' was not found on the network ledger.`, 'ACCOUNT_NOT_FOUND', { address });
    this.address = address;
  }
}
