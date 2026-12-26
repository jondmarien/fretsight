/** Original sleeve for the demo song. Drawn in layers so the sky stays sharp at phone size. */
export function PorchLight() {
  return (
    <svg aria-hidden="true" viewBox="0 0 600 262" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="twilight" x2="0" y2="1">
          <stop stopColor="#133e40" />
          <stop offset=".45" stopColor="#488079" />
          <stop offset=".79" stopColor="#f1b16a" />
          <stop offset="1" stopColor="#ffe198" />
        </linearGradient>
        <radialGradient id="glow">
          <stop stopColor="#ffde85" />
          <stop offset="1" stopColor="#ff992f" stopOpacity="0" />
        </radialGradient>
        <path
          id="fir"
          d="M0 0l-5 18 3-1-9 16 5-1-10 17 6-2-11 20 9-3-14 21 23-4v16h6V81l22 4-13-21 8 3-11-20 7 2-10-17 5 1-9-16 3 1z"
        />
        <pattern id="wood" width="7" height="8" patternUnits="userSpaceOnUse">
          <rect width="7" height="8" fill="#803f26" />
          <path d="M0 0h7" stroke="#3f3125" strokeWidth="2" />
        </pattern>
        <pattern id="grain" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r=".75" fill="#ffe9b3" opacity=".18" />
        </pattern>
      </defs>
      <path fill="url(#twilight)" d="M0 0h600v262H0z" />
      <circle cx="422" cy="89" r="76" fill="url(#glow)" opacity=".52" />
      <circle cx="422" cy="89" r="49" fill="#ffdda0" />
      <g fill="#fff6ce">
        {Array.from({ length: 42 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 151 + 12) % 600}
            cy={(i * i * 31 + 19) % 95}
            r={i % 4 === 0 ? 1.65 : 0.8}
          />
        ))}
        <path d="M305 25l1 8 6 1-6 1-1 8-1-8-6-1 6-1zM525 49l1 7 5 1-5 1-1 7-1-7-5-1 5-1z" />
      </g>
      <path
        d="M0 155l128-66 60 38 49-21 58 31 47-24 28 12 87-32 46 23 97-65v200H0"
        fill="#64857a"
      />
      <path
        d="M0 120l62-21 54 18 28-4 72 37 52-16 62 17 65-27 25 9 67-26 26 3 87-34v184H0"
        fill="#315f59"
      />
      <path d="M0 150q150-27 292 24l190-37 118 7v120H0z" fill="#1c4842" />
      <g fill="#133932">
        {Array.from({ length: 36 }, (_, i) => (
          <use
            key={i}
            href="#fir"
            transform={`translate(${i * 18} ${128 + ((i * 31) % 42)}) scale(${0.39 + (i % 7) * 0.073})`}
          />
        ))}
      </g>
      <path d="M0 181q123-69 268 15l179-12 153-43v121H0z" fill="#0e2d2a" />
      <g fill="#0d2927">
        <use href="#fir" transform="translate(15 -8) scale(2.8)" />
        <use href="#fir" transform="translate(75 61) scale(1.7)" />
        <use href="#fir" transform="translate(295 70) scale(1.52)" />
        <use href="#fir" transform="translate(335 90) scale(1.18)" />
        <use href="#fir" transform="translate(557 49) scale(2.1)" />
        <use href="#fir" transform="translate(600 -7) scale(2.6)" />
        <path d="M457 114V80h11v34zM455 80h15v5h-15z" />
      </g>
      <path d="M356 197v-56l46-40 42 38v58" fill="url(#wood)" />
      <path d="M444 139h57v58h-57z" fill="#512f23" />
      <path d="M346 149l56-55 75 3 39 49h-79l-35-38-45 41z" fill="#102926" />
      <path d="M348 147l54-53 75 3" stroke="#ffc269" strokeWidth="3" fill="none" />
      <path
        d="M377 196v-44h23v44M406 151h21v23h-21zM395 126h13v14h-13zM456 153h27v22h-27z"
        fill="#ffbd59"
      />
      <path d="M387 152v44m30-45v23m-11-12h21m42-9v22m-13-11h27" stroke="#643424" strokeWidth="3" />
      <path
        d="M341 158l14-12h84l17 12zM351 158h5v43h-5zm86 0h5v43h-5zM338 195h176v9H338z"
        fill="#142421"
      />
      <circle cx="366" cy="166" r="38" fill="url(#glow)" opacity=".8" />
      <circle cx="366" cy="166" r="5" fill="#fff3bc" />
      <path d="M381 204h29l-41 15 37 5-56 38h-69l77-33-28-9z" fill="#da883a" />
      <path d="M0 221q160-28 348-15l-53 27 218-33 87-21v83H0" fill="#0a211e" opacity=".72" />
      <path fill="url(#grain)" d="M0 0h600v262H0z" />
    </svg>
  );
}
