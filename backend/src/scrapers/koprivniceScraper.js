const axios = require('axios');
const cheerio = require('cheerio');
const { assignCategory } = require('../utils/categoryClassifier');

const BASE_URL = 'https://www.koprivnice.cz';
const HTTP_HEADERS = {
  'User-Agent': 'EventAppBot/1.0 (+https://example.com)',
  'Accept-Language': 'cs,en;q=0.8',
};
const DATE_RANGE_MONTHS = 6;
const DEFAULT_PAGE_SIZE = 100;

function normalizeWhitespace(value) {
  if (!value) {
    return '';
  }

  return value.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
}

function parseDateComponents(match, time) {
  if (!match) {
    return null;
  }

  const [, day, month, year] = match;
  const [hours, minutes] = time
    ? time.replace('.', ':').split(':').map((part) => parseInt(part, 10))
    : [0, 0];

  const timestamp = new Date(
    Date.UTC(
      parseInt(year, 10),
      parseInt(month, 10) - 1,
      parseInt(day, 10),
      Number.isFinite(hours) ? hours : 0,
      Number.isFinite(minutes) ? minutes : 0,
    ),
  );

  if (Number.isNaN(timestamp.getTime())) {
    return null;
  }

  return timestamp.toISOString();
}

function parseDateLine(rawText) {
  const normalized = normalizeWhitespace(rawText);
  if (!normalized) {
    return { startsAt: null, endsAt: null, location: null, raw: rawText };
  }

  let datePart = normalized;
  let location = null;
  const commaIndex = normalized.indexOf(',');
  if (commaIndex !== -1) {
    datePart = normalized.slice(0, commaIndex).trim();
    location = normalized.slice(commaIndex + 1).trim() || null;
  }

  const dateRegex = /(\d{1,2})\.(\d{1,2})\.(\d{4})/g;
  const dateMatches = [...datePart.matchAll(dateRegex)];
  let startsAt = null;
  let endsAt = null;

  if (dateMatches.length > 0) {
    const startMatch = dateMatches[0];
    const startTail = datePart.slice(startMatch.index + startMatch[0].length);
    const timeRegex = /(\d{1,2}:\d{2})/g;
    const timesAfterStart = [...startTail.matchAll(timeRegex)];

    const startTime = timesAfterStart[0]?.[1] || null;
    startsAt = parseDateComponents(startMatch, startTime);

    if (dateMatches.length > 1) {
      const endMatch = dateMatches[1];
      const endTail = datePart.slice(endMatch.index + endMatch[0].length);
      const endTimeMatch = endTail.match(/(\d{1,2}:\d{2})/);
      endsAt = parseDateComponents(endMatch, endTimeMatch ? endTimeMatch[1] : null);
    } else if (timesAfterStart.length > 1) {
      endsAt = parseDateComponents(startMatch, timesAfterStart[1][1]);
    } else {
      const timeRangeMatch = startTail.match(/(?:-|–)\s*(\d{1,2}:\d{2})/);
      if (timeRangeMatch) {
        endsAt = parseDateComponents(startMatch, timeRangeMatch[1]);
      }
    }
  }

  return {
    startsAt,
    endsAt,
    location,
    raw: rawText,
  };
}

function extractEventId(relativeUrl) {
  if (!relativeUrl) {
    return null;
  }

  try {
    const resolved = new URL(relativeUrl, BASE_URL);
    return resolved.searchParams.get('id') || resolved.pathname;
  } catch (error) {
    return relativeUrl;
  }
}

function formatDateForQuery(date) {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}.${month}.${year}`;
}

function buildBaseParams(startDate, endDate) {
  const params = new URLSearchParams({
    hledani: '1',
    id_org: '6939',
    id_u: '',
    p1: '4439',
    query: '',
    kdy: '0',
    datum_od: formatDateForQuery(startDate),
    datum_do: formatDateForQuery(endDate),
    pocet: String(DEFAULT_PAGE_SIZE),
    submit: 'Vyhledat',
  });

  return params;
}

function extractPageNumbers($) {
  const pages = new Set();
  $('.strlistovani a').each((_, element) => {
    const href = $(element).attr('href');
    if (!href) {
      return;
    }

    try {
      const url = new URL(href, BASE_URL);
      const page = parseInt(url.searchParams.get('stranka') || '', 10);
      if (Number.isInteger(page) && page > 1) {
        pages.add(page);
      }
    } catch (error) {
      // ignore malformed links
    }
  });

  return Array.from(pages).sort((a, b) => a - b);
}

function parseEventsFromDocument($) {
  const events = [];

  $('#kalendarAkci .dok li.u').each((_, element) => {
    const li = $(element);
    const anchor = li.find('a').first();
    const title = normalizeWhitespace(anchor.text());
    const relativeUrl = anchor.attr('href');
    const eventUrl = relativeUrl ? new URL(relativeUrl, BASE_URL).toString() : null;
    const imageSrc = li.find('.akce-upoutavka img').attr('src');

    const detailBlocks = li.children('div');
    const infoBlock = detailBlocks.eq(0);
    const descriptionBlocks = detailBlocks.slice(1);

    const dateInfoText = normalizeWhitespace(infoBlock.text());
    const { startsAt, endsAt, location } = parseDateLine(dateInfoText);

    const descriptionText = normalizeWhitespace(descriptionBlocks.text());
    const descriptionHtml =
      descriptionBlocks
        .map((_, el) => $(el).html() || '')
        .get()
        .filter(Boolean)
        .join('\n') || null;

    const baseEvent = {
      source: 'koprivnice',
      source_event_id: extractEventId(relativeUrl),
      title,
      description: descriptionText || null,
      starts_at: startsAt,
      ends_at: endsAt,
      location: location || null,
      price: 'Neuvedeno',
      url: eventUrl,
      image_url: imageSrc ? new URL(imageSrc, BASE_URL).toString() : null,
    };

    events.push({
      ...baseEvent,
      category: assignCategory(baseEvent, {
        additionalText: dateInfoText,
        detailText: descriptionText,
      }),
      raw_data: {
        dateInfoText,
        descriptionHtml,
      },
    });
  });

  return events;
}

async function fetchPage(params) {
  const url = `${BASE_URL}/vismo/kalendar.asp?${params.toString()}`;
  const response = await axios.get(url, {
    headers: HTTP_HEADERS,
    responseType: 'text',
  });

  const $ = cheerio.load(response.data);
  const events = parseEventsFromDocument($);
  const pages = extractPageNumbers($);

  return { events, pages };
}

async function scrapeKoprivnice() {
  const startDate = new Date();
  startDate.setHours(0, 0, 0, 0);

  const endDate = new Date(startDate);
  endDate.setMonth(endDate.getMonth() + DATE_RANGE_MONTHS);

  const baseParams = buildBaseParams(startDate, endDate);

  const seenIds = new Set();
  const collected = [];

  const visitedPages = new Set([1]);
  const pagesQueue = [];

  const { events: firstPageEvents, pages } = await fetchPage(baseParams);
  pages.forEach((page) => {
    if (!visitedPages.has(page)) {
      pagesQueue.push(page);
    }
  });

  for (const event of firstPageEvents) {
    const dedupeKey = event.source_event_id || event.url;
    if (!event.url || !event.title || !dedupeKey || seenIds.has(dedupeKey)) {
      continue;
    }
    seenIds.add(dedupeKey);
    collected.push(event);
  }

  while (pagesQueue.length > 0) {
    const pageNumber = pagesQueue.shift();
    if (visitedPages.has(pageNumber)) {
      continue;
    }
    visitedPages.add(pageNumber);

    const pageParams = new URLSearchParams(baseParams);
    pageParams.set('stranka', String(pageNumber));
    const { events, pages: additionalPages } = await fetchPage(pageParams);

    additionalPages.forEach((page) => {
      if (!visitedPages.has(page) && !pagesQueue.includes(page)) {
        pagesQueue.push(page);
      }
    });

    for (const event of events) {
      const dedupeKey = event.source_event_id || event.url;
      if (!event.url || !event.title || !dedupeKey || seenIds.has(dedupeKey)) {
        continue;
      }
      seenIds.add(dedupeKey);
      collected.push(event);
    }
  }

  return collected;
}

module.exports = {
  scrapeKoprivnice,
};
