const express = require('express');
const cors = require('cors');
const eventsRouter = require('./routes/events');
const { scrapeStramberk } = require('./scrapers/stramberkScraper');
const { scrapeKoprivnice } = require('./scrapers/koprivniceScraper');
const { scrapeKinoKoprivnice } = require('./scrapers/kinoKoprivniceScraper');
const { scrapeKdkProgram } = require('./scrapers/kdkProgramScraper');
const { scrapeZenklava } = require('./scrapers/zenklavaScraper');
const {
  upsertEvents,
  getEventCount,
  listDistinctSources,
} = require('./repositories/eventRepository');

const PORT = process.env.PORT || 4000;

async function ensureInitialData() {
  const existingCount = getEventCount();
  const sources = [
    { key: 'stramberk', name: 'Štramberk calendar', scraper: scrapeStramberk },
    { key: 'koprivnice', name: 'Kopřivnice calendar', scraper: scrapeKoprivnice },
    { key: 'kino_koprivnice', name: 'Kino Kopřivnice program', scraper: scrapeKinoKoprivnice },
    { key: 'kdk_program', name: 'KDK Kopřivnice program', scraper: scrapeKdkProgram },
    { key: 'zenklava', name: 'Ženklava events', scraper: scrapeZenklava },
  ];

  const existingSources = new Set(listDistinctSources());

  if (existingCount === 0) {
    console.log('No events stored yet. Performing initial scrape across all sources...');
  }

  for (const { key, name, scraper } of sources) {
    if (existingCount > 0 && existingSources.has(key)) {
      continue;
    }

    try {
      console.log(`Scraping ${name}...`);
      const scraped = await scraper();
      const stored = upsertEvents(scraped);
      console.log(`Stored ${stored} events fetched from ${name}.`);
      existingSources.add(key);
    } catch (error) {
      console.error(`Initial scrape for ${name} failed:`, error.message);
    }
  }
}

async function startServer() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/events', eventsRouter);

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  app.listen(PORT, () => {
    console.log(`Backend server listening on port ${PORT}`);
  });

  await ensureInitialData();
}

startServer();
