# MMM-RemoteTempMonitor

A MagicMirror² module for monitoring CPU temperatures from multiple Raspberry Pi devices on your local network.

![License](https://img.shields.io/badge/license-MIT-blue.svg)

## Overview

MMM-RemoteTempMonitor displays real-time CPU temperatures from Raspberry Pi devices on your local network. Each device runs a lightweight Python service that broadcasts its temperature, and the MagicMirror module displays them with color-coded indicators.

## Features

- **Real-time monitoring** - Displays CPU temperatures from multiple Raspberry Pi devices
- **Color-coded display** - Temperature values change color from green (normal) to purple (critical)
- **Model-aware color scales** - Each device is colored against its own throttling limits (Pi 4/5, Pi 3B+, older Pis, Mac/Windows)
- **Live throttle flags** - Pis report their firmware throttle state; `THR` and `UV` badges show active throttling and under-voltage
- **Automatic discovery** - Devices are automatically detected when they broadcast
- **Hostname identification** - Each device is identified by its hostname
- **Dual temperature units** - Shows both Celsius and Fahrenheit (configurable)
- **Lightweight** - Minimal resource usage on both broadcaster and receiver
- **Easy setup** - Simple installation scripts for both components
- **Aggregate rebroadcast endpoint** - The MagicMirror node helper republishes the full displayed device snapshot on a dedicated HTTP port for other projects

## Color Scale

The temperature display uses an intuitive color scale. The ranges below are the default (Raspberry Pi 4/5) scale; other boards use the scales in [Per-Model Thermal Profiles](#per-model-thermal-profiles):

- 🟢 **Green** (< 50°C) - Normal operating temperature
- 🟢 **Lime** (50-55°C) - Warm
- 🟡 **Yellow** (55-60°C) - Warmer
- 🟠 **Amber** (60-65°C) - Hot
- 🟠 **Orange** (65-70°C) - Hotter
- 🔴 **Red-orange** (70-75°C) - Very hot
- 🔴 **Red** (75-80°C) - Severe
- 🟣 **Purple** (80-85°C) - Critical (pulsing; Pi 4/5 soft throttle)
- 🟣 **Magenta** (85°C+) - Extreme (fast pulse; hard throttle)

## Screenshots

```
┌─────────────────────────────────┐
│ Device          °C      °F      │
├─────────────────────────────────┤
│ raspberrypi     42.5    108.5   │  (Green)
│ pi-server       58.3    136.9   │  (Yellow)
│ pi-cluster-1    72.1    161.8   │  (Red)
└─────────────────────────────────┘
```

## Installation

### Part 1: Install the MagicMirror Module

1. Navigate to your MagicMirror's modules folder:
```bash
cd ~/MagicMirror/modules
```

2. Clone this repository:
```bash
git clone https://github.com/mrjrask/MMM-RemoteTempMonitor.git
```

3. Add the module to your MagicMirror config file (`~/MagicMirror/config/config.js`):
```javascript
{
    module: "MMM-RemoteTempMonitor",
    position: "top_right",  // Or any position you prefer
    config: {
        // See configuration options below
    }
}
```

4. Restart MagicMirror

### Part 2: Install the Remote Service on Raspberry Pi Devices

For each Raspberry Pi you want to monitor:

1. Clone this repository on the Raspberry Pi:
```bash
git clone https://github.com/mrjrask/MMM-RemoteTempMonitor.git
cd MMM-RemoteTempMonitor/remote-service/Pi
```

2. Run the Raspberry Pi broadcaster installation script:
```bash
sudo ./install.sh
```

The installer starts both temperature and status broadcasters. The optional [status display](README-STATUS.md) shows package updates and local repository changes. New services run as the account invoking sudo; existing service accounts and environment configuration are preserved.

### Device load

The **Load** column between Device and °C shows the 1-, 5-, and 15-minute system load averages (for example, `0.25 / 0.50 / 0.75`). Values use gray text at 51% of the temperature font size, including on small screens. Load averages count runnable or waiting tasks; they are not CPU percentages.

Update the remote broadcasters to version 1.4.0 or later to report load (on Pis, run `remote-service/Pi/update.sh`). Older broadcasters and unsupported platforms, including Windows, show `—`. The optional local host monitor also reports load on supported systems. Temperature packets and HTTP snapshots expose these values as a three-number `load` array.

## Configuration Options

Here are the configuration options for the MagicMirror module:

| Option | Description | Default |
|--------|-------------|---------|
| `port` | UDP port to listen on | `9876` |
| `updateInterval` | How often to refresh display (ms) | `5000` |
| `maxDeviceAge` | Remove devices not seen for this long (ms) | `30000` |
| `cleanupInterval` | How often to check for stale devices (ms) | `10000` |
| `statusMaxDeviceAge` | How long to retain status broadcasts (ms) | `1200000` |
| `showFahrenheit` | Show Fahrenheit temperature | `true` |
| `showCelsius` | Show Celsius temperature | `true` |
| `sortBy` | Sort devices by "hostname" or "temperature" | `"temperature"` |
| `devicesPerPage` | Number of devices to show per page | `9` |
| `monitorLocalHost` | Include MagicMirror host temperature when available | `false` |
| `showLastSeen` | Show the age of each device update | `false` |
| `showIpAddress` | Show each sender source IP address | `false` |
| `maxDevices` | Maximum identities per packet type; additional new identities are ignored until space is available | `256` |
| `maxPacketAge` | Maximum signed-packet clock difference (ms); temperature tolerance is also limited by `maxDeviceAge` | `120000` |
| `sharedSecret` | Optional shared secret used to verify HMAC signatures on incoming packets | `""` |
| `tempsEndpointPath` | HTTP path that exposes the latest received temperature snapshot on the MagicMirror HTTP server | `"/temps"` |
| `aggregatePort` | Dedicated HTTP port that rebroadcasts the aggregate temperature snapshot for other projects | `9877` |
| `aggregateHost` | Bind address of the dedicated endpoint; set to `"0.0.0.0"` for remote clients when using a token | `"127.0.0.1"` |
| `snapshotToken` | Bearer token required for remote requests to both aggregate endpoints | `""` (loopback only) |
| `aggregateEndpointPath` | HTTP path on `aggregatePort` that serves the aggregate temperature snapshot | `"/temps"` |
| `latestServiceVersion` | Expected remote-service version; devices reporting an older (or no) `service_version` get a red dot before their name. Defaults to `remote-service/VERSION` | `""` |
| `showServiceUpdateDot` | Show the red dot for devices running an outdated remote-service | `true` |
| `tempThresholds` | Temperature thresholds for color coding (°C); the Pi 4/5 scale and the fallback for unknown devices | See below |
| `modelAwareThresholds` | Pick each device's color scale from its reported Pi model or platform. Set `false` to use `tempThresholds` for every device | `true` |
| `tempThresholdsByModel` | Partial threshold overrides keyed by `pi_model` (e.g. `"3B+"`, `"CM4"`) or `platform` (`"macOS"`, `"Windows"`) | `{}` |
| `tempThresholdsByHost` | Partial threshold overrides keyed by hostname; applied after `tempThresholdsByModel` | `{}` |
| `showThrottleFlags` | Show `THR` (throttling now) and `UV` (under-voltage now) badges next to Pis that report them | `true` |



### HTTP Data Endpoints

There are three `/temps` endpoints with different scopes:

- The remote broadcaster service serves only its own latest local reading at `http://127.0.0.1:9876/temps` on that Pi. Set `TEMP_MONITOR_HTTP_HOST=0.0.0.0` in `/etc/default/temp-monitor` to enable direct access from a trusted LAN; direct broadcaster HTTP endpoints have no authentication. This is why another project pointed at port `9876` only sees one device.
- The MagicMirror node helper still serves the aggregated device snapshot on the computer running MagicMirror, using the same HTTP port as MagicMirror itself. For the default MagicMirror port, use `http://<MagicMirror host IP address>:8080/temps`.
- The MagicMirror node helper also starts a dedicated aggregate rebroadcast server on `aggregatePort` (`9877` by default). Point other projects at this new port when they need the same full set of devices that the module is actively showing.

Both MagicMirror aggregate endpoints allow local requests by default. To serve another computer, configure `aggregateHost: "0.0.0.0"` and a nonempty `snapshotToken`, then send `Authorization: Bearer <token>` with requests. The endpoint on MagicMirror's own HTTP port also requires the token for remote requests. Keep the token out of browser JavaScript and URLs.

Use this URL format for the dedicated aggregate rebroadcast endpoint:

```text
http://<MagicMirror host IP address>:<aggregatePort>/temps
```

If the MagicMirror host IP address is `192.168.1.201` and you keep the default aggregate port, browse to:

```text
http://192.168.1.201:9877/temps
```

The aggregate response includes every currently known device, its source IP address, the most recent temperatures, hardware metadata, and last-seen timestamp values. It also includes PiNOC-friendly aliases (`temps` and `temperatures` lists, plus per-device `device_id`, `id`, `name`, `temp_c`, and `temperature_c` fields) so PiNOC can read the same data the MagicMirror module displays from `http://<MagicMirror host IP address>:9877/temps`:

```json
{
  "type": "temperature_snapshot",
  "count": 1,
  "updatedAt": "2026-07-23T12:00:00.000Z",
  "devices": [
    {
      "deviceId": "192.168.1.42:raspberrypi",
      "device_id": "192.168.1.42:raspberrypi",
      "id": "192.168.1.42:raspberrypi",
      "hostname": "raspberrypi",
      "name": "raspberrypi",
      "celsius": 45.2,
      "temp_c": 45.2,
      "temperature_c": 45.2,
      "fahrenheit": 113.4,
      "pi_model": "4",
      "pi_model_name": "Raspberry Pi 4 Model B Rev 1.5",
      "pi_ram": "4GB",
      "throttled": 0,
      "platform": null,
      "cpu_arch": null,
      "temperature": {
        "celsius": 45.2,
        "fahrenheit": 113.4
      },
      "lastSeen": 1784808000000,
      "ip": "192.168.1.42"
    }
  ],
  "temps": [
    "same device objects as devices"
  ],
  "temperatures": [
    "same device objects as devices"
  ]
}
```

Set `aggregatePort` if port `9877` is already in use, and set `aggregateEndpointPath` if another project needs the dedicated aggregate endpoint at a different route. Set `tempsEndpointPath` only if you need to change the route on the MagicMirror HTTP server.

### Optional Packet Authentication

For trusted LANs, no authentication is required. To reject packets from senders that do not know a shared secret, configure the same value on MagicMirror and each broadcaster. Broadcasters sign each packet with HMAC-SHA256 rather than sending the secret itself:

```javascript
config: {
    sharedSecret: "change-me"
}
```

On broadcaster hosts, set:

```bash
TEMP_MONITOR_SHARED_SECRET=change-me
```

Upgrade all broadcasters to service version 1.2.0 for consistent signatures at whole-number temperatures and Unicode hostnames. Signed packets require synchronized clocks and fresh integer-second timestamps; duplicate or older timestamps for the same device/type are rejected.

The CLI can use the same secret through `TEMP_MONITOR_SHARED_SECRET` or `--shared-secret`.

### Local Host Monitoring

Set `monitorLocalHost: true` to include the MagicMirror host itself when a local CPU temperature source is available. This is disabled by default so installations that only want remote devices do not need local temperature dependencies.

### Temperature Thresholds

The default temperature thresholds (in Celsius). Each value is the temperature at which that color starts:

```javascript
tempThresholds: {
    warm: 50,        // 50-55°C: lime (below 50°C: green)
    warmer: 55,      // 55-60°C: yellow
    hot: 60,         // 60-65°C: amber
    hotter: 65,      // 65-70°C: orange
    veryHot: 70,     // 70-75°C: red-orange
    severe: 75,      // 75-80°C: red
    critical: 80,    // 80-85°C: purple (pulsing)
    extreme: 85      // 85°C+: magenta (fast pulse)
}
```

These defaults match the Raspberry Pi 4 and Pi 5 families, which begin soft throttling (reducing CPU frequency) at 80°C and throttle the CPU and GPU at the 85°C hard limit. They are also used for any device whose model is unknown. Idle Pis typically sit around 40-55°C depending on case and cooling.

### Per-Model Thermal Profiles

Raspberry Pi firmware throttles at different temperatures on different boards, so with `modelAwareThresholds: true` (the default) each device is colored against its own limits. The model comes from the `pi_model` field the broadcaster sends; Mac and Windows broadcasters send `platform` instead.

| Profile | Devices (`pi_model` / `platform`) | Throttling | Purple (critical) | Magenta (extreme) |
|---|---|---|---|---|
| Pi 4/5 family | `4`, `400`, `CM4`, `5`, `500`, `CM5` | Soft from 80°C, hard limit 85°C | 80°C | 85°C |
| Pi 3B+/3A+ | `3B+`, `3A+` | Soft limit 60°C (`temp_soft_limit`), hard limit 85°C | 60°C | 85°C |
| Older Pis | `1`, `2`, `3`, `0`, `0W`, `0W2`, `CM1`, `CM3`, `CM3+` | Hard limit 85°C only | 80°C (approaching limit) | 85°C |
| Desktop | `macOS`, `Windows`, non-Pi Linux host | Vendor-specific; CPUs run 90-100°C under load | 90°C | 95°C |
| Unknown | No model or platform reported | — | from `tempThresholds` | from `tempThresholds` |

The full threshold values live in [`lib/thermal.js`](lib/thermal.js). The Pi 4/5 and older-Pi profiles use your `tempThresholds`; the Pi 3B+/3A+ and desktop profiles have their own built-in scales:

```javascript
// Pi 3B+/3A+               // Desktop
warm: 45,  warmer: 48,      warm: 60,  warmer: 65,
hot: 51,   hotter: 54,      hot: 70,   hotter: 75,
veryHot: 56, severe: 58,    veryHot: 80, severe: 85,
critical: 60, extreme: 85   critical: 90, extreme: 95
```

Override any profile partially by model, platform or hostname. Missing tiers are inherited:

```javascript
config: {
    // A 3B+ with temp_soft_limit=70 in config.txt
    tempThresholdsByModel: { "3B+": { critical: 70 } },
    // One Pi in a hot enclosure
    tempThresholdsByHost: { "garage-pi": { severe: 70, critical: 75 } }
}
```

Set `modelAwareThresholds: false` to color every device with `tempThresholds`, as in earlier versions.

### Live Throttle State

Raspberry Pi broadcasters (remote-service 1.3.0 and later) also send `throttled`, the firmware bitmask reported by `vcgencmd get_throttled`. This reflects what the hardware is really doing, even if `temp_limit` or `temp_soft_limit` has been changed in `config.txt`:

- When a Pi is throttling or at its soft temperature limit **right now** (bits 2 and 3), its temperature is shown at least purple (critical), whatever the thresholds say.
- With `showThrottleFlags: true`, a magenta `THR` badge marks active throttling or a capped ARM frequency (bits 1-3), and a yellow `UV` badge marks active under-voltage (bit 0), which usually means a weak power supply.
- Space for both badges is reserved while `showThrottleFlags` is enabled, so indicators appearing or clearing do not change the module width. Set it to `false` to remove the badges and their reserved space.
- Past events since boot (bits 16-19) are passed through in the snapshot `throttled` value but do not change the display.

Older broadcasters simply omit the field. Update them with `remote-service/Pi/update.sh` to get the new model names (`3B+`, `CM4`, `400`, ...) and throttle reporting.

### Example Configuration

```javascript
{
    module: "MMM-RemoteTempMonitor",
    position: "top_right",
    config: {
        port: 9876,
        showFahrenheit: true,
        showCelsius: true,
        sortBy: "temperature",  // Show hottest first
        devicesPerPage: 9,
        aggregatePort: 9877,
        aggregateEndpointPath: "/temps",
        tempThresholds: {
            warm: 50,
            warmer: 55,
            hot: 60,
            hotter: 65,
            veryHot: 70,
            severe: 75,
            critical: 80,
            extreme: 85
        }
    }
}
```

## How It Works

1. **Remote Service**: Each Raspberry Pi runs a Python service (`temp_broadcaster.py`) that:
   - Reads the CPU temperature from `/sys/class/thermal/thermal_zone0/temp`
   - Broadcasts the temperature and hostname via UDP every 5 seconds
   - Runs as a systemd service for automatic startup

2. **MagicMirror Module**: The module consists of:
   - `node_helper.js`: Listens for UDP broadcasts on the local network
   - `MMM-RemoteTempMonitor.js`: Displays the temperature data
   - `MMM-RemoteTempMonitor.css`: Provides color-coded styling

3. **Communication**: Data is broadcast in JSON format:
```json
{
    "type": "temperature",
    "hostname": "raspberrypi",
    "temperature": {
        "celsius": 45.2,
        "fahrenheit": 113.4
    },
    "timestamp": 1700000000
}
```


## CLI Monitor

You can also watch the same UDP temperature broadcasts directly from a terminal without starting MagicMirror:

```bash
node bin/remote-temp-monitor-cli.js
```

The CLI listens on the same UDP port as the MagicMirror module, discovers broadcasting devices, sorts them with the same default hottest-first behavior, and prints a table with the device name, Celsius and Fahrenheit readings, thermal status, last-seen age, and source IP.

Useful options:

```bash
# Listen on a custom UDP port
node bin/remote-temp-monitor-cli.js --port 9876

# Sort alphabetically by hostname
node bin/remote-temp-monitor-cli.js --sort hostname

# Show only Celsius and keep previous terminal output visible
node bin/remote-temp-monitor-cli.js --celsius-only --no-clear
```

Run `node bin/remote-temp-monitor-cli.js --help` for the full option list. Use `--shared-secret` or `TEMP_MONITOR_SHARED_SECRET` when packet authentication is enabled.

## Remote Service Management

On Raspberry Pi devices running the broadcaster service:

```bash
# Check status
sudo systemctl status temp-monitor

# View logs
sudo journalctl -u temp-monitor -f

# Restart service
sudo systemctl restart temp-monitor

# Stop service
sudo systemctl stop temp-monitor

# Start service
sudo systemctl start temp-monitor
```

### Sending Updates Across Subnets

UDP broadcast packets do not cross routers by default. To send updates to other subnets or specific hosts, set `TEMP_MONITOR_TARGETS` in `/etc/default/temp-monitor` (installed by the `remote-service/install.sh` script). Provide a comma-separated list of broadcast or unicast addresses:

```bash
# Example: two directed broadcasts
TEMP_MONITOR_TARGETS=192.168.1.255,192.168.2.255

# Example: explicit MagicMirror hosts
TEMP_MONITOR_TARGETS=10.0.0.10,10.0.0.11
```

After editing, reload the service:

```bash
sudo systemctl restart temp-monitor
```

## Troubleshooting

### `/temps` does not load in a browser

- Direct remote browser access requires `TEMP_MONITOR_HTTP_HOST=0.0.0.0`; then include the broadcaster TCP port: `http://192.168.1.201:9876/temps`.
- If you are checking the MagicMirror aggregate endpoint, include the URL scheme and MagicMirror HTTP port. For the default MagicMirror port, use `http://192.168.1.201:8080/temps`, not `192.168.1.201/temps`.
- Use the MagicMirror host IP address for the aggregate endpoint, and the remote Pi IP address for the direct broadcaster endpoint.
- Confirm MagicMirror itself is reachable from the same browser, for example `http://192.168.1.201:8080/`.
- If you changed MagicMirror's `port` in `config/config.js`, use that port in the `/temps` URL.
- An empty JSON response with `"count": 0` means the endpoint is working, but MagicMirror has not received a valid UDP temperature packet yet. Continue with the checks below.

### Module shows "No temperature monitors found"

1. Verify the remote service is running on your Raspberry Pi:
   ```bash
   sudo systemctl status temp-monitor
   ```

2. Check that devices are on the same network

3. Verify the UDP port (9876) is not blocked by firewall

4. Check MagicMirror logs:
   ```bash
   pm2 logs MagicMirror
   ```

### Temperatures not updating

- Ensure the `maxDeviceAge` config isn't too short
- Check that the broadcast interval on the remote service matches expectations
- Verify network connectivity between devices

### Service won't start on Raspberry Pi

```bash
# Check for errors
sudo journalctl -u temp-monitor -n 50

# Verify temperature sensor exists
cat /sys/class/thermal/thermal_zone0/temp
```

## Network Security

This module broadcasts temperature data unencrypted over your local network. Only use on trusted networks. By default broadcasts stay on the local subnet unless you configure directed targets.

## Customization

### Changing Broadcast Interval

Edit `/opt/remote-temp-monitor/temp_broadcaster.py` and modify:
```python
BROADCAST_INTERVAL = 5  # seconds
```

Then restart the service:
```bash
sudo systemctl restart temp-monitor
```

### Custom Styling

You can customize the appearance by editing `MMM-RemoteTempMonitor.css` in the module directory.

## Compatibility

- **MagicMirror²**: Version 2.x
- **Remote Devices**: Raspberry Pi (all models with thermal sensor)
- **Operating System**: Raspberry Pi OS (formerly Raspbian)
- **Node.js**: Version 22 or higher
- **Python**: Version 3.9 or higher

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License

Copyright (c) 2024

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Credits

Developed by [mrjrask](https://github.com/mrjrask)

## Support

If you encounter issues or have questions:
- Open an issue on [GitHub](https://github.com/mrjrask/MMM-RemoteTempMonitor/issues)
- Check the troubleshooting section above
- Review the logs on both the MagicMirror and remote service

## Changelog

### Version 1.0.0
- Initial release
- UDP broadcast-based temperature monitoring
- Color-coded temperature display
- Support for multiple Raspberry Pi devices
- Automatic device discovery and cleanup


## Development

CI runs the following tests plus JavaScript, Python, and shell syntax checks in
one job. Superseded runs on the same branch are cancelled.

```bash
npm test
python3 -m unittest discover -s tests -v
python3 -m unittest discover -s test -p 'test_*.py' -v
```

## Version 1.2.0

Repairs Pi installation and transactional updates, status collection and display,
cross-platform packet signing, stale-device cleanup, bounded device storage and
HTTP workers, listener recovery, and status test coverage. Status HTTP defaults to
9878; all direct broadcaster diagnostics default to loopback. See
[the status guide](README-STATUS.md) for migration and update instructions.
