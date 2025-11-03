const axios = require('axios');
const cheerio = require('cheerio');
const { assignCategory } = require('../utils/categoryClassifier');

const BASE_URL = 'http://kino.kdk.cz';
const AJAX_ENDPOINT = `${BASE_URL}/ajax/ajax_kalendar.php`;
const HTTP_HEADERS = {
  'User-Agent': 'EventAppBot/1.0 (+https://example.com)',
  'Accept-Language': 'cs,en;q=0.8',
};

const DATE_RANGE_MONTHS = 6;
const CLIENT_ID = '178';
const CINEMA_ID = '50';
const LANGUAGE = 'cz';

function startOfMonth(date) {
  const clone = new Date(date);
  clone.setDate(1);
  clone.setHours(0, 0, 0, 0);
  return clone;
}

function addMonths(date, amount) {
  const clone = new Date(date);
  clone.setMonth(clone.getMonth() + amount);
  return startOfMonth(clone);
}

function formatMonthParam(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function decodeHtml(value) {
  if (!value) {
    return '';
  }

  const normalized = value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  const $ = cheerio.load(`<div>${normalized}</div>`);
  return $('div').text().replace(/\s+/g, ' ').trim();
}

function extractEventsFromJsonLdPayload(payload, collector) {
  if (!payload) {
    return;
  }

  if (Array.isArray(payload)) {
    payload.forEach((item) => extractEventsFromJsonLdPayload(item, collector));
    return;
  }

  if (typeof payload !== 'object') {
    return;
  }

  if (payload['@type'] === 'Event') {
    collector.push(payload);
  }

  if (payload['@graph']) {
    extractEventsFromJsonLdPayload(payload['@graph'], collector);
  }

  Object.keys(payload).forEach((key) => {
    if (key.startsWith('@')) {
      return;
    }
    const value = payload[key];
    if (typeof value === 'object') {
      extractEventsFromJsonLdPayload(value, collector);
    }
  });
}

async function fetchMonthFilmUrls(date) {
  const params = new URLSearchParams({
    mesiac: formatMonthParam(date),
    klient: CLIENT_ID,
    kino: CINEMA_ID,
    jazyk: LANGUAGE,
  });

  const response = await axios.get(AJAX_ENDPOINT, {
    params,
    headers: HTTP_HEADERS,
    responseType: 'json',
  });

  const html = response.data?.kalendar || '';
  const $ = cheerio.load(`<div>${html}</div>`);
  const urls = new Set();

  $('span.cal-event a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href) {
      urls.add(href.trim());
    }
  });

  return Array.from(urls);
}

async function fetchFilmDetails(relativeUrl) {
  const absoluteUrl = new URL(relativeUrl, BASE_URL).toString();
  const displayUrl = absoluteUrl.replace(/^http:/i, 'https:');
  const response = await axios.get(absoluteUrl, {
    headers: HTTP_HEADERS,
    responseType: 'text',
  });

  const $ = cheerio.load(response.data);
  const scripts = $('script[type="application/ld+json"]').toArray();
  const events = [];

  scripts.forEach((script) => {
    const content = $(script).contents().text();
    if (!content) {
      return;
    }

    try {
      const parsed = JSON.parse(content);
      extractEventsFromJsonLdPayload(parsed, events);
    } catch (error) {
      // Ignore invalid JSON-LD blocks
    }
  });

  return { events, detailUrl: displayUrl };
}

function buildLocationString(eventNode) {
  const parts = [];
  if (eventNode.location) {
    if (typeof eventNode.location === 'string') {
      parts.push(eventNode.location);
    } else {
      if (eventNode.location.name) {
        parts.push(eventNode.location.name);
      }
      const address = eventNode.location.address;
      if (address) {
        if (typeof address === 'string') {
          parts.push(address);
        } else {
          const addressParts = [
            address.streetAddress,
            address.addressLocality,
            address.postalCode,
          ].filter(Boolean);
          if (addressParts.length > 0) {
            parts.push(addressParts.join(', '));
          }
        }
      }
    }
  }

  return parts.join(', ');
}

function formatPrice(offer) {
  if (!offer || typeof offer !== 'object') {
    return 'Neuvedeno';
  }

  const priceValue = offer.price;
  if (priceValue === undefined || priceValue === null || priceValue === '') {
    return 'Neuvedeno';
  }

  const currency = (offer.priceCurrency || 'CZK').toUpperCase();
  if (currency === 'CZK') {
    return `${priceValue} Kč`;
  }

  return `${priceValue} ${currency}`;
}

function extractFilmId(relativeUrl) {
  if (!relativeUrl) {
    return null;
  }

  const match = relativeUrl.match(/film-(\d+)/);
  return match ? match[1] : relativeUrl;
}

async function scrapeKinoKoprivnice() {
  const now = new Date();
  const rangeEnd = addMonths(now, DATE_RANGE_MONTHS);

  const monthStart = startOfMonth(now);
  const monthUrls = new Set();

  for (let offset = 0; offset < DATE_RANGE_MONTHS; offset += 1) {
    const monthDate = addMonths(monthStart, offset);
    try {
      const urls = await fetchMonthFilmUrls(monthDate);
      urls.forEach((url) => monthUrls.add(url));
    } catch (error) {
      // Ignore month fetch errors but continue with other months
    }
  }

  const seenShowings = new Set();
  const collectedEvents = [];

  for (const relativeUrl of monthUrls) {
    try {
      const { events, detailUrl } = await fetchFilmDetails(relativeUrl);
      const filmId = extractFilmId(relativeUrl);

      events.forEach((eventNode) => {
        if (!eventNode || !eventNode.startDate) {
          return;
        }

        const start = new Date(eventNode.startDate);
        if (Number.isNaN(start.getTime())) {
          return;
        }

        if (start < now || start > rangeEnd) {
          return;
        }

        const startIso = start.toISOString();
        const dedupeKey = `${filmId}-${startIso}`;
        if (seenShowings.has(dedupeKey)) {
          return;
        }
        seenShowings.add(dedupeKey);

        const endIso = eventNode.endDate ? new Date(eventNode.endDate).toISOString() : null;
        const titleText = decodeHtml(eventNode.name || '').trim() || (eventNode.name || '').trim();
        const description = decodeHtml(eventNode.description);
        const location = buildLocationString(eventNode);
        const price = formatPrice(eventNode.offers || (Array.isArray(eventNode.offers) ? eventNode.offers[0] : null));

        const imageField = Array.isArray(eventNode.image) ? eventNode.image[0] : eventNode.image;
        const imageUrl = imageField ? imageField.toString() : null;

        const baseEvent = {
          source: 'kino_koprivnice',
          source_event_id: dedupeKey,
          title: titleText || eventNode.name || 'Program kina',
          description: description || null,
          starts_at: startIso,
          ends_at: endIso,
          location: location || null,
          price,
          url: detailUrl,
          image_url: imageUrl || null,
          category: 'Kino',
          raw_data: {
            ticket_url: eventNode.offers?.url || null,
            json_ld: eventNode,
          },
        };

        collectedEvents.push({
          ...baseEvent,
          category: assignCategory(baseEvent, {
            additionalText: location,
            detailText: description,
          }) || 'Kino',
        });
      });
    } catch (error) {
      // Skip film details if unavailable
    }
  }

  return collectedEvents;
}

module.exports = {
  scrapeKinoKoprivnice,
};
