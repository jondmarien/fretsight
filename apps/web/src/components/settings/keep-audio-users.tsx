import { useQuery } from "@tanstack/react-query";
import { configQuery } from "../../lib/api/queries.ts";
import { keptFor } from "../../lib/format.ts";
import { UserSwitches } from "./user-switches.tsx";

const SETTING = {
  name: "keep-audio",
  isOn: (user: { keepAudio: boolean }) => user.keepAudio,
  change: (keepAudio: boolean) => ({ keepAudio }),
};

/** For the admin: whose recordings stay for good. */
export function KeepAudioUsers() {
  const { data: config } = useQuery(configQuery);
  const time = keptFor(config?.mediaTtlHours);
  return (
    <section className="grid max-w-xl gap-4" aria-labelledby="keep-audio">
      <h2 id="keep-audio" className="text-xl font-bold">
        Whose audio is kept
      </h2>
      <p className="max-w-[62ch]">
        This server deletes recordings after {time}. For everyone you switch on here they stay until
        the song is deleted. A song of 4 minutes takes about 25 MB.
      </p>
      <UserSwitches setting={SETTING} />
      <p className="text-sm text-soft">
        If you switch someone off, the audio they have now stays for another {time}. Tabs and edits
        always stay.
      </p>
    </section>
  );
}
