const axios = require('axios');
const cheerio = require('cheerio');
const { assignCategory, DEFAULT_CATEGORY } = require('../utils/categoryClassifier');

const BASE_URL = 'https://www.stramberk.cz';
const LIST_URL = `${BASE_URL}/volny-cas/kalendar-akci/`;
const HTTP_HEADERS = {
  'User-Agent': 'EventAppBot/1.0 (+https://example.com)',
  'Accept-Language': 'cs,en;q=0.8',
};

async function fetchHtml(url) {
  const response = await axios.get(url, { headers: HTTP_HEADERS, responseType: 'text' });
  return response.data;
}

function normalizeWhitespace(value) {
  if (!value) {
    return '';
  }

  return value.replace(/\s+/g, ' ').trim();
}

function parseDateComponents(match, time) {
  if (!match) {
    return null;
  }

  const [, day, month, year] = match;
  const [hours, minutes] = time ? time.split(':').map((part) => parseInt(part, 10)) : [0, 0];
  const timestamp = new Date(Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10), hours || 0, minutes || 0));
  return timestamp.toISOString();
}

function extractDateInfo(text) {
  if (!text) {
    return { startsAt: null, endsAt: null };
  }

  const normalized = normalizeWhitespace(text);
  const dateRegex = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/g;
  const dateMatches = [...normalized.matchAll(dateRegex)];

  if (dateMatches.length === 0) {
    return { startsAt: null, endsAt: null };
  }

  const startTimeMatch = normalized.match(/(?:od|od\s*)\s*(\d{1,2}:\d{2})/i) || normalized.match(/(\d{1,2}:\d{2})\s*hod/i);
  const endTimeMatch = normalized.match(/(?:do|do\s*)\s*(\d{1,2}:\d{2})/i);

  const startsAt = parseDateComponents(dateMatches[0], startTimeMatch ? startTimeMatch[1] : null);

  let endsAt = null;
  if (dateMatches.length > 1) {
    endsAt = parseDateComponents(dateMatches[1], endTimeMatch ? endTimeMatch[1] : null);
  } else if (endTimeMatch) {
    endsAt = parseDateComponents(dateMatches[0], endTimeMatch[1]);
  }

  return { startsAt, endsAt };
}

function extractEventId(elementId) {
  if (!elementId) {
    return null;
  }

  const match = elementId.match(/event-(\d+)/);
  return match ? match[1] : elementId;
}

function extractPriceFromDetail(html) {
  const $ = cheerio.load(html);
  const priceSection = $('.action-data .price');
  const detailText = normalizeWhitespace($('.event-detail-content').text());

  if (!priceSection.length) {
    return { price: null, parts: [], detailText };
  }

  const priceParts = priceSection
    .find('span')
    .map((_, element) => normalizeWhitespace($(element).text()))
    .get()
    .filter(Boolean);

  if (priceParts.length === 0) {
    const fallback = normalizeWhitespace(priceSection.text());
    if (fallback) {
      priceParts.push(fallback);
    }
  }

  const price = priceParts.length > 0 ? priceParts.join(' | ') : null;
  return { price, parts: priceParts, detailText };
}

async function enrichEventDetails(events) {
  const concurrency = Math.min(5, events.length);
  let pointer = 0;

  async function worker() {
    while (pointer < events.length) {
      const currentIndex = pointer;
      pointer += 1;
      const event = events[currentIndex];

      if (!event || !event.url) {
        continue;
      }

      try {
        const html = await fetchHtml(event.url);
        const { price, parts, detailText } = extractPriceFromDetail(html);
        event.price = price;
        event.raw_data = {
          ...event.raw_data,
          ...(parts.length > 0 ? { detail_price_parts: parts } : {}),
          ...(detailText ? { detail_text: detailText } : {}),
        };
        if (!event.category || event.category === DEFAULT_CATEGORY) {
          event.category = assignCategory(event, { detailText });
        }
      } catch (error) {
        event.raw_data = {
          ...event.raw_data,
          detail_fetch_error: error.message,
        };
      }
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);
}

async function scrapeStramberk() {
  const listHtml = await fetchHtml(LIST_URL);
  const $ = cheerio.load(listHtml);
  const items = [];

  $('.events .event.readable_item').each((_, rawElement) => {
    const element = $(rawElement);
    const anchor = element.find('a.event-link').first();
    const title = anchor.find('.event-name').text().trim();
    const description = anchor.find('.event-perex').text().trim();
    const dateText = normalizeWhitespace(anchor.find('.action_date').text());
    const locationRaw = normalizeWhitespace(anchor.find('.venues').text());
    const location = locationRaw.replace(/^Kde:\s*/i, '');
    const imageSrc = anchor.find('img.event-imgage').attr('src');
    const relativeUrl = anchor.attr('href') || anchor.attr('data-href') || anchor.find('.event-link').attr('href');
    const eventUrl = relativeUrl ? new URL(relativeUrl, BASE_URL).toString() : null;

    const { startsAt, endsAt } = extractDateInfo(dateText);

    const baseEvent = {
      source: 'stramberk',
      source_event_id: extractEventId(element.attr('id')),
      title,
      description: description || null,
      starts_at: startsAt,
      ends_at: endsAt,
      location: location || null,
      price: null,
      url: eventUrl,
      image_url: imageSrc ? new URL(imageSrc, BASE_URL).toString() : null,
    };

    items.push({
      ...baseEvent,
      category: assignCategory(baseEvent, { additionalText: dateText }),
      raw_data: {
        dateText,
        locationRaw,
        imageSrc,
      },
    });
  });

  const filtered = items.filter((item) => Boolean(item.title && item.url));
  await enrichEventDetails(filtered);
  return filtered;
}

module.exports = {
  scrapeStramberk,
};
