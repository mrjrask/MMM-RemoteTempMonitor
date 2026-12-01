# macOS Remote Temperature Monitor

This installer runs a lightweight Python service that broadcasts CPU temperature over UDP for the MagicMirror module.

## Requirements

- macOS 11+ (Intel or Apple Silicon)
- Python 3.9+ installed and available in PATH
- Administrator access (the temperature command requires elevated privileges)

## Installation

```bash
cd MMM-RemoteTempMonitor/remote-service/Mac
sudo ./install.sh
```

The installer:
- Copies the broadcaster script to `/usr/local/remote-temp-monitor/`
- Installs a LaunchDaemon at `/Library/LaunchDaemons/com.remote-temp-monitor.plist`
- Starts the service immediately

## Updating

```bash
cd MMM-RemoteTempMonitor/remote-service/Mac
sudo ./update.sh
```

The update script runs `git pull --ff-only` (as the invoking user) on the checkout, then reruns the installer to copy the new files and restart the LaunchDaemon. If the pull fails (local changes or diverged history), the update stops before anything is reinstalled.

## How It Works

The broadcaster uses `powermetrics --samplers smc` to read the CPU temperature. This is compatible with both Intel and Apple Silicon Macs, but it requires root access. The LaunchDaemon runs as root to ensure access to the SMC sampler.

## Logs

- `/var/log/remote-temp-monitor.log`
- `/var/log/remote-temp-monitor.error.log`

## Uninstall

```bash
sudo launchctl unload /Library/LaunchDaemons/com.remote-temp-monitor.plist
sudo rm /Library/LaunchDaemons/com.remote-temp-monitor.plist
sudo rm -rf /usr/local/remote-temp-monitor
```


## Optional Targets and Authentication

By default, the broadcaster sends UDP packets to the local broadcast address. To send updates to specific MagicMirror hosts or directed broadcast addresses, set a comma-separated target list before starting the service:

```bash
TEMP_MONITOR_TARGETS=10.0.0.10,192.168.1.255
```

To require authenticated packets, set the same shared secret here and in the MagicMirror module config. Broadcasters sign each packet with HMAC-SHA256 rather than sending the secret itself:

```bash
TEMP_MONITOR_SHARED_SECRET=change-me
```

The installer resolves source paths from its own directory and records the absolute Python interpreter path in the LaunchDaemon. `powermetrics` support depends on your Mac hardware; unavailable readings are skipped and timed-out commands are terminated.
