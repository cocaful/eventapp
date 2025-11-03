const DEFAULT_CATEGORY = 'Nezařazeno';

const CATEGORY_RULES = [
  {
    name: 'Přednášky & besedy',
    keywords: ['prednask', 'lecture', 'besed'],
  },
  {
    name: 'Workshop',
    keywords: ['workshop', 'workshopy'],
  },
  {
    name: 'Ples',
    keywords: ['ples', 'bál', 'ball'],
  },
  {
    name: 'Kino',
    keywords: ['kino', 'film', 'promítán', 'projekc', 'filmov'],
  },
  {
    name: 'Divadlo',
    keywords: ['divadlo', 'divadelní', 'hereck', 'muzikál', 'scén', 'premiéra'],
  },
  {
    name: 'Výstava & muzeum',
    keywords: ['výstava', 'muzeum', 'galerie', 'expozice', 'vernisáž'],
  },
  {
    name: 'Sport',
    keywords: [
      'sport',
      'fotbal',
      'hokej',
      'tenis',
      'běh',
      'turnaj',
      'volejbal',
      'basketbal',
      'plavání',
      'maraton',
      'cyklo',
      'šachy',
    ],
  },
];

function normalizeText(value) {
  if (!value) {
    return '';
  }

  return value
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function buildSearchCorpus(event, extra = {}) {
  const parts = [
    event.title,
    event.description,
    event.location,
    extra.detailText,
    extra.additionalText,
  ];

  return normalizeText(parts.filter(Boolean).join(' '));
}

function assignCategory(event, extra = {}) {
  if (event.category && event.category !== DEFAULT_CATEGORY) {
    return event.category;
  }

  const corpus = buildSearchCorpus(event, extra);

  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((keyword) => corpus.includes(normalizeText(keyword)))) {
      return rule.name;
    }
  }

  return DEFAULT_CATEGORY;
}

module.exports = {
  assignCategory,
  CATEGORY_RULES,
  DEFAULT_CATEGORY,
};
