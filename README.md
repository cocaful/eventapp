# Kvíz Středozemě

Jednoduchá kvízová aplikace na téma Pán prstenů a dílo J.R.R. Tolkiena. Otázky i vysvětlení generuje AI (Claude API).

## Funkce

- AI generované kvízové otázky s 4 možnostmi
- Vysvětlení ke každé odpovědi s kontextem z Tolkienova díla
- Textové pole pro upřesnění tématu (Silmarillion, Elfové, Bitvy...)
- 4 úrovně obtížnosti
- Nápovědy k otázkám
- Sledování skóre

## Spuštění

```bash
# 1. Naklonuj repo a nastav API klíč
cp .env.example .env
# Uprav .env a vlož svůj Anthropic API klíč

# 2. Spusť PHP server
cd public
php -S localhost:8000

# 3. Otevři v prohlížeči
# http://localhost:8000
```

## Požadavky

- PHP 8.1+ s curl rozšířením
- Anthropic API klíč (https://console.anthropic.com)
