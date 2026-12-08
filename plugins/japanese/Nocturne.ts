import { load as loadCheerio } from 'cheerio';
import dayjs from 'dayjs';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';
import { FilterTypes, Filters } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';

// Fields requested with `of=`; each response only has the ones asked for.
type ApiEntry = {
  title: string;
  ncode: string;
  writer: string;
  story: string;
  keyword: string;
  end: number;
  general_lastup: string;
  noveltype: number;
};

const API_URL = 'https://api.syosetu.com/novel18api/api/?out=json&nocgenre=1';
const PAGE_SIZE = 20;
const API_MAX_START = 2000;

class Nocturne implements Plugin.PluginBase {
  id = 'nocturne';
  name = 'Nocturne Novels';
  icon = 'src/jp/nocturne/icon.png';
  site = 'https://noc.syosetu.com/';
  novelPrefix = 'https://novel18.syosetu.com';
  version = '1.0.0';

  private async fetchOk(url: string, init?: Parameters<typeof fetchApi>[1]) {
    const response = await fetchApi(url, init);
    if (!response.ok) {
      throw new Error(`取得に失敗しました (HTTP ${response.status}): ${url}`);
    }
    return response;
  }

  // The age gate redirects every request without this cookie.
  private async fetchPage(path: string) {
    const response = await this.fetchOk(this.novelPrefix + path, {
      headers: { Cookie: 'over18=yes' },
    });
    return loadCheerio(await response.text());
  }

  private async fetchEntries(query: string): Promise<ApiEntry[]> {
    const response = await this.fetchOk(`${API_URL}&${query}`);
    // The first element is `{ allcount }`, the rest are novels.
    const [, ...entries] = (await response.json()) as [unknown, ...ApiEntry[]];
    return entries;
  }

  private async listNovels(
    pageNo: number,
    query: string,
  ): Promise<Plugin.NovelItem[]> {
    const start = (pageNo - 1) * PAGE_SIZE + 1;
    // An empty page tells the app to stop loading more.
    if (start > API_MAX_START) return [];
    const entries = await this.fetchEntries(
      `of=t-n&lim=${PAGE_SIZE}&st=${start}&${query}`,
    );
    return entries.map(entry => ({
      name: entry.title,
      path: `/${entry.ncode.toLowerCase()}/`,
    }));
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const order = showLatestNovels ? 'new' : filters.order.value;
    return this.listNovels(pageNo, `order=${order}`);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    return this.listNovels(
      pageNo,
      `order=hyoka&word=${encodeURIComponent(searchTerm)}`,
    );
  }

  private async parseChapterList(
    novelPath: string,
  ): Promise<Plugin.ChapterItem[]> {
    const firstPage = await this.fetchPage(novelPath);
    const lastPage = firstPage('.c-pager__item--last')
      .attr('href')
      ?.match(/\?p=(\d+)/);
    const restPages = await Promise.all(
      Array.from({ length: lastPage ? Number(lastPage[1]) - 1 : 0 }, (_, i) =>
        this.fetchPage(`${novelPath}?p=${i + 2}`),
      ),
    );

    const chapters: Plugin.ChapterItem[] = [];
    [firstPage, ...restPages].forEach($ => {
      $('.p-eplist__sublist').each((_, element) => {
        const link = $(element).find('a');
        const url = link.attr('href');
        if (!url) return;
        chapters.push({
          name: link.text().trim(),
          path: url.replace(this.novelPrefix, ''),
          releaseTime: $(element)
            .find('.p-eplist__update')
            .text()
            .trim()
            .split(' ')[0]
            .replace(/\//g, '-'),
        });
      });
    });
    return chapters;
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const ncode = novelPath.replace(/\//g, '');
    const [entry] = await this.fetchEntries(
      `of=t-n-w-s-k-e-gl-nt&ncode=${ncode}`,
    );
    if (!entry) throw new Error(`作品が見つかりません: ${ncode}`);

    // end: 0 = completed or short story, 1 = ongoing
    const status =
      entry.end === 0
        ? NovelStatus.Completed
        : dayjs().diff(dayjs(entry.general_lastup), 'day') > 365
          ? NovelStatus.OnHiatus
          : NovelStatus.Ongoing;

    // A short story has no chapter list: its page is the text itself.
    const chapters =
      entry.noveltype === 2
        ? [{ name: entry.title, path: novelPath }]
        : await this.parseChapterList(novelPath);

    return {
      path: novelPath,
      name: entry.title,
      author: entry.writer,
      summary: entry.story,
      genres: entry.keyword.split(/\s+/).filter(Boolean).join(','),
      status,
      chapters,
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.fetchPage(chapterPath);
    const content = $(
      '.p-novel__body .p-novel__text:not([class*="p-novel__text--"])',
    ).html();
    if (!content) throw new Error(`本文が見つかりません: ${chapterPath}`);
    return `<h1>${$('.p-novel__title').html() || ''}</h1>${content}`;
  }

  resolveUrl(path: string): string {
    return this.novelPrefix + path;
  }

  filters = {
    order: {
      type: FilterTypes.Picker,
      label: '並び順',
      options: [
        { label: '累計', value: 'hyoka' },
        { label: '日間', value: 'dailypoint' },
        { label: '週間', value: 'weeklypoint' },
        { label: '月間', value: 'monthlypoint' },
        { label: '新着', value: 'new' },
      ],
      value: 'hyoka',
    },
  } satisfies Filters;
}

export default new Nocturne();
