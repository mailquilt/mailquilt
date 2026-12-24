import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Result,
} from "effect";
import { Dns, Host, IpNetwork, NetAddress } from "effect/net";

/**
 * Looking the host up failed, such as a DNS timeout or a server failure, so
 * whether it has an address is unknown. `detail` is the resolver's reason.
 */
export class HostLookupFailed extends Data.TaggedError("HostLookupFailed")<{
  readonly host: string;
  readonly detail: string;
}> {}

/** The host has no address, or isn't a valid host name. */
export class HostNotFound extends Data.TaggedError("HostNotFound")<{
  readonly host: string;
}> {}

/** The host resolves to an address this deployment doesn't connect to. */
export class OutboundBlocked extends Data.TaggedError("OutboundBlocked")<{
  readonly host: string;
}> {}

/**
 * What kind of network an address belongs to, as the outbound guard sees it.
 * `metadata` is a cloud provider's instance metadata service, which hands out
 * the server's own credentials. `reserved` is everything else that isn't
 * public: documentation, multicast, broadcast and unassigned ranges.
 */
export type AddressClass =
  | "public"
  | "private"
  | "loopback"
  | "link-local"
  | "metadata"
  | "reserved";

const networks = (cidrs: readonly string[]) =>
  cidrs.map((cidr) => IpNetwork.fromStringUnsafe(cidr));

// WARNING: checked in order, so each range must come before any wider range that contains it.
const RANGES: readonly (readonly [
  AddressClass,
  readonly IpNetwork.IpNetwork[],
])[] = [
  [
    "metadata",
    networks(["169.254.169.254/32", "100.100.100.200/32", "fd00:ec2::254/128"]),
  ],
  ["loopback", networks(["0.0.0.0/8", "127.0.0.0/8", "::/128", "::1/128"])],
  ["link-local", networks(["169.254.0.0/16", "fe80::/10"])],
  [
    "private",
    networks([
      "10.0.0.0/8",
      "100.64.0.0/10",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "198.18.0.0/15",
      "fc00::/7",
    ]),
  ],
  [
    "reserved",
    networks([
      "192.0.0.0/24",
      "192.0.2.0/24",
      "198.51.100.0/24",
      "203.0.113.0/24",
      "224.0.0.0/3",
      "2001::/23",
      "2001:db8::/32",
      "3fff::/20",
    ]),
  ],
];

const GLOBAL_UNICAST_V6 = IpNetwork.fromStringUnsafe("2000::/3");

const NAT64 = IpNetwork.fromStringUnsafe("64:ff9b::/96");

const SIX_TO_FOUR = IpNetwork.fromStringUnsafe("2002::/16");

const ipv4From = (octets: readonly number[]) =>
  NetAddress.ipv4FromBytesUnsafe(Uint8Array.from(octets));

const NAT64_IPV4_START = 12;

const SIX_TO_FOUR_IPV4_START = 2;

const IPV4_LENGTH = 4;

const embeddedIpv4 = (address: NetAddress.IpAddress) => {
  if (!NetAddress.isIpv6Address(address)) {
    return Option.none();
  }

  const mapped = NetAddress.fromIpv4Mapped(address);

  if (Option.isSome(mapped)) {
    return mapped;
  }

  const octets = NetAddress.ipv6ToOctets(address);

  if (IpNetwork.contains(NAT64, address)) {
    return Option.some(
      ipv4From(octets.slice(NAT64_IPV4_START, NAT64_IPV4_START + IPV4_LENGTH))
    );
  }

  if (IpNetwork.contains(SIX_TO_FOUR, address)) {
    return Option.some(
      ipv4From(
        octets.slice(
          SIX_TO_FOUR_IPV4_START,
          SIX_TO_FOUR_IPV4_START + IPV4_LENGTH
        )
      )
    );
  }

  return Option.none();
};

/**
 * Classifies an address by the network it belongs to. An IPv6 address that
 * carries an IPv4 one (mapped, NAT64 or 6to4) is classified by that IPv4
 * address, since that is where a connection to it ends up.
 */
export const classifyAddress = (address: NetAddress.IpAddress) => {
  const target = Option.getOrElse(embeddedIpv4(address), () => address);

  for (const [kind, ranges] of RANGES) {
    if (ranges.some((range) => IpNetwork.contains(range, target))) {
      return kind;
    }
  }

  const kind: AddressClass =
    NetAddress.isIpv6Address(target) &&
    !IpNetwork.contains(GLOBAL_UNICAST_V6, target)
      ? "reserved"
      : "public";

  return kind;
};

/**
 * Port: checks where an outbound connection to a host chosen by a customer,
 * such as an SMTP server, would go. It resolves the host and returns the
 * address to connect to. Callers connect to that address, never to the host
 * name again, so a second DNS answer can't point the connection somewhere
 * else after the check (ADR 0010).
 */
export class OutboundGuard extends Context.Service<
  OutboundGuard,
  {
    readonly check: (
      host: string,
      port: number
    ) => Effect.Effect<
      NetAddress.InetAddress,
      OutboundBlocked | HostNotFound | HostLookupFailed
    >;
  }
>()("@repo/core/OutboundGuard") {}

const ALWAYS_BLOCKED: ReadonlySet<AddressClass> = new Set([
  "link-local",
  "metadata",
  "reserved",
]);

const NO_SUCH_HOST: ReadonlySet<Dns.DnsErrorReason> = new Set([
  "NotFound",
  "BadName",
]);

const lookupError = (
  host: string,
  error: Dns.DnsError | NetAddress.NetAddressError
) =>
  error._tag === "DnsError" && !NO_SUCH_HOST.has(error.reason)
    ? new HostLookupFailed({ detail: error.message, host })
    : new HostNotFound({ host });

/**
 * Whether the outbound guard must block private networks and loopback.
 * On hosted installs (`hosted: true`), private networks are always blocked
 * and cannot be overridden to allow private networks.
 */
export const resolveBlockPrivateNetworks = (options: {
  readonly blockPrivateNetworks: boolean;
  readonly hosted: boolean;
}) => options.hosted || options.blockPrivateNetworks;

const resolveScopedLiteral = (
  host: string,
  literal: NetAddress.ScopedIpv6Literal,
  port: number,
  isBlocked: (address: NetAddress.IpAddress) => boolean
) => {
  const bare = literal.slice(0, literal.indexOf("%"));
  const ip = NetAddress.ipv6FromString(bare);

  if (Result.isFailure(ip)) {
    return Effect.fail(new HostNotFound({ host }));
  }

  if (isBlocked(ip.success)) {
    return Effect.fail(new OutboundBlocked({ host }));
  }

  return Effect.fromResult(
    NetAddress.inetAddressFromHostString(literal, port)
  ).pipe(Effect.mapError(() => new HostNotFound({ host })));
};

/**
 * The outbound guard. With `blockPrivateNetworks`, as on the hosted service,
 * it connects only to public addresses. Without it, as on a self-hosted
 * install by default, private networks and loopback are allowed too, since
 * internal SMTP relays are normal there. Cloud metadata, link-local and
 * reserved addresses are always refused. A host is refused if any of its
 * addresses is.
 */
export const outboundGuardLayer = (policy: {
  readonly blockPrivateNetworks: boolean;
}) => {
  const isBlocked = (address: NetAddress.IpAddress) => {
    const kind = classifyAddress(address);

    return policy.blockPrivateNetworks
      ? kind !== "public"
      : ALWAYS_BLOCKED.has(kind);
  };

  return Layer.effect(
    OutboundGuard,
    Effect.gen(function* outboundGuard() {
      const dns = yield* Dns.Dns;

      return {
        check: (host, port) =>
          Effect.gen(function* check() {
            const parsed = yield* Effect.fromResult(
              Host.hostPortFromInput({ host, port })
            ).pipe(Effect.mapError(() => new HostNotFound({ host })));

            if (NetAddress.isIpAddress(parsed.host)) {
              if (isBlocked(parsed.host)) {
                return yield* new OutboundBlocked({ host });
              }

              return yield* Effect.fromResult(
                NetAddress.inetAddress(parsed.host, parsed.port)
              ).pipe(Effect.mapError(() => new HostNotFound({ host })));
            }

            if (NetAddress.isScopedIpv6Literal(parsed.host)) {
              return yield* resolveScopedLiteral(
                host,
                parsed.host,
                parsed.port,
                isBlocked
              );
            }

            // WARNING: query `Dns` directly rather than `AddressResolver`, which silently drops link-local IPv6 (`fe80::/10`) results and turns all-link-local lookups into `NetAddressError`.
            const addresses = yield* dns
              .lookup(parsed.host)
              .pipe(Effect.mapError((error) => lookupError(host, error)));

            if (addresses.some((address) => isBlocked(address))) {
              return yield* new OutboundBlocked({ host });
            }

            return NetAddress.inetAddressUnsafe(
              Arr.headNonEmpty(addresses),
              parsed.port
            );
          }),
      };
    })
  );
};
