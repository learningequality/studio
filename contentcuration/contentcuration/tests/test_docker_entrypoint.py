import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from contentcuration.models import Channel
from contentcuration.tests.base import StudioTestCase

ENTRYPOINT = Path(__file__).resolve().parents[3] / "docker/studio-dev/entrypoint.sh"

RECORD = '#!/bin/sh\necho "$(basename "$0") $*" >> "$CALLS"\n'
SETUP_INCOMPLETE = 'case "$2" in shell) exit 1;; esac\n'


def programs(calls):
    return [" ".join(call.split()[:3]) for call in calls]


class DockerEntrypointTestCase(StudioTestCase):
    def run_entrypoint(self, python="", uv=""):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            calls = root / "calls"
            for name, body in (("python", python), ("uv", uv), ("pnpm", "")):
                stub = root / name
                stub.write_text(RECORD + body)
                stub.chmod(0o755)
            process = subprocess.Popen(
                ["sh", str(ENTRYPOINT), "sh", "-c", "echo $$"],
                cwd=root,
                env={
                    **os.environ,
                    "PATH": f"{root}:{os.environ['PATH']}",
                    "CALLS": str(calls),
                },
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            stdout, _ = process.communicate(timeout=10)
            return process, stdout.strip(), calls.read_text().splitlines()

    def test_first_start_runs_setup(self):
        process, stdout, calls = self.run_entrypoint(python=SETUP_INCOMPLETE)
        self.assertEqual(process.returncode, 0)
        self.assertEqual(
            programs(calls),
            [
                "uv pip sync",
                "pnpm install --frozen-lockfile",
                "python contentcuration/manage.py migrate",
                "python contentcuration/manage.py loadconstants",
                "python contentcuration/manage.py shell",
                "python contentcuration/manage.py setup",
            ],
        )

    def test_later_start_migrates_without_setup(self):
        process, stdout, calls = self.run_entrypoint()
        self.assertEqual(process.returncode, 0)
        self.assertIn("python contentcuration/manage.py migrate", programs(calls))
        self.assertNotIn("python contentcuration/manage.py setup", programs(calls))

    def test_only_a_database_without_channels_needs_setup(self):
        _, _, calls = self.run_entrypoint()
        check = next(call for call in calls if " shell -c " in call).split(" -c ")[1]

        def needs_setup():
            with self.assertRaises(SystemExit) as raised:
                exec(check, {})
            return bool(raised.exception.code)

        self.assertTrue(needs_setup())
        channel = Channel.objects.create(
            name="Renamed Channel", actor_id=self.admin_user.id
        )
        self.assertFalse(needs_setup())
        Channel.objects.filter(pk=channel.pk).update(deleted=True)
        self.assertFalse(needs_setup())

    def test_command_replaces_the_entrypoint(self):
        process, stdout, calls = self.run_entrypoint()
        self.assertEqual(stdout, str(process.pid))

    def test_requirements_missing_from_cache_install_online(self):
        process, stdout, calls = self.run_entrypoint(
            uv='case "$*" in *--offline*) exit 1;; esac\n'
        )
        self.assertEqual(process.returncode, 0)
        self.assertEqual(
            calls[:2],
            [
                "uv pip sync --offline requirements.txt requirements-dev.txt",
                "uv pip sync requirements.txt requirements-dev.txt",
            ],
        )

    def test_setup_failure_prevents_startup(self):
        process, stdout, calls = self.run_entrypoint(
            python=SETUP_INCOMPLETE + 'case "$2" in setup) exit 1;; esac\n'
        )
        self.assertNotEqual(process.returncode, 0)
        self.assertEqual(programs(calls)[-1], "python contentcuration/manage.py setup")
        self.assertEqual(stdout, "")
