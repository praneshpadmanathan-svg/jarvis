# Good Genie

**AI is a bad genie. It grants exactly what you said. Good Genie asks up to three quick questions, then hands you the finished thing.**

![A pink genie made of smoke rising from a green table lamp](site/og.png)

> **You:** plan my mom's birthday
>
> **Good Genie:** Three quick ones, or just say "go":
> **1. How many people?** a) 6 or so b) around 15 c) 25 or more
> **2. What would she love most?** a) an easy day b) everyone in one place c) a surprise
> **3. What can you spend?** a) under $100 b) $100 to $300 c) more
>
> **You:** 1a 2a 3a
>
> **Good Genie:** *one plan, with times, food, a shopping list and the invite text*

## Add it to Claude

1. Download [`good-genie.skill`](download/good-genie.skill).
2. Open [claude.ai/plugins](https://claude.ai/plugins), choose **Add**, then **Upload plugin**. Code execution needs to be on, in Settings under Capabilities.
3. Ask for something the way you normally would, or start with "genie".

In Claude Code:

```
/plugin marketplace add praneshpadmanathan-svg/jarvis
/plugin install good-genie@good-genie
```

## The deal

- **Three questions at most**, in one message, once.
- **Only ones that change the answer.** If two opposite answers lead to the same result, the question gets dropped.
- **No questions when none are needed.** Facts and quick lookups go straight through.
- **Say "go" to skip.** It makes its best guess and tells you what it guessed.
- **It finishes.** You get the message, the plan or the pick, not a list of ideas.

It knows the best questions for [36 everyday wishes](skills/good-genie/references/wishes.md): texting back, gifts, trips, dinner, resumes, hard talks, studying, decisions and more.

## Why it exists

[Grill Me](https://github.com/mattpocock/skills) by Matt Pocock showed how much better Claude gets when it asks first. It was made for developers and it's thorough on purpose, so sessions can run long. Good Genie is a separate project for everyone else, and it stops at three. If you're planning something big and want every decision tested, use Grill Me.

You can also just add "ask me three questions first" to any request. This saves you remembering to, and it already knows what to ask.

## Working on it

```
python -m unittest discover tests
python tools/build.py
```

The best way to help is to improve [`wishes.md`](skills/good-genie/references/wishes.md). A good question passes one test: opposite answers would change what you hand back.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). The typeface is Gabarito, under the SIL Open Font License.

Good Genie is an independent project. It isn't made or endorsed by Anthropic. Earlier projects from this repo are on the [`couch-money`](../../tree/couch-money) and [`jarvis-app`](../../tree/jarvis-app) branches.
