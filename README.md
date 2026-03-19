# Kvíz Středozemě

Jednoduchá kvízová aplikace na téma Pán prstenů a dílo J.R.R. Tolkiena. Otázky i vysvětlení generuje AI (Google Gemini — zdarma).

## Funkce

- AI generované kvízové otázky s 4 možnostmi
- Vysvětlení ke každé odpovědi s kontextem z Tolkienova díla
- Textové pole pro upřesnění tématu (Silmarillion, Elfové, Bitvy...)
- 4 úrovně obtížnosti
- Nápovědy k otázkám
- Sledování skóre

## Spuštění

```bash
# 1. Získej zdarma Gemini API klíč na https://aistudio.google.com/apikey
cp .env.example .env
# Uprav .env a vlož svůj Gemini API klíč

# 2. Spusť PHP server
cd public
php -S localhost:8000

# 3. Otevři v prohlížeči
# http://localhost:8000
```

## Požadavky

- PHP 8.1+ s curl rozšířením
- Google Gemini API klíč (zdarma na https://aistudio.google.com/apikey)
