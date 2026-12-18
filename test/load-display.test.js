const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const protocol = require('../lib/protocol');

function display(devices, config = {}) {
  let definition;
  const element = tag => ({ tag, children: [], style: { setProperty() {} },
    appendChild(child) { this.children.push(child); } });
  vm.runInNewContext(fs.readFileSync(require.resolve('../MMM-RemoteTempMonitor.js'), 'utf8'), {
    Module: { register: (_, value) => { definition = value; } },
    document: { createElement: element, createTextNode: text => ({ textContent: text }) }
  });
  Object.assign(definition, { config: { ...definition.defaults, ...config }, loaded: true,
    currentPage: 0, devices });
  return definition.getDom().children[0];
}

test('load sits between Device and temperature columns, including zero and unavailable readings', () => {
  const devices = [
    { hostname: 'loaded', celsius: 45, fahrenheit: 113, load: [0, 1.25, 2.5] },
    { hostname: 'legacy', celsius: 40, fahrenheit: 104 }
  ];
  for (const config of [{}, { showCelsius: false }, { showFahrenheit: false }]) {
    const table = display(devices, config);
    const headers = table.children[0].children[0].children.map(cell => cell.textContent);
    assert.deepEqual(headers.slice(0, 2), ['Device', 'Load']);
    assert.equal(headers.includes('°C'), config.showCelsius !== false);
    assert.equal(headers.includes('°F'), config.showFahrenheit !== false);
    const rows = table.children[1].children;
    assert.equal(rows[0].children[1].textContent, '0.00 / 1.25 / 2.50');
    assert.equal(rows[0].children[1].className, 'load');
    assert.equal(rows[1].children[1].textContent, '—');
    assert.equal(rows[0].children.length, headers.length);
  }
});

test('invalid optional load is ignored without losing valid temperatures', () => {
  const message = { type: 'temperature', hostname: 'pi', temperature: { celsius: 40, fahrenheit: 104 } };
  for (const load of [undefined, null, 'bad', [1, 2], [-1, 2, 3], [NaN, 2, 3], [Infinity, 2, 3], ['1', 2, 3]]) {
    const result = protocol.validateTemperatureMessage({ ...message, load });
    assert.equal(result.valid, true);
    assert.equal(result.load, null);
  }
  assert.deepEqual(protocol.validateTemperatureMessage({ ...message, load: [0, 1, 2] }).load, [0, 1, 2]);
});
