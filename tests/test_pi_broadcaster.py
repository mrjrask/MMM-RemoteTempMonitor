import hashlib
import hmac
import importlib.util
import json
import sys
import tempfile
import threading
from pathlib import Path
import unittest
from unittest.mock import patch

MODULE_PATH = Path(__file__).resolve().parents[1] / 'remote-service' / 'Pi' / 'temp_broadcaster.py'
spec = importlib.util.spec_from_file_location('temp_broadcaster', MODULE_PATH)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PiBroadcasterParsingTests(unittest.TestCase):
    def setUp(self):
        self.broadcaster = module.TemperatureBroadcaster.__new__(module.TemperatureBroadcaster)
        self.broadcaster.hostname = 'pi-test'
        self.broadcaster.pi_model = '5'
        self.broadcaster.pi_ram = '8GB'
        self.broadcaster.shared_secret = ''
        self.broadcaster.latest_snapshot = None
        self.broadcaster.snapshot_lock = threading.Lock()


    def test_load_is_reported_in_packets_and_http_snapshots(self):
        with patch.object(module, 'read_load_average', return_value=[0, 0.5, 1.25]):
            self.broadcaster.shared_secret = 'test-secret'
            data = json.loads(self.broadcaster.create_message(40.0))
            signature = data.pop('hmac')
            self.assertEqual(signature, module.sign_message(data, 'test-secret'))
            self.assertEqual(data['load'], [0, 0.5, 1.25])
            self.broadcaster.update_latest_snapshot(40.0)
            snapshot = self.broadcaster.create_http_snapshot(self.broadcaster.latest_snapshot)
            self.assertEqual(snapshot['devices'][0]['load'], data['load'])

    def test_load_reader_handles_unsupported_platforms(self):
        common = sys.modules['broadcaster_common']
        with patch.object(common.os, 'getloadavg', return_value=(0.125, 0.5, 1.25), create=True):
            self.assertEqual(common.read_load_average(), [0.12, 0.5, 1.25])
        for error in (OSError, AttributeError):
            with patch.object(common.os, 'getloadavg', side_effect=error, create=True):
                self.assertIsNone(common.read_load_average())

    def test_parse_http_port_handles_invalid_values(self):
        self.assertEqual(module.parse_http_port(None), 9876)
        self.assertEqual(module.parse_http_port('9877'), 9877)
        self.assertEqual(module.parse_http_port(''), 0)
        self.assertEqual(module.parse_http_port('not-a-port'), 0)
        self.assertEqual(module.parse_http_port('70000'), 0)

    def test_parse_pi_model(self):
        cases = {
            'Raspberry Pi 5 Model B': '5',
            'Raspberry Pi 500 Rev 1.0': '500',
            'Raspberry Pi Compute Module 5': 'CM5',
            'Raspberry Pi 4 Model B Rev 1.5': '4',
            'Raspberry Pi 400 Rev 1.0': '400',
            'Raspberry Pi Compute Module 4 Rev 1.0': 'CM4',
            'Raspberry Pi 3 Model B Plus Rev 1.3': '3B+',
            'Raspberry Pi 3 Model A Plus Rev 1.0': '3A+',
            'Raspberry Pi 3 Model B Rev 1.2': '3',
            'Raspberry Pi Compute Module 3 Plus Rev 1.0': 'CM3+',
            'Raspberry Pi Compute Module 3 Rev 1.0': 'CM3',
            'Raspberry Pi 2 Model B Rev 1.1': '2',
            'Raspberry Pi Zero 2 W': '0W2',
            'Raspberry Pi Zero W Rev 1.1': '0W',
            'Raspberry Pi Zero Rev 1.3': '0',
            'Raspberry Pi Model B Plus Rev 1.2': '1',
            'Raspberry Pi 4 Model B Rev 1.5\x00': '4',
            'Generic Board': None,
            '': None,
        }
        for text, expected in cases.items():
            self.assertEqual(self.broadcaster._parse_pi_model(text), expected, text)

    def test_parse_throttled_formats(self):
        common = sys.modules['broadcaster_common']
        self.assertEqual(common.parse_throttled('throttled=0x50005\n'), 0x50005)
        self.assertEqual(common.parse_throttled('50005'), 0x50005)
        self.assertEqual(common.parse_throttled('0x0'), 0)
        with self.assertRaises(ValueError):
            common.parse_throttled('throttled=bogus')
        with self.assertRaises(ValueError):
            common.parse_throttled('1ffffffff')

    def test_throttle_reader_prefers_sysfs_and_tolerates_missing_sources(self):
        common = sys.modules['broadcaster_common']
        with tempfile.TemporaryDirectory() as tmp:
            fw = Path(tmp) / 'soc' / 'soc:firmware'
            fw.mkdir(parents=True)
            (fw / 'get_throttled').write_text('80008\n')
            reader = common.ThrottleReader(sysfs_glob=str(Path(tmp) / 'soc*' / '*firmware' / 'get_throttled'),
                                           vcgencmd='/nonexistent/vcgencmd')
            self.assertEqual(reader.read(), 0x80008)
            missing = common.ThrottleReader(sysfs_glob=str(Path(tmp) / 'none*'), vcgencmd='/nonexistent/vcgencmd')
            self.assertIsNone(missing.read())
            self.assertIsNone(missing.read())
            self.assertFalse(missing._vcgencmd_available)

    def test_message_carries_model_name_and_throttle_flags(self):
        self.broadcaster.pi_model = '3B+'
        self.broadcaster.pi_model_name = 'Raspberry Pi 3 Model B Plus Rev 1.3'
        data = json.loads(self.broadcaster.create_message(61.2, 0x8))
        self.assertEqual(data['pi_model'], '3B+')
        self.assertEqual(data['pi_model_name'], 'Raspberry Pi 3 Model B Plus Rev 1.3')
        self.assertEqual(data['throttled'], 8)
        # Unknown optional fields are omitted rather than sent as null.
        data = json.loads(self.broadcaster.create_message(40.0))
        self.assertNotIn('throttled', data)

    def test_clean_model_name_strips_control_characters(self):
        common = sys.modules['broadcaster_common']
        self.assertEqual(common.clean_model_name('Raspberry Pi 5 Model B Rev 1.0\x00\n'), 'Raspberry Pi 5 Model B Rev 1.0')
        self.assertEqual(len(common.clean_model_name('x' * 300)), 128)
        self.assertIsNone(common.clean_model_name('\x00'))

    def test_map_ram_to_marketing(self):
        self.assertEqual(self.broadcaster._map_ram_to_marketing(950), '1GB')
        self.assertEqual(self.broadcaster._map_ram_to_marketing(7900), '8GB')

    def test_create_message_includes_hmac_when_configured(self):
        self.broadcaster.shared_secret = 'secret'
        message = self.broadcaster.create_message(42.5)
        data = json.loads(message)
        signature = data.pop('hmac')
        expected = hmac.new(
            b'secret',
            json.dumps(data, separators=(',', ':')).encode('utf-8'),
            hashlib.sha256,
        ).hexdigest()

        self.assertEqual(signature, expected)
        self.assertNotIn('auth_token', data)
        self.assertEqual(data['temperature']['celsius'], 42.5)

    def test_http_snapshot_reports_latest_temperature(self):
        self.broadcaster.update_latest_snapshot(42.5)

        snapshot = self.broadcaster.create_http_snapshot(self.broadcaster.latest_snapshot)

        self.assertEqual(snapshot['type'], 'temperature_snapshot')
        self.assertEqual(snapshot['count'], 1)
        self.assertEqual(snapshot['devices'][0]['hostname'], 'pi-test')
        self.assertEqual(snapshot['devices'][0]['celsius'], 42.5)
        self.assertEqual(snapshot['devices'][0]['fahrenheit'], 108.5)
        self.assertEqual(snapshot['temps'], snapshot['devices'])
        self.assertEqual(snapshot['temperatures'], snapshot['devices'])
        self.assertEqual(snapshot['devices'][0]['device_id'], 'pi-test')
        self.assertEqual(snapshot['devices'][0]['id'], 'pi-test')
        self.assertEqual(snapshot['devices'][0]['name'], 'pi-test')
        self.assertEqual(snapshot['devices'][0]['temp_c'], 42.5)
        self.assertEqual(snapshot['devices'][0]['temperature_c'], 42.5)
        self.assertEqual(snapshot['devices'][0]['temperature']['celsius'], 42.5)

    def test_http_snapshot_is_empty_before_first_reading(self):
        snapshot = self.broadcaster.create_http_snapshot(None)

        self.assertEqual(snapshot['count'], 0)
        self.assertEqual(snapshot['devices'], [])
        self.assertEqual(snapshot['temps'], [])
        self.assertEqual(snapshot['temperatures'], [])
        self.assertIsNone(snapshot['updatedAt'])


if __name__ == '__main__':
    unittest.main()


class ServiceVersionTests(unittest.TestCase):
    def test_broadcaster_versions_match_version_file(self):
        root = Path(__file__).resolve().parents[1] / 'remote-service'
        expected = (root / 'VERSION').read_text().strip()
        for path in ('Pi/temp_broadcaster.py', 'Mac/temp_broadcaster_mac.py', 'Windows/temp_broadcaster_windows.py'):
            self.assertIn(f'SERVICE_VERSION = "{expected}"', (root / path).read_text(), path)

    def test_pi_message_includes_service_version(self):
        broadcaster = module.TemperatureBroadcaster.__new__(module.TemperatureBroadcaster)
        broadcaster.hostname = 'pi-test'
        broadcaster.pi_model = '5'
        broadcaster.pi_ram = '8GB'
        broadcaster.shared_secret = ''
        message = json.loads(broadcaster.create_message(40.0))
        self.assertEqual(message['service_version'], module.SERVICE_VERSION)
