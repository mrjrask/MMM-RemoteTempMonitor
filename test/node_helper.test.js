const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadNodeHelper() {
  const helperPath = require.resolve('../node_helper.js');
  delete require.cache[helperPath];

  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'node_helper') {
      return { create: (definition) => definition };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require('../node_helper.js');
  } finally {
    Module._load = originalLoad;
  }
}

test('parseAggregateRequestUrl ignores malformed Host headers', () => {
  const helper = loadNodeHelper();
  const parsed = helper.parseAggregateRequestUrl({ url: '/temps', headers: { host: 'bad host' } });

  assert.equal(parsed.pathname, '/temps');
});

test('parseAggregateRequestUrl returns null for malformed request URLs', () => {
  const helper = loadNodeHelper();

  assert.equal(helper.parseAggregateRequestUrl({ url: 'http://[::1', headers: {} }), null);
});


test('getTemperatureSnapshot includes PiNOC-compatible aliases', () => {
  const helper = loadNodeHelper();
  helper.devices = {
    pi: {
      deviceId: '192.168.1.42:pi-test',
      hostname: 'pi-test',
      celsius: 42.5,
      fahrenheit: 108.5,
      lastSeen: 1784808000000,
      ip: '192.168.1.42'
    }
  };
  helper.latestUpdateAt = 1784808000000;

  const snapshot = helper.getTemperatureSnapshot();

  assert.equal(snapshot.count, 1);
  assert.equal(snapshot.temps, snapshot.devices);
  assert.equal(snapshot.temperatures, snapshot.devices);
  assert.equal(snapshot.devices[0].device_id, '192.168.1.42:pi-test');
  assert.equal(snapshot.devices[0].id, '192.168.1.42:pi-test');
  assert.equal(snapshot.devices[0].name, 'pi-test');
  assert.equal(snapshot.devices[0].temp_c, 42.5);
  assert.equal(snapshot.devices[0].temperature_c, 42.5);
  assert.equal(snapshot.devices[0].temperature.celsius, 42.5);
});

test('isServiceOutdated compares versions and treats missing versions as outdated', () => {
  const helper = loadNodeHelper();

  assert.equal(helper.isServiceOutdated('1.0.0', '1.1.0'), true);
  assert.equal(helper.isServiceOutdated('1.1.0', '1.1.0'), false);
  assert.equal(helper.isServiceOutdated('1.10.0', '1.9.0'), false);
  assert.equal(helper.isServiceOutdated(null, '1.1.0'), true);
  assert.equal(helper.isServiceOutdated(null, null), false);
});

test('handleMessage flags devices running an outdated remote-service', () => {
  const helper = loadNodeHelper();
  helper.config = { latestServiceVersion: '1.1.0' };
  helper.latestServiceVersion = '1.1.0';
  helper.queueUpdate = () => {};
  helper.devices = {};
  helper.sendSocketNotification = () => {};

  const send = (hostname, extra) => helper.handleMessage(
    Buffer.from(JSON.stringify({ type: 'temperature', hostname, temperature: { celsius: 40, fahrenheit: 104 }, ...extra })),
    { address: '10.0.0.5' }
  );
  send('old', {});
  send('stale', { service_version: '1.0.0' });
  send('current', { service_version: '1.1.0' });

  assert.equal(helper.devices['10.0.0.5:old'].serviceUpdateAvailable, true);
  assert.equal(helper.devices['10.0.0.5:stale'].serviceUpdateAvailable, true);
  assert.equal(helper.devices['10.0.0.5:current'].serviceUpdateAvailable, false);
});

test('status broadcasts reach the status display and reject bad signatures', () => {
  const helper = loadNodeHelper();
  helper.config = { sharedSecret: 'secret' };
  helper.devices = {};
  helper.statusDevices = {};
  const notifications = [];
  helper.sendSocketNotification = (kind, payload) => notifications.push([kind, payload]);
  helper.queueUpdate = (kind) => helper.sendSocketNotification(kind, { devices: Object.values(helper.statusDevices) });
  const data = { timestamp: Math.floor(Date.now() / 1000), type: 'status', hostname: 'pi', device_id: 'pi-1', statusUpdateAvailable: true, statusClientUpdate: false };
  helper.handleMessage(Buffer.from(JSON.stringify(data)), { address: '10.0.0.5' });
  assert.equal(notifications.length, 0);
  const crypto = require('node:crypto');
  const hmac = crypto.createHmac('sha256', 'secret').update(JSON.stringify(data)).digest('hex');
  helper.handleMessage(Buffer.from(JSON.stringify({ ...data, hmac })), { address: '10.0.0.5' });
  assert.equal(notifications[0][0], 'STATUS_UPDATE');
  assert.equal(notifications[0][1].devices[0].statusUpdateAvailable, true);
});

test('snapshots require loopback access or a bearer token', () => {
  const helper = loadNodeHelper();
  helper.config = { snapshotToken: '' };
  const denied = { statusCode: 200, end: () => {} };
  assert.equal(helper.authorizeSnapshot({ socket: { remoteAddress: '10.0.0.5' }, headers: {} }, denied), false);
  assert.equal(denied.statusCode, 403);
  assert.equal(helper.authorizeSnapshot({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, denied), true);
  helper.config.snapshotToken = 'read-secret';
  assert.equal(helper.authorizeSnapshot({ socket: { remoteAddress: '10.0.0.5' }, headers: { authorization: 'Bearer read-secret' } }, denied), true);
});

test('local host hardware info reports Pi model or platform for thermal profiles', () => {
  const helper = Object.assign({}, loadNodeHelper());
  const fs = require('node:fs');
  const original = fs.readFileSync;
  fs.readFileSync = (file, ...rest) => {
    if (file === '/proc/device-tree/model') return 'Raspberry Pi 3 Model B Plus Rev 1.3\u0000';
    return original.call(fs, file, ...rest);
  };
  try {
    const info = helper.getLocalHostHardwareInfo();
    assert.equal(info.model, '3B+');
    assert.equal(info.modelName, 'Raspberry Pi 3 Model B Plus Rev 1.3');
    assert.equal(info.platform, null);
  } finally {
    fs.readFileSync = original;
  }
  fs.readFileSync = (file, ...rest) => {
    if (file === '/proc/device-tree/model') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return original.call(fs, file, ...rest);
  };
  try {
    const info = helper.getLocalHostHardwareInfo();
    assert.equal(info.model, null);
    assert.equal(info.platform, require('node:os').platform());
  } finally {
    fs.readFileSync = original;
  }
});

test('readLocalThrottled parses sysfs and degrades to null without vcgencmd', async () => {
  const helper = Object.assign({}, loadNodeHelper());
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'throttle-'));
  const file = path.join(dir, 'get_throttled');
  fs.writeFileSync(file, '50005\n');
  helper.localThrottleSource = { sysfs: file };
  assert.equal(await new Promise(resolve => helper.readLocalThrottled(resolve)), 0x50005);
  helper.localThrottleSource = { vcgencmd: false };
  assert.equal(await new Promise(resolve => helper.readLocalThrottled(resolve)), null);
  // An unreadable sysfs file falls back to vcgencmd instead of giving up.
  fs.writeFileSync(file, 'garbage\n');
  helper.localThrottleSource = { sysfs: file };
  const fakeBin = path.join(dir, 'vcgencmd');
  fs.writeFileSync(fakeBin, '#!/bin/sh\necho throttled=0x8\n', { mode: 0o755 });
  const originalPath = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${originalPath}`;
  try {
    assert.equal(await new Promise(resolve => helper.readLocalThrottled(resolve)), 0x8);
    assert.deepEqual(helper.localThrottleSource, { vcgencmd: true });
  } finally {
    process.env.PATH = originalPath;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});


test('received load survives frontend updates and aggregate snapshots', () => {
  const helper = loadNodeHelper();
  helper.config = {};
  helper.devices = {};
  helper.queueUpdate = () => {};
  const packet = { type: 'temperature', hostname: 'pi', temperature: { celsius: 40, fahrenheit: 104 }, load: [0, 0.5, 1.25] };
  helper.handleMessage(Buffer.from(JSON.stringify(packet)), { address: '10.0.0.5' });
  assert.deepEqual(helper.devices['10.0.0.5:pi'].load, packet.load);
  assert.deepEqual(helper.getTemperatureSnapshot().devices[0].load, packet.load);
  delete packet.load;
  helper.handleMessage(Buffer.from(JSON.stringify(packet)), { address: '10.0.0.5' });
  assert.equal(helper.devices['10.0.0.5:pi'].load, null);
});
