import { ModerationService } from './moderation.service';

const scores = (s: Record<string, number>) => ({
  ok: true,
  status: 200,
  json: () =>
    Promise.resolve({
      attributeScores: Object.fromEntries(
        Object.entries(s).map(([k, v]) => [k, { summaryScore: { value: v } }]),
      ),
    }),
  text: () => Promise.resolve(''),
});

describe('ModerationService', () => {
  const service = new ModerationService();
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.PERSPECTIVE_API_KEY = 'test-key';
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    delete process.env.PERSPECTIVE_API_KEY;
    global.fetch = realFetch;
  });

  it('allows a clean review that Perspective scores low', async () => {
    fetchMock.mockResolvedValue(scores({ TOXICITY: 0.05, INSULT: 0.02 }));
    const r = await service.assess('Great show, amazing sound');
    expect(r).toMatchObject({ verdict: 'allow', toxicity: 0.05 });
  });

  it('flags a review Perspective finds insulting', async () => {
    fetchMock.mockResolvedValue(scores({ TOXICITY: 0.75, INSULT: 0.81 }));
    const r = await service.assess('the organisers are clowns');
    expect(r.verdict).toBe('flag');
    expect(r.source).toBe('perspective');
    expect(r.reason).toMatch(/^perspective:(INSULT|TOXICITY)/);
  });

  it('blocks on a severe score', async () => {
    fetchMock.mockResolvedValue(scores({ TOXICITY: 0.95, THREAT: 0.9 }));
    expect((await service.assess('...')).verdict).toBe('block');
  });

  it('blocks from the word list without asking Perspective', async () => {
    const r = await service.assess('đồ lồn');
    expect(r).toMatchObject({ verdict: 'block', source: 'wordlist' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the stricter verdict: word list flag beats a low Perspective score', async () => {
    fetchMock.mockResolvedValue(scores({ TOXICITY: 0.1 }));
    const r = await service.assess('dở vcl');
    expect(r).toMatchObject({
      verdict: 'flag',
      source: 'wordlist',
      toxicity: 0.1,
    });
  });

  it('falls back to the word list for an unsupported language (Vietnamese)', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      text: () =>
        Promise.resolve(
          '{"error":{"details":[{"errorType":"LANGUAGE_NOT_SUPPORTED_BY_ATTRIBUTE"}]}}',
        ),
    });
    expect((await service.assess('Sự kiện rất hay')).verdict).toBe('allow');
    expect((await service.assess('tổ chức như đm')).verdict).toBe('flag');
  });

  it('never fails a review when Perspective is down', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
    );
    expect((await service.assess('Great show')).verdict).toBe('allow');
  });

  it('does not call Perspective without an API key', async () => {
    delete process.env.PERSPECTIVE_API_KEY;
    expect((await service.assess('Great show')).verdict).toBe('allow');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the text with doNotStore so Google keeps no copy', async () => {
    fetchMock.mockResolvedValue(scores({ TOXICITY: 0.01 }));
    await service.assess('Great show');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      comment: { text: 'Great show' },
      doNotStore: true,
    });
  });
});
