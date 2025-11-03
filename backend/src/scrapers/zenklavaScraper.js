const axios = require('axios');
const cheerio = require('cheerio');
const { assignCategory } = require('../utils/categoryClassifier');

const BASE_URL = 'https://www.zenklava.cz';
const LIST_URL = `${BASE_URL}/events/`;
const HTTP_HEADERS = {
  'User-Agent': 'EventAppBot/1.0 (+https://example.com)',
  'Accept-Language': 'cs,en;q=0.8',
};
const MAX_PAGES = 10;

function normalizeWhitespace(value) {
  if (!value) {
    return '';
  }

  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractImageUrl(element) {
  const styleValue = element.attr('style');
  if (styleValue) {
    const match = styleValue.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/);
    if (match) {
      return new URL(match[1], BASE_URL).toString();
    }
  }

  const img = element.find('img').first();
  const src = img.attr('src');
  return src ? new URL(src, BASE_URL).toString() : null;
}

function extractSourceEventId(classValue) {
  if (!classValue) {
    return null;
  }

  const match = classValue.match(/post-(\d+)/);
  return match ? match[1] : null;
}

function parseDateTime(dateText, timeText) {
  if (!dateText) {
    return null;
  }

  const dateMatch = dateText.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (!dateMatch) {
    return null;
  }

  const [, day, month, year] = dateMatch;
  let hours = 0;
  let minutes = 0;

  if (timeText) {
    const timeMatch = timeText.replace(/\s+/g, '').match(/(\d{1,2})(?::|\.)(\d{2})/);
    if (timeMatch) {
      hours = Math.min(parseInt(timeMatch[1], 10), 23);
      minutes = Math.min(parseInt(timeMatch[2], 10), 59);
    }
  }

  const timestamp = new Date(Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10), hours, minutes, 0));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
}

function parseListPage(html) {
  const $ = cheerio.load(html);
  const events = [];

  $('article.post.lsvr_event').each((_, element) => {
    const node = $(element);
    const titleLink = node.find('h3.post__title a').first();
    const relativeUrl = titleLink.attr('href');
    const title = normalizeWhitespace(titleLink.text());

    if (!relativeUrl || !title) {
      return;
    }

    const info = node.find('ul.post__info').first();
    const dateText = normalizeWhitespace(info.find('.post__info-item--date').text());
    const timeText = normalizeWhitespace(info.find('.post__info-item--time').text());
    const locationNode = info.find('.post__info-item--location').first();
    let locationText = normalizeWhitespace(locationNode.find('a').first().text());
    if (!locationText && locationNode.length) {
      const clone = locationNode.clone();
      clone.find('.post__info-item-icon').remove();
      locationText = normalizeWhitespace(clone.text());
    }

    const thumbnailLink = node.find('p.post__thumbnail a').first();
    const thumbnailWrapper = node.find('p.post__thumbnail').first();

    const event = {
      source: 'zenklava',
      source_event_id: extractSourceEventId(node.attr('class')) || relativeUrl,
      title,
      description: null,
      starts_at: parseDateTime(dateText, timeText),
      ends_at: null,
      location: locationText || null,
      price: 'Neuvedeno',
      url: new URL(relativeUrl, BASE_URL).toString(),
      image_url: extractImageUrl(thumbnailLink.length ? thumbnailLink : thumbnailWrapper),
    };

    events.push({
      ...event,
      category: assignCategory(event, {
        additionalText: [dateText, timeText, locationText].filter(Boolean).join(' '),
      }),
      raw_data: {
        dateText,
        timeText,
        locationText,
      },
    });
  });

  const nextLink = $('.navigation.pagination a.page-numbers.next').attr('href');
  return { events, nextPage: nextLink ? new URL(nextLink, BASE_URL).toString() : null };
}

async function fetchPage(url) {
  const response = await axios.get(url, {
    headers: HTTP_HEADERS,
    responseType: 'text',
  });
  return response.data;
}

async function scrapeZenklava() {
  let nextUrl = LIST_URL;
  let pageCount = 0;
  const collected = [];
  const seenIds = new Set();

  while (nextUrl && pageCount < MAX_PAGES) {
    // eslint-disable-next-line no-await-in-loop
    const html = await fetchPage(nextUrl);
    const { events, nextPage } = parseListPage(html);

    events.forEach((event) => {
      if (!event.title || !event.url || !event.starts_at) {
        return;
      }

      const dedupeKey = event.source_event_id || event.url;
      if (seenIds.has(dedupeKey)) {
        return;
      }

      seenIds.add(dedupeKey);
      collected.push(event);
    });

    nextUrl = nextPage;
    pageCount += 1;
  }

  return collected;
}

module.exports = {
  scrapeZenklava,
};
