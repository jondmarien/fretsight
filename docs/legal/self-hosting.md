# If you run your own server

*Draft. Not legal advice. The law where you live can be different.*

You may run this app for free, for yourself and for others, as long as nobody makes money with it. [The licence](../../LICENSE) has the exact words.

## Only for yourself
You need none of the paperwork, and the app does not ask for a promise at every upload. The same rules about music still hold for you:

- **Use music that you may use.** Your own recordings, or songs that you got legally. That a program can open a file does not mean that you may copy it.
- **YouTube downloads** break YouTube's terms, and courts have ruled against services that offer them. Leave them off.
- **Lyrics** come from a collection that gives no licence for them.
- **Keep it free.** The model that separates the guitar may probably only be used without making money.
- **Your OpenAI key, if you use one,** is your contract with OpenAI. Their terms ask that you have the rights to what you send.
- **Your own AI, if you use one,** gets the title, artist, chords and notes of a song and your questions, never the recording. On your own computer they stay there. With a service on the internet, its terms hold. Each model has a licence of its own too.

## For friends and family too
You are now responsible for other people's data and for what they add.

- Tell them what is kept, who can read it (you can), and what goes to OpenAI or to an AI of their own. Everybody chooses that for themselves in Settings.
- Give accounts only to people you know, and remove songs when somebody has a good reason to ask.
- If they add a key, for OpenAI or for their own AI, tell them that it is encrypted, but that you could read it. Never keep `.env` in the same place as the backups: together they open every key.
- Anybody with an account can enter an address in your network as their own AI, and the server then sends requests there. That is meant for people you know.
- Use HTTPS, install updates, and make [backups](../../README.md#-backups).

## Open to the public
Then you run a service, with duties of your own. We cannot help you with them, and the people who write this app are not responsible for your server.

- Set `PUBLIC_SERVER=true` in `.env`. Then every upload asks for the promise, and the server refuses to start with YouTube downloads, lyrics or an address without https. It also switches off "Your own AI", so that strangers cannot reach into your network.
- Fill in the [terms](terms.md), the [privacy policy](privacy.md) and the [copyright page](copyright.md) with **your** name and address, never ours. Have a lawyer read them.
- Go through [the list](README.md#before-a-public-server-opens).
- If you change the code, keep the licence, its "Required Notice" line and the [notices of others](../../apps/web/public/third-party-notices.txt).
