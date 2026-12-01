# Windows Remote Temperature Monitor

This installer runs a Python service that broadcasts CPU temperature over UDP for the MagicMirror module.

## Requirements

- Windows 10/11
- A machine-wide Python 3.9+ installation available to SYSTEM (not a Microsoft Store alias or per-user installation)
- Administrator access

## Installation

Open PowerShell as Administrator and run:

```powershell
cd MMM-RemoteTempMonitor\remote-service\Windows
.\install.ps1
```

The installer:
- Copies the broadcaster script to `%ProgramData%\RemoteTempMonitor`
- Installs required Python dependencies (`wmi`, `pywin32`)
- Registers a scheduled task that runs at startup as SYSTEM

## Updating

Open PowerShell as Administrator and run:

```powershell
cd MMM-RemoteTempMonitor\remote-service\Windows
.\update.ps1
```

The update script runs `git pull --ff-only` on the checkout (Git must be on PATH), then reruns the installer to copy the new files and restart the scheduled task. If the pull fails, the update stops before anything is reinstalled.

## Temperature Sources

The script checks multiple sources for temperature data:

1. **OpenHardwareMonitor** (preferred)
   - If you run OpenHardwareMonitor, it exposes CPU temperature via WMI.
2. **ACPI Thermal Zones** (fallback)
   - Some systems expose a temperature via `MSAcpi_ThermalZoneTemperature`. This may not map to CPU temperature on all hardware.

## Uninstall

```powershell
Unregister-ScheduledTask -TaskName "RemoteTempMonitor" -Confirm:$false
Remove-Item -Recurse -Force "$env:ProgramData\RemoteTempMonitor"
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

The installer creates an isolated Python environment under ProgramData and records its absolute interpreter path in the SYSTEM task. Dependency installation failures abort setup.
