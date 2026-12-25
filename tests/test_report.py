import copy, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/couch-money/scripts"))
import make_report as m


class Report(unittest.TestCase):
    def bad(self, change, text):
        d = copy.deepcopy(m.EXAMPLE)
        change(d)
        with self.assertRaisesRegex(SystemExit, text):
            m.render(d)

    def test_total_leaves_out_savings_and_searches(self):
        _, t = m.render(m.EXAMPLE)
        self.assertEqual(t, dict(total=316.32, yours=48.12, worth_claiming=268.2, leak_per_year=443.76))

    def test_no_amount_on_searches(self):
        self.bad(lambda d: d["items"][3].update(amount=2080), "can't have an amount")

    def test_evidence_needed(self):
        self.bad(lambda d: d["items"][1].pop("evidence"), "evidence")

    def test_passed_deadline(self):
        self.bad(lambda d: d["items"][1].update(deadline="2026-01-01"), "has passed")

    def test_secret_numbers(self):
        self.bad(lambda d: d["items"][0].update(next="card 4111 1111 1111 1111"), "last four")
        self.bad(lambda d: d["items"][0].update(next="ssn 123-45-6789"), "last four")

    def test_long_order_numbers_are_fine(self):
        d = copy.deepcopy(m.EXAMPLE)
        d["items"][0].update(next="Order 112-1234567-1234567, tracking 9400111899223344556677")
        m.render(d)

    def test_links_and_currency(self):
        self.bad(lambda d: d["items"][3].update(link="javascript:alert(1)"), "https")
        self.bad(lambda d: d["items"][0].update(currency="EUR"), "another currency")

    def test_text_is_escaped(self):
        d = copy.deepcopy(m.EXAMPLE)
        d["items"][0].update(title="<script>x</script> {{FONT}}")
        page, _ = m.render(d)
        self.assertNotIn("<script>x", page)
        self.assertIn("{{FONT}}", page)

    def test_empty_result_is_honest(self):
        page, t = m.render({"items": [], "date": "2026-12-25"})
        self.assertEqual(t["total"], 0)
        self.assertIn("Nothing turned up", page)
        self.assertNotIn("id='save'", page)


if __name__ == "__main__":
    unittest.main()
