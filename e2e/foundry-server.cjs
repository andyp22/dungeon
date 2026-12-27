// Loaded before Foundry. It opens a desktop window if it sees Electron, which Electron-as-Node still reports.
delete process.versions.electron;

// Foundry has no option for the address it listens on, and uses all of them. Its new world starts
// with a Gamemaster without a password, so keep the test server on this machine.
const { Server } = require('node:net');
const { listen } = Server.prototype;
Server.prototype.listen = function (port, ...rest) {
  return typeof port === 'number' ? listen.call(this, port, '127.0.0.1', ...rest) : listen.call(this, port, ...rest);
};
