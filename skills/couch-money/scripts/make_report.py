#!/usr/bin/env python3
"""Turn findings into the Couch Money results page. Standard library only, no network.

    python make_report.py findings.json couch-money.html
    python make_report.py --example            # shows the input format

It adds up the totals itself and stops if a finding breaks the rules that keep the total honest.
"""
import base64
import html
import json
import re
import sys
from datetime import date
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"
SYMBOL = dict(USD="$", GBP="£", EUR="€", INR="₹", CAD="CA$", AUD="A$", NZD="NZ$", SGD="S$", JPY="¥")
PILES = [
    ("yours", "Yours", "There's a record showing it's owed to you."),
    ("claim", "Worth claiming", "The facts fit. They haven't agreed yet, so this needs a message from you."),
    ("look", "Go look", "Free searches only you can run. No guesses about what's there."),
    ("leak", "Stop the leak", "What you'd save each year from now on. This isn't part of the total."),
]
EXAMPLE = {
    "currency": "USD", "date": "2026-12-25", "sample": True,
    "items": [
        {"pile": "yours", "title": "Credit left on a closed phone account", "amount": 48.12,
         "evidence": "Final bill dated 2 October shows a credit balance of $48.12", "next": "Ask for a check to your new address.",
         "minutes": 5, "message": "Hello,\n\nPlease send me the $48.12 credit shown on my final bill dated 2 October. My new address is below.\n\nThank you"},
        {"pile": "claim", "title": "Return never refunded, order 20418", "amount": 84.00,
         "evidence": "Tracking shows the shop got it back on 6 November. Their policy says 10 days.", "next": "Send the message, with the tracking attached.",
         "minutes": 10, "deadline": "2027-01-04", "message": "Hello,\n\nPlease refund $84.00 for order 20418 to my original card. Your tracking shows you received the return on 6 November, and your returns page says refunds take up to 10 days.\n\nPlease confirm by 4 January.\n\nThank you"},
        {"pile": "claim", "title": "Hotel charged twice on 4 March", "amount": 184.20,
         "evidence": "Two charges of $184.20 on the same day, one stay", "next": "Ask the hotel first, then the card company.", "minutes": 10},
        {"pile": "look", "title": "Unclaimed property in Texas and Ohio", "why": "You moved in 2023 and left a job in Ohio.",
         "next": "Search your name, including your old surname.", "link": "https://missingmoney.com", "minutes": 3},
        {"pile": "look", "title": "Retirement plan from your old job", "why": "You left before moving the account.",
         "next": "Sign in with Login.gov and search.", "link": "https://lostandfound.dol.gov", "minutes": 10},
        {"pile": "leak", "title": "Two music plans", "amount": 143.88, "why": "You pay for both and said you use one.", "next": "Cancel the one you don't use."},
        {"pile": "leak", "title": "Gym you haven't used since May", "amount": 299.88, "why": "$24.99 a month.", "next": "Check the notice period, then cancel."},
    ],
}


def stop(msg):
    sys.exit(f"make_report: {msg}")


CARDISH = re.compile(r"(?<![\d-])(?:\d{13,19}|\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4})(?![\d-])")


def is_card(s):
    """Luhn check, so long order and tracking numbers don't get mistaken for cards."""
    d = [int(c) for c in s if c.isdigit()][::-1]
    return (sum(d[0::2]) + sum(sum(divmod(2 * x, 10)) for x in d[1::2])) % 10 == 0


def check(data):
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        stop('the file needs an "items" list. Run with --example to see the format.')
    known = {p[0] for p in PILES}
    today = data.get("date") or str(date.today())
    try:
        date.fromisoformat(today)
    except (TypeError, ValueError):
        stop('"date" must look like 2026-12-25')
    for n, it in enumerate(data["items"], 1):
        where = f'item {n} ({it.get("title", "no title")})'
        if not it.get("title"):
            stop(f"{where}: add a title")
        if it.get("pile") not in known:
            stop(f'{where}: "pile" must be one of {", ".join(sorted(known))}')
        amt = it.get("amount")
        if it["pile"] == "look":
            if amt is not None:
                stop(f'{where}: "look" items can\'t have an amount. Nobody knows it yet. Remove it.')
        elif isinstance(amt, bool) or not isinstance(amt, (int, float)) or not 0 < amt < 1e8:
            stop(f'{where}: needs an "amount" above zero, as a plain number')
        if it["pile"] in ("yours", "claim") and not it.get("evidence"):
            stop(f'{where}: add "evidence", the fact or record behind it. Without one it belongs in "look".')
        if it.get("currency", data.get("currency", "USD")) != data.get("currency", "USD"):
            stop(f"{where}: is in another currency. Make a separate report for it so the total stays true.")
        if it.get("link") and not re.match(r"https://[^\s\"'<>]+$", it["link"]):
            stop(f"{where}: links must start with https://")
        if it.get("deadline"):
            try:
                late = date.fromisoformat(it["deadline"]) < date.fromisoformat(today)
            except (TypeError, ValueError):
                stop(f"{where}: deadline must look like 2027-01-31")
            if late:
                stop(f'{where}: that deadline has passed. Remove the item, or drop "deadline" if a late claim is still possible.')
        text = json.dumps(it)
        digits = re.search(r"\b\d{3}-\d{2}-\d{4}\b", text) or any(is_card(m[0]) for m in CARDISH.finditer(text))
        if digits:
            stop(f"{where}: contains what looks like a full card, account or Social Security number. Use the last four digits.")
    return today


def money(v, cur, cents=False):
    s = SYMBOL.get(cur, cur + " ")
    return f"{s}{v:,.0f}" if cur == "JPY" or (not cents and abs(v - round(v)) < 0.005) else f"{s}{v:,.2f}"


def nice(d):
    d = date.fromisoformat(d)
    return f"{d.day} {d:%B %Y}"


def render(data):
    today = check(data)
    cur, e = data.get("currency", "USD"), lambda s: html.escape(str(s))
    by = {k: [i for i in data["items"] if i["pile"] == k] for k, *_ in PILES}
    add = lambda k: round(sum(i.get("amount", 0) for i in by[k]), 2)
    yours, claim, leak = add("yours"), add("claim"), add("leak")
    total = round(yours + claim, 2)
    if total:
        lead, shown = "Your couch check found", money(total, cur)
        parts = [f"{money(yours, cur)} is already yours" if yours else "", f"{money(claim, cur)} is worth claiming" if claim else ""]
        split = " and ".join(p for p in parts if p) + "."
        card1, card2 = "Claude checked my couch", "to go after"
    elif leak:
        lead, shown, split = "Nothing owed to you turned up, but you could save", money(leak, cur), "a year from now on."
        card1, card2 = "Claude checked my couch", "a year I can stop wasting"
    else:
        lead, shown, split = "Your couch check found", money(0, cur), "Nothing turned up in what we checked. The free searches below are still worth a few minutes."
        card1 = card2 = ""
    if total and leak:
        split += f" You could also save about {money(leak, cur)} a year."
    out = []
    for key, name, sub in PILES:
        items = sorted(by[key], key=lambda i: (i.get("deadline") or "9999", -(i.get("amount") or 0)))
        if not items:
            continue
        out.append(f"<section class='{key}'><h2>{name}</h2><p>{e(sub)}</p><ul>")
        for i in items:
            amt = f"<span class='amt'>{e(money(i['amount'], cur, True))}{' a year' if key == 'leak' else ''}</span>" if i.get("amount") else ""
            out.append(f"<li><div class='top'><b>{e(i['title'])}</b>{amt}</div>")
            if i.get("evidence") or i.get("why"):
                out.append(f"<p>{e(i.get('evidence') or i['why'])}</p>")
            meta = [f"<span class='due'>By {nice(i['deadline'])}.</span>"] if i.get("deadline") else []
            if i.get("next"):
                meta.append(f"<b>Next:</b> {e(i['next'])}")
            if i.get("minutes"):
                meta.append(f"About {e(i['minutes'])} minutes.")
            if i.get("link"):
                meta.append(f"<a href='{e(i['link'])}' target='_blank' rel='noopener noreferrer'>{e(re.sub(r'^https://(www.)?', '', i['link']).rstrip('/'))}</a>")
            if meta:
                out.append(f"<p class='meta'>{' '.join(meta)}</p>")
            if i.get("message"):
                out.append(f"<details><summary>Message to send</summary><pre>{e(i['message'])}</pre><button type='button' data-copy>Copy message</button></details>")
            out.append("</li>")
        out.append("</ul></section>")
    couch = (ASSETS / "couch.svg").read_text().replace("<svg ", '<svg class="couch" aria-hidden="true" ', 1).strip()
    share = ("<div class='share'><p>Want to show someone? This saves a picture with the total on it. No names, no companies, no details.</p>"
             "<button type='button' id='save'>Save my card</button></div>") if card1 else ""
    js = lambda s: json.dumps(s).replace("<", "\\u003c")
    vals = dict(FONT=base64.b64encode((ASSETS / "display.woff2").read_bytes()).decode(), COUCH=couch, LEAD=e(lead), TOTAL=e(shown),
                SPLIT=e(split), BODY="".join(out), SHARE=share, WHEN=f"Checked {nice(today)}.", TOTALJS=js(shown), CARD1=js(card1), CARD2=js(card2),
                SAMPLE='<div class="tag">Example with made-up numbers</div>' if data.get("sample") else "")
    page = (ASSETS / "report.html").read_text()
    # One pass, so text from a finding can never be treated as a placeholder.
    return re.sub(r"\{\{(\w+)\}\}", lambda m: vals[m[1]], page), dict(total=total, yours=yours, worth_claiming=claim, leak_per_year=leak)


def main():
    if sys.argv[1:] == ["--example"]:
        print(json.dumps(EXAMPLE, indent=2))
        return
    if len(sys.argv) != 3:
        stop("usage: make_report.py findings.json output.html  (or --example)")
    try:
        data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        stop(f"can't read {sys.argv[1]}: {err}")
    page, totals = render(data)
    Path(sys.argv[2]).write_text(page, encoding="utf-8")
    print(json.dumps(dict(saved=sys.argv[2], **totals)))


if __name__ == "__main__":
    main()
