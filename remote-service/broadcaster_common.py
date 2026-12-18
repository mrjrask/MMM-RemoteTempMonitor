"""Shared signing and bounded HTTP diagnostics for standalone broadcasters."""
import glob
import hashlib
import hmac
import json
import math
import os
import re
import subprocess
import threading
from http.server import ThreadingHTTPServer


def _normalize(value):
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Non-finite value in broadcast")
        return int(value) if value.is_integer() else value
    if isinstance(value, dict):
        return {key: _normalize(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_normalize(item) for item in value]
    return value


def read_load_average():
    """Return 1-, 5-, 15-minute system load, or None on unsupported platforms."""
    try:
        return [round(value, 2) for value in os.getloadavg()]
    except (AttributeError, OSError):
        return None


def sign_message(message, secret):
    # Match JSON.stringify for one-decimal readings and integer timestamps.
    payload = json.dumps(_normalize(message), separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


# Ordered most-specific first: "pi 400" must win over "pi 4", "3 model b plus"
# over "pi 3", and every Compute Module over the board it is based on.
_PI_MODEL_PATTERNS = (
    ("compute module 5", "CM5"),
    ("compute module 4", "CM4"),
    ("compute module 3 plus", "CM3+"),
    ("compute module 3", "CM3"),
    ("compute module", "CM1"),
    ("pi 500", "500"),
    ("pi 5", "5"),
    ("pi 400", "400"),
    ("pi 4", "4"),
    ("pi 3 model b plus", "3B+"),
    ("pi 3 model a plus", "3A+"),
    ("pi 3", "3"),
    ("pi 2", "2"),
    ("zero 2", "0W2"),
    ("zero w", "0W"),
    ("zero", "0"),
    ("raspberry pi model", "1"),
)


def parse_pi_model(model_str):
    """Map a /proc/device-tree/model string to a short model name, or None."""
    if not model_str:
        return None
    text = " ".join(str(model_str).replace("\0", " ").lower().split())
    if "cm5" in text:
        return "CM5"
    for needle, name in _PI_MODEL_PATTERNS:
        if needle in text:
            return name
    return None


def clean_model_name(model_str):
    """Return the raw board name trimmed to a broadcast-safe single line, or None."""
    if not model_str:
        return None
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", str(model_str)).strip()
    text = " ".join(text.split())
    return text[:128] or None


_THROTTLED_SYSFS_GLOB = "/sys/devices/platform/soc*/*firmware/get_throttled"


class ThrottleReader:
    """Read the firmware throttle flags (the `vcgencmd get_throttled` bitmask).

    Bits 0-3 are the current state (under-voltage, ARM frequency capped,
    throttled, soft temperature limit active); bits 16-19 record whether each
    has happened since boot. Returns None when the source is unavailable, and
    stops retrying a source that is missing so it costs nothing on non-Pi hosts.
    """

    def __init__(self, sysfs_glob=_THROTTLED_SYSFS_GLOB, vcgencmd="vcgencmd"):
        self._sysfs_glob = sysfs_glob
        self._vcgencmd = vcgencmd
        self._sysfs_path = None
        self._sysfs_checked = False
        self._vcgencmd_available = True

    def read(self):
        value = self._read_sysfs()
        if value is None:
            value = self._read_vcgencmd()
        return value

    def _read_sysfs(self):
        if not self._sysfs_checked:
            self._sysfs_checked = True
            matches = sorted(glob.glob(self._sysfs_glob))
            self._sysfs_path = matches[0] if matches else None
        if not self._sysfs_path:
            return None
        try:
            with open(self._sysfs_path, "r", encoding="ascii") as handle:
                return parse_throttled(handle.read())
        except (OSError, ValueError):
            self._sysfs_path = None
            return None

    def _read_vcgencmd(self):
        if not self._vcgencmd_available:
            return None
        try:
            result = subprocess.run([self._vcgencmd, "get_throttled"], capture_output=True,
                                    text=True, timeout=2, check=False)
        except (OSError, subprocess.SubprocessError):
            self._vcgencmd_available = False
            return None
        if result.returncode != 0:
            return None
        try:
            return parse_throttled(result.stdout)
        except ValueError:
            return None


def parse_throttled(text):
    """Parse "throttled=0x50005" (vcgencmd) or "50005" (sysfs) into an int."""
    raw = str(text).strip()
    if "=" in raw:
        raw = raw.split("=", 1)[1].strip()
    value = int(raw, 16)
    if value < 0 or value > 0xFFFFFFFF:
        raise ValueError("throttled value out of range")
    return value


class DiagnosticsServer(ThreadingHTTPServer):
    """Limit slow HTTP clients to eight workers and five-second socket timeouts."""
    daemon_threads = True
    block_on_close = False
    request_queue_size = 8

    def __init__(self, *args, **kwargs):
        self._slots = threading.BoundedSemaphore(8)
        super().__init__(*args, **kwargs)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(5)
        return connection, address

    def process_request(self, request, client_address):
        if not self._slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()
