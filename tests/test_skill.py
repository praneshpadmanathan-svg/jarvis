"""Checks the promises the skill makes. Run: python -m unittest discover tests"""
import re, unittest, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills/good-genie"
BANK = (SKILL / "references/wishes.md").read_text(encoding="utf-8")
WISHES = {m[1]: m[2] for m in re.finditer(r"^### (.+?)\n(.*?)(?=^### |^## |\Z)", BANK, re.S | re.M)}


class Skill(unittest.TestCase):
    def test_header(self):
        head = (SKILL / "SKILL.md").read_text(encoding="utf-8").split("---")[1]
        self.assertIn("name: good-genie\n", head)
        desc = re.search(r"description: (.+)", head)[1]
        self.assertLessEqual(len(desc), 1024)
        self.assertNotRegex(desc, r"[<>]")

    def test_never_more_than_three_questions(self):
        for name, body in WISHES.items():
            n = len(re.findall(r"^\d\. ", body, re.M))
            self.assertTrue(2 <= n <= 3, f"{name}: {n} questions")

    def test_every_wish_is_complete(self):
        for name, body in WISHES.items():
            for part in ("**Guess:**", "**Bad genie:**", "**Grant:**"):
                self.assertIn(part, body, name)

    def test_the_site_count_is_true(self):
        page = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn(f"for {len(WISHES)} everyday wishes", page)

    def test_every_demo_answer_exists(self):
        js = (ROOT / "site/genie.js").read_text(encoding="utf-8")
        want = {t + w + h for t in "ql" for w in "mk" for h in "ecn"}
        self.assertEqual(set(re.findall(r"^  (\w{3}): \[", js, re.M)), want)

    def test_download_is_current(self):
        with zipfile.ZipFile(ROOT / "download/good-genie.skill") as z:
            for f in ("SKILL.md", "references/wishes.md"):
                self.assertEqual(z.read(f"good-genie/{f}"), (SKILL / f).read_bytes())


if __name__ == "__main__":
    unittest.main()
