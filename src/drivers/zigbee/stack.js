// The only file that imports the Zigbee packages: the rest of the driver is given what this builds.

import fs from 'node:fs';
import herdsman from 'zigbee-herdsman';
import converters from 'zigbee-herdsman-converters';

/** A SONOFF Dongle Plus MG24 (EmberZNet). Another stick may need another adapter here. */
const STICK = { adapter: 'ember', baudRate: 115_200, rtscts: false };

/**
 * A Zigbee stack for one start of the stick; it is thrown away when the stick is lost.
 * @param {object} options
 * @param {string} options.portPath the stick's serial port
 * @param {{panID: number, extendedPanID: number[], networkKey: number[], channelList: number[]}} options.network
 * @param {{database: string, databaseBackup: string, backup: string}} options.files
 * @param {import('../../logger.js').Logger} options.logger
 */
export function openStack({ portPath, network, files, logger }) {
  const log = libraryLogger(logger, network.networkKey);
  herdsman.setLogger(log);
  // Their warnings repeat with every command, and the driver itself says when a device has trouble.
  converters.setLogger({ ...log, warning: log.info, error: log.info });
  const controller = new herdsman.Controller({
    network,
    transport: { path: portPath, ...STICK },
    databasePath: files.database,
    databaseBackupPath: files.databaseBackup,
    backupPath: files.backup,
    adapter: { disableLED: false },
  });
  return {
    controller,
    /** @returns {Promise<'resumed' | 'restored' | 'reset'>} 'reset' when the stick formed a new network */
    async start() {
      if (!fs.existsSync(portPath)) throw new Error(`There is no serial port ${portPath}`);
      return controller.start();
    },
    /** The converters' definition of a device, or undefined for a model they do not know. */
    findByDevice: (device) => converters.findByDevice(device),
    /** Saves the network and closes the port, however far start() got. */
    async close() {
      // A controller that never started, or whose stick is gone, throws halfway: the port must close anyway.
      await controller
        .stop()
        .catch((err) => logger.debug('Stopping the Zigbee stack', { error: String(err) }));
      await controller.adapter?.stop().catch((err) => {
        logger.debug('Closing the Zigbee port', { error: String(err) });
      });
    },
  };
}

/**
 * The libraries' logger. Their info is start-up chatter, so it is our debug; their debug is every
 * frame, which would include keys, so it is dropped; and an "error" of theirs is a radio that did
 * not answer, not a bug here. The network key is blanked out of whatever is left.
 */
export function libraryLogger(logger, networkKey) {
  const secrets = [networkKey.join(','), networkKey.join(', '), Buffer.from(networkKey).toString('hex')];
  const tell = (level) => (message, namespace) => {
    let text = String(typeof message === 'function' ? message() : message);
    for (const secret of secrets) text = text.replaceAll(new RegExp(secret, 'gi'), 'HIDDEN');
    logger[level](text, { from: namespace });
  };
  return { debug: () => {}, info: tell('debug'), warning: tell('warn'), error: tell('warn') };
}
