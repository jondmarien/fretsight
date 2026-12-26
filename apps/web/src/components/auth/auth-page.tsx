import type { ReactNode } from "react";
import { CopyrightLink } from "../legal/copyright-link.tsx";
import { BrandMark } from "../ui/brand-mark.tsx";
import { ThemeButton } from "../ui/theme-button.tsx";

interface AuthPageProps {
  title: string;
  intro: string;
  children: ReactNode;
}

export function AuthPage({ title, intro, children }: AuthPageProps) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr_auto] px-4 pt-2 pb-6 sm:px-6">
      <div className="flex min-h-11 items-center justify-between">
        <span className="flex items-center gap-2.5 text-lg font-bold">
          <BrandMark />
          Plucksight
        </span>
        <ThemeButton />
      </div>
      <div className="mx-auto grid w-full max-w-sm content-center gap-6 py-8">
        <div className="grid gap-2">
          <h1 className="text-3xl">{title}</h1>
          <p className="text-soft">{intro}</p>
        </div>
        {children}
      </div>
      <CopyrightLink />
    </main>
  );
}
