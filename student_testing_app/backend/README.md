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
│   ├── knowledge.py        # štatistiky: úspešnosť po kategóriách/podkategóriách, odhad zvládnutia
│   │                       #   a jeho vývoj z modelu študenta, HINT_CREDIT
│   ├── student_model.py    # model študenta nad DB: výsledky -> pozorovania, prepočet, odmeny, profil pre AI
│   ├── mail_utils.py       # odosielanie emailov (reset hesla)
│   ├── task_flow.py        # Úlohy: stavový automat (pokusy, asistent, riešenie, POMDP)
│   ├── task_selection.py   #   výber úlohy: podkategória (ťah POMDP), profil chýb, DB alebo generovanie
│   ├── task_generator.py   #   generovanie úlohy modelom (Ollama) + overenie v sandboxe
│   ├── task_prefetch.py    #   generovanie na pozadí, kým študent rieši (vlákno, stav v app_settings)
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
    ├── pomdp.py            # POMDP (hlavný test)
    ├── pomdp_selector.py   #   + selektor
    ├── student_model.py    # MODEL ŠTUDENTA: BKT po konceptoch, odmena = zmena modelu, výber konceptu
    ├── pomdp_task_selector.py # POMDP pre Úlohy nad modelom študenta (snímka stavu do JSON)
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

1. **Kategória - POMDP nad modelom študenta** (`algorithms/pomdp_task_selector.py`,
   pozri časť *Model študenta* nižšie): pre každý koncept (podkategóriu) sa vyžrebuje
   možné zvládnutie b̃ ~ Beta(b (2 + n), (1 − b)(2 + n)) a z neho očakávaná odmena
   E[R] = 100 (1 − b̃) T_eff (G + (1 − G) · 0,5) · σ. Vyhrá koncept s najvyššou hodnotou,
   akcia POMDP je jeho kategória. Do úvahy prídu len koncepty, pre ktoré je nevidená úloha
   (alebo sa dá vygenerovať) - `student_model.available_kcs`.
2. **Podkategória - z toho istého ťahu** (`task_selection.choose_subcategory`): najvyššia
   vzorka v kategórii medzi podkategóriami, pre ktoré je úloha. Slabé a málo preskúmané
   koncepty prídu na rad najčastejšie, takže sa postupne precvičia všetky.
3. **Štýl chyby - profil študenta** (`task_selection.mistake_profile`): pri každom
   nesprávnom pokuse sa určí typ chyby (`services/mistakes.py`, 17 typov z
   `rag_asistent/chyby.py`: syntax/runtime podľa chyby z runnera, logické chyby podľa
   porovnania s mutáciami referenčného riešenia) a uloží sa do `task_attempts.mistake_type`.
   Z posledných `PROFILE_TASKS = 5` úloh podkategórie (inak kategórie) sa vezme najčastejší
   typ; ak študent posledné `OVERCOME_STREAK = 2` úlohy vyriešil na prvý pokus bez nápovedy,
   chybu už prekonal a profil je prázdny.
4. **Úloha z banky** (`task_selection.plan`): aktívna, študentom **ešte nevidená** úloha
   s rovnakou kategóriou, podkategóriou a typom chyby (`questions.mistake_type` = typ chyby
   v `IncorrectOutput`; pri úlohách z datasetu sa určí staticky pri `flask bootstrap`).
   Ak profil nie je, stačí kategória + podkategória.
5. **Úloha vygenerovaná na pozadí** (`services/task_prefetch.py`): ak v banke nie je, dostane
   úlohu, ktorú mu model v tejto kategórii pripravil vopred (`questions.generated_for`).
6. **Čakanie na generovanie**: ak pre túto kategóriu práve beží generovanie, študent počká
   najviac `AI_TASKGEN_WAIT = 30` s (`/next` vracia 202, frontend ukazuje len „Generujem ďalšiu
   úlohu…“ a pýta sa znova každé 2 s).
7. **Záloha z DB**: nevidená úloha podkategórie → kategórie → inej kategórie. Chýbajúca úloha
   sa zároveň začne generovať na pozadí na nabudúce.

Prvých `AI_TASKGEN_WARMUP = 5` úloh študenta je **len z DB** (bez čakania na model; profil chýb
sa ešte len skladá) - na pozadí sa medzitým pripravujú úlohy na ďalej.

**Generovanie na pozadí** (`task_prefetch.py`) - kým študent rieši úlohu:

- *pri pridelení úlohy a po nesprávnom pokuse* sa úloha pripraví do najpravdepodobnejšej slabej
  kategórie POMDP (`POMDPTaskSelector.likely_categories`, bez zmeny stavu), ktorá ešte nemá
  pripravenú úlohu ani vhodnú úlohu v banke; najviac 3 pripravené úlohy na študenta,
- *po skončení úlohy* (POMDP už pozná výsledok) sa o ďalšej úlohe **rozhodne hneď**
  (`task_flow.decide_next` - ťah POMDP, podkategória, typ chyby; ten istý výber ako po kliknutí,
  len skôr) a ak pre ňu nie je úloha, začne sa generovať presne táto,
- generuje sa vo vlákne po commite; pre študenta najviac 1 generovanie (nová informácia počas
  neho -> po ňom sa odhad zopakuje), spolu najviac `AI_TASKGEN_PREFETCH_PARALLEL` generovaní,
  AI asistent má prednosť (generovanie počká, kým študenti píšu asistentovi),
- stav je v `app_settings` (`taskgen_job_<id>`, `taskgen_next_<id>`, `taskgen_pending_<id>`),
  bežiace generovanie zapisuje každých 15 s tep - po reštarte backendu sa nečaká na mŕtve.

Admin môže na stránke `/admin-user-ulohy?uid=<id>` nastaviť, že **ďalšia úloha študenta sa
vygeneruje** (jednorazovo, voliteľne v zvolenej podkategórii) - úloha z DB sa vtedy nehľadá
a študent počká na vygenerovanú. Príznak je v `app_settings` (`taskgen_force_<id>`); v logu je
`task_assigned.forced = true`. Na tej istej stránke je vidieť aj generovanie na pozadí
(čo sa generuje, pripravené úlohy, koľko úloh z DB ešte ostáva).

Študent **nikdy nedostane tú istú úlohu dvakrát** (kontrola cez `task_assignments`).
Vygenerovaná úloha sa uloží do `questions` (`source = "generated"`, ID od 900001) aj do CSV,
takže ďalší študenti ju dostanú z DB bez volania modelu. Každý výber sa loguje ako udalosť
`task_assigned` (úroveň výberu, podkategória, typ chyby študenta a úlohy, prípadne ako dlho
študent čakal), generovanie na pozadí ako `task_prefetch` (spúšťač, výsledok, trvanie) - admin
to vidí na `/admin-user-ulohy?uid=<id>`.
Pravidlá (konštanty v `task_flow.py`):

- študent má `MAX_ATTEMPTS = 5` pokusov; prvý robí bez pomoci,
- po nesprávnom pokuse dostane spätnú väzbu (čo bolo zle), kód musí opraviť sám,
- po `AGENT_AFTER_WRONG = 2` nesprávnych pokusoch vyskočí asistent (max. 3 nápovedy),
- po správnej odpovedi alebo 5. pokuse sa ukáže správne riešenie; po 5. nesprávnom
  pokuse je úloha označená ako nesprávna,
- po skončení úlohy dostane POMDP odmenu = zmenu modelu študenta (`task_flow.apply_pomdp`,
  pozri *Model študenta*); nevyriešená úloha má zápornú odmenu, lebo odhad klesne,
- rovnaký kód ako predtým a prázdny/nezmenený kód sa nepočítajú ako pokus;
  nedostupný runner vráti 503 a pokus sa nepočíta.

Logovanie: každá udalosť ide do tabuľky `task_events` **a** do textového súboru
`data/ulohy_logs/student_<id>.jsonl` (cesta sa mení cez `TASK_LOG_DIR`; v Docker
compose je mount `ULOHY_LOGS_MOUNT`, predvolene `./ulohy_logs`). Každý pokus (aj
nesprávny) je naviac v `task_attempts` s poradovým číslom pokusu - admin ho vidí
na stránke `/admin-user-ulohy?uid=<id>`. Úprava správnosti adminom nemení stav POMDP.

---

## Model študenta (`algorithms/student_model.py`, `services/student_model.py`)

Jediné miesto, kde aplikácia vie, čo študent ovláda. Opis so vzorcami, simuláciou a súladom
s teóriou je v dokumente *Model študenta – návrh a prepojenie s POMDP* (projekt diplomovej práce).
Model sa nikam neukladá: pri každom použití sa **prepočíta z denníka** (`student_model.build`) -
predtest, testy, úlohy, pokusy, udalosti a správy asistenta. `data/pomdp/pomdp_<id>_ulohy.json`
je len snímka stavu (súbor pôvodného POMDP sa pri prvom zápise odloží ako `.old`).

**1. Znalosti (BKT po 20 konceptoch = podkategóriách `taxonomy.py`)**
- sila dôkazu e = hodnotenie za nápovedy (1 / 0,75 / 0,5 / 0,25) × faktor pokusu (1 / 0,8 / 0,65 / 0,55 / 0,5);
  nevyriešená úloha alebo **Neviem** e = 0; test 1 / 0,8 po oprave / 0; red flag a skúšanie naslepo
  = polovičná váha správneho riešenia; „nie som si istý“ pri správnom riešení e × 0,85,
- obťažnosť úlohy δ z výsledkov ostatných študentov (Rasch): G_q = σ(logit G − 0,5δ), S_q = σ(logit S + 0,5δ),
- predikcia P(C=1) = b(1 − S_q) + (1 − b)G_q (rov. 2.2), ukladá sa pred každým výsledkom,
- P(o|L) = e(1−S_q) + (1−e)S_q, P(o|¬L) = eG_q + (1−e)(1−G_q), post = Bayes, b' = post + (1 − post)·T_eff·m,
  T_eff = T (0,3 + 0,7 · pripravenosť kategórie); m = 1 vyriešená / 0,5 nevyriešená / 0,3 test,
- zabúdanie medzi sedeniami: b ← L0 + (b − L0)·0,5^(dni/60); zvládnutý koncept, ktorý klesol, je „na zopakovanie“,
- vedľajšie koncepty (`questions.concepts`) váha 0,3, koncept z typu chyby (`MISTAKE_KCS`) váha 0,4,
  neskúšaný koncept = 50 % P(L0) + 50 % priemer kategórie; zvládnuté od 0,95, slabá kategória < 0,6,
- parametre `Params` (P(L0) 0,30, G 0,15, S 0,10, T 0,15) alebo po kategóriách z
  `data/student_model_params.json` (`flask --app app student-model-fit --write`).

**2. Chyby:** skóre typov chýb s poklesom × 0,8 po úlohe (aktívna od 0,5); chyba, pri ktorej si bol
študent istý, +0,5. **3. Správanie:** čas 1. odoslania, intervaly, zmena kódu medzi pokusmi,
skúšanie naslepo (≥ 2 rýchle nesprávne pokusy s < 10 % zmenou alebo 2 nápovedy do 30 s), Neviem,
stagnácia (3 úlohy konceptu s odmenou ≤ 1 p. b. a b < 0,6 -> hodnota × 0,25 na 4 úlohy).
**4. Metakognícia a afekt:** nepovinná istota pri odoslaní (`task_attempts.self_confidence`) ->
kalibrácia a prehnaná istota; frustrácia (2 nevyriešené po sebe, stagnácia, rýchle zlyhania) a nuda
(3 ľahké úlohy po sebe) v aktuálnom sedení. **5. Dialóg:** správy s asistentom, nápovedy, žiadosti
o riešenie (`solution_requested`), zásahy strážcu, typ pomoci, angažovanosť po pomoci, závislosť na pomoci.

**POMDP a odmena**
- akcia = koncept s najvyššou hodnotou E[R]·σ·α (E[R] = 100(1 − b)T_eff(G + (1 − G)·0,5),
  σ stagnácia, α afekt: frustrácia 0,4 + P(úspech), nuda 1,4 − P(úspech)) s Thompsonovým vzorkovaním;
  v podkategórii úloha, ktorej P(úspech) je najbližšie k cieľu 0,7 (frustrácia 0,85, nuda 0,55),
- **odmena** R = 100 · Σ (b_po − b_pred) cez koncepty úlohy (p. b.), rozklad na diagnózu a učenie,
  v `task_assignments.reward` a v logu `pomdp_update`,
- **typ pomoci asistenta** (sokratovská otázka / nápoveda / vysvetlenie) podľa b, afektu, miskoncepcie
  a závislosti + naučená hodnota z odmeny pomoci R_ped = R_hlavný + 5·angažovanosť − 10·zásahy strážcu;
  ide do promptu LLM a do logu `agent_message` (`pedagogical_action`).

**Kto ho číta:** POMDP v Úlohách, výber úlohy, štatistiky (odhad, graf, „bez zlepšenia“, „na zopakovanie“),
AI asistent v Úlohách (profil + typ pomoci), admin (`/admin-user-ulohy` - karta *Model študenta*).
Hlavný test používa pôvodný POMDP (`algorithms/pomdp.py`), jeho odpovede do modelu vstupujú ako dôkazy.

**Príkazy:** `flask --app app recompute-rewards [--student ID]` (prepočet odmien),
`student-model-eval [--json]` (AUC, RMSE, kalibrácia), `student-model-fit [--write]` (parametre po
kategóriách, G a S ≤ 0,3), `student-model-export --out seq.json` (sekvencie pre `simulations/DKT_vs_BKT.py`).
Migrácia `0013` pridáva `task_attempts.self_confidence` a `task_assignments.gave_up`; endpoint
`POST /api/ulohy/give-up` (tlačidlo Neviem). Testy: `tests/test_student_model.py`, `tests/test_student_model_db.py`;
simulácie: `simulations/Simulation_StudentModel.py`, `simulations/DKT_vs_BKT.py`.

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
