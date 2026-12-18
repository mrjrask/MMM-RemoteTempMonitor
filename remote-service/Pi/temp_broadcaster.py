#!/usr/bin/env python3
"""
Remote Temperature Monitor - Broadcaster Service
Broadcasts Raspberry Pi CPU temperature over UDP for MagicMirror module
"""

import socket
import json
import sys
from pathlib import Path

try:
    from broadcaster_common import read_load_average, sign_message, DiagnosticsServer, parse_pi_model, clean_model_name, ThrottleReader
except ModuleNotFoundError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from broadcaster_common import read_load_average, sign_message, DiagnosticsServer, parse_pi_model, clean_model_name, ThrottleReader
import time
import platform
import logging
import os
import re
import threading
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse

# Keep in sync with remote-service/VERSION (checked by tests)
SERVICE_VERSION = "1.4.0"

# Configuration
BROADCAST_PORT = 9876
BROADCAST_INTERVAL = 5  # seconds
DEFAULT_HTTP_PORT = 9876
TEMP_FILE = "/sys/class/thermal/thermal_zone0/temp"
MODEL_FILE = "/proc/device-tree/model"
CPUINFO_FILE = "/proc/cpuinfo"
MEMINFO_FILE = "/proc/meminfo"

# Setup logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger('TempBroadcaster')

def parse_http_port(raw_value):
    """Parse the optional HTTP diagnostics port without breaking UDP broadcasts."""
    if raw_value is None:
        return DEFAULT_HTTP_PORT

    raw_value = raw_value.strip()
    if raw_value == "":
        logger.warning("TEMP_MONITOR_HTTP_PORT is empty; disabling HTTP temperature endpoint")
        return 0

    try:
        port = int(raw_value)
    except ValueError:
        logger.warning("TEMP_MONITOR_HTTP_PORT must be a number; disabling HTTP temperature endpoint")
        return 0

    if port < 0 or port > 65535:
        logger.warning("TEMP_MONITOR_HTTP_PORT must be between 0 and 65535; disabling HTTP temperature endpoint")
        return 0

    return port


class TemperatureBroadcaster:
    """Broadcasts CPU temperature over UDP"""

    def __init__(self, port=BROADCAST_PORT, interval=BROADCAST_INTERVAL):
        self.port = port
        self.interval = interval
        self.hostname = platform.node()
        self.shared_secret = os.getenv("TEMP_MONITOR_SHARED_SECRET", "").strip()
        self.http_port = parse_http_port(os.getenv("TEMP_MONITOR_HTTP_PORT"))
        self.sock = None
        self.http_server = None
        self.http_thread = None
        self.latest_snapshot = None
        self.snapshot_lock = threading.Lock()
        self.targets = self._get_targets()
        self.pi_model_name = self.get_pi_model_name()
        self.pi_model = self._parse_pi_model(self.pi_model_name) if self.pi_model_name else None
        self.pi_ram = self.get_pi_ram()
        self.throttle_reader = ThrottleReader()
        self._setup_socket()
        self._setup_http_server()

    def _setup_socket(self):
        """Setup UDP broadcast socket"""
        try:
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            logger.info(f"UDP socket created for broadcast on port {self.port}")
        except Exception as e:
            logger.error(f"Failed to create socket: {e}")
            raise


    def _setup_http_server(self):
        """Start a small HTTP endpoint for direct browser diagnostics."""
        if self.http_port <= 0:
            logger.info("HTTP temperature endpoint disabled")
            return

        broadcaster = self

        class TemperatureRequestHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                parsed = urlparse(self.path)
                if parsed.path not in ("/temps", "/"):
                    self.send_error(404, "Not Found")
                    return

                with broadcaster.snapshot_lock:
                    snapshot = broadcaster.latest_snapshot

                body = json.dumps(broadcaster.create_http_snapshot(snapshot)).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                logger.debug("HTTP %s - %s", self.address_string(), format % args)

        try:
            self.http_server = DiagnosticsServer((os.getenv("TEMP_MONITOR_HTTP_HOST", "127.0.0.1"), self.http_port), TemperatureRequestHandler)
            self.http_thread = threading.Thread(target=self.http_server.serve_forever, daemon=True)
            self.http_thread.start()
            logger.info(f"HTTP temperature endpoint available on TCP port {self.http_port}/temps")
        except Exception as e:
            logger.error(f"Failed to start HTTP endpoint on port {self.http_port}: {e}")
            self.http_server = None
            self.http_thread = None

    def update_latest_snapshot(self, temp_celsius, throttled=None):
        """Store the latest temperature reading for the HTTP endpoint."""
        if temp_celsius is None:
            return

        temp_fahrenheit = round((temp_celsius * 9/5) + 32, 1)
        with self.snapshot_lock:
            self.latest_snapshot = {
                "type": "temperature",
                "hostname": self.hostname,
                "temperature": {
                    "celsius": temp_celsius,
                    "fahrenheit": temp_fahrenheit
                },
                "pi_model": self.pi_model,
                "pi_model_name": getattr(self, "pi_model_name", None),
                "pi_ram": self.pi_ram,
                "throttled": throttled,
                "load": read_load_average(),
                "service_version": SERVICE_VERSION,
                "timestamp": int(time.time())
            }

    def create_http_snapshot(self, snapshot):
        """Create the JSON response returned by the direct /temps endpoint."""
        if snapshot is None:
            return {
                "type": "temperature_snapshot",
                "count": 0,
                "updatedAt": None,
                "devices": [],
                "temps": [],
                "temperatures": []
            }

        device = self.create_http_device(snapshot)

        return {
            "type": "temperature_snapshot",
            "count": 1,
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(snapshot["timestamp"])),
            "devices": [device],
            "temps": [device],
            "temperatures": [device]
        }

    def create_http_device(self, snapshot):
        """Create a compatibility-friendly device object for JSON consumers."""
        device_id = snapshot["hostname"]
        celsius = snapshot["temperature"]["celsius"]
        fahrenheit = snapshot["temperature"]["fahrenheit"]

        return {
            "deviceId": device_id,
            "device_id": device_id,
            "id": device_id,
            "hostname": snapshot["hostname"],
            "name": snapshot["hostname"],
            "celsius": celsius,
            "temp_c": celsius,
            "temperature_c": celsius,
            "fahrenheit": fahrenheit,
            "temp_f": fahrenheit,
            "temperature_f": fahrenheit,
            "temperature": {
                "celsius": celsius,
                "fahrenheit": fahrenheit
            },
            "pi_model": snapshot["pi_model"],
            "pi_model_name": snapshot.get("pi_model_name"),
            "pi_ram": snapshot["pi_ram"],
            "throttled": snapshot.get("throttled"),
            "load": snapshot.get("load"),
            "service_version": snapshot["service_version"],
            "lastSeen": snapshot["timestamp"] * 1000,
            "ip": None
        }

    def _get_targets(self):
        """Determine target addresses for temperature updates."""
        targets_raw = os.getenv("TEMP_MONITOR_TARGETS", "").strip()
        if not targets_raw:
            return ["<broadcast>"]

        targets = [target.strip() for target in targets_raw.split(",") if target.strip()]
        if not targets:
            return ["<broadcast>"]

        return targets

    def get_pi_model_name(self):
        """Read the full board name, e.g. "Raspberry Pi 3 Model B Plus Rev 1.3"."""
        try:
            model_file = Path(MODEL_FILE)
            if model_file.exists():
                return clean_model_name(model_file.read_text())

            cpuinfo_file = Path(CPUINFO_FILE)
            if cpuinfo_file.exists():
                for line in cpuinfo_file.read_text().split('\n'):
                    key, _, value = line.partition(':')
                    if key.strip().lower() == 'model' and 'raspberry pi' in value.lower():
                        return clean_model_name(value)

            return None
        except Exception as e:
            logger.warning(f"Could not detect Pi model: {e}")
            return None

    def get_pi_model(self):
        """
        Detect Raspberry Pi model and map to simplified name
        Returns: e.g. "5", "500", "CM5", "4", "400", "CM4", "3B+", "3A+", "3",
        "CM3", "2", "0W2", "0W", "0", "1", or None
        """
        return self._parse_pi_model(self.get_pi_model_name())

    def _parse_pi_model(self, model_str):
        """Parse model string and return simplified model name"""
        return parse_pi_model(model_str)

    def get_throttled(self):
        """Firmware throttle bitmask (see `vcgencmd get_throttled`), or None."""
        try:
            reader = getattr(self, "throttle_reader", None)
            return reader.read() if reader else None
        except Exception as e:
            logger.debug(f"Could not read throttle state: {e}")
            return None

    def get_pi_ram(self):
        """
        Detect total RAM and map to closest marketing value
        Returns: RAM string like "512MB", "1GB", "2GB", "4GB", "8GB", "16GB", or None
        """
        try:
            meminfo_file = Path(MEMINFO_FILE)
            if not meminfo_file.exists():
                return None

            meminfo = meminfo_file.read_text()
            # Look for MemTotal line
            for line in meminfo.split('\n'):
                if line.startswith('MemTotal:'):
                    # Extract KB value
                    match = re.search(r'(\d+)\s*kB', line)
                    if match:
                        mem_kb = int(match.group(1))
                        mem_mb = mem_kb / 1024
                        return self._map_ram_to_marketing(mem_mb)

            return None
        except Exception as e:
            logger.warning(f"Could not detect RAM: {e}")
            return None

    def _map_ram_to_marketing(self, mem_mb):
        """Map actual RAM to closest marketing value"""
        # Marketing values in MB
        marketing_values = [512, 1024, 2048, 4096, 8192, 16384]

        # Find closest value
        closest = min(marketing_values, key=lambda x: abs(x - mem_mb))

        # Format output
        if closest < 1024:
            return f"{closest}MB"
        else:
            return f"{closest // 1024}GB"

    def get_cpu_temperature(self):
        """
        Read CPU temperature from Raspberry Pi thermal zone
        Returns temperature in Celsius
        """
        try:
            temp_file = Path(TEMP_FILE)
            if temp_file.exists():
                # Temperature is in millidegrees Celsius
                temp_raw = temp_file.read_text().strip()
                temp_celsius = float(temp_raw) / 1000.0
                return round(temp_celsius, 1)
            else:
                logger.warning(f"Temperature file not found: {TEMP_FILE}")
                # Return a test value if running on non-RPi system
                return None
        except Exception as e:
            logger.error(f"Error reading temperature: {e}")
            return None

    def create_message(self, temp_celsius, throttled=None):
        """Create JSON message with temperature data"""
        if temp_celsius is None:
            return None

        # Calculate Fahrenheit
        temp_fahrenheit = round((temp_celsius * 9/5) + 32, 1)

        message = {
            "type": "temperature",
            "hostname": self.hostname,
            "temperature": {
                "celsius": temp_celsius,
                "fahrenheit": temp_fahrenheit
            },
            "pi_model": self.pi_model,
            "pi_model_name": getattr(self, "pi_model_name", None),
            "pi_ram": self.pi_ram,
            "throttled": throttled,
            "load": read_load_average(),
            "service_version": SERVICE_VERSION,
            "timestamp": int(time.time())
        }
        # Omit unknown optional fields to keep packets small and old receivers happy.
        message = {key: value for key, value in message.items()
                   if value is not None or key in ("pi_model", "pi_ram")}

        if self.shared_secret:
            message["hmac"] = self._sign_message(message)

        return json.dumps(message)

    def _sign_message(self, message):
        """Create an HMAC signature for a temperature message."""
        return sign_message(message, self.shared_secret)

    def broadcast(self, message):
        """Send message via UDP broadcast or unicast targets"""
        success = True
        try:
            for target in self.targets:
                target_address = (target, self.port)
                try:
                    self.sock.sendto(message.encode('utf-8'), target_address)
                    logger.debug(f"Broadcasted to {target}: {message}")
                except Exception as send_error:
                    logger.error(f"Broadcast to {target} failed: {send_error}")
                    success = False
            return success
        except Exception as e:
            logger.error(f"Broadcast failed: {e}")
            return False

    def run(self):
        """Main loop - read temperature and broadcast"""
        logger.info(f"Starting temperature broadcaster for '{self.hostname}'")
        logger.info(f"Broadcasting on port {self.port} every {self.interval} seconds")
        logger.info(f"Target addresses: {', '.join(self.targets)}")

        try:
            while True:
                temp = self.get_cpu_temperature()

                if temp is not None:
                    throttled = self.get_throttled()
                    self.update_latest_snapshot(temp, throttled)
                    message = self.create_message(temp, throttled)
                    if message and self.broadcast(message):
                        logger.debug(f"Broadcast: {self.hostname} - {temp}°C ({(temp * 9/5) + 32:.1f}°F)")
                else:
                    logger.warning("No temperature data available")

                time.sleep(self.interval)

        except KeyboardInterrupt:
            logger.info("Broadcaster stopped by user")
        except Exception as e:
            logger.error(f"Unexpected error: {e}")
            raise
        finally:
            if self.http_server:
                self.http_server.shutdown()
                self.http_server.server_close()
                logger.info("HTTP endpoint stopped")
            if self.sock:
                self.sock.close()
                logger.info("Socket closed")


def main():
    """Entry point"""
    broadcaster = TemperatureBroadcaster()
    broadcaster.run()


if __name__ == "__main__":
    main()
