import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet, redirect } from "@tanstack/react-router";
import { lazy } from "react";
import { DEMO } from "../lib/demo.ts";

const DemoBar =
  import.meta.env.MODE === "demo"
    ? lazy(async () => ({ default: (await import("../demo/demo-bar.tsx")).DemoBar }))
    : null;

/** The rest is about accounts and songs of one's own. */
const IN_DEMO = /^\/($|songs\/|practice$|tuner$)/;

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }) => {
    if (DEMO && !IN_DEMO.test(location.pathname)) redirect({ throw: true, to: "/" });
  },
  component: RootLayout,
});

function RootLayout() {
  if (!DemoBar) return <Outlet />;
  return (
    <>
      <DemoBar />
      <Outlet />
    </>
  );
}
