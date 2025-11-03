const axios = require('axios');
const cheerio = require('cheerio');
const { assignCategory, DEFAULT_CATEGORY } = require('../utils/categoryClassifier');

const BASE_URL = 'https://www.kdk.cz';
const LIST_URL = `${BASE_URL}/program`;
const HTTP_HEADERS = {
  'User-Agent': 'EventAppBot/1.0 (+https://example.com)',
  'Accept-Language': 'cs,en;q=0.8',
};
const MAX_PAGES = 12;
const DETAIL_CONCURRENCY = 5;

function normalizeWhitespace(value) {
  if (!value) {
    return '';
  }

  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseDateComponents(raw) {
  const match = raw.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (!match) {
    return null;
  }

  const [, day, month, year] = match;
  return {
    year: parseInt(year, 10),
    month: parseInt(month, 10),
    day: parseInt(day, 10),
  };
}

function parseTimeComponent(raw) {
  if (!raw) {
    return { hours: 0, minutes: 0, hasTime: false };
  }

  const cleaned = raw.replace(/\./g, ':').replace(/\s+/g, '').trim();
  const match = cleaned.match(/(\d{1,2})(?::|h)?(\d{2})?/);
  if (!match) {
    return { hours: 0, minutes: 0, hasTime: false };
  }
  const [, hours, minutes] = match;
  return {
    hours: Math.min(parseInt(hours, 10), 23),
    minutes: minutes ? Math.min(parseInt(minutes, 10), 59) : 0,
    hasTime: true,
  };
}

function buildIso(dateComponents, timeInfo) {
  if (!dateComponents) {
    return null;
  }

  const { year, month, day } = dateComponents;
  const hours = timeInfo?.hours || 0;
  const minutes = timeInfo?.minutes || 0;

  const timestamp = new Date(Date.UTC(year, month - 1, day, hours, minutes, 0, 0));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
}

function extractImageUrl(styleValue) {
  if (!styleValue) {
    return null;
  }

  const match = styleValue.match(/url\(['"]?([^'")]+)['"]?\)/);
  return match ? new URL(match[1], BASE_URL).toString() : null;
}

function extractDateInfo(datetimeElement) {
  const singleDay = datetimeElement.find('.single-day').first();
  if (singleDay.length > 0) {
    const dateText = normalizeWhitespace(singleDay.find('.date').text());
    const timeText = normalizeWhitespace(singleDay.find('.time').text());
    const dateComponents = parseDateComponents(dateText);
    const timeInfo = parseTimeComponent(timeText);
    return {
      startsAt: buildIso(dateComponents, timeInfo),
      endsAt: null,
    };
  }

  const dateSpan = datetimeElement.find('span.date').first();
  if (dateSpan.length > 0) {
    const raw = normalizeWhitespace(dateSpan.text());
    const parts = raw.split(/–|-/).map((part) => normalizeWhitespace(part)).filter(Boolean);

    const startComponents = parseDateComponents(parts[0]);
    const endComponents = parts[1] ? parseDateComponents(parts[1]) : null;
    const timeText = normalizeWhitespace(datetimeElement.find('span.time').text());
    const timeInfo = parseTimeComponent(timeText);

    const startsAt = buildIso(startComponents, timeInfo.hasTime ? timeInfo : null);
    const endsAt = endComponents ? buildIso(endComponents, null) : null;
    return { startsAt, endsAt };
  }

  return { startsAt: null, endsAt: null };
}

function extractPageCount($) {
  const pageNumbers = $('.pagination a')
    .map((_, link) => parseInt($(link).text().trim(), 10))
    .get()
    .filter((value) => Number.isInteger(value));

  if (pageNumbers.length === 0) {
    return 1;
  }

  const maxPage = Math.min(Math.max(...pageNumbers), MAX_PAGES);
  return maxPage;
}

function extractSourceEventId(relativeUrl) {
  if (!relativeUrl) {
    return null;
  }

  const trimmed = relativeUrl.replace(/\/+$/, '');
  return trimmed.split('/').pop();
}

function parseListPage(html) {
  const $ = cheerio.load(html);
  const events = [];

  $('#event-list li').each((_, element) => {
    const container = $(element);
    const link = container.find('a').first();
    const relativeUrl = link.attr('href');

    if (!relativeUrl) {
      return;
    }

    const absoluteUrl = new URL(relativeUrl, BASE_URL).toString();
    const title = normalizeWhitespace(container.find('h2').text());
    const venue = normalizeWhitespace(container.find('.venue').text());
    const perex = normalizeWhitespace(container.find('p.perex').text());
    const types = container.find('.types span').map((_, span) => normalizeWhitespace($(span).text())).get();
    const { startsAt, endsAt } = extractDateInfo(container.find('.datetime'));
    const imageStyle = container.find('.image-inner').attr('style');
    const imageUrl = extractImageUrl(imageStyle);

    const baseEvent = {
      source: 'kdk_program',
      source_event_id: extractSourceEventId(relativeUrl),
      title,
      description: perex || null,
      starts_at: startsAt,
      ends_at: endsAt,
      location: venue || null,
      price: 'Neuvedeno',
      url: absoluteUrl,
      image_url: imageUrl,
    };

    const combinedAdditionalText = [types.join(' '), perex].filter(Boolean).join(' ');
    const classifiedCategory = assignCategory(baseEvent, {
      additionalText: combinedAdditionalText,
    });
    const effectiveCategory =
      classifiedCategory && classifiedCategory !== DEFAULT_CATEGORY
        ? classifiedCategory
        : types[0] || DEFAULT_CATEGORY;

    events.push({
      ...baseEvent,
      category: effectiveCategory,
      raw_data: {
        site_categories: types,
        perex,
        list_url: absoluteUrl,
      },
    });
  });

  const totalPages = extractPageCount($);
  return { events, totalPages };
}

async function fetchListPage(page) {
  const url = page === 1 ? LIST_URL : `${LIST_URL}?page=${page}`;
  const response = await axios.get(url, {
    headers: HTTP_HEADERS,
    responseType: 'text',
  });
  return response.data;
}

function decodeHtml(value) {
  if (!value) {
    return '';
  }

  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function enrichEventDetails(events) {
  let index = 0;

  async function worker() {
    while (index < events.length) {
      const currentIndex = index;
      index += 1;
      const event = events[currentIndex];

      try {
        const response = await axios.get(event.url, {
          headers: HTTP_HEADERS,
          responseType: 'text',
        });

        const $ = cheerio.load(response.data);
        const detailDescription = normalizeWhitespace($('#event-detail .description').text()) || null;

        const priceLabel = $('#event-detail label').filter((_, element) =>
          $(element).text().toLowerCase().includes('vstup'),
        ).first();

        if (priceLabel.length > 0) {
          const priceText = normalizeWhitespace(priceLabel.next('p').text());
          if (priceText) {
            event.price = priceText;
            event.raw_data.detail_price = priceText;
          }
        }

        if (detailDescription) {
          event.description = detailDescription;
          event.raw_data.detail_description = detailDescription;
        }

        const enrichedCategory = assignCategory(event, {
          detailText: detailDescription,
          additionalText: (event.raw_data.site_categories || []).join(' '),
        });

        if (
          enrichedCategory &&
          enrichedCategory !== DEFAULT_CATEGORY &&
          (event.category === DEFAULT_CATEGORY || !event.category)
        ) {
          event.category = enrichedCategory;
        }
      } catch (error) {
        event.raw_data.detail_fetch_error = error.message;
      }
    }
  }

  const workers = Array.from({ length: Math.min(DETAIL_CONCURRENCY, events.length) }, () => worker());
  await Promise.all(workers);
}

async function scrapeKdkProgram() {
  const firstPageHtml = await fetchListPage(1);
  const { events: firstEvents, totalPages } = parseListPage(firstPageHtml);

  const allEvents = [...firstEvents];
  for (let page = 2; page <= totalPages; page += 1) {
    try {
      const html = await fetchListPage(page);
      const { events } = parseListPage(html);
      allEvents.push(...events);
    } catch (error) {
      // Stop pagination on repeated failures but keep already fetched data.
      break;
    }
  }

  await enrichEventDetails(allEvents);

  return allEvents.filter((event) => event.starts_at && event.title && event.url);
}

module.exports = {
  scrapeKdkProgram,
};
