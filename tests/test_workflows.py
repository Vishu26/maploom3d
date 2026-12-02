import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

SKILLS = Path(__file__).resolve().parents[1] / "plugins" / "maploom3d" / "skills"
sys.path.insert(0, str(SKILLS / "refine" / "scripts"))
sys.path.insert(0, str(SKILLS / "maploom3d" / "scripts"))
import pass_log
import street


class RefinementTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.scene = Path(temp.name) / "square"
        self.scene.mkdir()
        (self.scene / "world.json").write_text('{"title":"Square"}')
        (self.scene / "sources.json").write_text("{}")
        (self.scene / "index.html").write_text("custom entry point")

    def invoke(self, action, *args):
        return pass_log.run(pass_log.parser().parse_args([action, str(self.scene), *args]))

    def test_mixed_requests_resume_and_carry_forward(self):
        self.invoke("begin", "--request", "Sharpen the shop signs.")
        opened = self.invoke("begin", "--planned", "Seat the steps on the terrain.",
                             "--request", "Sharpen the shop signs.", "--request", "Use warmer brick.")
        self.assertEqual(opened["number"], 1)
        self.assertEqual([r["text"] for r in opened["userRequests"]], ["Sharpen the shop signs.", "Use warmer brick."])
        self.assertEqual(len(opened["agentPlan"]), 1)
        self.assertEqual(self.invoke("status")["openWork"]["userRequests"], opened["userRequests"])
        sign, brick = opened["userRequests"]
        self.invoke("item", "--id", str(sign["id"]), "--state", "verified", "--note", "Matched the shop photograph.")
        self.invoke("item", "--id", str(brick["id"]), "--state", "deferred", "--note", "Need a daylight elevation.")
        self.invoke("item", "--id", str(opened["agentPlan"][0]["id"]), "--state", "verified", "--note", "Walked the edge.")
        (self.scene / "material.json").write_text('{"finish":"brick"}')
        finished = self.invoke("finish", "--result", "partial", "--summary", "Repaired signs and stairs.", "--check", "West walk")
        self.assertEqual(finished["changes"]["added"], ["material.json"])
        # An author edits the project between passes. The next pass starts here.
        (self.scene / "index.html").write_text("my updated entry point")
        self.assertEqual(self.invoke("status")["changesSinceLastPass"]["modified"], ["index.html"])
        second = self.invoke("begin")
        self.assertEqual(second["number"], 2)
        self.assertEqual(second["agentPlan"], [])
        self.assertEqual(len(second["userRequests"]), 1)
        carried = second["userRequests"][0]
        self.assertEqual((carried["text"], carried["note"]), ("Use warmer brick.", "Need a daylight elevation."))
        self.assertEqual(second["previous"]["userRequests"][0]["state"], "verified")
        with self.assertRaisesRegex(ValueError, "open pass"):
            self.invoke("item", "--id", str(sign["id"]), "--state", "withdrawn", "--note", "Older item")
        with self.assertRaisesRegex(ValueError, "identical"):
            self.invoke("finish", "--result", "improved", "--summary", "No repair", "--check", "Same view")
        self.assertEqual((self.scene / "index.html").read_text(), "my updated entry point")

    def test_earlier_journal_accepts_new_requests(self):
        history = self.scene.with_name(".square.maploom3d")
        history.mkdir()
        with sqlite3.connect(history / "passes.sqlite") as db:
            db.execute("CREATE TABLE pass (id INTEGER PRIMARY KEY, focus TEXT, baseline TEXT, outcome TEXT, final TEXT)")
            db.execute("INSERT INTO pass VALUES(1, 'Earlier inspection', '{}', NULL, NULL)")
        resumed = self.invoke("begin", "--request", "Fix seams at the canal.")
        self.assertEqual(resumed["focus"], "Earlier inspection")
        self.assertEqual(resumed["number"], 1)
        self.assertEqual(resumed["userRequests"][0]["text"], "Fix seams at the canal.")

    def test_scene_remembers_its_shared_viewer(self):
        viewer = self.scene.parent / "viewer"
        viewer.mkdir()
        script = viewer / "viewer.js"
        script.write_text("// first version")
        self.invoke("begin", "--viewer", str(viewer))
        with self.assertRaisesRegex(ValueError, "identical"):
            self.invoke("finish", "--result", "improved", "--summary", "No repair", "--check", "Same view")
        script.write_text("// repaired version")
        outcome = self.invoke("finish", "--result", "improved", "--summary", "Repaired material", "--check", "West walk")
        self.assertEqual(outcome["changes"]["modified"], ["shared-viewer/viewer.js"])
        self.assertEqual(self.invoke("status")["changesSinceLastPass"]["removed"], [])


class StreetTextureTest(unittest.TestCase):
    def test_registered_photo_preserves_resolution_and_omits_obstructions(self):
        try:
            from PIL import Image
            import numpy
        except ImportError:
            self.skipTest("Install Pillow and numpy to exercise the street baker.")
        with TemporaryDirectory() as root:
            base = Path(root)
            Image.new("RGB", (451, 301), (170, 90, 45)).save(base / "shop.png")
            corners = [[0, 2, 0], [3, 2, 0], [3, 0, 0], [0, 0, 0]]
            world = {"radius": 10, "areas": [], "terrain": {"size": 2},
                     "surveyBuildings": [{"id": "shop", "replaces": [], "v": corners, "w": [[[0, 1, 2, 3]]]}]}
            control = {"name": "Shop", "source": "synthetic test", "credit": "test fixture", "file": "shop.png",
                       "type": "plane", "buildings": ["shop"], "worldCorners": corners,
                       "pixelCorners": [[0, 0], [450, 0], [450, 300], [0, 300]],
                       "excludePolygons": [[[190, 120], [260, 120], [260, 180], [190, 180]]]}
            controls = base / "control.json"
            controls.write_text(json.dumps([control]))
            manifest = {}
            street.bake_streets(SimpleNamespace(street_views=controls), world, manifest, base)
            entry = manifest["streetViews"]["sources"][0]
            self.assertEqual(entry["sourceSizePx"], [451, 301])
            self.assertAlmostEqual(entry["medianUsablePixelsPerMetre"], 150, places=1)
            tex = world["surveyBuildings"][0]["wallPhotos"]["0"]
            atlas_id, (u, v, width, height) = tex[0], tex[-4:]
            with Image.open(base / world["facadeAtlases"][atlas_id]) as atlas:
                def alpha(s, t):
                    return atlas.getpixel((int((u + s * width) * atlas.width),
                                           int((1 - v - t * height) * atlas.height)))[3]
                self.assertEqual(alpha(.5, .5), 0)
                self.assertEqual(alpha(.25, .25), 255)


if __name__ == "__main__":
    unittest.main()
