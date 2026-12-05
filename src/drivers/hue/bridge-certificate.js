import fs from 'node:fs';
import tls from 'node:tls';

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
/** Set on the error identityCheck returns, so it is told apart from Node's own certificate errors. */
const WRONG_BRIDGE = 'ERR_HUE_WRONG_BRIDGE';
/** How long to wait for a handshake whose only purpose is to describe a refused certificate. */
const DESCRIBE_TIMEOUT_MS = 5000;

/** The two roots in signify-roots.pem, without the text around them. */
export function signifyRoots() {
  const text = fs.readFileSync(new URL('./signify-roots.pem', import.meta.url), 'utf8');
  return text.match(PEM_BLOCK);
}

/**
 * A certificate check that accepts only the bridge with this id. It runs after the chain has been
 * verified, and compares the common name and nothing else, in any letter case: that is what Signify
 * says to check, and bridges are reissued certificates with new serials and other issuers.
 * @param {string} bridgeId
 */
export function identityCheck(bridgeId) {
  const expected = bridgeId.toLowerCase();
  return (_host, cert) => {
    if (cert.subject?.CN?.toLowerCase() === expected) return undefined;
    return Object.assign(new Error(`The certificate is for ${cert.subject?.CN}, not ${bridgeId}`), {
      code: WRONG_BRIDGE,
    });
  };
}

/** Whether a request failed at the certificate check: the chain, the dates, or the bridge id. */
export function isCertificateProblem(err) {
  return err.code === WRONG_BRIDGE || /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/.test(err.code ?? '');
}

/**
 * What a device presented, for the log: verified HTTPS on this API has little use in the field yet,
 * so a refusal must say enough to find out why. Only a handshake; nothing is sent.
 * @returns {Promise<{subject: object, issuer: object, fingerprint: string} | undefined>}
 */
export function describeCertificate(host, port = 443) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      socket.destroy();
      resolve({ subject: { ...cert.subject }, issuer: { ...cert.issuer }, fingerprint: cert.fingerprint256 });
    });
    socket.setTimeout(DESCRIBE_TIMEOUT_MS, () => socket.destroy());
    // Nothing to report when even the handshake fails; "close" follows and answers undefined.
    socket.on('error', () => {});
    socket.once('close', () => resolve(undefined));
  });
}
