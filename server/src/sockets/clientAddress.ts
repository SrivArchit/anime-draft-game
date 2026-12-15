// Works out which network a player connects from, for the limits per address.
//
// Anyone can send an X-Forwarded-For header with any text in it. So it counts only
// on a connection from a proxy that TRUSTED_PROXY names.

import { BlockList, isIPv4, isIPv6 } from 'node:net';

type Family = 'ipv4' | 'ipv6';
type Address = { text: string; family: Family };

type Connection = {
  /** The address that really opened the connection. */
  remoteAddress: string | undefined;
  forwardedFor: string | string[] | undefined;
};

type Result = {
  /** What to count by: an IPv4 address, or the first half of an IPv6 one. */
  key: string;
  /** A trusted proxy sent a header, but the address in it could not be read. */
  isUnreadable: boolean;
};

export function findAddress({ remoteAddress, forwardedFor }: Connection, trustedProxies: BlockList | null): Result {
  const own = readAddress(remoteAddress ?? '');
  if (!own) return { key: 'unknown', isUnreadable: false };
  const isTrusted = ({ text, family }: Address) => trustedProxies?.check(text, family) ?? false;
  const ownKey = toKey(own);
  if (!isTrusted(own) || forwardedFor === undefined) return { key: ownKey, isUnreadable: false };

  // Each proxy adds the address it saw at the right end. From the right, the first
  // one that isn't a proxy is the player. Anything further left could be made up.
  const hops = String(forwardedFor).split(',').reverse();
  for (const hop of hops) {
    const address = readAddress(hop);
    if (!address) return { key: ownKey, isUnreadable: true };
    if (!isTrusted(address)) return { key: toKey(address), isUnreadable: false };
  }
  return { key: ownKey, isUnreadable: false }; // every address belongs to a proxy
}

/**
 * Reads a list such as "10.0.0.0/8, 203.0.113.7". Returns null if any part is wrong.
 * BlockList is Node's list of addresses and ranges. Here it holds the ones to trust.
 */
export function readProxyList(text: string): BlockList | null {
  const list = new BlockList();
  for (const part of text.split(',')) {
    const [start = '', size, ...rest] = part.trim().split('/');
    const address = readAddress(start);
    if (!address || rest.length > 0) return null;
    if (size === undefined) {
      list.addAddress(address.text, address.family);
      continue;
    }
    // A range in the ::ffff:1.2.3.4 form counts its size differently, so it must be
    // written as IPv4. A size of 0 would trust everyone.
    const wasMapped = address.family === 'ipv4' && !isIPv4(start);
    const largest = address.family === 'ipv4' ? 32 : 128;
    if (wasMapped || !/^\d{1,3}$/.test(size) || Number(size) < 1 || Number(size) > largest) return null;
    list.addSubnet(address.text, Number(size), address.family);
  }
  return list;
}

/** Returns null if the text is not an address. */
function readAddress(text: string): Address | null {
  const [address = ''] = text.trim().split('%'); // fe80::1%eth0 also names a network card
  if (isIPv4(address)) return { text: address, family: 'ipv4' };
  if (!isIPv6(address)) return null;

  // Servers often see an IPv4 player as ::ffff:203.0.113.5. Every such address has
  // the same first half, so without this, all IPv4 players would share one counter.
  const groups = readGroups(address);
  const isMapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (!isMapped) return { text: address, family: 'ipv6' };
  const numbers = groups.slice(6).flatMap((group) => [group >> 8, group & 0xff]);
  return { text: numbers.join('.'), family: 'ipv4' };
}

/** One home or network normally gets a whole /64, which is the first 4 of the 8 groups. */
function toKey({ text, family }: Address): string {
  if (family === 'ipv4') return text;
  const network = readGroups(text).slice(0, 4).map((group) => group.toString(16));
  return `${network.join(':')}::/64`;
}

/** The 8 numbers of an IPv6 address, which can be written in many ways. */
function readGroups(address: string): number[] {
  // URL rewrites every form to the shortest one, with no IPv4 part at the end.
  const short = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [left = '', right] = short.split('::');
  const toNumbers = (part = '') => (part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16)));
  const start = toNumbers(left);
  const end = toNumbers(right);
  // "::" stands for as many zeros as are missing.
  return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}
