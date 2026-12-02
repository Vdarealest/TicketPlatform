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

const openai = (s: Record<string, number>) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ results: [{ category_scores: s }] }),
  text: () => Promise.resolve(''),
});

const unsupported = {
  ok: false,
  status: 400,
  text: () =>
    Promise.resolve(
      '{"error":{"details":[{"errorType":"LANGUAGE_NOT_SUPPORTED_BY_ATTRIBUTE"}]}}',
    ),
};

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
    delete process.env.OPENAI_API_KEY;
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
    fetchMock.mockResolvedValue(unsupported);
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

  describe('OpenAI moderation', () => {
    beforeEach(() => {
      delete process.env.PERSPECTIVE_API_KEY;
      process.env.OPENAI_API_KEY = 'sk-test';
    });

    it('allows a clean review and keeps the highest score as toxicity', async () => {
      fetchMock.mockResolvedValue(openai({ harassment: 0.03, hate: 0.01 }));
      const r = await service.assess('Âm thanh rất hay, tổ chức chuyên nghiệp');
      expect(r).toMatchObject({ verdict: 'allow', toxicity: 0.03 });
    });

    it('flags harassment in Vietnamese', async () => {
      fetchMock.mockResolvedValue(openai({ harassment: 0.72, hate: 0.1 }));
      const r = await service.assess('ban tổ chức toàn lũ ăn hại');
      expect(r).toMatchObject({ verdict: 'flag', source: 'openai' });
      expect(r.reason).toBe('openai:harassment:0.72');
    });

    it('blocks hate speech', async () => {
      fetchMock.mockResolvedValue(openai({ hate: 0.91 }));
      expect((await service.assess('...')).verdict).toBe('block');
    });

    it('does not flag ordinary event slang about violence', async () => {
      fetchMock.mockResolvedValue(openai({ violence: 0.45 }));
      expect((await service.assess('the band killed it')).verdict).toBe(
        'allow',
      );
    });

    it('sends the key as a bearer token and the multilingual model', async () => {
      fetchMock.mockResolvedValue(openai({ hate: 0 }));
      await service.assess('Great show');
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.openai.com/v1/moderations');
      expect(init.headers.Authorization).toBe('Bearer sk-test');
      expect(JSON.parse(init.body)).toEqual({
        model: 'omni-moderation-latest',
        input: 'Great show',
      });
    });

    it('never fails a review when OpenAI is down or rejects the key', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: () => Promise.resolve(''),
      });
      expect((await service.assess('Great show')).verdict).toBe('allow');
      fetchMock.mockRejectedValueOnce(new Error('network'));
      expect((await service.assess('tổ chức như đm')).verdict).toBe('flag');
    });
  });

  describe('with both keys', () => {
    beforeEach(() => {
      process.env.OPENAI_API_KEY = 'sk-test';
    });

    it('uses Perspective when it can score, without calling OpenAI', async () => {
      fetchMock.mockResolvedValue(scores({ TOXICITY: 0.8 }));
      const r = await service.assess('the organisers are clowns');
      expect(r.source).toBe('perspective');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('falls back to OpenAI when Perspective does not support the language', async () => {
      fetchMock
        .mockResolvedValueOnce(unsupported)
        .mockResolvedValueOnce(openai({ harassment: 0.97 }));
      const r = await service.assess('ban tổ chức toàn lũ ăn hại, đồ vô dụng');
      expect(r).toMatchObject({ verdict: 'block', source: 'openai' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('falls back to OpenAI when Perspective is gone (after the shutdown)', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          text: () => Promise.resolve(''),
        })
        .mockResolvedValueOnce(openai({ hate: 0.5 }));
      expect((await service.assess('...')).source).toBe('openai');
    });
  });
});
