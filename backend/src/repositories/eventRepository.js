const Database = require('../db');
const { DEFAULT_CATEGORY } = require('../utils/categoryClassifier');

const upsertStatement = Database.prepare(`
INSERT INTO events (
  source,
  source_event_id,
  title,
  description,
  starts_at,
  ends_at,
  location,
  price,
  category,
  url,
  image_url,
  raw_data,
  updated_at
) VALUES (
  @source,
  @source_event_id,
  @title,
  @description,
  @starts_at,
  @ends_at,
  @location,
  @price,
  @category,
  @url,
  @image_url,
  @raw_data,
  datetime('now')
)
ON CONFLICT(source, source_event_id) DO UPDATE SET
  title = excluded.title,
  description = excluded.description,
  starts_at = excluded.starts_at,
  ends_at = excluded.ends_at,
  location = excluded.location,
  price = excluded.price,
  category = excluded.category,
  url = excluded.url,
  image_url = excluded.image_url,
  raw_data = excluded.raw_data,
  updated_at = datetime('now');
`);

const listBaseSql = `
SELECT
  id,
  source,
  source_event_id,
  title,
  description,
  starts_at,
  ends_at,
  location,
  price,
  category,
  url,
  image_url,
  created_at,
  updated_at
FROM events
`;

const countStatement = Database.prepare('SELECT COUNT(*) as count FROM events');
const distinctSourcesStatement = Database.prepare(`
SELECT DISTINCT source AS value
FROM events
ORDER BY LOWER(source)
`);
const distinctCategoriesStatement = Database.prepare(`
SELECT DISTINCT category AS value
FROM events
WHERE category IS NOT NULL AND TRIM(category) != ''
ORDER BY LOWER(category)
`);

function upsertEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return 0;
  }

  const transaction = Database.transaction((items) => {
    for (const item of items) {
      upsertStatement.run({
        ...item,
        starts_at: item.starts_at || null,
        ends_at: item.ends_at || null,
        price: item.price || null,
        category: item.category || DEFAULT_CATEGORY,
        description: item.description || null,
        location: item.location || null,
        image_url: item.image_url || null,
        raw_data: item.raw_data ? JSON.stringify(item.raw_data) : null,
      });
    }
  });

  transaction(events);
  return events.length;
}

function listEvents(filters = {}) {
  const conditions = [];
  const params = {};

  if (filters.source) {
    conditions.push('source = @source');
    params.source = filters.source;
  }

  if (filters.category) {
    conditions.push('category = @category');
    params.category = filters.category;
  }

  if (filters.startDate) {
    conditions.push("datetime(starts_at) >= datetime(@startDate)");
    params.startDate = filters.startDate;
  }

  if (filters.endDate) {
    conditions.push("datetime(starts_at) <= datetime(@endDate, '+1 day')");
    params.endDate = filters.endDate;
  }

  if (filters.search) {
    conditions.push(`(
      title LIKE @search OR
      description LIKE @search OR
      location LIKE @search
    )`);
    params.search = `%${filters.search}%`;
  }

  let sql = listBaseSql;
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }

  sql += ' ORDER BY (starts_at IS NULL), datetime(starts_at) ASC, created_at DESC';

  if (filters.limit) {
    sql += ' LIMIT @limit';
    params.limit = filters.limit;
  }

  const statement = Database.prepare(sql);
  return statement.all(params);
}

function getEventCount() {
  return countStatement.get().count;
}

function listDistinctSources() {
  return distinctSourcesStatement.all().map((row) => row.value);
}

function listDistinctCategories() {
  return distinctCategoriesStatement.all().map((row) => row.value);
}

module.exports = {
  upsertEvents,
  listEvents,
  getEventCount,
  listDistinctSources,
  listDistinctCategories,
};
