import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

const MIN_SECRET_LENGTH = 32;

/** OAuth credentials for one social sign-in provider (Google or GitHub). */
export interface OAuthProviderCredentials {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted;
}

/** Optional social sign-in providers configured for this deployment. */
export interface SocialProvidersConfig {
  readonly github?: Option.Option<OAuthProviderCredentials>;
  readonly google?: Option.Option<OAuthProviderCredentials>;
}

/** Normalized social sign-in providers stored on `AuthConfig`. */
export interface ResolvedSocialProviders {
  readonly github: Option.Option<OAuthProviderCredentials>;
  readonly google: Option.Option<OAuthProviderCredentials>;
}

interface AuthSettingsInput {
  /** Where the dashboard is served, such as `https://mail.example.com`. The only trusted origin. */
  readonly appUrl: string;
  /** Signs session cookies and verification links. */
  readonly secret: Redacted.Redacted;
  /**
   * The request header that holds the client's IP address, set by the
   * proxy in front of the app. `None` uses the directly connected peer.
   * A header any client can set, such as `X-Forwarded-For`, must never be
   * named here unless a proxy replaces it.
   */
  readonly clientIpHeader: Option.Option<string>;
  /** Optional Google and GitHub OAuth credentials. */
  readonly socialProviders?: SocialProvidersConfig | undefined;
}

interface AuthSettings {
  readonly appUrl: string;
  readonly secret: Redacted.Redacted;
  readonly clientIpHeader: Option.Option<string>;
  readonly socialProviders: ResolvedSocialProviders;
}

/** How the deployment authenticates people. */
export class AuthConfig extends Context.Service<AuthConfig, AuthSettings>()(
  "@repo/api/AuthConfig"
) {}

/**
 * Validates an optional pair of OAuth environment variables (`<PREFIX>_CLIENT_ID`
 * and `<PREFIX>_CLIENT_SECRET`). Returns `None` when both are absent or blank,
 * `Some` when both are non-empty, and dies if only one of the pair is set.
 */
export const parseOptionalOAuthProvider = (
  clientId: string | undefined,
  clientSecret: string | undefined,
  prefix: "GITHUB" | "GOOGLE"
) => {
  const trimmedId = clientId?.trim() ?? "";
  const trimmedSecret = clientSecret?.trim() ?? "";

  if (trimmedId === "" && trimmedSecret === "") {
    return Effect.succeed(Option.none<OAuthProviderCredentials>());
  }

  if (trimmedId === "" || trimmedSecret === "") {
    return Effect.die(
      new Error(
        `Set both ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET, or neither`
      )
    );
  }

  return Effect.succeed(
    Option.some({
      clientId: trimmedId,
      clientSecret: Redacted.make(trimmedSecret),
    })
  );
};

/**
 * Checks the settings before anything is served. Without a secret, Better
 * Auth would sign with its public default one, so a short or missing secret
 * stops the app instead.
 */
export const authConfigLayer = (settings: AuthSettingsInput) =>
  Layer.effect(
    AuthConfig,
    Effect.gen(function* checkAuthSettings() {
      const appUrl = URL.parse(settings.appUrl.trim());

      if (appUrl?.protocol !== "https:" && appUrl?.protocol !== "http:") {
        return yield* Effect.die(
          new Error("APP_URL must be an absolute http or https URL")
        );
      }

      if (Redacted.value(settings.secret).length < MIN_SECRET_LENGTH) {
        return yield* Effect.die(
          new Error(
            `AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`
          )
        );
      }

      const clientIpHeader = yield* Option.match(settings.clientIpHeader, {
        onNone: () => Effect.succeed(Option.none<string>()),
        onSome: (header) => {
          const trimmed = header.trim();

          if (trimmed === "") {
            return Effect.die(
              new Error("CLIENT_IP_HEADER must be a non-empty header name")
            );
          }

          return Effect.succeed(Option.some(trimmed.toLowerCase()));
        },
      });

      return {
        appUrl: appUrl.origin,
        clientIpHeader,
        secret: settings.secret,
        socialProviders: {
          github: settings.socialProviders?.github ?? Option.none(),
          google: settings.socialProviders?.google ?? Option.none(),
        },
      };
    })
  );

const optionalOAuthFromEnv = (prefix: "GITHUB" | "GOOGLE") =>
  Effect.gen(function* readOAuthPair() {
    const clientId = yield* Config.option(
      Config.String(`${prefix}_CLIENT_ID`)
    ).pipe(Effect.orDie);

    const clientSecret = yield* Config.option(
      Config.Redacted(`${prefix}_CLIENT_SECRET`)
    ).pipe(Effect.orDie);

    return yield* parseOptionalOAuthProvider(
      Option.getOrUndefined(clientId),
      clientSecret.pipe(Option.map(Redacted.value), Option.getOrUndefined),
      prefix
    );
  });

/**
 * Reads `APP_URL`, `AUTH_SECRET`, the optional `CLIENT_IP_HEADER`, and optional
 * Google/GitHub OAuth credentials, for a deployment behind any proxy (Docker).
 * Without `CLIENT_IP_HEADER`, the client is the directly connected peer.
 */
export const AuthConfigFromEnv = Layer.unwrap(
  Effect.gen(function* authConfigFromEnv() {
    const github = yield* optionalOAuthFromEnv("GITHUB");
    const google = yield* optionalOAuthFromEnv("GOOGLE");

    return authConfigLayer({
      appUrl: yield* Config.NonEmptyString("APP_URL"),
      clientIpHeader: yield* Config.option(
        Config.NonEmptyString("CLIENT_IP_HEADER")
      ),
      secret: yield* Config.Redacted("AUTH_SECRET"),
      socialProviders: { github, google },
    });
  })
);
