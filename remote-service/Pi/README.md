# Remote Temperature Monitor Service

A lightweight Python service for Raspberry Pi that broadcasts CPU temperature over the local network via UDP.

## Overview

This service reads the CPU temperature from the Raspberry Pi's thermal sensor and broadcasts it over UDP on port 9876. The MagicMirror module `MMM-RemoteTempMonitor` listens for these broadcasts and displays the temperature data.

## Features

- Reads CPU temperature directly from Raspberry Pi thermal sensor
- Broadcasts temperature in both Celsius and Fahrenheit
- Exposes the latest local reading at `http://<remote-pi-ip>:9876/temps` for direct browser diagnostics
- **Automatically detects Raspberry Pi model** (`1`, `0`, `0W`, `0W2`, `2`, `3`, `3B+`, `3A+`, `CM1`, `CM3`, `CM3+`, `4`, `400`, `CM4`, `5`, `500`, `CM5`) so MagicMirror can use the right thermal limits
- **Reports firmware throttle state** (`vcgencmd get_throttled`) so MagicMirror can flag active throttling and under-voltage
- **Automatically detects RAM size** (512MB, 1GB, 2GB, 4GB, 8GB, 16GB)
- Includes hostname for device identification
- Runs as a systemd service (auto-starts on boot)
- Lightweight and minimal resource usage
- JSON format for easy parsing

## Requirements

- Raspberry Pi (any model with thermal sensor)
- Python 3.x (pre-installed on Raspberry Pi OS)
- Root access for installation

## Installation

1. Clone or download this repository to your Raspberry Pi:
```bash
git clone https://github.com/mrjrask/MMM-RemoteTempMonitor.git
cd MMM-RemoteTempMonitor/remote-service/Pi
```

2. Run the installation script with sudo:
```bash
sudo ./install.sh
```

The shell wrapper runs the Python 3 installer. You can also invoke it directly:
```bash
sudo python3 install-full.sh
```

The installer installs both temperature and status services. It uses the account invoking sudo for new services and preserves existing accounts and configuration. See [the status guide](../../README-STATUS.md).

The installation script will:
- Copy the broadcaster script to `/opt/remote-temp-monitor/`
- Install and enable the systemd service
- Start the service automatically

## Updating the Service

If you need to update the broadcaster service with new code (e.g., to add model/RAM detection):

### Option 1: Using the update script (recommended)
```bash
cd MMM-RemoteTempMonitor/remote-service/Pi
sudo ./update.sh
```

The update script first runs `git pull --ff-only` (as the invoking user when run with sudo) to download changes, then installs from this checkout. It updates the temperature service and, when installed, the status service, preserving existing environment configuration. It can be invoked from any directory.

### Option 2: Manual update
```bash
cd MMM-RemoteTempMonitor/remote-service/Pi
sudo cp temp_broadcaster.py ../broadcaster_common.py /opt/remote-temp-monitor/
sudo systemctl restart temp-monitor.service
```

**Note:** The correct service name is `temp-monitor.service`

## Usage

The service runs automatically in the background. Here are some useful commands:

```bash
# Check service status
sudo systemctl status temp-monitor.service

# View live logs
sudo journalctl -u temp-monitor.service -f

# Stop the service
sudo systemctl stop temp-monitor.service

# Start the service
sudo systemctl start temp-monitor.service

# Restart the service
sudo systemctl restart temp-monitor.service

# Disable auto-start on boot
sudo systemctl disable temp-monitor.service
```

## Browser Diagnostics

The Raspberry Pi broadcaster also serves its latest local reading as JSON over HTTP, bound to `127.0.0.1` by default. Run `curl http://127.0.0.1:9876/temps` on the Pi. To allow remote browser access on a trusted LAN, set `TEMP_MONITOR_HTTP_HOST=0.0.0.0` in `/etc/default/temp-monitor` and restart the service. The direct HTTP endpoint has no authentication. If the remote Pi address is `192.168.1.201`, browse to:

```text
http://192.168.1.201:9876/temps
```

Use this endpoint to confirm the broadcaster itself is reading temperature data. This is separate from the MagicMirror `/temps` endpoint, which is served by the MagicMirror host on the MagicMirror HTTP port.

## Manual Testing

To test the broadcaster manually without installing as a service:

```bash
python3 temp_broadcaster.py
```

Press Ctrl+C to stop.

## Configuration

You can modify these settings in `temp_broadcaster.py`:

- `BROADCAST_PORT` (default: 9876) - UDP port for broadcasting
- `BROADCAST_INTERVAL` (default: 5) - Seconds between broadcasts
- `TEMP_MONITOR_HTTP_PORT` (default: 9876) - TCP port for the direct `/temps` diagnostics endpoint; set to `0` to disable it

After changing configuration, restart the service:
```bash
sudo systemctl restart temp-monitor.service
```

## Broadcast Format

The service broadcasts JSON messages in the following format:

```json
{
  "type": "temperature",
  "hostname": "raspberrypi",
  "temperature": {
    "celsius": 45.2,
    "fahrenheit": 113.4
  },
  "pi_model": "4",
  "pi_model_name": "Raspberry Pi 4 Model B Rev 1.5",
  "pi_ram": "4GB",
  "throttled": 0,
  "service_version": "1.3.0",
  "timestamp": 1700000000
}
```

`pi_model_name` is the full board name from `/proc/device-tree/model`. `throttled` is the `vcgencmd get_throttled` bitmask, read from sysfs or `vcgencmd`: bit 0 under-voltage, bit 1 ARM frequency capped, bit 2 throttled, bit 3 soft temperature limit active (all "right now"), and bits 16-19 the same conditions since boot. Either field is omitted when it can't be read. The service account needs read access to that sysfs file or to `vcgencmd`; the default `pi` user is in the `video` group, which allows `vcgencmd`.

## Troubleshooting

### Model and RAM info not showing in MagicMirror
If the temperature appears but model and RAM info doesn't:
1. Make sure you've updated the service with the latest code using `update.sh`
2. Restart the service: `sudo systemctl restart temp-monitor.service`
3. Check the logs to verify model/RAM detection: `sudo journalctl -u temp-monitor.service -n 50`
4. Verify the broadcast includes model/RAM data in the logs

### Service won't start
Check the logs for errors:
```bash
sudo journalctl -u temp-monitor.service -n 50
```

### Temperature reads as null
Ensure the thermal sensor file exists:
```bash
cat /sys/class/thermal/thermal_zone0/temp
```

### Broadcasts not received
- Ensure UDP port 9876 is not blocked by firewall
- Verify devices are on the same network
- Check that the service is running: `sudo systemctl status temp-monitor.service`

## Uninstallation

To remove the service:

```bash
# Stop and disable the service
sudo systemctl stop temp-monitor.service
sudo systemctl disable temp-monitor.service

# Remove files
sudo systemctl disable --now status-monitor.service
sudo rm /etc/systemd/system/temp-monitor.service /etc/systemd/system/status-monitor.service
sudo rm -rf /opt/remote-temp-monitor

# Reload systemd
sudo systemctl daemon-reload
```

## Network Security

This service broadcasts temperature data unencrypted over your local network. Only use on trusted networks. The broadcast is limited to the local subnet.

## License

MIT License - See main repository for details


## Optional Targets and Authentication

By default, the broadcaster sends UDP packets to the local broadcast address. To send updates to specific MagicMirror hosts or directed broadcast addresses, set a comma-separated target list before starting the service:

```bash
TEMP_MONITOR_TARGETS=10.0.0.10,192.168.1.255
```

To require authenticated packets, set the same shared secret here and in the MagicMirror module config. Broadcasters sign each packet with HMAC-SHA256 rather than sending the secret itself:

```bash
TEMP_MONITOR_SHARED_SECRET=change-me
```

Updates validate all sources, preserve environment configuration, use atomic file replacement, and restore previous files and service state if startup checks fail. The latest three backups per changed file are retained.
