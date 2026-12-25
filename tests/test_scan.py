"""Run: python -m unittest discover tests"""
import json, subprocess, sys, tempfile, unittest
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "skills/couch-money/scripts"


def scan(*texts, args=()):
    with tempfile.TemporaryDirectory() as d:
        paths = []
        for i, t in enumerate(texts):
            p = Path(d) / f"s{i}.csv"
            p.write_text(t, encoding="utf-8")
            paths.append(str(p))
        r = subprocess.run([sys.executable, str(ROOT / "scan_statement.py"), *paths, *args], capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError(r.stderr)
        return json.loads(r.stdout)


def rows(*rs, head="Date,Description,Amount"):
    return head + "\n" + "\n".join(rs) + "\n"


def monthly(name, amts, start=(2026, 1, 5), sign=-1):
    y, m, d = start
    return [f"{y + (m - 1 + i) // 12}-{(m - 1 + i) % 12 + 1:02d}-{d:02d},{name},{sign * a:.2f}" for i, a in enumerate(amts)]


FILLER = [f"2026-0{1 + i % 6}-{10 + i:02d},SHOP NUMBER {chr(65 + i)},-{20 + i * 3}.17" for i in range(12)]


class Scan(unittest.TestCase):
    def names(self, res, key="repeating_charges"):
        return {r["merchant"] for r in res[key]}

    def test_subscription_and_price_rise(self):
        r = scan(rows(*monthly("STREAMBOX.COM 8837 CA", [9.99, 9.99, 9.99, 12.99, 12.99, 12.99]), *FILLER))
        e = r["repeating_charges"][0]
        self.assertEqual((e["how_often"], e["amount_now"], e["per_year"]), ("monthly", 12.99, 155.88))
        self.assertEqual(e["price_rise"], {"from": 9.99, "to": 12.99, "extra_per_year": 36.0})

    def test_two_plans_same_merchant(self):
        r = scan(rows(*monthly("APPLE.COM/BILL", [2.99] * 6), *monthly("APPLE.COM/BILL", [10.99] * 6, (2026, 1, 19)), *FILLER))
        self.assertEqual(sorted(e["amount_now"] for e in r["repeating_charges"]), [2.99, 10.99])

    def test_groceries_and_coffee_are_not_subscriptions(self):
        d0 = date(2026, 1, 3)
        g = [f"{d0 + timedelta(days=7 * i + i % 3)},GREEN GROCER 114,-{40 + (i * 37) % 61}.{i * 7 % 90 + 10}" for i in range(20)]
        c = [f"{d0 + timedelta(days=k)},BEAN COFFEE BAR,-5.50" for k in (0, 1, 2, 5, 6, 9, 13, 14, 20, 33, 34)]
        r = scan(rows(*g, *c))
        self.assertEqual(r["repeating_charges"], [])
        self.assertEqual(r["possible_double_charges"], [])
        self.assertEqual(r["fees"], [])

    def test_double_charge(self):
        r = scan(rows("2026-03-04,HARBOR HOTEL,-184.20", "2026-03-04,HARBOR HOTEL,-184.20", *FILLER))
        self.assertEqual(r["totals"]["possible_doubles"], 184.2)

    def test_regular_cafe_needs_more_than_a_repeat_price(self):
        visits = [f"2026-0{1 + i // 8}-{1 + (i % 8) * 3:02d},LUNA CAFE,-{4 + i}.10" for i in range(24)]
        r = scan(rows(*visits, "2026-02-01,LUNA CAFE,-12.10"))
        self.assertEqual(r["possible_double_charges"], [])

    def test_refunded_double_is_ignored(self):
        r = scan(rows("2026-03-04,HARBOR HOTEL,-184.20", "2026-03-04,HARBOR HOTEL,-184.20", "2026-03-09,HARBOR HOTEL,184.20", *FILLER))
        self.assertEqual(r["possible_double_charges"], [])

    def test_overlapping_exports_do_not_make_doubles(self):
        a = rows("2026-03-04,HARBOR HOTEL,-184.20", *FILLER)
        self.assertEqual(scan(a, a)["possible_double_charges"], [])
        self.assertEqual(scan(a, a)["covers"]["transactions"], 13)

    def test_card_export_with_positive_charges(self):
        r = scan(rows(*monthly("GYM CLUB", [35] * 4, sign=1), "2026-02-20,PAYMENT THANK YOU,-300.00", "2026-02-21,LATE FEE,29.00"))
        self.assertEqual(r["totals"]["fees"], 29.0)
        self.assertEqual(self.names(r), {"gym club"})

    def test_debit_credit_columns_and_preamble(self):
        t = "Account summary\nPrinted for: someone\n\nDate,Details,Money Out,Money In,Balance\n" + "\n".join(
            [f"0{m}/0{m}/2026,CLOUD LOCKER,2.99,,100" for m in range(1, 6)] + ["15/03/2026,OVERDRAFT FEE,35.00,,10", "20/03/2026,SALARY,,1000.00,1010"])
        r = scan(t)
        self.assertEqual(r["totals"]["fees"], 35.0)
        self.assertEqual(self.names(r), {"cloud locker"})

    def test_european_numbers(self):
        t = "Datum;Date;Description;Amount\n" + "\n".join(f"x;05.0{m}.2026;MUSIK ABO;-1.010,99" for m in range(1, 6))
        self.assertEqual(scan(t)["repeating_charges"][0]["amount_now"], 1010.99)

    def test_type_column(self):
        t = "Date,Description,Amount,Type\n2026-01-02,SHOE SHOP,80.00,Debit\n2026-01-09,SHOE SHOP,80.00,Credit\n2026-01-09,LATE FEE,25.00,Debit\n"
        self.assertEqual(scan(t)["totals"]["fees"], 25.0)

    def test_yearly_and_stopped(self):
        r = scan(rows("2025-01-14,DOMAIN NAMES INC,-18.00", "2026-01-14,DOMAIN NAMES INC,-18.00",
                      *monthly("OLD GYM", [40] * 4, (2025, 1, 6)), "2026-02-01,SHOP Z,-3.00"))
        by = {e["merchant"]: e for e in r["repeating_charges"]}
        self.assertEqual(by["domain names inc"]["how_often"], "yearly")
        self.assertFalse(by["old gym"]["still_active"])
        self.assertEqual(r["totals"]["fixed_price_repeating_per_year"], 18.0)

    def test_changing_bill(self):
        r = scan(rows(*monthly("CITY POWER", [81.2, 95.5, 77.31, 88.02, 101.4]), *FILLER))
        self.assertEqual(r["repeating_charges"][0]["kind"], "changing bill")

    def test_ambiguous_dates_are_flagged(self):
        t = rows("03/04/2026,SHOP A,-5.00", "05/06/2026,SHOP B,-6.00")
        self.assertTrue(any("day-first" in n for n in scan(t)["notes"]))
        self.assertEqual(scan(t, args=["--day-first"])["covers"]["first"], "2026-04-03")

    def test_bad_file_says_what_to_do(self):
        with self.assertRaisesRegex(RuntimeError, "date,description,amount"):
            scan("hello,there\n1,2\n")


if __name__ == "__main__":
    unittest.main()
