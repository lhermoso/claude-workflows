import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class DrainWorkflowTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which('node'), 'node is not installed')
    def test_orchestration_with_simulated_agents(self):
        run = subprocess.run(
            ['node', '--test', str(ROOT / 'tests' / 'drain_workflow.test.mjs')],
            capture_output=True, text=True, timeout=300,
        )
        self.assertEqual(run.returncode, 0, run.stdout[-4000:] + run.stderr[-2000:])

    def test_command_launches_the_script_it_ships(self):
        command = (ROOT / 'drain-issues.md').read_text()
        self.assertIn('workflows/drain-issues-run.js', command)
        self.assertTrue((ROOT / 'workflows' / 'drain-issues-run.js').is_file())
        self.assertIn('/drain-issues-legacy', command)
        self.assertTrue((ROOT / 'drain-issues-legacy.md').is_file())


if __name__ == '__main__':
    unittest.main()
