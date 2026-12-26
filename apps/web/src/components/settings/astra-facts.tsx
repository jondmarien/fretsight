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
