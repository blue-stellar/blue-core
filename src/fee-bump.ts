import {
  TransactionBuilder,
  FeeBumpTransaction,
  type Keypair,
  type Transaction,
} from '@stellar/stellar-sdk';
import { SponsorRejectedError } from './errors.js';
import type { FeeSponsorshipOptions } from './types.js';

/**
 * Creates a signed FeeBumpTransaction wrapping an inner transaction.
 */
export function createFeeBumpTransaction(params: {
  innerTx: Transaction | string;
  sponsorKeypair: Keypair;
  fee?: string;
  networkPassphrase: string;
}): FeeBumpTransaction {
  const { innerTx, sponsorKeypair, fee = '200', networkPassphrase } = params;
  const inner =
    typeof innerTx === 'string'
      ? (TransactionBuilder.fromXDR(innerTx, networkPassphrase) as Transaction)
      : innerTx;

  const feeBump = TransactionBuilder.buildFeeBumpTransaction(
    sponsorKeypair,
    fee,
    inner,
    networkPassphrase
  );

  feeBump.sign(sponsorKeypair);
  return feeBump;
}

/**
 * Fee-bump sponsorship middleware.
 * Intercepts signed inner transaction XDR and passes it to either a sponsor URL or a custom sponsorSigner callback.
 */
export async function withFeeSponsorship(
  innerTxXdr: string,
  options: FeeSponsorshipOptions,
  networkPassphrase?: string
): Promise<string> {
  if (options.sponsorSigner) {
    try {
      const outerXdr = await options.sponsorSigner(innerTxXdr);
      validateFeeBumpXdr(outerXdr, networkPassphrase);
      return outerXdr;
    } catch (err: any) {
      if (err instanceof SponsorRejectedError) throw err;
      throw new SponsorRejectedError(
        `Custom sponsor signer failed: ${err?.message || err}`,
        undefined,
        err
      );
    }
  }

  if (options.sponsorUrl) {
    try {
      const response = await fetch(options.sponsorUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options.sponsorHeaders || {}),
        },
        body: JSON.stringify({ innerTxXdr }),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new SponsorRejectedError(
          `Sponsor endpoint returned status ${response.status}: ${text}`,
          response.status,
          text
        );
      }

      const data = (await response.json()) as { feeBumpTxXdr?: string; xdr?: string };
      const outerXdr = data.feeBumpTxXdr || data.xdr;

      if (!outerXdr || typeof outerXdr !== 'string') {
        throw new SponsorRejectedError('Sponsor response missing feeBumpTxXdr field', response.status, data);
      }

      validateFeeBumpXdr(outerXdr, networkPassphrase);
      return outerXdr;
    } catch (err: any) {
      if (err instanceof SponsorRejectedError) throw err;
      throw new SponsorRejectedError(
        `Failed to reach sponsorship endpoint: ${err?.message || err}`,
        undefined,
        err
      );
    }
  }

  // If no sponsorship configured, return inner tx XDR as-is
  return innerTxXdr;
}

function validateFeeBumpXdr(xdrString: string, networkPassphrase?: string): void {
  if (!networkPassphrase) return;
  try {
    const parsed = TransactionBuilder.fromXDR(xdrString, networkPassphrase);
    if (!(parsed instanceof FeeBumpTransaction)) {
      throw new SponsorRejectedError('Returned transaction is not a FeeBumpTransaction envelope');
    }
  } catch (err: any) {
    if (err instanceof SponsorRejectedError) throw err;
    throw new SponsorRejectedError(`Invalid transaction envelope from sponsor: ${err?.message || err}`, undefined, err);
  }
}
