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
          <dt>Who can read the key</dt>
          <dd>
            It is stored encrypted, and nobody gets to see it here again, not even you. But this
            server has to use it, so the person who runs the server could technically read it. Only
            add a key if you trust them.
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
