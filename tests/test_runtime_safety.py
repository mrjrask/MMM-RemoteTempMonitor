"""Bounded HTTP workers, command timeout, and relocatable wrapper tests."""
import importlib.util
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
import os, shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'remote-service'))
from broadcaster_common import DiagnosticsServer
from http.server import ThreadingHTTPServer


class RuntimeSafetyTests(unittest.TestCase):
    def test_http_concurrency_is_bounded(self):
        server = DiagnosticsServer.__new__(DiagnosticsServer)
        server._slots = threading.BoundedSemaphore(8)
        with patch.object(ThreadingHTTPServer, 'process_request') as dispatch, patch.object(server, 'shutdown_request') as reject:
            for index in range(9): server.process_request(Mock(), ('127.0.0.1', index))
            self.assertEqual(dispatch.call_count, 8)
            self.assertEqual(reject.call_count, 1)
        with patch.object(ThreadingHTTPServer, 'process_request_thread'):
            server.process_request_thread(Mock(), ('127.0.0.1', 1))
        self.assertTrue(server._slots.acquire(blocking=False))
        self.assertFalse(server._slots.acquire(blocking=False))

    def test_http_connections_have_timeout(self):
        connection = Mock()
        with patch.object(ThreadingHTTPServer, 'get_request', return_value=(connection, ('127.0.0.1', 1))):
            DiagnosticsServer.__new__(DiagnosticsServer).get_request()
        connection.settimeout.assert_called_once_with(5)

    def test_mac_temperature_command_timeout(self):
        spec = importlib.util.spec_from_file_location('mac_broadcaster', ROOT/'remote-service/Mac/temp_broadcaster_mac.py')
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        item = module.TemperatureBroadcaster.__new__(module.TemperatureBroadcaster)
        with patch.object(module.Path, 'exists', return_value=True), patch.object(module.subprocess, 'run', side_effect=subprocess.TimeoutExpired('powermetrics', 15)) as run:
            self.assertIsNone(item.get_cpu_temperature())
            self.assertEqual(run.call_args.kwargs['timeout'], 15)

    def test_pi_wrappers_resolve_source_from_any_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            python = folder/'python3'
            python.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
            python.chmod(0o755)
            git_log = folder/'git.log'
            git = folder/'git'
            git.write_text(f'#!/bin/sh\nprintf "%s\\n" "$@" > "{git_log}"\n')
            git.chmod(0o755)
            env = {**os.environ, 'PATH': str(folder) + os.pathsep + os.environ['PATH']}
            env.pop('SUDO_USER', None)
            for name, args in [('install.sh', []), ('update.sh', ['--update'])]:
                result = subprocess.run(['bash', str(ROOT/'remote-service/Pi'/name)], cwd=folder, env=env, capture_output=True, text=True, check=True)
                self.assertEqual([line for line in result.stdout.splitlines() if not line.startswith('Pulling')], [str(ROOT/'remote-service/Pi/install-full.sh'), *args])
            self.assertEqual(git_log.read_text().splitlines(), ['-C', str(ROOT), 'pull', '--ff-only'])

    @unittest.skipUnless(hasattr(os, 'geteuid') and os.geteuid() == 0, 'Mac updater requires root')
    def test_mac_update_pulls_then_reinstalls(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            mac = folder/'repo/remote-service/Mac'
            mac.mkdir(parents=True)
            shutil.copy(ROOT/'remote-service/Mac/update.sh', mac/'update.sh')
            (mac/'install.sh').write_text('#!/bin/sh\necho install "$@"\n')
            (mac/'install.sh').chmod(0o755)
            (folder/'git').write_text('#!/bin/sh\necho git "$@"\n')
            (folder/'git').chmod(0o755)
            env = {**os.environ, 'PATH': str(folder) + os.pathsep + os.environ['PATH']}
            env.pop('SUDO_USER', None)
            result = subprocess.run(['bash', str(mac/'update.sh'), '-x'], cwd=folder, env=env, capture_output=True, text=True, check=True)
            self.assertEqual(result.stdout.splitlines()[1:], [f'git -C {(folder/"repo").resolve()} pull --ff-only', 'install -x'])
