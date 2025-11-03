const express = require('express');
const router = express.Router();
const {
  listEvents,
  upsertEvents,
  listDistinctSources,
  listDistinctCategories,
} = require('../repositories/eventRepository');
const { scrapeStramberk } = require('../scrapers/stramberkScraper');
const { scrapeKoprivnice } = require('../scrapers/koprivniceScraper');
const { scrapeKinoKoprivnice } = require('../scrapers/kinoKoprivniceScraper');
const { scrapeKdkProgram } = require('../scrapers/kdkProgramScraper');
const { scrapeZenklava } = require('../scrapers/zenklavaScraper');
const { DEFAULT_CATEGORY } = require('../utils/categoryClassifier');

const TITLE_PREFIXES = [
  'prednaska',
  'prednasky',
  'prednasku',
  'beseda',
  'besedy',
  'akce',
  'koncert',
  'divadlo',
  'kino',
  'workshop',
  'talk',
  'lecture',
];

function normalizeText(value = '') {
  return value
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAggregationKey(event) {
  let normalizedTitle = normalizeText(event.title);
  for (const prefix of TITLE_PREFIXES) {
    const regex = new RegExp(prefix, 'g');
    normalizedTitle = normalizedTitle.replace(regex, ' ').trim();
  }

  normalizedTitle = normalizedTitle.replace(/\s+/g, ' ').trim();
  return `${normalizedTitle}|${event.starts_at || ''}`;
}

function mergeScalar(primary, incoming) {
  const cleanPrimary = primary ? primary.trim() : '';
  const cleanIncoming = incoming ? incoming.trim() : '';

  const isPrimaryUnknown = cleanPrimary.toLowerCase() === 'neuvedeno';
  const isIncomingUnknown = cleanIncoming.toLowerCase() === 'neuvedeno';

  if (!cleanIncoming || isIncomingUnknown) {
    return cleanPrimary;
  }

  if (!cleanPrimary || isPrimaryUnknown) {
    return cleanIncoming;
  }

  if (cleanPrimary.toLowerCase() === cleanIncoming.toLowerCase()) {
    return cleanPrimary;
  }

  if (cleanPrimary.toLowerCase().includes(cleanIncoming.toLowerCase())) {
    return cleanPrimary;
  }

  if (cleanIncoming.toLowerCase().includes(cleanPrimary.toLowerCase())) {
    return cleanIncoming;
  }

  const parts = new Set(
    cleanPrimary
      .split(' | ')
      .map((part) => part.trim())
      .filter(Boolean),
  );
  parts.add(cleanIncoming);
  return Array.from(parts).join(' | ');
}

function mergeDescription(primary, incoming) {
  const primaryLength = primary ? primary.length : 0;
  const incomingLength = incoming ? incoming.length : 0;
  if (incomingLength > primaryLength) {
    return incoming;
  }
  return primary;
}

function aggregateEvents(events) {
  const aggregated = new Map();

  for (const event of events) {
    const key = buildAggregationKey(event);

    if (process.env.DEBUG_AGGREGATION === '1') {
      // eslint-disable-next-line no-console
      console.log('aggregation-debug', event.title, '->', key);
    }

    if (!aggregated.has(key)) {
      const initial = {
        ...event,
        aggregate_key: key,
        primary_source: event.source,
        primary_source_event_id: event.source_event_id,
        sources: [
          {
            source: event.source,
            source_event_id: event.source_event_id,
            url: event.url,
            price: event.price,
          },
        ],
        urls: event.url ? [event.url] : [],
      };

      if (!initial.category) {
        initial.category = DEFAULT_CATEGORY;
      }

      aggregated.set(key, initial);
      continue;
    }

    const current = aggregated.get(key);

    if (!current.sources.some((item) => item.source === event.source && item.source_event_id === event.source_event_id)) {
      current.sources.push({
        source: event.source,
        source_event_id: event.source_event_id,
        url: event.url,
        price: event.price,
      });
    }

    if (event.url) {
      const existingUrls = new Set(current.urls);
      if (!existingUrls.has(event.url)) {
        existingUrls.add(event.url);
        current.urls = Array.from(existingUrls);
      }
    }

    current.location = mergeScalar(current.location, event.location);
    current.price = mergeScalar(current.price, event.price);
    current.description = mergeDescription(current.description, event.description);

    if ((!current.category || current.category === DEFAULT_CATEGORY) && event.category && event.category !== DEFAULT_CATEGORY) {
      current.category = event.category;
    }

    if (!current.image_url && event.image_url) {
      current.image_url = event.image_url;
    }

    // Prefer earliest created_at for stability
    if (event.created_at && (!current.created_at || event.created_at < current.created_at)) {
      current.created_at = event.created_at;
    }

    // Update primary source if the existing primary was aggregated and new source has more descriptive data
    if (current.primary_source === current.source && event.source !== current.primary_source) {
      if (current.source === event.source && !current.primary_source_event_id) {
        current.primary_source_event_id = event.source_event_id;
      }
    }
  }

  return Array.from(aggregated.values());
}

router.get('/', (req, res, next) => {
  try {
    const { search, startDate, endDate, source, limit, category } = req.query;
    const events = listEvents({
      search,
      startDate,
      endDate,
      source,
      category,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
    const aggregated = aggregateEvents(events);
    res.json({ events: aggregated });
  } catch (error) {
    next(error);
  }
});

router.get('/meta', (req, res, next) => {
  try {
    const sources = listDistinctSources();
    const categories = listDistinctCategories();
    const ensuredCategories = categories.includes(DEFAULT_CATEGORY)
      ? categories
      : [...categories, DEFAULT_CATEGORY];
    res.json({ sources, categories: ensuredCategories });
  } catch (error) {
    next(error);
  }
});

router.post('/scrape/stramberk', async (req, res, next) => {
  try {
    const results = await scrapeStramberk();
    const count = upsertEvents(results);
    res.json({ source: 'stramberk', scraped: results.length, upserted: count });
  } catch (error) {
    next(error);
  }
});

router.post('/scrape/koprivnice', async (req, res, next) => {
  try {
    const results = await scrapeKoprivnice();
    const count = upsertEvents(results);
    res.json({ source: 'koprivnice', scraped: results.length, upserted: count });
  } catch (error) {
    next(error);
  }
});

router.post('/scrape/kino-koprivnice', async (req, res, next) => {
  try {
    const results = await scrapeKinoKoprivnice();
    const count = upsertEvents(results);
    res.json({ source: 'kino_koprivnice', scraped: results.length, upserted: count });
  } catch (error) {
    next(error);
  }
});

router.post('/scrape/kdk-program', async (req, res, next) => {
  try {
    const results = await scrapeKdkProgram();
    const count = upsertEvents(results);
    res.json({ source: 'kdk_program', scraped: results.length, upserted: count });
  } catch (error) {
    next(error);
  }
});

router.post('/scrape/zenklava', async (req, res, next) => {
  try {
    const results = await scrapeZenklava();
    const count = upsertEvents(results);
    res.json({ source: 'zenklava', scraped: results.length, upserted: count });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
