const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());

const TMDB_API_KEY = (process.env.TMDB_API_KEY || '').trim();
const TMDB_BASE = 'https://api.' + 'themoviedb.org/3';
const IMG_BASE = 'https://image.' + 'tmdb.org/t/p';

const manifest = {
  id: 'org.nuvio.tamil.updates',
  version: '1.6.0',
  name: 'Tamil & Dubbed Hub',
  description: 'All Tamil-available Movies, Series, Anime Movies, and Anime Series sorted by release date.',
  resources: ['catalog', 'meta'],
  types: ['movie', 'series'],
  idPrefixes: ['tmdb:', 'tt'],
  catalogs: [
    { type: 'movie', id: 'tamil_movies_latest', name: 'Tamil & Dubbed Movies', extra: [{ name: 'skip', isRequired: false }] },
    { type: 'series', id: 'tamil_series_latest', name: 'Tamil & Dubbed Series', extra: [{ name: 'skip', isRequired: false }] },
    { type: 'movie', id: 'tamil_anime_movies', name: 'Tamil Anime Movies', extra: [{ name: 'skip', isRequired: false }] },
    { type: 'series', id: 'tamil_anime_series', name: 'Tamil Anime Series', extra: [{ name: 'skip', isRequired: false }] }
  ]
};

async function fetchTMDB(endpoint, params = {}) {
  const url = new URL(`${TMDB_BASE}${endpoint}`);
  url.searchParams.set('api_key', TMDB_API_KEY);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString());
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`TMDB ${res.status}: ${text}`);
  }
  return res.json();
}

// Verifies Tamil availability (original Tamil OR Tamil translation on TMDB)
async function enrichAndFilterTamil(item, type, requireTamilTranslation = false) {
  const mediaType = type === 'series' ? 'tv' : 'movie';
  try {
    const details = await fetchTMDB(`/${mediaType}/${item.id}`, {
      append_to_response: 'translations,external_ids'
    });

    if (requireTamilTranslation && details.original_language !== 'ta') {
      const translations = details.translations?.translations || [];
      const hasTamil = translations.some((t) => t.iso_639_1 === 'ta');
      if (!hasTamil) return null;
    }

    const taTrans = (details.translations?.translations || []).find((t) => t.iso_639_1 === 'ta');
    const localTitle = taTrans?.data?.title || taTrans?.data?.name;
    const baseTitle = item.title || item.name;
    const displayName = (localTitle && localTitle !== baseTitle && details.original_language !== 'ta')
      ? `${baseTitle} (${localTitle})`
      : baseTitle;

    const fullDate = item.release_date || item.first_air_date || '0000-00-00';

    return {
      id: details.external_ids?.imdb_id || `tmdb:${item.id}`,
      type,
      name: displayName,
      poster: item.poster_path ? `${IMG_BASE}/w500${item.poster_path}` : null,
      background: item.backdrop_path ? `${IMG_BASE}/original${item.backdrop_path}` : null,
      description: taTrans?.data?.overview || item.overview || '',
      releaseInfo: fullDate.slice(0, 4),
      imdbRating: item.vote_average ? item.vote_average.toFixed(1) : undefined,
      _sortDate: fullDate
    };
  } catch (_) {
    return null;
  }
}

app.get('/ping', (req, res) => res.send('OK'));

app.get('/test', async (req, res) => {
  try {
    if (!TMDB_API_KEY) return res.status(400).json({ ok: false, error: 'TMDB_API_KEY is missing' });
    const data = await fetchTMDB('/discover/movie', { with_original_language: 'ta', page: '1' });
    res.json({ ok: true, count: (data.results || []).length, sample: data.results?.[0]?.title });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/manifest.json', (req, res) => res.json(async function handleCatalog(req, res) {
  try {
    const { type, id, extra } = req.params;
    const skip = extra && extra.startsWith('skip=') ? parseInt(extra.replace('skip=', ''), 10) || 0 : 0;
    const page = Math.floor(skip / 20) + 1;
    const today = new Date().toISOString().split('T')[0];

    let origPromise = Promise.resolve({ results: [] });
    let dubPromise = Promise.resolve({ results: [] });

    if (id === 'tamil_movies_latest') {
      // All Original Tamil Movies (Theater + OTT) sorted by release date
      origPromise = fetchTMDB('/discover/movie', {
        sort_by: 'primary_release_date.desc',
        'primary_release_date.lte': today,
        'vote_count.gte': '1',
        with_original_language: 'ta',
        without_genres: '16',
        page: page.toString()
      });
      // All Tamil-Dubbed Movies (Theater + OTT) sorted by release date
      dubPromise = fetchTMDB('/discover/movie', {
        sort_by: 'primary_release_date.desc',
        'primary_release_date.lte': today,
        'vote_count.gte': '5',
        with_original_language: 'en|hi|te|ml|kn|ko',
        language: 'ta-IN',
        without_genres: '16',
        page: page.toString()
      });
    } else if (id === 'tamil_series_latest') {
      // All Original Tamil Series sorted by release date
      origPromise = fetchTMDB('/discover/tv', {
        sort_by: 'first_air_date.desc',
        'first_air_date.lte': today,
        'vote_count.gte': '1',
        with_original_language: 'ta',
        without_genres: '16',
        page: page.toString()
      });
      // All Tamil-Dubbed Series sorted by release date
      dubPromise = fetchTMDB('/discover/tv', {
        sort_by: 'first_air_date.desc',
        'first_air_date.lte': today,
        'vote_count.gte': '5',
        with_original_language: 'en|hi|te|ml|kn|ko',
        language: 'ta-IN',
        without_genres: '16',
        page: page.toString()
      });
    } else if (id === 'tamil_anime_movies') {
      // Original Tamil Animated Movies
      origPromise = fetchTMDB('/discover/movie', {
        sort_by: 'primary_release_date.desc',
        'primary_release_date.lte': today,
        with_genres: '16',
        with_original_language: 'ta',
        page: page.toString()
      });
      // Tamil-Dubbed Anime Movies
      dubPromise = fetchTMDB('/discover/movie', {
        sort_by: 'primary_release_date.desc',
        'primary_release_date.lte': today,
        'vote_count.gte': '5',
        with_genres: '16',
        with_original_language: 'ja|en|ko|zh',
        language: 'ta-IN',
        page: page.toString()
      });
    } else if (id === 'tamil_anime_series') {
      // Original Tamil Animated Series
      origPromise = fetchTMDB('/discover/tv', {
        sort_by: 'first_air_date.desc',
        'first_air_date.lte': today,
        with_genres: '16',
        with_original_language: 'ta',
        page: page.toString()
      });
      // Tamil-Dubbed Anime Series
      dubPromise = fetchTMDB('/discover/tv', {
        sort_by: 'first_air_date.desc',
        'first_air_date.lte': today,
        'vote_count.gte': '5',
        with_genres: '16',
        with_original_language: 'ja|en|ko|zh',
        language: 'ta-IN',
        page: page.toString()
      });
    } else {
      return res.json({ metas: [] });
    }

    const [origData, dubData] = await Promise.all([origPromise, dubPromise]);

    const [origMetas, dubMetas] = await Promise.all([
      Promise.all((origData.results || []).slice(0, 15).map((item) => enrichAndFilterTamil(item, type, false))),
      Promise.all((dubData.results || []).slice(0, 20).map((item) => enrichAndFilterTamil(item, type, true)))
    ]);

    const seen = new Set();
    const combined = [];
    for (const m of [...origMetas, ...dubMetas]) {
      if (m && !seen.has(m.id)) {
        seen.add(m.id);
        combined.push(m);
      }
    }

    // Sort strictly by newest release date first
    combined.sort((a, b) => (b._sortDate || '').localeCompare(a._sortDate || ''));

    // Strip internal sort field before sending to Nuvio
    const metas = combined.map(({ _sortDate, ...rest }) => rest);

    res.json({ metas });
  } catch (err) {
    console.error('Catalog error:', err.message);
    res.status(500).json({ metas: [] });
  }
}

app.get('/catalog/:type/:id.json', handleCatalog);
app.get('/catalog/:type/:id/:extra.json', handleCatalog);

app.get('/meta/:type/:id.json', async (req, res) => {
  try {
    const { type, id } = req.params;
    const mediaType = type === 'series' ? 'tv' : 'movie';
    let tmdbId = id.startsWith('tmdb:') ? id.replace('tmdb:', '') : null;

    if (!tmdbId && id.startsWith('tt')) {
      const findRes = await fetchTMDB(`/find/${id}`, { external_source: 'imdb_id' });
      const match = mediaType === 'tv' ? findRes.tv_results?.[0] : findRes.movie_results?.[0];
      if (!match) return res.json({ meta: null });
      tmdbId = match.id;
    }
    if (!tmdbId) return res.json({ meta: null });

    const details = await fetchTMDB(`/${mediaType}/${tmdbId}`, { append_to_response: 'credits,external_ids' });
    const meta = {
      id: details.external_ids?.imdb_id || `tmdb:${details.id}`,
      type,
      name: details.title || details.name,
      poster: details.poster_path ? `${IMG_BASE}/w500${details.poster_path}` : null,
      background: details.backdrop_path ? `${IMG_BASE}/original${details.backdrop_path}` : null,
      description: details.overview,
      releaseInfo: (details.release_date || details.first_air_date || '').slice(0, 4),
      genres: (details.genres || []).map((g) => g.name),
      cast: (details.credits?.cast || []).slice(0, 8).map((c) => c.name),
      imdbRating: details.vote_average ? details.vote_average.toFixed(1) : undefined
    };

    if (type === 'series' && Array.isArray(details.seasons)) {
      const videos = [];
      for (const s of details.seasons) {
        if (s.season_number === 0) continue;
        const seasonData = await fetchTMDB(`/tv/${tmdbId}/season/${s.season_number}`);
        for (const ep of seasonData.episodes || []) {
          videos.push({
            id: `${meta.id}:${s.season_number}:${ep.episode_number}`,
            title: ep.name,
            season: s.season_number,
            episode: ep.episode_number,
            released: ep.air_date ? new Date(ep.air_date).toISOString() : undefined,
            overview: ep.overview,
            thumbnail: ep.still_path ? `${IMG_BASE}/w500${ep.still_path}` : undefined
          });
        }
      }
      meta.videos = videos;
    }
    res.json({ meta });
  } catch (err) {
    console.error('Meta error:', err.message);
    res.status(500).json({ meta: null });
  }
});

const PORT = process.env.PORT || 7000;
app.listen(PORT, '0.0.0.0', () => console.log(`Running on port ${PORT}`));
