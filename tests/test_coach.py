"""Run with python3 -m unittest discover -s tests. No Codex inference or network."""
import base64
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from backend import coach


class CoachTests(unittest.TestCase):
    def setUp(self):
        jpeg=(Path(__file__).resolve().parents[1]/'web/assets/phase-3.jpg').read_bytes()
        self.data = dict(confirm=True, hand='右手', stroke='正手', view='侧面向右',
                         frames=[dict(time=.5,jpeg=base64.b64encode(jpeg).decode())],
                         hit=.5, focus='综合动作', name='should-not-be-sent.mov', angles={'左膝夹角':135})

    def test_validation(self):
        for values in ({'confirm':False},{'focus':'其它输入'},{'hit':float('nan')},
                       {'frames':[]},{'hand':'R'},{'ball':[0,3]}):
            with self.subTest(values=values), tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(ValueError):
                    coach.prepare({**self.data,**values},tmp)

    def test_offline_invocation_and_cleanup(self):
        with patch.object(coach,'status',return_value='ready'), patch.object(subprocess,'run') as run:
            run.return_value=subprocess.CompletedProcess([],0,stdout='测试回传'.encode())
            self.assertEqual(coach.analyze(self.data),'测试回传')
            argv=run.call_args.args[0]
            self.assertIn('read-only',argv)
            self.assertIn('--ephemeral',argv)
            self.assertIn('shell_tool',argv)
            self.assertEqual(argv[-1],'-')
            self.assertFalse(Path(argv[-2]).exists())
            self.assertNotIn(self.data['name'],run.call_args.kwargs['input'].decode())
            self.assertNotIn('OPENAI_API_KEY',run.call_args.kwargs['env'])

    def test_no_send_without_consent(self):
        with patch.object(coach,'status',return_value='ready'), patch.object(subprocess,'run') as run:
            with self.assertRaises(ValueError):
                coach.analyze({**self.data,'confirm':False})
            run.assert_not_called()

    def test_review_sends_only_comparable_numbers_and_current_photos(self):
        data = dict(self.data, mode="review", view="背面", grip="无", source="内置职业单拍", contact="自动估计",
                    goal="深区", zone="右路", widthMode="单打", mine={"height":-13, "wait":433,
                    "lean":22, "note":"private"}, ref={"height":90, "wait":400})
        data["frames"][0]["time"] = 1200
        with tempfile.TemporaryDirectory() as folder:
            argv, prompt = coach.prepare(data, folder)
            self.assertEqual(argv.count("-i"), 1)
            self.assertIn("433", prompt)
            self.assertIn("内置职业单拍", prompt)
            self.assertNotIn("private", prompt)
            self.assertNotIn(data["name"], prompt)
            for invalid in (dict(confirm=False), dict(zone="extra"), dict(source="无"),
                            dict(mine={"wait":-3}), dict(ref={"elbow":90}),
                            dict(ref={"height":float("nan")}), dict(view="正面或背面"),
                            dict(frames=data["frames"]*4)):
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    coach.prepare({**data, **invalid}, folder)


if __name__=='__main__':
    unittest.main()
