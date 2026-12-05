import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** As /api/config reports it: upper case. The bridge's own certificate spells it in lower case. */
export const TEST_BRIDGE_ID = 'ECB5FAFFFE000001';

/** Read by openssl: a root that may sign, and a server certificate shaped like a bridge's. */
const OPENSSL_CONFIG = `[req]
distinguished_name = dn
[dn]
[root]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
[server]
basicConstraints = critical,CA:FALSE
extendedKeyUsage = serverAuth
`;

/**
 * Certificates for testing the bridge client, made fresh by the openssl command each time so no
 * private key is ever committed. Each is EC P-256 like a bridge's, and a bridge certificate's only
 * identity is its common name.
 */
export function makeTestCertificates() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-certs-'));
  // Runs inside the folder, so file names stay short and no path with spaces is split.
  const openssl = (command) => {
    try {
      execFileSync('openssl', command.split(' '), { cwd: dir, stdio: 'pipe' });
    } catch (err) {
      const why = err.code === 'ENOENT' ? 'is not on the PATH' : `failed: ${err.stderr}`;
      throw new Error(`These tests need the openssl command, which ${why}`, { cause: err });
    }
  };
  const newKey = (name) => openssl(`ecparam -name prime256v1 -genkey -noout -out ${name}.key`);
  const config = '-config openssl.cnf';
  const selfSigned = (name, subject, kind) => {
    newKey(name);
    openssl(
      `req -new -x509 -key ${name}.key -subj ${subject} -days 2 ${config} -extensions ${kind} -out ${name}.pem`,
    );
  };
  const signedBy = (root, name, subject) => {
    newKey(name);
    openssl(`req -new -key ${name}.key -subj ${subject} ${config} -out ${name}.csr`);
    openssl(
      `x509 -req -in ${name}.csr -CA ${root}.pem -CAkey ${root}.key -set_serial 1 -days 2 ` +
        `-extfile openssl.cnf -extensions server -out ${name}.pem`,
    );
  };
  const read = (name) => ({
    cert: fs.readFileSync(path.join(dir, `${name}.pem`), 'utf8'),
    key: fs.readFileSync(path.join(dir, `${name}.key`), 'utf8'),
  });

  try {
    fs.writeFileSync(path.join(dir, 'openssl.cnf'), OPENSSL_CONFIG);
    const ownName = `/C=NL/O=TestHue/CN=${TEST_BRIDGE_ID.toLowerCase()}`;
    selfSigned('root', '/C=NL/O=TestHue/CN=test-root', 'root');
    selfSigned('other-root', '/C=NL/O=SomebodyElse/CN=other-root', 'root');
    signedBy('root', 'bridge', ownName);
    signedBy('root', 'other-bridge', '/C=NL/O=TestHue/CN=00178800000000ff');
    signedBy('other-root', 'stranger', ownName);
    selfSigned('impostor', ownName, 'server');
    return {
      /** The root the client is told to trust. */
      root: read('root').cert,
      /** The bridge with TEST_BRIDGE_ID, signed by that root. */
      bridge: read('bridge'),
      /** Another real bridge, signed by the same root. */
      otherBridge: read('other-bridge'),
      /** The right name, signed by a root the client does not trust. */
      stranger: read('stranger'),
      /** The right name, signed by itself. */
      impostor: read('impostor'),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
