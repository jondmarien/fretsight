import { useEffect } from "react";

/** Names the browser tab, so that several open songs can be told apart. */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} | Plucksight`;
  }, [title]);
}
