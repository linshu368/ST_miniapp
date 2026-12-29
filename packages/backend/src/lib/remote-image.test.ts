import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), fetch: vi.fn(), agents: [] as unknown[] }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }));
vi.mock('undici', () => ({
  fetch: mocks.fetch,
  Agent: class {
    constructor(options: unknown) {
      mocks.agents.push(options);
    }
    destroy = async () => undefined;
  },
}));
import { downloadRemoteImage, isBlockedAddress, RemoteImageError } from './remote-image.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const download = (url: string, maxBytes = 1000) =>
  downloadRemoteImage(url, { operation: 'test.image', maxBytes });
const failureOf = async (run: Promise<unknown>) => {
  const error = await run.then(
    () => null,
    (reason: unknown) => reason
  );
  return error instanceof RemoteImageError ? error.failure : error;
};

beforeEach(() => {
  mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  mocks.fetch.mockImplementation(async () => new Response(PNG));
});
afterEach(() => {
  vi.resetAllMocks();
  mocks.agents.length = 0;
});

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.31.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    'not-an-address',
  ])('拦下 %s', (address) => expect(isBlockedAddress(address)).toBe(true));
  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:808:808'])('放行 %s', (address) =>
    expect(isBlockedAddress(address)).toBe(false)
  );
});

describe('downloadRemoteImage', () => {
  it('下载图片，类型以文件头为准', async () => {
    const image = await download('https://img.example/a.jpg');
    expect(image.contentType).toBe('image/png');
    expect(image.buffer.equals(PNG)).toBe(true);
  });

  it('连接用检查过的那个地址，不再解析第二次', async () => {
    await download('https://img.example/a.png');
    const { connect } = mocks.agents[0] as {
      connect: {
        lookup: (host: string, options: object, done: (...args: unknown[]) => void) => void;
      };
    };
    const done = vi.fn();
    connect.lookup('img.example', { all: true }, done);
    connect.lookup('img.example', {}, done);
    expect(done.mock.calls).toEqual([
      [null, [{ address: '93.184.216.34', family: 4 }]],
      [null, '93.184.216.34', 4],
    ]);
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['http://img.example/a.png', 'not_https'],
    ['https://user:pw@img.example/a.png', 'has_credentials'],
    ['https://127.0.0.1/a.png', 'private_host'],
    ['https://[::ffff:127.0.0.1]/a.png', 'private_host'],
    ['不是链接', 'url_invalid'],
  ])('不发请求就拒绝 %s', async (url, failure) => {
    expect(await failureOf(download(url))).toBe(failure);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('解析结果里有一个内网地址就拒绝', async () => {
    mocks.lookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ]);
    expect(await failureOf(download('https://img.example/a.png'))).toBe('private_host');
  });

  it('每次跳转都重新检查，跳到内网或跳太多次都拒绝', async () => {
    const redirect = (location: string) => async () =>
      new Response(null, { status: 302, headers: { location } });
    mocks.fetch.mockImplementation(redirect('https://192.168.0.1/a.png'));
    expect(await failureOf(download('https://img.example/a.png'))).toBe('private_host');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    mocks.fetch.mockClear();
    mocks.fetch.mockImplementation(redirect('/again.png'));
    expect(await failureOf(download('https://img.example/a.png'))).toBe('too_many_redirects');
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
  });

  it('不管有没有声明长度，超过上限都拒绝', async () => {
    mocks.fetch.mockImplementation(async () => new Response(Buffer.alloc(2000)));
    expect(await failureOf(download('https://img.example/a.png'))).toBe('too_large');
    mocks.fetch.mockImplementation(
      async () => new Response(PNG, { headers: { 'content-length': '2000' } })
    );
    expect(await failureOf(download('https://img.example/a.png'))).toBe('too_large');
  });

  it('网页冒充图片、对方报错都给出对应原因', async () => {
    mocks.fetch.mockImplementation(async () => new Response('<html></html>'));
    expect(await failureOf(download('https://img.example/a.png'))).toBe('unsupported_type');
    mocks.fetch.mockImplementation(async () => new Response(null, { status: 404 }));
    expect(await failureOf(download('https://img.example/a.png'))).toBe('http_error');
  });
});
