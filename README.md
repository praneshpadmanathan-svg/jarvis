# Couch Money

**Claude checks your couch cushions for money you forgot about.**

![A red couch under the words "Check your couch."](site/og.png)

Say **"check my couch"** and Claude looks through the places people lose money: old accounts, refunds that never came, cancelled flights, double charges, medical bills, old retirement plans and subscriptions nobody uses. You get one honest total and a finished message for the first thing to claim.

## Add it to Claude

1. Download [`couch-money.skill`](download/couch-money.skill).
2. Open [claude.ai/plugins](https://claude.ai/plugins), choose **Add**, then **Upload plugin**. Code execution needs to be on, in Settings under Capabilities.
3. Say **"check my couch."**

In Claude Code:

```
/plugin marketplace add praneshpadmanathan-svg/couch-money-claude-skill
/plugin install couch-money@couch-money
```

## Things to say

| Say | You get |
|---|---|
| "Check my couch" | A full sweep, one total and a results page |
| "They won't refund me" | Where you stand, and a message ready to send |
| "What am I paying for every month?" (with a statement) | Every repeating charge, price rise, fee and possible double charge |
| "Is this settlement email real?" | A check against the official source before you click |
| "My flight was cancelled" | Which rules apply and what you're owed |

## How the total stays honest

| Pile | What goes in it | In the total? |
|---|---|---|
| **Yours** | A record shows it's owed to you | Yes |
| **Worth claiming** | The facts fit a rule, but nobody has agreed yet | Yes, shown separately |
| **Go look** | Free searches only you can run | No, and no guess at the amount |
| **Stop the leak** | What you'd save each year | No, shown on its own |

The report script enforces this. It refuses an amount on a "Go look" item, refuses a claim with no evidence, and stops if it sees a full card or Social Security number.

## How well the scanner works

I tested the statement scanner on 60 simulated years of spending, each with five subscriptions and one real double charge hidden among coffees, groceries and transit rides. It found all 300 subscriptions and all 60 double charges, with 8 wrong subscription flags and 1 wrong double charge. Simulated spending is tidier than a real statement, so treat what it finds as a list to check.

## Your privacy

There's no server and nothing is collected. What you share goes into your own chat with Claude, under your Claude privacy settings. The scripts use only Python's standard library and never go online.

## What it covers

The United States in most detail, flights in the US, UK and EU, and starting points for the UK, EU, Canada, Australia and India. Consumer rules change often, so every fact is marked as checked (with a date) or needing a check, and Claude is told to open the official page before quoting one.

Found a rule that's out of date? [Open an issue](../../issues) with a link to the official page.

## Working on it

```
python -m unittest discover tests
python build.py
```

The skill is in [`skills/couch-money`](skills/couch-money). The website is `index.html` and `site/`.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): use it, change it and share it for anything that isn't commercial. Fonts are Bagel Fat One and Figtree, under the SIL Open Font License.

The voice assistant that used to live here is on the [`jarvis-app`](../../tree/jarvis-app) branch.

Couch Money is an independent project. It isn't made or endorsed by Anthropic, and it gives general information, not legal or tax advice.
