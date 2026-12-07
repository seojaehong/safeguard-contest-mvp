const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { fileURLToPath } = require('node:url');
const { syncBuiltinESMExports } = require('node:module');
function protectedFile(value) {
  const name = value instanceof URL ? fileURLToPath(value) : value;
  return typeof name === 'string' && path.basename(name).startsWith('.env') && fs.existsSync(name);
}
for (const [target, names] of [[fs,['readFile','readFileSync','open','openSync','createReadStream']], [fs.promises,['open','readFile']]]) {
  for (const name of names) {
    const original = target[name];
    target[name] = function(file,...args) {
      if (protectedFile(file)) throw Error('Offline verification: .env file access blocked');
      return original.call(this,file,...args);
    };
  }
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const endpoint = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof endpoint === 'object' ? endpoint.host ?? endpoint.hostname : (typeof args[1] === 'string' ? args[1] : null);
  if (host && !['localhost','::1','[::1]','0.0.0.0'].includes(host) && !/^127\.\d+\.\d+\.\d+$/.test(host)) throw Error('Offline verification: external connection blocked');
  return connect.apply(this,args);
};
syncBuiltinESMExports();
