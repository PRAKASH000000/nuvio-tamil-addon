const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());

const TMDB_API_KEY = (process.env.TMDB_API_KEY || '').trim();
const TMDB_BASE = 'https://api.' + 'themoviedb.org/3';
const IMG_BASE = 'https://image.' + 'tmdb.org/t/p';

// Optional: Paste your 4 MDBList JSON URLs here if you created them
const MDBLIST_URLS = {
  tamil_movies_latest: '',
  tamil_series_latest: '',
  tamil_anime_movies: '',
  tamil_anime_series: ''
};

const manifest = {
  id: 'org.nuvio.tamil.updates',
  version: '1.4.0',
  name: 'Tamil & Dubbed Hub',
  description: 'OTT-first Tamil & Tamil-dubbed Movies, Series, Anime Movies, and Anime Series.',
  resources: ['catalog', 'meta'],
  types: ['movie', 'series'],
  idPrefixes: ['tmdb:', 'tt'],
  catalogs: [
    { type: 'movie', id: 'tamil_movies_latest', name: 'Tamil & Dubbed Movies (OTT)', extra: [{ name: 'skip', isRequired: false }] },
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

async function fetchMDBList(url, type) {
  if (!url || !url.startsWith('http')) return [];
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const items = await res.json();
    const mediaType = type === 'series' ? 'tv' : 'movie';

    const detailed = await Promise.all(
      items.slice(0, 20).map(async (item) => {
        if (!item.tmdb_id) return null;
        try {
          const tmdb = await fetchTMDB(`/${mediaType}/${item.tmdb_id}`);
          return {
            id: item.imdb_id || `tmdb:${item.tmdb_id}`,
            type,
            name: item.title || tmdb.title || tmdb.name,
            poster: tmdb.poster_path ? `${IMG_BASE}/w500${tmdb.poster_path}` : null,
            background: tmdb.backdrop_path ? `${IMG_BASE}/original${tmdb.backdrop_path}` : null,
            description: tmdb.overview || '',
            releaseInfo: String(item.release_year || '').slice(0, 4),
            imdbRating: tmdb.vote_average ? tmdb.vote_average.toFixed(1) : undefined
          };
        } catch (_) {
          return null;
        }
      })
    );
    return detailed.filter(Boolean);
  } catch (_) {
    return [];
  }
}

async function toMetaPreview(item, type) {
  const mediaType = type === 'series' ? 'tv' : 'movie';
  let imdbId = null;
  try {
    const ext = await fetchTMDB(`/${mediaType}/${item.id}/external_ids`);
    imdbId = ext.imdb_id || null;
  } catch (_) {}

  return {
    id: imdbId || `tmdb:${item.id}`,
    type,
    name: item.title || item.name,
    poster: item.poster_path ? `${IMG_BASE}/w500${item.poster_path}` : null,
    background: item.backdrop_path ? `${IMG_BASE}/original${item.backdrop_path}` : null,
    description: item.overview || '',
    releaseInfo: (item.release_date || item.first_air_date || '').slice(0, 4),
    imdbRating: item.vote_average ? item.vote_average.toFixed(1) : undefined
  };
}

app.get('/ping', (req, res) => res.send('OK'));

app.get('/test', async (req, res) => {
  try {
    if (!TMDB_API_KEY) return res.status(400).json({ ok: false, error: 'TMDB_API_KEY is missing' });
    const data = await fetchTMDB('/discover/movie', { with_original_language: 'ta', with_release_type: '4', page: '1' });
    res.json({ ok: true, count: (data.results || []).length, sample: data.results?.[0]?.title });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/manifest.json', (req, res) => res.json(manifest));
async function handleCatalog(req, res) {
  try {
    const { type, id, extra } = req.params;
    const skip = extra && extra.startsWith('skip=') ? parseInt(extra.replace('skip=', ''), 10) || 0 : 0;
    const page = Math.floor(skip / 20) + 1;
    const today = new Date().toISOString().split('T')[0];

    let requests = [];

    if (id === 'tamil_movies_latest') {
      requests = [
        // 1. Original Tamil Digital/OTT Releases (Type 4 = Digital)
        fetchTMDB('/discover/movie', {
          sort_by: 'release_date.desc',
          'release_date.lte': today,
          with_release_type: '4',
          region: 'IN',
          'vote_count.gte': '2',
          with_original_language: 'ta',
          without_genres: '16',
          page: page.toString()
        }),
        // 2. Dubbed Movies on OTT in India sorted by newest Digital Release Date
        fetchTMDB('/discover/movie', {
          sort_by: 'release_date.desc',
          'release_date.lte': today,
          with_release_type: '4',
          region: 'IN',
          'vote_count.gte': '15',
          with_original_language: 'en|hi|te|ml|kn|ko',
          with_watch_monetization_types: 'flatrate',
          watch_region: 'IN',
          language: 'ta-IN',
          without_genres: '16',
          page: page.toString()
        })
      ];
    } else if (id === 'tamil_series_latest') {
      requests = [
        // 1. Original Tamil Web Series
        fetchTMDB('/discover/tv', {
          sort_by: 'first_air_date.desc',
          'first_air_date.lte': today,
          'vote_count.gte': '1',
          with_original_language: 'ta',
          without_genres: '16',
          page: page.toString()
        }),
        // 2. Dubbed Series streaming in India sorted by newest release
        fetchTMDB('/discover/tv', {
          sort_by: 'first_air_date.desc',
          'first_air_date.lte': today,
          'vote_count.gte': '10',
          with_original_language: 'en|hi|te|ml|ko',
          with_watch_monetization_types: 'flatrate',
          watch_region: 'IN',
          language: 'ta-IN',
          without_genres: '16',
          page: page.toString()
        })
      ];
    } else if (id === 'tamil_anime_movies') {
      requests = [
        fetchTMDB('/discover/movie', {
          sort_by: 'release_date.desc',
          'release_date.lte': today,
          with_release_type: '4',
          region: 'IN',
          'vote_count.gte': '5',
          with_genres: '16',
          with_original_language: 'ja|ta',
          watch_region: 'IN',
          language: 'ta-IN',
          page: page.toString()
        })
      ];
    } else if (id === 'tamil_anime_series') {
      requests = [
        fetchTMDB('/discover/tv', {
          sort_by: 'first_air_date.desc',
          'first_air_date.lte': today,
          'vote_count.gte': '5',
          with_genres: '16',
          with_original_language: 'ja|ta',
          watch_region: 'IN',
          language: 'ta-IN',
          page: page.toString()
        })
      ];
    } else {
      return res.json({ metas: [] });
    }

    const [tmdbResponses, dubbedMdbMetas] = await Promise.all([
      Promise.all(requests),
      page === 1 ? fetchMDBList(MDBLIST_URLS[id], type) : Promise.resolve([])
    ]);

    const rawItems = [];
    const maxLen = Math.max(...tmdbResponses.map((r) => (r.results || []).length));
    for (let i = 0; i < maxLen; i++) {
      for (const r of tmdbResponses) {
        if (r.results && r.results[i]) rawItems.push(r.results[i]);
      }
    }

    const tmdbMetas = await Promise.all(rawItems.map((item) => toMetaPreview(item, type)));

    const seen = new Set();
    const combined = [];
    for (const m of [...dubbedMdbMetas, ...tmdbMetas]) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combined.push(m);
      }
    }

    res.json({ metas: combined });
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
