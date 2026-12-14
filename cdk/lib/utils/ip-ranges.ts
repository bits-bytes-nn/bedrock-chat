/**
 * Whether IP allow lists restrict anything. Lists that are empty or cover every
 * IPv4 and IPv6 address need no WAF web ACL: such an ACL costs a monthly fee
 * and blocks nothing.
 */

type Interval = { start: bigint; end: bigint };

const PREFIX = /^\d{1,3}$/;
const OCTET = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const GROUP = /^[0-9a-fA-F]{1,4}$/;

const fail = (cidr: string): never => {
  throw new Error(`Invalid IP address range: "${cidr}"`);
};

const v6Groups = (address: string, cidr: string): string[] => {
  const halves = address.split("::");
  if (halves.length > 2) {
    fail(cidr);
  }
  const split = (part: string) => (part ? part.split(":") : []);
  if (halves.length === 1) {
    return split(address);
  }
  const [head, tail] = [split(halves[0]), split(halves[1])];
  const missing = 8 - head.length - tail.length;
  return missing < 1 ? fail(cidr) : [...head, ...Array(missing).fill("0"), ...tail];
};

const parse = (cidr: string): { bits: number; interval: Interval } => {
  const parts = cidr.trim().split("/");
  if (parts.length !== 2 || !PREFIX.test(parts[1])) {
    fail(cidr);
  }
  const [address, prefixText] = parts;
  const bits = address.includes(":") ? 128 : 32;
  const prefix = Number(prefixText);
  if (prefix > bits) {
    fail(cidr);
  }
  let value = 0n;
  if (bits === 128) {
    const groups = v6Groups(address, cidr);
    if (groups.length !== 8 || !groups.every((g) => GROUP.test(g))) {
      fail(cidr);
    }
    for (const group of groups) {
      value = (value << 16n) + BigInt(parseInt(group, 16));
    }
  } else {
    const octets = address.split(".");
    if (octets.length !== 4 || !octets.every((o) => OCTET.test(o))) {
      fail(cidr);
    }
    for (const octet of octets) {
      value = (value << 8n) + BigInt(octet);
    }
  }
  const size = 1n << BigInt(bits - prefix);
  const start = value - (value % size);
  return { bits, interval: { start, end: start + size - 1n } };
};

const coversAll = (intervals: Interval[], bits: number): boolean => {
  let next = 0n;
  for (const { start, end } of [...intervals].sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : 0
  )) {
    if (start > next) {
      return false;
    }
    if (end + 1n > next) {
      next = end + 1n;
    }
  }
  return next === 1n << BigInt(bits);
};

/**
 * Whether the lists allow only some addresses.
 *
 * @throws Error for a range that is not an IPv4 or IPv6 CIDR, which WAF would
 *   reject as well, and when both lists are empty.
 */
export const restrictsAddresses = (
  allowedIpV4AddressRanges: string[],
  allowedIpV6AddressRanges: string[]
): boolean => {
  // Blank entries are no ranges.
  const ranges = [...allowedIpV4AddressRanges, ...allowedIpV6AddressRanges].filter(
    (range) => range.trim() !== ""
  );
  if (ranges.length === 0) {
    // As upstream: no list at all would allow no address. To allow every
    // address, list them (the defaults of cdk.json).
    throw new Error(
      "One or more allowed IP ranges must be specified in IPv4 or IPv6; to allow every address, use 0.0.0.0/1 and 128.0.0.0/1 (IPv4) and ::/1 and 8000::/1 (IPv6)."
    );
  }
  const parsed = ranges.map(parse);
  const of = (bits: number) =>
    parsed.filter((r) => r.bits === bits).map((r) => r.interval);
  return !coversAll(of(32), 32) || !coversAll(of(128), 128);
};
