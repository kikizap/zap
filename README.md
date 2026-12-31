<img src="assets/zap.png" alt="Zap, a lime-green lightning bolt" align="right" width="112" height="112">

# Zap

[한국어](README.ko.md) · [agent.kikizap.com](https://agent.kikizap.com/) · [Kikizap](https://kikizap.com/) · [YouTube](https://www.youtube.com/@kiki-zap)

**Say the word. Zap's on it.**

No window to open, no app to switch to. Zap stands in the corner of your Mac. Click it or press Option+Shift+Space, say what you need, and carry on with what you were doing. You can watch it work, and it asks before steps that look like buying, sending or deleting.

**This is an early test version.** Expect rough edges, and please [tell us](https://github.com/kikizap/zap/issues) what broke.

## Get it

1. You need a Mac with Apple silicon and macOS 13 or later.
2. Install [Codex](https://openai.com/codex/) or the ChatGPT app and sign in with your ChatGPT account. Zap thinks with the Codex you installed, on your plan. It never sees your sign-in.
3. Download `Zap-…-arm64.dmg` from [Releases](https://github.com/kikizap/zap/releases/latest), open it and drag Zap to Applications.
4. Open Zap. It stands in the bottom-right corner of your screen. Click it and say something, or press Option+Shift+Space.

There is no Windows version yet.

## Try this

- “What's the weather in Seoul today?”
- “Every weekday at 8, send the top Hacker News stories to my iPhone.”
- “Compare three rice cookers under $100 and show me the pages.”
- “What do I have next Monday?”

## What Zap does and doesn't do

- **Websites** open in Zap's own browser, not yours. You can watch and take over at any time. Zap asks before steps that look like buying, sending or deleting. It judges that from what the page says about its buttons, so keep an eye on anything important.
- **Passwords:** the AI never gets them. You sign in yourself, or save an account under Accounts, locked with a key in your Mac's keychain.
- **CAPTCHAs** are yours. Zap brings up the window and waits.
- **Workflows** run while Zap is open and your Mac is awake. Zap catches up on what it missed.
- **Mini-apps** are small folders you can read, change and make by asking. Each one can only reach the websites it names.

## Your data

- Zap has no server and collects nothing about you.
- What you ask, the pages Zap works on, and what you have on screen in the dashboard while you talk go to OpenAI through Codex, under the terms of your ChatGPT plan.
- Talks, results, history and settings stay in `~/Library/Application Support/Zap` on your Mac. Talks and results are not encrypted there. Sign-ins, history and saved accounts are.
- A few times a day Zap asks GitHub whether there is a newer version. It downloads one by itself and starts it when you say so or quit Zap. Mini-apps contact the websites they name.

To remove Zap, quit it, delete the app and that folder.

## Build it yourself

Node.js 22.13 or later and Xcode's command line tools:

```sh
cd app
npm install
npm test && npm run typecheck
npm run build && npm start
```

Want to add something Zap can do? [Make a mini-app](docs/mini-apps.md).

## License

The code is under the [MIT License](LICENSE). The characters Zap and Kiki, their pictures and the names Kikizap and Zap are not: see [ASSETS.md](ASSETS.md).

Zap is not made or endorsed by OpenAI, Apple or any website it can open.
