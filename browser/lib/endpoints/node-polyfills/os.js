'use strict';

const os = {};

os.hostname = () => 'localhost';
os.platform = () => 'browser';
os.arch = () => 'x64';
os.release = () => '1.0.0';
os.uptime = () => 0;
os.loadavg = () => [0, 0, 0];
os.totalmem = () => 1024 * 1024 * 1024;
os.freemem = () => 512 * 1024 * 1024;
os.cpus = () => [{ model: 'Virtual Browser CPU', speed: 2000 }];
os.networkInterfaces = () => ({});
os.EOL = '\n';

os.tmpdir = () => '/tmp';
os.homedir = () => '/home/user';
os.type = () => 'Browser';
os.endianness = () => {
  const bytes = new Uint8Array(new Uint16Array([1]).buffer);
  return bytes[0] === 1 ? 'LE' : 'BE';
};
os.availableParallelism = () => Math.max(1, Number(globalThis.navigator?.hardwareConcurrency) || 1);
os.machine = () => 'x64';
os.devNull = '/dev/null';
os.userInfo = () => ({
  uid: 0,
  gid: 0,
  username: 'browser',
  homedir: os.homedir(),
  shell: null
});
os.constants = {
  signals: {
    SIGINT: 2, SIGTERM: 15, SIGKILL: 9, SIGQUIT: 3, SIGABRT: 6,
    SIGHUP: 1, SIGPIPE: 13, SIGALRM: 14, SIGCHLD: 17
  },
  errno: {
    EACCES: 13, EADDRINUSE: 98, ECONNREFUSED: 111, EEXIST: 17,
    EINVAL: 22, EISDIR: 21, ENOENT: 2, ENOTDIR: 20, EPERM: 1,
    EPIPE: 32, ETIMEDOUT: 110
  }
};

module.exports = os;
