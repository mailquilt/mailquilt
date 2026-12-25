import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import { forwardRef } from "react";
import type { AnchorHTMLAttributes } from "react";

const EXACT = { exact: true };

const isInternalWithQueryOrHash = (href: string | undefined): href is string =>
  href !== undefined &&
  href.startsWith("/") &&
  !href.startsWith("//") &&
  (href.includes("?") || href.includes("#"));

/**
 * Kumo's links and sidebar items, routed through TanStack Router so they
 * navigate without reloading the app. Kumo's `LinkProvider` requires a
 * `forwardRef` component. A link is the current page only on its own path,
 * so a breadcrumb or Cancel back to Providers isn't announced as current on
 * the page under it.
 */
export const RouterLink = forwardRef<
  HTMLAnchorElement,
  AnchorHTMLAttributes<HTMLAnchorElement>
>(({ href, ...props }, ref) => {
  if (isInternalWithQueryOrHash(href)) {
    // SAFETY: `@tanstack/router-core` parses `dest.href` into `to`, `search`, and `hash` inside `buildLocation`, while `LinkProps` marks `to` required statically.
    const locationProps = { href } as LinkProps;

    return (
      <Link activeOptions={EXACT} ref={ref} {...locationProps} {...props} />
    );
  }

  return (
    // SAFETY: Kumo passes the plain `href` it was given; every one in this app is a route path or external URL.
    <Link
      activeOptions={EXACT}
      ref={ref}
      to={href as LinkProps["to"]}
      {...props}
    />
  );
});

RouterLink.displayName = "RouterLink";
