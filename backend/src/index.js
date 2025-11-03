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
} = require('./repositories/eventRepository');

const PORT = process.env.PORT || 4000;

async function ensureInitialData() {
  const existingCount = getEventCount();
  if (existingCount > 0) {
    return;
  }

  console.log('No events stored yet. Performing initial scrape across all sources...');

  const sources = [
    { name: 'Štramberk calendar', scraper: scrapeStramberk },
    { name: 'Kopřivnice calendar', scraper: scrapeKoprivnice },
    { name: 'Kino Kopřivnice program', scraper: scrapeKinoKoprivnice },
    { name: 'KDK Kopřivnice program', scraper: scrapeKdkProgram },
    { name: 'Ženklava events', scraper: scrapeZenklava },
  ];

  for (const { name, scraper } of sources) {
    try {
      console.log(`Scraping ${name}...`);
      const scraped = await scraper();
      const stored = upsertEvents(scraped);
      console.log(`Stored ${stored} events fetched from ${name}.`);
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
