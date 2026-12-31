"""Guard paths used by the local server, the demo and the download guide."""
from html.parser import HTMLParser
import re
import unittest

from server import STATIC, WEB


class Resources(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "link", "img"):
            path = dict(attrs).get("href" if tag == "link" else "src")
            if path:
                self.paths.add(path)


class LayoutTests(unittest.TestCase):
    def test_server_exposes_only_the_web_app_and_demo(self):
        html = Resources()
        html.feed((WEB / "index.html").read_text(encoding="utf-8"))
        expected = html.paths | {"index.html", "assets/court-demo.mp4"}
        expected.update(f"assets/phase-{i}.jpg" for i in range(6))
        self.assertEqual(STATIC, expected)
        for path in STATIC:
            with self.subTest(path=path):
                self.assertIn(WEB, (WEB / path).resolve().parents)
                self.assertTrue((WEB / path).is_file())

    def test_guide_links_and_launcher(self):
        root = WEB.parent
        readme = (root / "README.md").read_text(encoding="utf-8")
        for path in re.findall(r"\]\((?!https?://|#)([^)]+)\)", readme):
            with self.subTest(path=path):
                self.assertTrue((root / path).exists())
        self.assertTrue((root / "启动网球分析.command").stat().st_mode & 0o111)
