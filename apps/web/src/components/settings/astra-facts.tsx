/** Plain answers to what anyone should ask before handing over a key. */
export function AstraFacts() {
  return (
    <aside className="facts" aria-labelledby="facts" data-testid="astra-facts">
      <h2 id="facts" className="text-lg font-bold">
        Before you add a key
      </h2>
      <dl>
        <div>
          <dt>What is sent to OpenAI</dt>
          <dd>
            The title and artist of the song, the notes and chords we found, and your questions.
            Never the recording. A code stands for you, never your name or email.
          </dd>
        </div>
        <div>
          <dt>What it costs</dt>
          <dd>
            OpenAI bills you, because it is your key. We estimate about 20 cents for a four-minute
            song, less for a shorter one. Every song and every answer shows what it really cost.
          </dd>
        </div>
        <div>
          <dt>How the key is kept</dt>
          <dd>
            Encrypted with AES-256, and tied to your account. The secret that opens it is not in the
            database or in the backups, so a stolen copy of those does not give your key away. The
            app never shows it again, only its last four characters, and never writes it to a log.
            It goes to OpenAI and nowhere else, and you can delete it here at any time.
          </dd>
        </div>
        <div>
          <dt>Who could still read it</dt>
          <dd>
            Your password is hashed, so nobody can turn it back. A key cannot be: this server needs
            the real one for every question to OpenAI. So the person who runs the server, or
            somebody who breaks into all of it, could get at it. Only add a key if you trust them.
          </dd>
        </div>
        <div>
          <dt>How to stay safe</dt>
          <dd>
            Make a separate key just for Plucksight, and give it a low monthly limit at OpenAI. Then
            little can go wrong, and you can delete it any time.{" "}
            <a
              className="link"
              href="https://platform.openai.com/api-keys"
              target="_blank"
              rel="noreferrer"
            >
              Your keys at OpenAI
            </a>
          </dd>
        </div>
      </dl>
    </aside>
  );
}

/** The same for somebody's own AI, where nearly every answer is a different one. */
export function OwnAiFacts() {
  return (
    <aside className="facts" aria-labelledby="facts" data-testid="own-ai-facts">
      <h2 id="facts" className="text-lg font-bold">
        Before you connect your own AI
      </h2>
      <dl>
        <div>
          <dt>What is sent, and where</dt>
          <dd>
            The title and artist of the song, the notes and chords we found, and your questions.
            Never the recording, your name or your email. It goes to the address you enter and
            nowhere else. If that is your own computer, nothing leaves your network. If it is a
            service on the internet, its own rules apply.
          </dd>
        </div>
        <div>
          <dt>What it costs</dt>
          <dd>
            Nothing on your own computer. A paid service bills you itself, and Plucksight neither
            counts that nor stops it.
          </dd>
        </div>
        <div>
          <dt>What to expect</dt>
          <dd>
            A small model often misses what you asked for, or gets a detail wrong, so look at every
            change before you keep it. Bigger models should do better. Without a graphics card an
            answer took from a few seconds to over three minutes in our test.
          </dd>
        </div>
        <div>
          <dt>If it does not answer</dt>
          <dd>
            Most of these programs only listen to their own computer. If Plucksight runs in Docker
            or on another machine, allow others in. In the settings of the Ollama app that is
            "Expose Ollama to the network", or OLLAMA_HOST=0.0.0.0 without the app. In LM Studio it
            is "Serve on Local Network". Your firewall has to allow it too.
          </dd>
        </div>
        <div>
          <dt>How a key is kept</dt>
          <dd>
            Encrypted with AES-256, and tied to your account and to this address. With another
            address it is deleted. The app never shows it again and never writes it to a log. The
            person who runs this server could still get at it, as with any key.
          </dd>
        </div>
      </dl>
    </aside>
  );
}
