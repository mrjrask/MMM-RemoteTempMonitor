const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const thermal = require('../lib/thermal');
const cli = require('../bin/remote-temp-monitor-cli.js');

const tierFor = (device, config = {}) => thermal.assess(device, config).tier.key;

test('parsePiModel distinguishes boards with different thermal limits', () => {
  const cases = [
    ['Raspberry Pi 5 Model B Rev 1.0', '5'],
    ['Raspberry Pi 500 Rev 1.0', '500'],
    ['Raspberry Pi Compute Module 5 Rev 1.0', 'CM5'],
    ['Raspberry Pi 4 Model B Rev 1.5', '4'],
    ['Raspberry Pi 400 Rev 1.0', '400'],
    ['Raspberry Pi Compute Module 4 Rev 1.0', 'CM4'],
    ['Raspberry Pi 3 Model B Plus Rev 1.3', '3B+'],
    ['Raspberry Pi 3 Model A Plus Rev 1.0', '3A+'],
    ['Raspberry Pi 3 Model B Rev 1.2', '3'],
    ['Raspberry Pi Compute Module 3 Plus Rev 1.0', 'CM3+'],
    ['Raspberry Pi Compute Module 3 Rev 1.0', 'CM3'],
    ['Raspberry Pi 2 Model B Rev 1.1', '2'],
    ['Raspberry Pi Zero 2 W Rev 1.0', '0W2'],
    ['Raspberry Pi Zero W Rev 1.1', '0W'],
    ['Raspberry Pi Zero Rev 1.3', '0'],
    ['Raspberry Pi Model B Plus Rev 1.2', '1'],
    ['Raspberry Pi 5 Model B Rev 1.0\u0000', '5'],
    ['Some Other Board', null],
    [null, null]
  ];
  for (const [text, expected] of cases) assert.equal(thermal.parsePiModel(text), expected, text);
});

test('Pi 4/5 family keeps the 80/85 scale and honours tempThresholds', () => {
  for (const pi_model of ['4', '400', 'CM4', '5', '500', 'CM5']) {
    assert.equal(tierFor({ pi_model, celsius: 79.9 }), 'severe');
    assert.equal(tierFor({ pi_model, celsius: 80 }), 'critical');
    assert.equal(tierFor({ pi_model, celsius: 85 }), 'extreme');
  }
  const custom = { tempThresholds: { critical: 78 } };
  assert.equal(tierFor({ pi_model: '5', celsius: 78 }, custom), 'critical');
});

test('Pi 3B+/3A+ pulse at the 60°C soft limit', () => {
  for (const pi_model of ['3B+', '3A+']) {
    assert.equal(tierFor({ pi_model, celsius: 44 }), 'normal');
    assert.equal(tierFor({ pi_model, celsius: 58 }), 'severe');
    assert.equal(tierFor({ pi_model, celsius: 60 }), 'critical');
    assert.equal(tierFor({ pi_model, celsius: 85 }), 'extreme');
  }
  // Same temperature on a Pi 4 is only amber.
  assert.equal(tierFor({ pi_model: '4', celsius: 60 }), 'hot');
});

test('hard-limit-only Pis use the default scale', () => {
  for (const pi_model of ['1', '2', '3', '0', '0W', '0W2', 'CM3']) {
    assert.equal(thermal.getProfileName({ pi_model }), 'pi-hard85');
    assert.equal(tierFor({ pi_model, celsius: 85 }), 'extreme');
  }
});

test('Mac/Windows/PC hosts use the desktop scale; unknown devices fall back to tempThresholds', () => {
  assert.equal(tierFor({ platform: 'macOS', celsius: 85 }), 'severe');
  assert.equal(tierFor({ platform: 'Windows', celsius: 95 }), 'extreme');
  assert.equal(tierFor({ platform: 'linux', celsius: 70 }), 'hot');
  assert.equal(tierFor({ celsius: 85 }), 'extreme');
  assert.equal(tierFor({ pi_model: '9', celsius: 80 }), 'critical');
});

test('modelAwareThresholds false restores the single scale', () => {
  const config = { modelAwareThresholds: false };
  assert.equal(tierFor({ pi_model: '3B+', celsius: 60 }, config), 'hot');
  assert.equal(tierFor({ platform: 'macOS', celsius: 85 }, config), 'extreme');
});

test('per-model and per-host overrides merge partially, host last', () => {
  const config = {
    tempThresholdsByModel: { '3B+': { critical: 70 }, macOS: { extreme: 100 } },
    tempThresholdsByHost: { 'garage-pi': { critical: 65 } }
  };
  assert.equal(tierFor({ pi_model: '3B+', celsius: 62 }, config), 'severe');
  assert.equal(tierFor({ pi_model: '3B+', celsius: 70 }, config), 'critical');
  assert.equal(tierFor({ pi_model: '3B+', hostname: 'garage-pi', celsius: 66 }, config), 'critical');
  assert.equal(tierFor({ platform: 'macOS', celsius: 97 }, config), 'critical');
  assert.equal(tierFor({ pi_model: '__proto__', celsius: 40 }, { tempThresholdsByModel: {} }), 'normal');
});

test('decodeThrottled reads vcgencmd get_throttled bits', () => {
  const t = thermal.decodeThrottled(0x50005);
  assert.equal(t.underVoltage, true);
  assert.equal(t.freqCapped, false);
  assert.equal(t.throttled, true);
  assert.equal(t.softTempLimit, false);
  assert.equal(t.underVoltageOccurred, true);
  assert.equal(t.throttledOccurred, true);
  assert.equal(t.softTempLimitOccurred, false);
  assert.equal(thermal.decodeThrottled(0xFFFFFFFF).softTempLimitOccurred, true);
  for (const bad of [-1, 1.5, 2 ** 32, '0x5', null, undefined]) assert.equal(thermal.decodeThrottled(bad), null);
});

test('active thermal throttling raises the color to critical regardless of model', () => {
  assert.equal(tierFor({ pi_model: '4', celsius: 50, throttled: 0x4 }), 'critical');
  assert.equal(tierFor({ pi_model: '3B+', celsius: 59, throttled: 0x8 }), 'critical');
  assert.equal(tierFor({ pi_model: '4', celsius: 86, throttled: 0x4 }), 'extreme');
  // Past throttling or under-voltage alone does not change the color.
  assert.equal(tierFor({ pi_model: '4', celsius: 50, throttled: 0x50001 }), 'warm');
  assert.deepEqual(thermal.throttleFlags(thermal.decodeThrottled(0x5)).map(f => f.code), ['THR', 'UV']);
  assert.deepEqual(thermal.throttleFlags(thermal.decodeThrottled(0x50000)), []);
});

test('CLI labels use the device profile and show flags', () => {
  assert.equal(cli.getTempLabel(60, { pi_model: '3B+' }, cli.DEFAULTS), 'Critical');
  assert.equal(cli.getTempLabel(60, { pi_model: '4', throttled: 0x1 }, cli.DEFAULTS), 'Hot UV');
  assert.equal(cli.parseArgs(['--single-scale']).modelAwareThresholds, false);
});

test('front-end module colors devices by model via the shared library', () => {
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'MMM-RemoteTempMonitor.js'), 'utf8'), {
    Module: { register: (_name, value) => { definition = value; } },
    Log: { info: () => {} },
    RemoteTempThermal: thermal
  });
  const mod = Object.assign({}, definition, { config: definition.defaults });
  assert.equal(mod.assessDevice({ pi_model: '3B+', celsius: 61 }).className, 'temp-critical');
  assert.equal(mod.assessDevice({ pi_model: '4', celsius: 61 }).className, 'temp-hot');
  assert.equal(mod.getTempColorClass(61, { pi_model: '3B+' }), 'temp-critical');
  assert.deepEqual(mod.assessDevice({ pi_model: '4', celsius: 50, throttled: 0x5 }).flags.map(f => f.code), ['THR', 'UV']);
});

test('protocol accepts optional throttled/pi_model_name and rejects bad flags', () => {
  const protocol = require('../lib/protocol');
  const base = { type: 'temperature', hostname: 'pi', temperature: { celsius: 40, fahrenheit: 104 } };
  assert.equal(protocol.validateTemperatureMessage({ ...base, throttled: 0x50005, pi_model_name: 'Raspberry Pi 4 Model B Rev 1.5' }).valid, true);
  assert.equal(protocol.validateTemperatureMessage({ ...base, throttled: null }).valid, true);
  for (const throttled of [-1, '0x5', 2 ** 32, 1.5]) {
    assert.equal(protocol.validateTemperatureMessage({ ...base, throttled }).valid, false, String(throttled));
  }
  assert.equal(protocol.validateTemperatureMessage({ ...base, pi_model_name: 'x\u001b[2J' }).valid, false);
});
