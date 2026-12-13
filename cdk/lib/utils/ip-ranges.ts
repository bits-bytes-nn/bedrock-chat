/**
 * Whether IP allow lists cover every address of their family. An allow list
 * that does is no restriction, so no WAF web ACL is needed for it: such an ACL
 * costs a monthly fee and blocks nothing.
 */

const parse = (
  cidr: string
): { start: bigint; end: bigint; bits: number } | undefined => {
  const [address, prefixText] = cidr.trim().split("/");
  const isV6 = address.includes(":");
  const bits = isV6 ? 128 : 32;
  const prefix = prefixText === undefined ? bits : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) {
    return undefined;
  }
  let value = 0n;
  if (isV6) {
    const [head, tail] = address.split("::");
    const headGroups = head ? head.split(":") : [];
    const tailGroups = tail ? tail.split(":") : [];
    const groups =
      tail === undefined
        ? headGroups
        : [
            ...headGroups,
            ...Array(8 - headGroups.length - tailGroups.length).fill("0"),
            ...tailGroups,
          ];
    if (groups.length !== 8) {
      return undefined;
    }
    for (const group of groups) {
      value = (value << 16n) + BigInt(parseInt(group || "0", 16));
    }
  } else {
    const octets = address.split(".").map(Number);
    if (octets.length !== 4 || octets.some((o) => !(o >= 0 && o <= 255))) {
      return undefined;
    }
    for (const octet of octets) {
      value = (value << 8n) + BigInt(octet);
    }
  }
  const size = 1n << BigInt(bits - prefix);
  const start = value - (value % size);
  return { start, end: start + size - 1n, bits };
};

const coversAll = (ranges: string[], bits: number): boolean => {
  const intervals = ranges
    .map(parse)
    .filter((r): r is NonNullable<typeof r> => r !== undefined && r.bits === bits)
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  let next = 0n;
  for (const { start, end } of intervals) {
    if (start > next) {
      return false;
    }
    if (end + 1n > next) {
      next = end + 1n;
    }
  }
  return next === 1n << BigInt(bits);
};

/** Whether the lists allow only some IPv4 or IPv6 addresses. */
export const restrictsAddresses = (
  allowedIpV4AddressRanges: string[],
  allowedIpV6AddressRanges: string[]
): boolean =>
  !coversAll(allowedIpV4AddressRanges, 32) ||
  !coversAll(allowedIpV6AddressRanges, 128);
