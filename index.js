const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());

const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE = 'https://themoviedb.org';
const IMG_BASE = 'https://tmdb.org';

const manifest = {
  id: 'org.nuvio.tamil.updates',
  version: '1.0.1',
  name: 'Tamil & Dubbed Hub',
  description: 'Separate rows for Tamil Movies, Series, Anime Movies, and Anime Series.',
  resources: ['catalog', 'meta'],
  types: ['movie', 'series'],
  idPrefixes: ['tmdb:', 'tt'],
  catalogs: [
    { type: 'movie', id: 'tamil_movies_latest', name: 'Tamil Movies', extra: [{ name: 'skip' }] },
    { type: 'series', id: 'tamil_series_latest', name: 'Tamil Series', extra: [{ name: 'skip' }] },
    { type: 'movie', id: 'tamil_anime_movies', name: 'Tamil Anime Movies', extra: [{ name: 'skip' }] },
    { type: 'series', id: 'tamil_anime_series', name: 'Tamil Anime Series', extra: [{ name: 'skip' }] }
  ]
};

async function fetchTMDB(endpoint, params = {}) {
  const url = new URL(`${TMDB_BASE}${endpoint}`);
  url.searchParams.set('api_key', TMDB_API_KEY);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`TMDB Error: ${res.status}`);
  return res.json();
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

// Health check route for UptimeRobot / Cron-job
app.get('/ping', (req, res) => res.send('OK'));

app.get('/manifest.json', (req, res) => res.json(manifest));

app.get('/catalog/:type/:id/:extra?.json', async (req, res) => {
  try {
    const { type, id, extra } = req.params;
    const skip = extra && extra.startsWith('skip=') ? parseInt(extra.replace('skip=', ''), 10) || 0 : 0;
    const page = Math.floor(skip / 20) + 1;

    let endpoint = '/discover/movie';
    let queryParams = { 'vote_count.gte': '1', page: page.toString() };

    if (id === 'tamil_movies_latest') {
      endpoint = '/discover/movie';
      queryParams = { ...queryParams, sort_by: 'primary_release_date.desc', with_original_language: 'ta', without_genres: '16' };
    } else if (id === 'tamil_series_latest') {
      endpoint = '/discover/tv';
      queryParams = { ...queryParams, sort_by: 'first_air_date.desc', with_original_language: 'ta', without_genres: '16' };
    } else if (id === 'tamil_anime_movies') {
      endpoint = '/discover/movie';
      queryParams = { ...queryParams, sort_by: 'primary_release_date.desc', with_genres: '16', with_original_language: 'ja|ta' };
    } else if (id === 'tamil_anime_series') {
      endpoint = '/discover/tv';
      queryParams = { ...queryParams, sort_by: 'first_air_date.desc', with_genres: '16', with_original_language: 'ja|ta' };
    } else {
      return res.json({ metas: [] });
    }

    const data = await fetchTMDB(endpoint, queryParams);
    const metas = await Promise.all((data.results || []).map((item) => toMetaPreview(item, type)));
    res.json({ metas });
  } catch (err) {
    console.error('Catalog error:', err.message);
    res.status(500).json({ metas: [] });
  }
});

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
