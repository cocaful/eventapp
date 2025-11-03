import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import './App.css';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

const PAGE_SIZE = 15;
const MAX_PREVIEW_LENGTH = 125;

const SOURCE_LABELS = {
  stramberk: 'Město Štramberk',
  koprivnice: 'Město Kopřivnice',
  kino_koprivnice: 'KINO Kopřivnice',
  kdk_program: 'KDK Kopřivnice',
  zenklava: 'Město Ženklava',
};

const SOURCE_DOMAINS = {
  stramberk: 'stramberk.cz',
  koprivnice: 'koprivnice.cz',
  kino_koprivnice: 'kino.kdk.cz',
  kdk_program: 'kdk.cz',
  zenklava: 'zenklava.cz',
};

const DEFAULT_FILTERS = {
  search: '',
  startDate: '',
  endDate: '',
  source: 'all',
  category: 'all',
};

function buildQuery(filters) {
  const params = new URLSearchParams();
  if (filters.search.trim()) {
    params.append('search', filters.search.trim());
  }

  if (filters.startDate) {
    params.append('startDate', filters.startDate);
  }

  if (filters.endDate) {
    params.append('endDate', filters.endDate);
  }

  if (filters.source && filters.source !== 'all') {
    params.append('source', filters.source);
  }

  if (filters.category && filters.category !== 'all') {
    params.append('category', filters.category);
  }

  params.append('limit', '500');
  const query = params.toString();
  return query ? `?${query}` : '';
}

function getDomain(url, fallback) {
  if (!url) {
    return fallback || '';
  }

  try {
    const { hostname } = new URL(url);
    return hostname.replace(/^www\./i, '') || fallback || '';
  } catch {
    return fallback || '';
  }
}

function getEventKey(event) {
  return (
    event.aggregate_key ||
    [
      event.primary_source || event.source,
      event.primary_source_event_id || event.source_event_id || event.id || event.title || '',
      event.starts_at || '',
    ]
      .filter(Boolean)
      .join(':')
  );
}

function getDateParts(value) {
  if (!value) {
    return { date: 'Neuvedeno', time: '', hasTime: false };
  }

  try {
    const date = parseISO(value);
    const hours = date.getUTCHours();
    const minutes = date.getUTCMinutes();
    const hasTime = !(hours === 0 && minutes === 0);
    return {
      date: format(date, 'd.M.yyyy'),
      time: hasTime ? format(date, 'HH:mm') : '',
      hasTime,
    };
  } catch {
    return { date: 'Neuvedeno', time: '', hasTime: false };
  }
}

function getPreviewText(text, isExpanded) {
  if (!text) {
    return { display: 'Neuvedeno', isTruncated: false };
  }

  const value = text.trim();
  if (isExpanded || value.length <= MAX_PREVIEW_LENGTH) {
    return { display: value, isTruncated: value.length > MAX_PREVIEW_LENGTH };
  }

  return { display: `${value.slice(0, MAX_PREVIEW_LENGTH).trimEnd()}…`, isTruncated: true };
}

function App() {
  const [formState, setFormState] = useState(DEFAULT_FILTERS);
  const [activeFilters, setActiveFilters] = useState(DEFAULT_FILTERS);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [availableSources, setAvailableSources] = useState([]);
  const [availableCategories, setAvailableCategories] = useState([]);
  const [expandedDescriptions, setExpandedDescriptions] = useState({});
  const [expandedPrices, setExpandedPrices] = useState({});

  const fetchEvents = useCallback(async (filters) => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch(`${API_BASE_URL}/api/events${buildQuery(filters)}`);
      if (!response.ok) {
        throw new Error(`Server odpověděl chybou (${response.status})`);
      }

      const payload = await response.json();
      setEvents(Array.isArray(payload.events) ? payload.events : []);
      setLastRefreshed(new Date());
    } catch (err) {
      setError(err.message || 'Nepodařilo se načíst události.');
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setCurrentPage(1);
    fetchEvents(activeFilters);
  }, [activeFilters, fetchEvents]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadMeta() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/events/meta`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Meta endpoint responded with ${response.status}`);
        }
        const payload = await response.json();
        if (Array.isArray(payload.sources)) {
          setAvailableSources(payload.sources);
        }
        if (Array.isArray(payload.categories)) {
          setAvailableCategories(payload.categories);
        }
      } catch (metaError) {
        // Silently ignore meta errors; fall back to event-derived data
        if (metaError.name !== 'AbortError') {
          console.warn('Unable to load metadata', metaError);
        }
      }
    }

    loadMeta();

    return () => controller.abort();
  }, []);

  const handleSubmit = (event) => {
    event.preventDefault();
    setActiveFilters(formState);
  };

  const handleReset = () => {
    setFormState(DEFAULT_FILTERS);
    setActiveFilters(DEFAULT_FILTERS);
    setCurrentPage(1);
  };

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormState((prev) => ({ ...prev, [name]: value }));
  };

  const sourceOptions = useMemo(() => {
    if (availableSources.length > 0) {
      return [...availableSources];
    }
    const distinct = new Set(events.map((item) => item.source).filter(Boolean));
    return Array.from(distinct).sort();
  }, [availableSources, events]);

  const categoryOptions = useMemo(() => {
    const source = availableCategories.length > 0 ? availableCategories : events.map((item) => item.category);
    const distinct = new Set(source.filter(Boolean));
    distinct.add('Nezařazeno');
    return Array.from(distinct).sort((a, b) => a.localeCompare(b, 'cs'));
  }, [availableCategories, events]);

  const lastUpdatedLabel = useMemo(() => {
    if (!lastRefreshed) {
      return 'Načítám data...';
    }

    return `Naposledy aktualizováno: ${format(lastRefreshed, 'd.M.yyyy HH:mm')}`;
  }, [lastRefreshed]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(events.length / PAGE_SIZE)), [events.length]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedEvents = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return events.slice(start, start + PAGE_SIZE);
  }, [events, currentPage]);

  const eventsCountLabel = loading ? 'Načítám...' : `${events.length} událostí`;
  const paginationLabel = loading || events.length === 0 ? '' : totalPages > 1 ? `Stránka ${currentPage} / ${totalPages}` : '';
  const canGoPrev = currentPage > 1;
  const canGoNext = currentPage < totalPages;

  const goToPreviousPage = () => {
    if (canGoPrev) {
      setCurrentPage((prev) => Math.max(1, prev - 1));
    }
  };

  const goToNextPage = () => {
    if (canGoNext) {
      setCurrentPage((prev) => Math.min(totalPages, prev + 1));
    }
  };

  const toggleDescription = useCallback((key) => {
    setExpandedDescriptions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const togglePrice = useCallback((key) => {
    setExpandedPrices((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>Event Explorer</h1>
          <p className="app-subtitle">
            Aktuální přehled kulturních akcí v regionu.
          </p>
        </div>
        <div className="status-panel">
          <span>{lastUpdatedLabel}</span>
          <span>{eventsCountLabel}</span>
          {paginationLabel && <span>{paginationLabel}</span>}
        </div>
      </header>

      <section className="filters">
        <form className="filters-form" onSubmit={handleSubmit}>
          <div className="filter-field">
            <label htmlFor="search">Hledat</label>
            <input
              id="search"
              name="search"
              type="text"
              placeholder="Např. kino, koncert, trh..."
              value={formState.search}
              onChange={handleChange}
            />
          </div>

          <div className="filter-field">
            <label htmlFor="startDate">Od data</label>
            <input
              id="startDate"
              name="startDate"
              type="date"
              value={formState.startDate}
              onChange={handleChange}
            />
          </div>

          <div className="filter-field">
            <label htmlFor="endDate">Do data</label>
            <input
              id="endDate"
              name="endDate"
              type="date"
              value={formState.endDate}
              onChange={handleChange}
            />
          </div>

          <div className="filter-field">
            <label htmlFor="source">Zdroj</label>
            <select
              id="source"
              name="source"
              value={formState.source}
              onChange={handleChange}
            >
              <option value="all">Všechny zdroje</option>
              {sourceOptions.map((source) => (
                <option key={source} value={source}>
                  {SOURCE_LABELS[source] || source}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="category">Kategorie</label>
            <select
              id="category"
              name="category"
              value={formState.category}
              onChange={handleChange}
            >
              <option value="all">Všechny kategorie</option>
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>

          <div className="filters-actions">
            <button type="submit" className="primary">
              Filtrovat
            </button>
            <button type="button" onClick={handleReset} className="ghost">
              Vymazat
            </button>
          </div>
        </form>
      </section>

      <section className="table-section">
        {error && <div className="alert">{error}</div>}
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Název</th>
                <th>Datum a čas</th>
                <th>Místo</th>
                <th>Cena</th>
                <th>Kategorie</th>
                <th>Zdroj</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="table-message">
                    Načítám události...
                  </td>
                </tr>
              )}

              {!loading && events.length === 0 && (
                <tr>
                  <td colSpan={6} className="table-message">
                    Pro zvolená kritéria nebyly nalezeny žádné události.
                  </td>
                </tr>
              )}

              {!loading &&
                paginatedEvents.map((event) => {
                  const eventSources =
                    Array.isArray(event.sources) && event.sources.length > 0
                      ? event.sources
                      : [
                          {
                            source: event.source,
                            source_event_id: event.source_event_id,
                            url: event.url,
                            price: event.price,
                          },
                        ];

                  const rowKey = getEventKey(event);
                  const startParts = getDateParts(event.starts_at);
                  const endParts = event.ends_at ? getDateParts(event.ends_at) : null;
                  const showRange =
                    endParts &&
                    (endParts.date !== startParts.date || (endParts.hasTime && endParts.time !== startParts.time));

                  const descriptionPreview = getPreviewText(event.description, expandedDescriptions[rowKey]);
                  const pricePreview = getPreviewText(event.price, expandedPrices[rowKey]);
                  const shouldShowDescriptionToggle =
                    Boolean(event.description) && event.description.trim().length > MAX_PREVIEW_LENGTH;
                  const shouldShowPriceToggle =
                    Boolean(event.price) && event.price.trim().length > MAX_PREVIEW_LENGTH;

                  return (
                    <tr key={rowKey}>
                      <td data-label="Název">
                        <div className="event-name">{event.title}</div>
                        {event.description && (
                          <div className="event-description">
                            <span>{descriptionPreview.display}</span>
                            {shouldShowDescriptionToggle && (
                              <button
                                type="button"
                                className="link-button"
                                onClick={() => toggleDescription(rowKey)}
                              >
                                {expandedDescriptions[rowKey] ? 'Skrýt popisek' : 'Zobrazit celý popisek'}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td data-label="Datum a čas">
                        <div className="date-cell">
                          <div className="date-primary">{startParts.date}</div>
                          {startParts.time && <div className="date-time">{startParts.time}</div>}
                          {showRange && endParts && (
                            <div className="date-range">
                              <span className="date-range-separator">→</span>
                              <span>{endParts.date}</span>
                              {endParts.time && <span className="date-time">{endParts.time}</span>}
                            </div>
                          )}
                        </div>
                      </td>
                      <td data-label="Místo">{event.location || 'Neuvedeno'}</td>
                      <td data-label="Cena">
                        <div className="price-cell">
                          <span>{pricePreview.display}</span>
                          {shouldShowPriceToggle && (
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => togglePrice(rowKey)}
                            >
                              {expandedPrices[rowKey] ? 'Skrýt cenu' : 'Zobrazit celou cenu'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td data-label="Kategorie">
                        <span className="category-pill">{event.category || 'Nezařazeno'}</span>
                      </td>
                      <td data-label="Zdroj">
                        <div className="source-badges">
                          {eventSources.map((sourceItem) => {
                            const label = SOURCE_LABELS[sourceItem.source] || sourceItem.source;
                            const fallbackDomain =
                              SOURCE_DOMAINS[sourceItem.source] || SOURCE_DOMAINS[event.source] || '';
                            const eventUrls = Array.isArray(event.urls) ? event.urls : [];
                            const detailUrl =
                              sourceItem.url ||
                              eventUrls.find((candidate) => getDomain(candidate) === fallbackDomain) ||
                              event.url ||
                              eventUrls[0] ||
                              '';
                            const domain = detailUrl ? getDomain(detailUrl, fallbackDomain) : fallbackDomain;
                            return (
                              <div
                                key={`${sourceItem.source}-${sourceItem.source_event_id || domain}`}
                                className="source-pill"
                              >
                                <span className="source-name">{label}</span>
                                {domain && <span className="source-domain">{domain}</span>}
                                {detailUrl ? (
                                  <a href={detailUrl} target="_blank" rel="noreferrer" className="event-link">
                                    Detail
                                  </a>
                                ) : (
                                  <span className="muted">Bez odkazu</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        {!loading && events.length > 0 && totalPages > 1 && (
          <div className="pagination">
            <button
              type="button"
              className="pagination-button"
              disabled={!canGoPrev}
              onClick={goToPreviousPage}
            >
              Předchozí
            </button>
            <span className="pagination-status">
              {`Stránka ${currentPage} / ${totalPages}`}
            </span>
            <button
              type="button"
              className="pagination-button"
              disabled={!canGoNext}
              onClick={goToNextPage}
            >
              Další
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
