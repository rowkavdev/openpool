"""Exercise the real card CLI, including the README kit's framed renderer."""
from pathlib import Path
from shutil import which
from xml.etree import ElementTree
import unittest

import server
from test_server import CORE, DEV

CLI = Path(__file__).resolve().parents[1] / "renderer" / "render.cjs"
NODE = which("node")
NS = "{http://www.w3.org/2000/svg}"


class CardNames(unittest.TestCase):
    def draw(self, record, layout="compact"):
        data = server.render(NODE, CLI, server.encode(record), layout, "dark", "svg")
        root = ElementTree.fromstring(data)
        name = ("@" if record["kind"] == "contributor" else "") + record["slug"]
        self.assertIn(name, root.attrib["aria-label"])
        self.assertIn(name, root.findtext(NS + "title"))
        self.assertIn(name, root.findtext(NS + "desc"))
        return [el.text for el in root.iter(NS + "text")]

    def test_compact_uses_available_width(self):
        name = "samplelab/openpool"
        self.assertIn(name, self.draw(dict(CORE, slug=name)))
        narrow = "i" * 30
        self.assertIn("@" + narrow, self.draw(dict(DEV, slug=narrow)))

    def test_keep_owner_and_project_on_separate_lines_when_needed(self):
        name = "github-profile-stats"
        lines = self.draw(dict(CORE, slug="samplelab/" + name))
        self.assertEqual(lines[:3], ["samplelab/", "OpenPool", name])

    def test_extremes_keep_suffix_and_accessible_name(self):
        record = dict(CORE, slug="w" * 39 + "/" + "M" * 97 + "-v2")
        for layout in ("compact", "wide", "poster"):
            with self.subTest(layout=layout):
                lines = self.draw(record, layout)
                self.assertTrue(lines[0].endswith("/"))
                self.assertRegex(lines[2], "^M+…M+-v2$")
        name = "W" * 39
        self.assertRegex(self.draw(dict(DEV, slug=name))[0], "^@W+…W+$")
        self.draw(record, "badge")

    def test_batched_and_direct_images_match(self):
        record = server.encode(dict(CORE, slug="samplelab/github-profile-stats"))
        for fmt in ("svg", "png"):
            keys = [(record, "compact", theme, fmt) for theme in ("light", "dark")]
            self.assertEqual(server.render_batch(NODE, CLI, keys),
                             [server.render(NODE, CLI, *key) for key in keys])
