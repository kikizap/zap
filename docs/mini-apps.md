# Make a mini-app

A mini-app is a small folder that teaches Zap one thing. You can run it, schedule it, or use it as a step in a workflow.

## By asking

Do something with Zap, then say “Make this a mini-app.” Zap writes down the steps and the websites it needs, and shows you both before it saves anything.

## By hand

In the dashboard, go to **Mini-apps** and press **Open my mini-app folder**. Add a folder like this one, then press the round arrow beside it, **Look for new mini-apps**.

```text
morning-rate/
  SKILL.md       name, description and, for a guide, the steps
  miniapp.json   version, title, websites, inputs
  main.js        only when "runs" is "code"
  icon.svg       optional
```

Any other file, and any unknown entry in `miniapp.json`, makes Zap refuse the folder. The first time you run it, Zap shows what it may use. If a single character changes, it asks again. Until you choose **Always**, the AI only knows its name and not what it says about itself.

**SKILL.md** follows the [Agent Skills format](https://agentskills.io/specification). The name is the same as the folder.

```md
---
name: morning-rate
description: Tells how many Korean won one US dollar is. Use for exchange rates.
---
```

**miniapp.json**

```json
{
  "version": "1.0.0",
  "title": { "en": "Dollar this morning", "ko": "오늘 아침 달러" },
  "summary": { "en": "One US dollar in Korean won.", "ko": "1달러가 몇 원인지 알려 줘요." },
  "runs": "code",
  "sites": ["frankfurter.dev"],
  "automation": "A public service for programs, without a key."
}
```

**main.js** returns the words to show. A short list with `- ` and `**bold**` is fine.

```js
async function run({ inputs, language }) {
  const page = await zap.open('https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW')
  const { rates, date } = JSON.parse(page.text.slice(page.text.indexOf('{'), page.text.lastIndexOf('}') + 1))
  return `**${Math.round(rates.KRW)}** won for a dollar (${date})`
}
```

`zap.open`, `read`, `back`, `click`, `type`, `choose`, `scroll` and `wait` each give you `{ url, title, text, left, elements }`. To say that something went wrong, throw an error with words for the user.

## Code or a guide?

- **`"runs": "code"`** when the page always looks the same. It is fast and works without AI.
- **`"runs": "guide"`** when it takes judgment. Write the steps in SKILL.md, and the AI follows them. Say “today” instead of a date.

## What it can't do

- Reach a website that is not in `sites`. Subdomains are included.
- Read files, use Node.js or the network directly. Code runs in a sealed window for up to three minutes and 100 calls.
- Be signed in as the user, unless it says `"signedIn": true`.
- Press buttons that buy, send or delete, unless it says `"changes": true`. Even then Zap asks the user before spending money, and before sending or deleting when it runs on a schedule.

A list of shared mini-apps is on its way.
