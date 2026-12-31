import assert from 'node:assert/strict';
import type { BlockList } from 'node:net';
import { test } from 'node:test';
import { limits } from '../src/config/game.ts';
import { describeProxies, findAddress, readProxyList } from '../src/sockets/clientAddress.ts';
import { createAddressLimiter, createCounter } from '../src/sockets/rateLimiter.ts';

function proxies(text: string): BlockList {
  const list = readProxyList(text);
  assert.ok(list, `${text} should be a valid list`);
  return list;
}

const find = (remoteAddress: string, forwardedFor?: string, trusted: string | null = null) =>
  findAddress({ remoteAddress, forwardedFor }, trusted === null ? null : proxies(trusted));
const keyOf = (...values: Parameters<typeof find>) => find(...values).key;

// --- The address --------------------------------------------------------------

test('two IPv4 players in the ::ffff: form get separate keys', () => {
  assert.equal(keyOf('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(keyOf('::ffff:203.0.113.6'), '203.0.113.6');
  // The same address in its other spellings.
  for (const same of ['203.0.113.5', '::FFFF:203.0.113.5', '::ffff:cb00:7105', '0:0:0:0:0:ffff:203.0.113.5']) {
    assert.equal(keyOf(same), '203.0.113.5', same);
  }
});

test('IPv6 addresses count as one per /64', () => {
  const home = '2001:db8:1:2::/64';
  for (const address of ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:0DB8:0001:0002::9', '2001:db8:1:2::1%eth0']) {
    assert.equal(keyOf(address), home, address);
  }
  assert.notEqual(keyOf('2001:db8:1:3::1'), home);
  assert.equal(keyOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(keyOf('::1'), '0:0:0:0::/64');
});

test('the forwarded header is ignored unless the connection comes from a trusted proxy', () => {
  assert.equal(keyOf('198.51.100.1', '203.0.113.5'), '198.51.100.1'); // no setting
  assert.equal(keyOf('198.51.100.1', '203.0.113.5', '10.0.0.0/8'), '198.51.100.1'); // not the proxy
  assert.equal(keyOf('10.1.2.3', '203.0.113.5', '10.0.0.0/8'), '203.0.113.5');
});

test('TRUSTED_PROXY also matches a proxy in the ::ffff: form', () => {
  assert.equal(keyOf('::ffff:10.1.2.3', '::ffff:203.0.113.5', '10.0.0.0/8'), '203.0.113.5');
  assert.equal(keyOf('10.1.2.3', '203.0.113.5', '::ffff:10.1.2.3'), '203.0.113.5');
});

test('two layers of proxies are skipped, and nothing further left is believed', () => {
  const trusted = '10.0.0.0/8, 192.0.2.7,2001:db8:ff::/48';
  assert.equal(keyOf('10.1.2.3', '203.0.113.5, 192.0.2.7', trusted), '203.0.113.5');
  assert.equal(keyOf('10.1.2.3', '203.0.113.5, 2001:db8:ff::1', trusted), '203.0.113.5');
  // The player sent "1.1.1.1" or nonsense themselves. The proxy then added their real address.
  for (const madeUp of ['1.1.1.1', '10.9.9.9', 'nonsense', '<script>', ',,']) {
    assert.equal(keyOf('10.1.2.3', `${madeUp}, 203.0.113.5, 192.0.2.7`, trusted), '203.0.113.5', madeUp);
  }
});

test('a missing or broken header from the proxy leaves the address of the connection', () => {
  const broken = ['', ' ', 'unknown', '203.0.113', '203.0.113.5:8080', '[2001:db8::1]:8080', '203.0.113.5, ', '1.2.3.4, _hidden'];
  for (const header of broken) {
    const { key, isUnreadable, proxies } = find('10.1.2.3', header, '10.0.0.0/8');
    assert.deepEqual([key, isUnreadable, proxies?.hasPlayer], ['10.1.2.3', true, false], header);
    assert.equal(find('198.51.100.1', header, '10.0.0.0/8').isUnreadable, false, 'not from the proxy, so it was never read');
  }
  // No header, or only proxies in it, is not a mistake. The host's own checks look like that.
  for (const header of [undefined, '10.4.4.4']) {
    const { key, isUnreadable, proxies } = find('10.1.2.3', header, '10.0.0.0/8');
    assert.deepEqual([key, isUnreadable, proxies?.hasPlayer ?? null], ['10.1.2.3', false, header === undefined ? null : false]);
  }
  assert.equal(findAddress({ remoteAddress: undefined, forwardedFor: undefined }, null).key, 'unknown');
});

test('the log line about the proxies says how many there are, and never an address', () => {
  const describe = (forwardedFor: string) => {
    const { proxies } = find('10.1.2.3', forwardedFor, '10.0.0.0/8, 192.0.2.7');
    assert.ok(proxies);
    const line = describeProxies(proxies);
    assert.doesNotMatch(line, /203|192|10\.|nonsense/);
    return line;
  };
  const start = 'First connection through a trusted proxy: the player\'s address could';
  assert.equal(describe('203.0.113.5'), `${start} be read. Trusted proxies in front: 1.`);
  assert.equal(describe('203.0.113.5, 192.0.2.7'), `${start} be read. Trusted proxies in front: 2.`);
  // 192.0.2.8 is a proxy that TRUSTED_PROXY doesn't name, so it is taken for the player.
  assert.equal(describe('203.0.113.5, 192.0.2.8'), `${start} be read. Trusted proxies in front: 1, and 1 more address in the header that no trusted proxy added.`);
  assert.equal(describe('nonsense, 192.0.2.7'), `${start} NOT be read. Trusted proxies in front: 2.`);
  assert.equal(describe('192.0.2.7'), `${start} NOT be read. Trusted proxies in front: 2.`);
  for (const [address, header] of [['198.51.100.1', '203.0.113.5'], ['10.1.2.3', undefined]] as const) {
    assert.equal(find(address, header, '10.0.0.0/8').proxies, null, 'not through a proxy, or the host’s own check');
  }
});

test('a wrong TRUSTED_PROXY is refused', () => {
  const wrong = ['', 'proxy.example.com', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/8/8', '10.0.0.0/x', '10.0.0.1,', '10.0.0.1 10.0.0.2'];
  // These would trust everyone, or are easy to get wrong.
  for (const text of [...wrong, '0.0.0.0/0', '::/0', '2001:db8::/129', '::ffff:10.0.0.0/104']) {
    assert.equal(readProxyList(text), null, text);
  }
});

// --- The counters -------------------------------------------------------------

test('a counter blocks after its limit and allows again exactly when the time is up', () => {
  for (const [name, limit] of Object.entries(limits)) {
    if (typeof limit === 'number') continue; // open connections are counted, not timed
    let now = 5_000;
    const { allow } = createCounter(limit, () => now);
    for (let count = 1; count <= limit.max; count += 1) assert.equal(allow(), true, `${name} ${count}`);
    assert.equal(allow(), false, name);
    now += limit.perMs - 1;
    assert.equal(allow(), false, name); // asking while blocked doesn't make the wait longer
    now += 1;
    assert.equal(allow(), true, name);
  }
});

test('the approved limits', () => {
  assert.deepEqual(limits, {
    eventsPerConnection: { max: 10, perMs: 1_000 },
    roomsPerAddress: { max: 20, perMs: 600_000 },
    joinsPerAddress: { max: 30, perMs: 60_000 },
    connectionsPerAddress: { max: 200, perMs: 60_000 },
    openPerAddress: 100,
    requestsPerAddress: { max: 300, perMs: 60_000 },
    matchesPerAddress: { max: 200, perMs: 3_600_000 },
  });
});

test('counters of 5,000 addresses are all deleted when they end', () => {
  let now = 0;
  const limiter = createAddressLimiter({ max: 1, perMs: 1_000 }, () => now);
  for (let index = 0; index < 5_000; index += 1) assert.equal(limiter.allow(`address ${index}`), true);
  now = 500;
  limiter.allow('a later one');
  limiter.removeEnded();
  assert.equal(limiter.size(), 5_001);
  assert.deepEqual([limiter.isFull('address 7'), limiter.isFull('a new one')], [true, false]);
  assert.equal(limiter.size(), 5_001, 'asking adds nothing');
  assert.equal(limiter.allow('address 7'), false, 'a counter that is still running keeps its count');

  now = 1_000;
  limiter.removeEnded();
  assert.equal(limiter.size(), 1);
  now = 1_500;
  limiter.removeEnded();
  assert.equal(limiter.size(), 0);
});
