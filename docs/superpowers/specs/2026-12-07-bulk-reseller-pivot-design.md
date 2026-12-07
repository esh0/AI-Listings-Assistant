# Plan #1 — Zawężenie produktu pod resellera

**Data:** 2026-12-07
**Status:** Design zatwierdzony, do implementacji
**Kontekst strategiczny:** 4 review Google Ads z rzędu pokazały ten sam wniosek — Ads dowozi tani konwertujący ruch (CPA 10,57, 44 generacje/26d), ale konwersja generacja→płatność = 0. Diagnostyka DB (2026-12-04): 52 userów / 0 płacących / tylko 2 zapisało ogłoszenie / 320 generacji gości. Wniosek: okazjonalny sprzedawca nie zapłaci — dostaje pełną wartość za darmo, a ChatGPT Plus to bezpośredni substytut. Strategia: zawęzić pod resellera (hurt), gdzie ChatGPT jest niewygodny.

**Sekwencja uzgodniona:** #1 (ten plan) najpierw → #2 (integracja 1-klik OLX/Allegro) dopiero PO walidacji, czyli po pierwszym płacącym resellerze. NIE budować miesięcy integracji przed walidacją.

---

## Zakres planu #1

Trzy filary (zatwierdzone):

1. **Bulk N×1 (rdzeń)** — hurtowe generowanie: N przedmiotów → N ogłoszeń na jednej platformie.
2. **Cennik + kopia RESELER** — jedno źródło danych cennika, bulk jako killer-feature.
3. **Landing pod resellera** — kopia hero pod wolumen.

**Poza zakresem (później):**
- Ads repozycjonowanie słów kluczowych — dopiero po walidacji bulk; wykonuje user ręcznie w Google Ads UI, assistant przygotuje listę.
- Multi-platforma (1 produkt → N platform) — drugi wymiar bulk, po walidacji N×1.
- Integracja listingu 1-klik (#2) — po pierwszym płacącym resellerze.
- Onboarding flow — brak dedykowanego dziś, osobny projekt.

---

## Filar 1 — Bulk N×1 (rdzeń)

### Decyzja architektoniczna: wersja A (pętla po stronie klienta)

Rozważone:
- **A. Klient pętli N× istniejący `/api/generate-ad`** — WYBRANE.
- **B. Nowy endpoint `/api/generate-ad/bulk` z `products[]`** — odrzucone: timeout Vercel serverless (60s) padnie przy N sekwencyjnych generacjach obrazowych; wymaga nowej `consumeCredits(n)` i obsługi częściowego sukcesu po stronie serwera.
- **C. Kolejka + background job** — odrzucone: over-engineering na walidację.

**Dlaczego A:** timeout Vercela sam wymusza klienta. Reużywa cały istniejący stack. Semantyka zdjęć w `lib/openai.ts` bez zmian — każdy produkt w bulk to nadal "jeden produkt, może mieć kilka zdjęć", dokładnie dzisiejszy model. Częściowy sukces naturalny (requesty niezależne).

### UI: `/dashboard/bulk`

- Guard: auth + `plan === "RESELER"` (wzór `app/dashboard/templates/page.tsx:16`). Non-RESELER → softwall lub redirect do cennika.
- **Wspólne ustawienia u góry** (jedna platforma = N×1): platforma, ton, stan, dostawa. Reużyj `ProductForm` lub jego części. Override per wiersz pominięty (YAGNI).
- **Lista wierszy-produktów.** Każdy wiersz:
  - zdjęcia **per wiersz** (1+, reużyj `UploadDropzone`, limit RESELER 8)
  - nazwa produktu (opcjonalna)
  - cena (opcjonalna: AI suggest / kwota / za darmo)
  - status: `pending` → `generating` → `done` / `error`
- Dodawanie/usuwanie wierszy.

### Flow generacji

1. Reseller dodaje wiersze, klik **"Generuj wszystkie (N kredytów)"**.
2. Guard klienta: `N <= creditsAvailable + boostCredits`. Inaczej CTA → `/pricing`.
3. Klient odpala requesty do istniejącego `POST /api/generate-ad` z **throttlingiem 3 naraz**.
4. Każdy wiersz: spinner → wynik (edytowalny tytuł/opis inline wzorem `AdResultMain`, limity per platforma) lub błąd + "Ponów".
5. Częściowy sukces dozwolony: np. 18 done / 2 error, reseller ponawia tylko błędne.

### Zapis

- Przycisk **"Zapisz wszystkie gotowe"** na dole → pętla po wierszach `done`, każdy N× `POST /api/ads` (istnieje).
- Alternatywa zapisu per wiersz pominięta na start (lazy — jeden przycisk wystarczy).

### Kredyty

- **1 produkt = 1 kredyt.** N produktów = N× istniejący `consumeCredit()` (`lib/credits.ts:63-98`, atomowy `updateMany WHERE gt:0`). Zero nowej matematyki, zero nowego pola DB.
- Kredyt zdejmowany na generację (nie na zapis), spójnie z dzisiejszym modelem. Każdy request `/api/generate-ad` sam zdejmuje 1 — bulk nic tu nie zmienia.

### Czego NIE ruszamy

- `lib/openai.ts` — semantyka "jeden produkt, wiele zdjęć" zostaje.
- Model kredytów — N× istniejący `consumeCredit`.
- `/api/generate-ad`, `/api/ads` — bez zmian.
- Zero nowego endpointu.

### Nowe / zmienione pliki

- **Nowy:** `app/dashboard/bulk/page.tsx` (guard RESELER).
- **Nowy:** `components/BulkGenerator.tsx` (`"use client"`: lista wierszy, throttle 3-naraz, zapis).
- **Edit:** `components/Sidebar.tsx` — link "Generowanie hurtowe" RESELER-only.
- **Reużyte:** `UploadDropzone`, `ProductForm` (lub części na wspólne ustawienia), `AdResultMain`.

---

## Filar 2 — Cennik + kopia RESELER

### Jedno źródło danych cennika

- Dziś `PLANS`/`BOOSTS` zduplikowane: `app/pricing/page.tsx:13-74` + `app/dashboard/pricing/page.tsx:11-72`.
- **Nowy `lib/pricing.ts`** eksportuje `PLANS` + `BOOSTS`. Oba cenniki importują zamiast lokalnych tablic. DRY debt znika.
- `CREDIT_LIMITS` / `IMAGE_LIMITS` z `lib/credits.ts` **NIE przenoszone** — to logika serwerowa, cennik to kopia marketingowa; zostają osobno.

### Bulk jako killer-feature RESELER

- Do cech RESELER dochodzi na górze: "Generowanie hurtowe — wystaw wiele przedmiotów naraz".
- Reszta kopii bez zmian. Wyróżnienie (`highlighted: true` + badge "Najpopularniejszy") i kolejność FREE→STARTER→RESELER zostają — badge już wyróżnia RESELER, przestawianie = kosmetyka, nie walidacja.

### Pliki

- **Nowy:** `lib/pricing.ts`.
- **Edit:** `app/pricing/page.tsx`, `app/dashboard/pricing/page.tsx` (import + nowa cecha bulk).

---

## Filar 3 — Landing pod resellera

- **Tylko kopia, zero nowej logiki.**
- Hero headline/sub pod wolumen ("wystaw wiele przedmiotów naraz"), nie "jedno ogłoszenie". Dokładne brzmienie — 2-3 warianty do wyboru przy implementacji.
- Jedna wzmianka/sekcja o hurcie z CTA → RESELER/cennik.
- **Guest form zostaje** (`app/page.tsx`, `LandingForm.tsx` bez zmian) — gość to wciąż top lejka (320 generacji). Landing mówi do obu: gość próbuje za darmo, reseller widzi hurt.
- Ewentualnie SEO title/description pod "generator hurtowy" — decyzja przy implementacji.

### Pliki

- **Edit:** `app/page.tsx` (hero copy + sekcja hurt), ewentualnie metadata.

---

## Zastrzeżenie

Filary 2+3 to optymalizacja konwersji PRZED walidacją — minimum teraz, iteracja po pierwszym płacącym resellerze. Filar 1 (bulk) jest konieczny żeby reseller miał za co zapłacić (bez niego produkt = ChatGPT), więc buduje się przed płatnością słusznie.

## Workflow

- Branch `develop` → PR → `master` po testach. NIGDY commit bezpośrednio na master.
- CHANGELOG.md zaktualizować przed merge do master.
- Commit jako esh0.pl@gmail.com, tylko pliki związane ze zmianą.
