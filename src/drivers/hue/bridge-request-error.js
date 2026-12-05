/** A request to a bridge that failed. `reason` says how, in words that fit after "Couldn't reach … (". */
export class BridgeRequestError extends Error {
  /**
   * @param {'timeout' | 'connection' | 'identity' | 'not-a-bridge' | 'redirect' | 'not-json' | 'too-large' | 'busy' | 'refused'} kind
   * @param {string} reason
   * @param {object} [options]
   * @param {unknown} [options.cause]
   * @param {object} [options.certificate] subject, issuer and fingerprint of what the address presented
   */
  constructor(kind, reason, { cause, certificate } = {}) {
    super(reason, { cause });
    this.name = 'BridgeRequestError';
    this.kind = kind;
    this.reason = reason;
    this.certificate = certificate;
  }
}
