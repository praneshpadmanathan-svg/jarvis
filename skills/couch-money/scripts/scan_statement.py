#!/usr/bin/env python3
"""Scan bank or card statements for money leaks. Standard library only, no network.

    python scan_statement.py jan.csv feb.csv          # JSON
    python scan_statement.py jan.csv --text           # readable summary

Finds: repeating charges, possible double charges, fees, price rises.
Everything it returns is a pattern to check with the person, not a verdict.
"""
import argparse
import csv
import io
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import date, datetime
from statistics import median

DATE_KEYS = ("transaction date", "trans date", "date", "posted", "posting date", "booking date", "value date", "completed date", "started date")
DESC_KEYS = ("description", "merchant", "payee", "name", "details", "narration", "narrative", "particulars", "memo", "transaction details", "reference")
AMT_KEYS = ("amount", "transaction amount", "value", "amount (usd)", "amount usd")
DEBIT_KEYS = ("debit", "withdrawal", "withdrawals", "money out", "paid out", "debit amount", "withdrawal amt", "withdrawal amount")
CREDIT_KEYS = ("credit", "deposit", "deposits", "money in", "paid in", "credit amount", "deposit amt", "deposit amount")

PERIODS = (("weekly", 7, 1, 52), ("every two weeks", 14, 2, 26), ("monthly", 30.4, 4, 12),
           ("every three months", 91, 8, 4), ("every six months", 182, 12, 2), ("yearly", 365, 15, 1))

FEE = re.compile(
    r"\b(overdraft|nsf|insufficient funds|returned (item|payment|check)|late (payment )?fee|late charge|"
    r"(monthly )?(maintenance|service|account) (fee|charge)|foreign (transaction|exchange)( fee)?|fgn trans|"
    r"non[- ]?sterling|atm (fee|surcharge|operator)|wire (transfer )?fee|cash advance fee|annual fee|"
    r"inactivity fee|dormancy|paper statement|over ?limit|unpaid item|min(imum)? bal(ance)?.*(chg|charge|fee))\b", re.I)
NOT_SPEND = re.compile(
    r"\b(payment thank you|autopay|automatic payment|online (payment|transfer)|transfer (to|from)|"
    r"zelle|venmo|cash app|credit card payment|e-?payment|payroll|salary|direct dep(osit)?|atm withdrawal|cash withdrawal|"
    r"mortgage|rent payment|loan payment)\b", re.I)
PREFIX = re.compile(
    r"^(sq ?\*|tst\* ?|sp \* ?|py \*|paypal ?\*|pp\*|dd \*|ach (debit|web)?|pos (debit|purchase)?|debit card purchase|"
    r"visa purchase|checkcard( \d+)?|recurring( payment)?( authorized on)?|purchase( authorized on)?|card payment to|"
    r"direct debit( to)?|web pmt)[\s:-]*", re.I)


def die(msg):
    sys.exit(f"scan_statement: {msg}")


def read_text(path):
    try:
        raw = open(path, "rb").read()
    except OSError as e:
        die(f"can't open {path}: {e.strerror}")
    for enc in ("utf-8-sig", "utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    die(f"can't read the text in {path}")


def to_number(s, comma_decimal=False):
    s = (s or "").strip()
    if not s:
        return None
    neg = (s.startswith("(") and s.endswith(")")) or "-" in s or "\u2212" in s or bool(re.search(r"\bDR\b", s, re.I))
    s = re.sub(r"[^\d.,]", "", s)
    if not re.search(r"\d", s):
        return None
    s = s.replace(".", "").replace(",", ".") if comma_decimal else s.replace(",", "")
    try:
        v = float(s)
    except ValueError:
        return None
    return -v if neg else v


def uses_comma_decimal(values):
    votes = 0
    for v in values:
        v = re.sub(r"[^\d.,]", "", v or "")
        if re.search(r",\d{1,2}$", v):
            votes += 1
        elif re.search(r"\.\d{1,2}$", v):
            votes -= 1
    return votes > 0


def pick_date_format(values):
    values = [v.strip().split("T")[0] for v in values if v and v.strip()]
    fmts = ["%Y-%m-%d", "%Y/%m/%d", "%m/%d/%Y", "%d/%m/%Y", "%m/%d/%y", "%d/%m/%y", "%d-%m-%Y", "%m-%d-%Y",
            "%d.%m.%Y", "%d.%m.%y", "%d %b %Y", "%d-%b-%Y", "%d-%b-%y", "%d %b %y", "%b %d, %Y", "%b %d %Y", "%d %B %Y", "%B %d, %Y", "%Y%m%d"]
    best, best_hits, tied = None, 0, False
    for f in fmts:
        hits = 0
        for v in values:
            if parse_date(v, f):
                hits += 1
        if hits > best_hits:
            best, best_hits, tied = f, hits, False
        elif hits and hits == best_hits and {best, f} in ({"%m/%d/%Y", "%d/%m/%Y"}, {"%m/%d/%y", "%d/%m/%y"}, {"%d-%m-%Y", "%m-%d-%Y"}):
            tied = f
    return best, tied


def parse_date(v, fmt):
    v = v.strip().split("T")[0]
    for cand in (v, v.split(" ")[0]):
        try:
            d = datetime.strptime(cand, fmt).date()
            if 1990 <= d.year <= 2100:
                return d
        except ValueError:
            pass
    return None


def find_header(rows):
    for i, r in enumerate(rows[:40]):
        low = [re.sub(r"\s+", " ", c.strip().lower()) for c in r]
        def col(keys):
            for k in keys:
                for j, c in enumerate(low):
                    if c == k:
                        return j
            for k in keys:
                for j, c in enumerate(low):
                    if c.startswith(k) and len(c) < 32:
                        return j
            return None
        d, desc = col(DATE_KEYS), col(DESC_KEYS)
        amt, deb, cred = col(AMT_KEYS), col(DEBIT_KEYS), col(CREDIT_KEYS)
        if d is not None and desc is not None and (amt is not None or deb is not None):
            typ = next((j for j, c in enumerate(low) if c in ("type", "transaction type", "dr/cr", "debit/credit", "credit/debit")), None)
            return i, dict(date=d, desc=desc, amt=amt, deb=deb, cred=cred, type=typ)
    return None, None


def load(path, notes, day_first=None):
    text = read_text(path)
    sample = "\n".join(text.splitlines()[:30])
    delim = max(",;\t|", key=sample.count)
    rows = [r for r in csv.reader(io.StringIO(text), delimiter=delim) if any(c.strip() for c in r)]
    hi, cols = find_header(rows)
    if cols is None:
        die(f"{path}: no header row with a date, a description and an amount. "
            "Make a CSV with the columns date,description,amount and run it again.")
    body = [r for r in rows[hi + 1:] if len(r) > max(cols["date"], cols["desc"])]
    cell = lambda r, k: r[cols[k]] if cols[k] is not None and cols[k] < len(r) else ""
    fmt, tied = pick_date_format([cell(r, "date") for r in body])
    if not fmt:
        die(f"{path}: can't read the dates")
    if tied:
        if day_first is None:
            notes.append(f"{path}: dates could be day-first or month-first. Read as {fmt}. Use --day-first or --month-first to set it.")
        elif day_first and fmt.startswith("%m"):
            fmt = tied
    use_split = cols["deb"] is not None and cols["amt"] is None
    number_cells = [cell(r, k) for r in body for k in (("deb", "cred") if use_split else ("amt",))]
    comma = uses_comma_decimal(number_cells)
    out, skipped = [], 0
    signed = []
    for r in body:
        d = parse_date(cell(r, "date"), fmt)
        desc = re.sub(r"\s+", " ", cell(r, "desc")).strip()
        if use_split:
            deb, cred = to_number(cell(r, "deb"), comma), to_number(cell(r, "cred"), comma)
            amt = abs(deb) if deb else (-abs(cred) if cred else None)
        else:
            amt = to_number(cell(r, "amt"), comma)
        if d is None or amt is None or amt == 0 or not desc:
            skipped += 1
            continue
        kind = cell(r, "type").strip().lower() if cols["type"] is not None else ""
        signed.append((d, desc, amt, kind))
    if not signed:
        die(f"{path}: found the columns but no usable rows")
    if not use_split:
        kinds = {k for *_, k in signed}
        is_credit = lambda k: k in ("credit", "cr", "refund", "return", "deposit", "payment")
        is_debit = lambda k: k in ("debit", "dr", "sale", "purchase", "fee")
        same_sign = len({a > 0 for _, _, a, _ in signed}) == 1
        if same_sign and any(map(is_credit, kinds)) and any(map(is_debit, kinds)):
            signed = [(d, s, -abs(a) if is_credit(k) else abs(a), k) for d, s, a, k in signed]
        else:
            # Spending is the more common sign; fee and payment wording breaks a near tie.
            neg = sum(a < 0 for _, _, a, _ in signed)
            if neg * 2 > len(signed):
                signed = [(d, s, -a, k) for d, s, a, k in signed]
            if 0.35 < neg / len(signed) < 0.65:
                notes.append(f"{path}: spending and income are about equal, so check that charges weren't read as deposits.")
    if skipped:
        notes.append(f"{path}: skipped {skipped} row(s) with no date or amount.")
    return [(d, s, round(a, 2)) for d, s, a, _ in signed]


def merchant(desc):
    s = desc
    for _ in range(3):
        s2 = PREFIX.sub("", s).strip()
        if s2 == s:
            break
        s = s2
    s = re.sub(r"\b\d{1,2}/\d{1,2}(/\d{2,4})?\b", " ", s)
    s = re.sub(r"\b(www\.|https?://)", "", s, flags=re.I)
    s = re.sub(r"\.(com|net|org|io|co|tv)\b(/\S*)?", "", s, flags=re.I)
    s = re.sub(r"[*#].*$", "", s) if re.search(r"^[A-Za-z][\w .&'-]{2,}[*#]", s) else s
    s = re.sub(r"\b\w*\d[\w-]*\b", " ", s)
    s = re.sub(r"[^A-Za-z&' ]", " ", s)
    words = s.lower().split()
    return " ".join(words[:3]) or desc.lower()[:24]


def match_period(days):
    if not days:
        return None
    m = median(days)
    for name, length, slack, per_year in PERIODS:
        ok = sum(abs(d - length) <= slack for d in days)
        if abs(m - length) <= slack and ok / len(days) >= 0.7:
            return name, length, per_year
    return None


def gaps(items):
    return [(b[0] - a[0]).days for a, b in zip(items, items[1:])]


def find_recurring(charges, last_day):
    by_m = defaultdict(list)
    for t in charges:
        by_m[merchant(t[1])].append(t)
    found = []
    for m, items in by_m.items():
        by_amt = defaultdict(list)
        for t in sorted(items):
            by_amt[t[2]].append(t)
        # Join a price to the next one when it stops as the other starts: that's a price change.
        chains = []
        for amt, ts in sorted(by_amt.items(), key=lambda kv: kv[1][0][0]):
            for c in chains:
                prev = c[-1]
                gap = (ts[0][0] - prev[0]).days
                per = match_period(gaps(c)) or match_period(gaps(ts))
                if gap > 0 and per and abs(gap - per[1]) <= per[1] * 0.25 and (0.5 <= amt / prev[2] <= 2 or abs(amt - prev[2]) <= 5):
                    c.extend(ts)
                    break
            else:
                chains.append(list(ts))
        used = False
        for c in chains:
            seen, uniq = set(), []
            for t in c:                      # a double charge shouldn't break the rhythm
                if t[0] not in seen and not (uniq and (t[0] - uniq[-1][0]).days <= 2 and t[2] == uniq[-1][2]):
                    uniq.append(t)
                seen.add(t[0])
            per = match_period(gaps(uniq))
            need = 2 if per and per[1] >= 91 else 3
            if per and len(uniq) >= need:
                used = True
                prices = [uniq[0][2]] + [b[2] for a, b in zip(uniq, uniq[1:]) if a[2] != b[2]]
                steady = len(prices) <= max(2, len(uniq) // 3 + 1)
                found.append(entry(m, uniq, per, prices if steady else None, last_day))
        if not used and len(items) >= 4:     # bills that change every month, such as power or phone
            items = sorted(items)
            per = match_period(gaps(items))
            amts = [t[2] for t in items]
            if per and per[1] >= 30 and max(amts) <= 3 * min(amts):
                found.append(entry(m, items, per, None, last_day))
    return sorted(found, key=lambda e: -e["per_year"])


def entry(m, ts, per, prices, last_day):
    name, length, per_year = per
    now = ts[-1][2] if prices else round(median(t[2] for t in ts), 2)
    e = dict(merchant=m, as_shown=ts[-1][1], kind="fixed price" if prices else "changing bill", how_often=name,
             amount_now=now, per_year=round(now * per_year, 2), times_seen=len(ts), first=str(ts[0][0]), last=str(ts[-1][0]),
             still_active=(last_day - ts[-1][0]).days <= length * 1.5)
    if prices and len(prices) > 1 and prices[-1] > prices[0]:
        e["price_rise"] = dict(from_=prices[0], to=prices[-1], extra_per_year=round((prices[-1] - prices[0]) * per_year, 2))
    return e


def find_doubles(txns):
    charges = sorted(t for t in txns if t[2] > 0)
    credits = [(t[0], merchant(t[1]), -t[2]) for t in txns if t[2] < 0]
    visits = defaultdict(set)
    for t in charges:
        visits[merchant(t[1])].add(t[0])
    groups = defaultdict(list)
    for t in charges:
        if t[2] >= 5 and not NOT_SPEND.search(t[1]) and not FEE.search(t[1]):
            groups[(merchant(t[1]), t[2])].append(t)
    out = []
    for (m, amt), ts in groups.items():
        close = [(a, b) for a, b in zip(ts, ts[1:]) if (b[0] - a[0]).days <= 2]
        # Someone who pays the same price there again and again has a habit, not a billing error.
        if not close or len(close) > 1:
            continue
        a, b = close[0]
        days = sorted(visits[m])
        regular = len(days) >= 6 and median((y - x).days for x, y in zip(days, days[1:])) < 20
        if regular and (amt < 25 or a[0] != b[0]):
            continue
        refunded = any(cm == m and abs(ca - amt) < 0.01 and 0 <= (cd - a[0]).days <= 60 for cd, cm, ca in credits)
        if not refunded:
            out.append(dict(merchant=m, as_shown=b[1], amount=amt, dates=[str(a[0]), str(b[0])],
                            strength="same day" if a[0] == b[0] else "within two days"))
    return sorted(out, key=lambda e: -e["amount"])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--text", action="store_true", help="readable summary instead of JSON")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--day-first", action="store_true")
    g.add_argument("--month-first", action="store_true")
    a = ap.parse_args()
    day_first = True if a.day_first else False if a.month_first else None

    notes, merged = [], Counter()
    for f in a.files:
        # Exports often overlap. Keep the most copies any one file shows, so overlap isn't read as double charging.
        merged |= Counter(load(f, notes, day_first))
    txns = sorted(merged.elements())
    first, last = txns[0][0], txns[-1][0]
    span = (last - first).days + 1
    if span < 62:
        notes.append(f"Only {span} days of history. Monthly charges need about three months, and yearly ones need over a year.")

    fees = [dict(date=str(d), as_shown=s, amount=v) for d, s, v in txns if v > 0 and FEE.search(s)]
    charges = [t for t in txns if t[2] > 0 and not NOT_SPEND.search(t[1]) and not FEE.search(t[1])]
    rec = find_recurring(charges, last)
    dbl = find_doubles(txns)
    active = [r for r in rec if r["still_active"]]
    result = dict(
        covers=dict(first=str(first), last=str(last), days=span, transactions=len(txns)),
        repeating_charges=rec, possible_double_charges=dbl, fees=fees,
        totals=dict(fixed_price_repeating_per_year=round(sum(r["per_year"] for r in active if r["kind"] == "fixed price"), 2),
                    possible_doubles=round(sum(x["amount"] for x in dbl), 2),
                    fees=round(sum(x["amount"] for x in fees), 2)),
        notes=notes,
        reminder="Patterns only. Confirm each with the person before calling it owed.")
    if not a.text:
        print(json.dumps(result, indent=2).replace('"from_"', '"from"'))
        return
    print(f"{len(txns)} transactions, {first} to {last}\n")
    print("REPEATING CHARGES")
    for r in rec:
        tail = "" if r["still_active"] else "  (looks stopped)"
        rise = f"  was {r['price_rise']['from_']:.2f}" if "price_rise" in r else ""
        print(f"  {r['merchant']:<26}{r['amount_now']:>9.2f}  {r['how_often']:<19}{r['per_year']:>10.2f}/yr{rise}{tail}")
    print("\nPOSSIBLE DOUBLE CHARGES")
    for x in dbl:
        print(f"  {x['merchant']:<26}{x['amount']:>9.2f}  {' and '.join(x['dates'])}")
    print("\nFEES")
    for x in fees:
        print(f"  {x['date']}  {x['as_shown'][:40]:<40}{x['amount']:>9.2f}")
    for n in notes:
        print(f"\nNote: {n}")


if __name__ == "__main__":
    main()
