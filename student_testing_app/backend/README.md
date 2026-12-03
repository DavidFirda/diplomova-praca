# Backend — AdaptPy

Flask API, ktorý obsluhuje adaptívny testovací systém: autentifikáciu,
spúšťanie a vyhodnocovanie kódu študenta, adaptívny výber úloh (algoritmy),
štatistiky, dotazník a admin operácie.

> Spúšťanie a konfigurácia (Docker, `.env`) sú v hlavnom README v koreni projektu.

---

## Štruktúra

```
backend/
├── app.py                  # továreň aplikácie create_app(): konfigurácia, rozšírenia,
│                           #   blueprinty, routing stránok
├── extensions.py           # Flask-Migrate, Flask-Login (current_user), admin_required
├── bootstrap.py            # `flask bootstrap`: otázky, dotazník, admin účet, cvičenia
├── models.py               # databázové modely (SQLAlchemy)
├── migrations/             # verzionované migrácie DB (Alembic / Flask-Migrate)
│
├── routes/                 # API endpointy (Flask blueprinty)
│   ├── auth_routes.py      # registrácia, login, logout, reset hesla, dashboard
│   ├── api_routes.py       # predtest, hlavný test, odpovede, dotazník
│   ├── admin_routes.py     # servisné admin operácie (cez ADMIN_TOKEN)
│   ├── admin_api_routes.py # admin panel API (cez session + rola "admin")
│   ├── ulohy_routes.py     # Úlohy (samoštúdium) - študentské API (/api/ulohy)
│   └── admin_ulohy_routes.py # Úlohy v admin paneli (/api/admin/ulohy)
│
├── services/               # pomocné služby
│   ├── test_flow.py        # logika testov: kto je na rade, progres, stavový automat otázky
│   ├── capture_output.py   # spúšťa kód v sandboxe (runner) a porovnáva výstup
│   ├── code_runner.py      # HTTP klient pre izolovaný kontajner `runner`
│   ├── extract_starter_code.py # kostra kódu do editora (importy, hlavička triedy/funkcie, print)
│   ├── i18n.py             # jazyk hlášok pre UI: L("sk text", "en text") podľa cookie adaptpy_lang / "lang"
│   ├── knowledge.py        # model znalostí: úspešnosť po kategóriách/podkategóriách, vývoj v čase,
│   │                       #   história na zahriatie POMDP, HINT_CREDIT
│   ├── mail_utils.py       # odosielanie emailov (reset hesla)
│   ├── task_flow.py        # Úlohy: stavový automat (pokusy, asistent, riešenie, POMDP)
│   ├── task_selection.py   #   výber úlohy: podkategória (Thompson), profil chýb, DB alebo generovanie
│   ├── task_generator.py   #   generovanie úlohy modelom (Ollama) + overenie v sandboxe
│   ├── generated_store.py  #   vygenerované úlohy aj v CSV (tvar final_dataset.csv)
│   ├── mistakes.py         #   typy chýb (17, podľa rag_asistent/chyby.py) a ich rozpoznanie
│   ├── task_feedback.py    #   spätná väzba k nesprávnemu pokusu (bez prezradenia riešenia)
│   ├── task_agent.py       #   asistent (pravidlový; `reply()` sa dá nahradiť LLM)
│   ├── task_log.py         #   logovanie: tabuľka task_events + textový JSONL súbor
│   └── task_text.py        #   SK/EN texty pre Úlohy
│
├── taxonomy.py             # kategórie a podkategórie úloh (jediný zoznam v kóde)
│
└── algorithms/             # adaptívny výber úloh
    ├── random_selector.py  # náhodný výber (baseline)
    ├── q_learning.py       # Q-learning
    ├── q_selector.py       #   + selektor
    ├── pomdp.py            # POMDP
    ├── pomdp_selector.py   #   + selektor
    ├── pomdp_task_selector.py # POMDP selektor pre Úlohy (vlastný stav, negatívna odmena)
    └── storage.py          # atomický zápis stavu selektorov do JSON
```

---

## Databázové modely (`models.py`)

| Model | Popis |
|---|---|
| `Student` | Používateľ (login, email, heslo, **rola** user/admin) |
| `Question` | Programátorská úloha (zadanie, kategória, podkategória, koncepty, očakávaný výstup, `active`) |
| `StudentAnswer` | Odpoveď študenta na úlohu |
| `TestSummary` | Súhrn absolvovaného testu |
| `TestProgress` | Rozpracovaný/dokončený hlavný test a otázka, na ktorej študent skončil |
| `AnswerAttempt` | Počet použitých opráv na otázku (perzistentne, nie v pamäti procesu) |
| `StudentFeedback` | Vyplnený dotazník študenta |
| `FeedbackQuestion` | Otázka dotazníka (spravovateľná adminom) |
| `FeedbackResponse` | Odpoveď na otázku dotazníka |
| `AppSetting` | Nastavenia aplikácie (kľúč-hodnota), napr. `questionnaire_published` |
| `FeedbackMessage` | Správa z feedback formulára (dostupný vždy) |
| `TaskAssignment` | (`models_ulohy.py`) Úloha pridelená študentovi v Úlohách: stav `open/solved/failed/void`, počet pokusov, nápovedy, odmena POMDP |
| `TaskAttempt` | Každý pokus (aj nesprávny): `attempt_no` 1–5, kód, výstup, spätná väzba, správnosť |
| `TaskEvent` | Log všetkých interakcií v Úlohách (pridelenie, pokus, asistent, nápoveda, riešenie, zásahy admina) |

---

## API blueprinty

| Blueprint | Prefix | Autentifikácia | Obsah |
|---|---|---|---|
| `auth_bp` | `/api/auth` | session | registrácia, login, logout, reset hesla, dashboard |
| `api_bp` | `/api` | session / prístupový kód | predtest, test, odpovede, dotazník |
| `admin_bp` | `/api/admin` (servis) | `ADMIN_TOKEN` | servisné operácie |
| `admin_api_bp`| `/api/admin` | session + rola `admin` | správa používateľov a otázok dotazníka |
| (v `admin_api_bp`) | `GET/PUT /api/admin/sections` | session + rola `admin` | zapnutie/vypnutie **Testov** pre študentov (admin stránka `/admin-tests`, menu „Testy (správa)“) (`app_settings.tests_enabled`, predvolene zapnuté); vypnuté = skrytá karta na dashboarde, odkaz v menu aj API (`403 test.sectionDisabled`), admin ich vidí stále |
| `ulohy_bp` | `/api/ulohy` | session | Úlohy: `GET /current`, `POST /next`, `POST /submit`, `POST /agent` |
| `admin_ulohy_bp` | `/api/admin/ulohy` | session + rola `admin` | prehľad pokusov a logu, úprava/mazanie úloh používateľa |

Zoznam namapovaných stránok (URL → HTML) je v `app.py` v `PAGE_ROUTES`.

---

## Úlohy (samoštúdium, `services/task_flow.py`)

Rozhranie `/ulohy` funguje ako test. Výber ďalšej úlohy (`POST /api/ulohy/next`)
má štyri kroky:

1. **Kategória - POMDP** (`algorithms/pomdp_task_selector.py`, stav
   v `data/pomdp/pomdp_<id>_ulohy.json`): vyberie problémovú kategóriu taxonómie
   (`taxonomy.py`). Pri prvom vytvorení (alebo po zmene zoznamu kategórií) sa zahreje
   z doterajších výsledkov študenta (predtest, testy, úlohy) - `knowledge.pomdp_history`.
2. **Podkategória - podľa úspešnosti** (`task_selection.choose_subcategory`, Thompson
   sampling): pre každú podkategóriu sa vyžrebuje θ ~ Beta(1 + body, 1 + úlohy − body)
   a vyberie sa najnižšie θ. Slabé podkategórie prídu na rad najčastejšie, ale neskúšané
   (Beta(1,1)) aj neisté majú vždy šancu, takže sa postupne precvičia všetky.
3. **Štýl chyby - profil študenta** (`task_selection.mistake_profile`): pri každom
   nesprávnom pokuse sa určí typ chyby (`services/mistakes.py`, 17 typov z
   `rag_asistent/chyby.py`: syntax/runtime podľa chyby z runnera, logické chyby podľa
   porovnania s mutáciami referenčného riešenia) a uloží sa do `task_attempts.mistake_type`.
   Z posledných `PROFILE_TASKS = 5` úloh podkategórie (inak kategórie) sa vezme najčastejší
   typ; ak študent posledné `OVERCOME_STREAK = 2` úlohy vyriešil na prvý pokus bez nápovedy,
   chybu už prekonal a profil je prázdny.
4. **Úloha z DB alebo generovanie** (`task_selection.plan`): najprv sa hľadá aktívna,
   študentom **ešte nevidená** úloha s rovnakou kategóriou, podkategóriou a typom chyby
   (`questions.mistake_type` = typ chyby v `IncorrectOutput`; pri úlohách z datasetu sa
   určí staticky pri `flask bootstrap`). Ak profil nie je, stačí kategória + podkategória.
   Ak taká úloha nie je, **vygeneruje sa** (`task_generator.py`, pozri hlavný README →
   *Generovanie úloh*). Ak generovanie nejde (vypnuté, model nedostupný, úloha neprešla
   kontrolou), použije sa nevidená úloha podkategórie → kategórie → inej kategórie.

Admin môže na stránke `/admin-user-ulohy?uid=<id>` nastaviť, že **ďalšia úloha študenta sa
vygeneruje** (jednorazovo, voliteľne v zvolenej podkategórii) - úloha z DB sa vtedy nehľadá.
Príznak je v `app_settings` (`taskgen_force_<id>`) a zmaže sa pri ďalšej pridelenej úlohe;
v logu je `task_assigned.forced = true`.

Študent **nikdy nedostane tú istú úlohu dvakrát** (kontrola cez `task_assignments`).
Vygenerovaná úloha sa uloží do `questions` (`source = "generated"`, ID od 900001) aj do CSV,
takže ďalší študenti ju dostanú z DB bez volania modelu. Každý výber sa loguje ako udalosť
`task_assigned` (úroveň výberu, podkategória, typ chyby študenta a úlohy), generovanie ako
`task_generated` / `task_generation_failed` - admin to vidí na `/admin-user-ulohy?uid=<id>`.
Pravidlá (konštanty v `task_flow.py`):

- študent má `MAX_ATTEMPTS = 5` pokusov; prvý robí bez pomoci,
- po nesprávnom pokuse dostane spätnú väzbu (čo bolo zle), kód musí opraviť sám,
- po `AGENT_AFTER_WRONG = 2` nesprávnych pokusoch vyskočí asistent (max. 3 nápovedy),
- po správnej odpovedi alebo 5. pokuse sa ukáže správne riešenie; po 5. nesprávnom
  pokuse je úloha označená ako nesprávna a do POMDP ide negatívna odmena
  (`FAILED_TASK_REWARD = -10`),
- rovnaký kód ako predtým a prázdny/nezmenený kód sa nepočítajú ako pokus;
  nedostupný runner vráti 503 a pokus sa nepočíta.

Logovanie: každá udalosť ide do tabuľky `task_events` **a** do textového súboru
`data/ulohy_logs/student_<id>.jsonl` (cesta sa mení cez `TASK_LOG_DIR`; v Docker
compose je mount `ULOHY_LOGS_MOUNT`, predvolene `./ulohy_logs`). Každý pokus (aj
nesprávny) je naviac v `task_attempts` s poradovým číslom pokusu - admin ho vidí
na stránke `/admin-user-ulohy?uid=<id>`. Úprava správnosti adminom nemení stav POMDP.

---

## Schéma DB a štart (`entrypoint.sh`)

Schému spravuje **Flask-Migrate (Alembic)**, nie `db.create_all()`. Pri štarte
kontajnera (`entrypoint.sh`) bežia **raz**, ešte pred workermi:

1. `flask db upgrade` — aplikuje migrácie z `migrations/versions/`. Prvá
   (`0001_baseline`) je idempotentná: na prázdnej DB vytvorí tabuľky, na DB
   z predošlých verzií len doplní chýbajúce stĺpce a dáta nechá.
2. `flask bootstrap` — zosúladí otázky s `final_dataset.csv` (nové vloží, zmenené
   prepíše, chýbajúce deaktivuje; pri zmene kategórie prepíše kategóriu aj pri starých
   odpovediach a úlohách; vygenerované úlohy nedeaktivuje a chýbajúce doplní z CSV
   `GENERATED_TASKS_CSV`), naplní otázky dotazníka, admin účet
   (`ADMIN_LOGIN` / `ADMIN_PASSWORD`) a cvičenia. Idempotentné.
3. `gunicorn` — workery už nič nemenia v schéme ani nenapĺňajú DB.

Zmena modelu = nová migrácia (v priečinku `backend/`):

```bash
flask --app app db migrate -m "popis zmeny"   # vygeneruje súbor v migrations/versions
flask --app app db upgrade                    # aplikuje ho
```

Vygenerovaný súbor vždy skontroluj (Alembic nepozná premenovania stĺpcov).

---

## Prihlásenie (Flask-Login)

Prihlásený študent je `current_user`; chránené endpointy majú `@login_required`
(401 s JSON chybou) alebo `@admin_required` z `extensions.py` (401/403).
`student_id` sa **nikdy** neberie z tela požiadavky. Session je server-side
v DB (Flask-Session), cookie nesie len podpísané ID.

---

## Predtest a hlavný test (`services/test_flow.py`)

- **Predtest** má pevný zoznam 12 otázok na serveri. Progres sa odvodzuje zo
  `StudentAnswer`: `GET /api/pretest/state` vráti prvú nezodpovedanú otázku, takže
  po návrate pokračuje tam, kde študent skončil. Predtest je hotový až po všetkých
  otázkach (odomkne hlavný test).
- **Hlavný test** (30 otázok) má progres v `test_progress` (session `main-N` +
  rozpracovaná otázka). Stratégia výberu sa určuje podľa ID študenta:
  `id % 3` = 1 Random, 2 Q-learning, 0 POMDP.
- **Odpoveď** (`POST /api/test/answer`): server overí, že ide o otázku, ktorá je
  na rade, spustí kód v sandboxe a výsledok vyhodnotí stavovým automatom
  `QuestionFlow` (knižnica `transitions`): `open → retry → closed` — jedna oprava
  po nesprávnej odpovedi, potom je výsledok konečný.
- **Súbežnosť:** zápisy jedného študenta sú serializované riadkovým zámkom
  (`lock_student`), rôzni študenti sa neblokujú. Počas behu kódu sa DB spojenie
  uvoľňuje do poolu. Stav selektorov (Q-learning, POMDP) je v súboroch pod
  `data/` a zapisuje sa atomicky.

---

## Spúšťanie kódu študenta (`services/capture_output.py`)

Kód študenta aj referenčné riešenie sa spúšťajú v izolovanom kontajneri
`runner` (časový limit, limity CPU/pamäte, bez siete) — **nie** v procese
backendu. Výstup sa porovnáva s očakávaným bez `eval` (`ast.literal_eval`,
čísla s toleranciou 0,01). Ak je `runner` nedostupný, odpoveď sa nezapíše
(HTTP 503) a študent to môže skúsiť znova.

---

## Rate limiting (`auth_routes.py`)

Login a reset hesla majú jednoduchý **in-memory** rate limiter (obmedzenie
počtu pokusov za časové okno).

Implementácia je v **`services/rate_limiter.py`** a používa **Redis** (zdieľané
počítadlo cez sliding-window sorted set), takže limit platí **naprieč všetkými
gunicorn workermi**. Redis službu poskytuje `docker-compose.yml` a prepája sa
cez premennú `REDIS_URL`.

> Ak `REDIS_URL` nie je nastavený alebo je Redis nedostupný, limiter automaticky
> prepne na **in-memory** režim (fallback) — aplikácia funguje aj bez Redisu
> (napr. pri lokálnom vývoji), ale limit vtedy platí len v rámci jedného procesu.

---

## Závislosti

Zoznam v `requirements.txt`. Kľúčové: Flask, Flask-SQLAlchemy, Flask-Migrate,
Flask-Login, Flask-Session, Flask-CORS, transitions, python-dotenv, psycopg2
(Postgres), gunicorn.
