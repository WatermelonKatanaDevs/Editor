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

module.exports = os;
