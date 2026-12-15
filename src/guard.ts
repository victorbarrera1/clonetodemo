/**
 * Source of the offline guard. It is a CommonJS preload (`node --require`) that lets
 * loopback and Unix-socket connections through and blocks every other outgoing TCP/TLS
 * connection, writing one JSON line per blocked attempt to CLONETODEMO_NET_LOG.
 *
 * The same text is written into patched templates (demo/offline-guard.cjs) and used by
 * `clonetodemo check` and the demo for copies that were not patched.
 */
export const OFFLINE_GUARD_SOURCE = `'use strict';
// Added by CloneToDemo. Preloaded with --require in demo mode only.
// Blocks outgoing network connections to anything that is not this machine and logs the attempt.
const net = require('node:net');
const fs = require('node:fs');

const logFile = process.env.CLONETODEMO_NET_LOG;

function isLoopback(host) {
  if (host === undefined || host === null || host === '') return true;
  const h = String(host).toLowerCase().replace(/^\\[|\\]$/g, '');
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1' ||
    /^127\\./.test(h) ||
    /^::ffff:127\\./.test(h)
  );
}

function record(host, port) {
  const entry = JSON.stringify({ at: new Date().toISOString(), pid: process.pid, host: String(host), port: port === undefined ? null : Number(port) });
  if (logFile) {
    try {
      fs.appendFileSync(logFile, entry + '\\n');
    } catch {
      // Logging must never break the app.
    }
  }
  process.stderr.write('[clonetodemo] blocked outgoing connection to ' + host + ':' + port + '\\n');
}

const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  let options = args[0];
  if (Array.isArray(options)) options = options[0];
  let host;
  let port;
  let socketPath;
  if (options !== null && typeof options === 'object') {
    host = options.host;
    port = options.port;
    socketPath = options.path;
  } else if (typeof options === 'number' || (typeof options === 'string' && /^\\d+$/.test(options))) {
    port = options;
    host = typeof args[1] === 'string' ? args[1] : 'localhost';
  } else if (typeof options === 'string') {
    socketPath = options;
  }
  if (socketPath || isLoopback(host)) return originalConnect.apply(this, args);
  record(host, port);
  const error = new Error('CloneToDemo offline guard blocked a connection to ' + host + ':' + port);
  error.code = 'ECONNREFUSED';
  process.nextTick(() => this.destroy(error));
  return this;
};
`;
