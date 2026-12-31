import base64
from pathlib import Path
import tempfile
import unittest
from backend import coach


class FlightPrompt(unittest.TestCase):
    def setUp(self):
        jpeg=base64.b64encode((Path(__file__).resolve().parents[1]/'web/assets/phase-1.jpg').read_bytes()).decode()
        self.data=dict(mode="flight",confirm=True,scale=1,widthMode="单打",kind="doubles",
                       hit=.5,end=1.5,origin=[1.24,.55],landing=[-2.85,20.68],
                       speed=73.94868,range=[71,77],coverage=.98,track=[[.5,.6,.7],[1.4,.4,.3]],
                       frames=[dict(time=t,jpeg=jpeg) for t in (.5,1.5)])

    def prepare(self,**kw):
        with tempfile.TemporaryDirectory() as tmp:
            return coach.prepare({**self.data,**kw},tmp)

    def test_measurements_only(self):
        cmd,prompt=self.prepare(name='must stay local',notes='extra text')
        self.assertEqual(cmd.count('-i'),2)
        self.assertNotIn('must stay local',prompt)
        self.assertNotIn('extra text',prompt)
        self.assertIn('73.9',prompt)
        self.assertIn('水平平均速度',prompt)
        self.assertIn('球路',prompt)
        self.assertIn('"水平平均速度km每小时": null',self.prepare(speed=None,origin=None)[1])

    def test_refuse_unconfirmed_and_inconsistent_payloads(self):
        for data in [dict(confirm=False),dict(speed=92),dict(track=[[.1,.2,.3]]),
                     dict(track=[[.5,1.1,.2]]),dict(origin=None),dict(end=.5),dict(scale=0)]:
            with self.subTest(data=data),self.assertRaises(ValueError):
                self.prepare(**data)

    def test_late_hit_and_automatic_flags(self):
        frames=[dict(**f) for f in self.data['frames']]
        for f in frames:
            f['time']+=1260
        _,prompt=self.prepare(hit=1260.5,end=1261.5,frames=frames,track=[[1260.5,.6,.7]],
                              auto=True,inferred=True)
        self.assertIn('1260.5',prompt)
        self.assertIn('"自动估算": true',prompt)
        with self.assertRaises(ValueError):
            self.prepare(end=1900)
