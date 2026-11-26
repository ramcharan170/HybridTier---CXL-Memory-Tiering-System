import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app import app


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def run_sim(self, config=None, trace=None):
        config = config or dict(pages=80, fast=12, slow=68, accesses=1600, batch=20)
        response = self.client.post("/api/simulation/start", json=dict(config=config, trace=trace))
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_dashboard_and_validation(self):
        with self.client.get("/") as page:
            self.assertIn(b"Software simulation", page.data)
        self.assertTrue(self.client.get("/api/health").get_json()["engine_ready"])
        self.assertEqual(self.client.get("/api/default-config").get_json()["page_size"], 4096)
        for config in [{"pages":-1}, {"trace":"C:/arbitrary"}, {"pages":2,"fast":3},
                       {"promo":9,"demote":2}, {"algorithm":"made-up"}, {"sample":True}]:
            result = self.client.post("/api/simulation/start", json={"config":config})
            self.assertEqual(result.status_code,400,config)

    def test_full_tiers_swaps_and_replay(self):
        result = self.run_sim(dict(pages=20, fast=4, slow=16, accesses=320,
                                   algorithm="lru", workload="sequential"))
        frames = result["frames"]
        self.assertGreater(result["metrics"]["promotions"],0)
        self.assertEqual(result["metrics"]["promotions"],result["metrics"]["demotions"])
        self.assertEqual(result["metrics"]["accesses"],320)
        self.assertEqual(frames[0]["at"],0)
        self.assertEqual(frames[-1]["at"],320)
        for frame in frames:
            pages=frame["pages"]
            self.assertEqual(len({page[0] for page in pages}),20)
            self.assertEqual(sum(page[1] for page in pages),4)
            self.assertEqual((frame["fast"],frame["slow"]),(4,16))

    def test_changing_workload_fairness(self):
        config = dict(pages=100, fast=10, slow=90, accesses=4000, batch=20,
                      frequency_period=8000, momentum_period=60, second_interval=200,
                      momentum_threshold=3, demote=1)
        reply = self.client.post("/api/benchmark",json={"config":config})
        self.assertEqual(reply.status_code,200,reply.get_json())
        runs=reply.get_json()["runs"]
        self.assertEqual(len(runs),7)
        self.assertEqual(len({r["metrics"]["trace_fingerprint"] for r in runs}),1)
        self.assertEqual({r["shift"] for r in runs},{2000})
        self.assertEqual(runs[0]["metrics"]["promotions"],0)
        for run in runs:
            self.assertEqual(run["metrics"]["accesses"],4000)
        by_name={run["algorithm"]:run["metrics"] for run in runs}
        self.assertGreater(by_name["blocked"]["second_chance_events"],0)
        self.assertIsNotNone(by_name["blocked"]["adaptation_accesses"])
        self.assertLess(by_name["blocked"]["metadata_lines"],by_name["standard"]["metadata_lines"])

    def replay_trace(self, sequence, **settings):
        base = dict(pages=6, fast=2, slow=4, accesses=len(sequence), batch=1,
                    workload="trace", algorithm="exact", momentum_threshold=3,
                    momentum_period=4, frequency_period=1000, second_interval=4, promo=1,demote=1)
        result=self.run_sim(base | settings, "page_id\n"+"\n".join(map(str,sequence)))
        return result, [event for frame in result["frames"] for event in frame["following"]]

    def test_frequency_and_momentum_promotion(self):
        _, frequency=self.replay_trace([2,2],momentum_threshold=15)
        self.assertTrue(any(e["kind"]=="promote" and e["reason"]=="frequency" for e in frequency))
        _, momentum=self.replay_trace([2,2,2],momentum_threshold=1)
        self.assertTrue(any(e["kind"]=="promote" and e["reason"]=="momentum" for e in momentum))
        self.assertTrue(any(e["kind"]=="demote" and "cold" in e["reason"] for e in momentum))

    def test_watermark_and_second_chance(self):
        result, events=self.replay_trace([0]*7+[1]*14+[3]*12)
        marked=next(e for e in events if e["kind"]=="second_chance" and e["page"]==0)
        expired=next(e for e in events if e["kind"]=="demote" and e["page"]==0)
        self.assertIn("second chance expired",expired["reason"])
        self.assertGreaterEqual(expired["at"]-marked["at"],4)
        result, _=self.replay_trace([5]*8,slow=6,promo=1,demote=2,momentum_threshold=15)
        self.assertTrue(any(f["fast"]==0 for f in result["frames"]))
        self.assertTrue(all(f["fast"]+f["slow"]==6 for f in result["frames"]))

    def test_address_trace_and_bloom(self):
        reply=self.client.post("/api/trace/upload",data={"file":(io.BytesIO(
            b"address,timestamp\n0x1001,10\n8192,15\n"),"trace.csv")})
        self.assertEqual(reply.status_code,200)
        data=reply.get_json()
        result=self.run_sim(dict(workload="trace",pages=8,fast=2,slow=6,accesses=2,batch=1),data["trace"])
        self.assertEqual(result["metrics"]["fast_accesses"],1)
        self.assertEqual(self.client.post("/api/trace/upload",data={"file":(io.BytesIO(
            b"page_id,timestamp\n1,10\n2,9\n"),"bad.csv")}).status_code,400)
        demo=self.client.post("/api/bloom/demo",json=dict(type="blocked",page=12,increments=20,coolings=1))
        self.assertEqual(demo.status_code,200)
        info=demo.get_json()
        self.assertEqual(len({x//128 for x in info["positions"]}),1)
        self.assertEqual(info["steps"][-2]["get"],15)
        self.assertEqual(info["steps"][-1]["get"],7)


if __name__=="__main__":
    unittest.main()

