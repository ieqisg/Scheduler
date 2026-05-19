# FEU Tech Schedule Recommender

A web app that scrapes course offerings from [SOLAR (FEU Tech)](https://solar.feutech.edu.ph/course/offerings) and generates all conflict-free schedule combinations ranked by your preferences.

---

## Features

- Logs into SOLAR using your session cookie — no credentials stored
- Scrapes all available sections for any term and school year
- Generates every valid conflict-free combination of your chosen courses
- Ranks schedules by: fewest F2F days → fewest F2F sections → fewest early starts → most available slots
- Includes sections with 0 remaining slots (useful for waitlisting)
- Clean web UI with per-schedule breakdown and slot availability

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18+
- A valid SOLAR session cookie (`PHPSESSID`)

### Install

```bash
git clone https://github.com/your-username/feutech-scheduler.git
cd feutech-scheduler
npm install
npx playwright install chromium
```

### Run

```bash
npm run dev      # development (nodemon — auto-restarts on changes)
npm start        # production
```

Then open **http://localhost:3000** in your browser.

---

## Getting Your PHPSESSID

SOLAR uses multi-factor authentication, so you log in manually and copy the session cookie:

1. Log in at [solar.feutech.edu.ph](https://solar.feutech.edu.ph)
2. Open DevTools with **F12**
3. Go to **Application** → **Storage** → **Cookies** → click the site URL
4. Find the cookie named `PHPSESSID` and copy its value
5. Paste it into the web app when prompted

> Sessions expire periodically. If you get a "session expired" error, grab a fresh cookie.

---

## How to Use

1. Paste your `PHPSESSID` into the cookie field
2. Select your **Term** and **School Year**
3. Type each course code and click **Add** (e.g. `CCS0001`, `CS0033`)
4. Click **Find Schedules**

The app will scrape SOLAR, generate all conflict-free combinations, and display them ranked by preference.

---

## Ranking Logic

All conflict-free schedules are kept — nothing is excluded based on time or day count. They are sorted by:

| Priority | Criterion |
|---|---|
| 1st | Fewest face-to-face days |
| 2nd | Fewest face-to-face sections |
| 3rd | Fewest early starts (F2F sections before 9:00 AM) |
| 4th | Most total remaining slots |

**Face-to-face days:** Monday, Wednesday, Thursday, Saturday  
**Online days:** Tuesday, Friday

---

## Project Structure

```
├── server.js        # Express backend — scraping, filtering, schedule generation, API
├── public/
│   └── index.html   # Single-page web UI
├── package.json
└── README.md
```

---

## API

### `POST /api/recommend`

**Request**
```json
{
  "phpsessid": "your_session_value",
  "courses": ["CCS0001", "CS0033"],
  "term": "1",
  "schoolYear": "20262027"
}
```

**Response**
```json
{
  "schedules": [
    {
      "f2fDays": ["F"],
      "f2fCount": 0,
      "earlyF2fCount": 0,
      "totalRemaining": 40,
      "sections": [
        {
          "COURSE": "CCS0001",
          "SECTION": "TC05",
          "CLASS SIZE": "40",
          "REMAINING": "40",
          "DAY": "F",
          "TIME": "16:00:00-18:40:00",
          "ROOM": "ONLINE",
          "type": "online"
        }
      ]
    }
  ],
  "unavailable": ["CS0033"],
  "sectionsByCourse": {}
}
```

| Field | Description |
|---|---|
| `schedules` | Top 20 conflict-free combinations, sorted by preference |
| `unavailable` | Courses with no sections found for the selected term |
| `sectionsByCourse` | All scraped sections per course (useful for debugging) |

---

## Dependencies

| Package | Purpose |
|---|---|
| `express` | Web server |
| `playwright` | Headless Chromium for scraping SOLAR |
| `cheerio` | HTML parsing |
| `axios` | HTTP client |
| `nodemon` | Dev server auto-restart |

---

## Notes

- The session cookie (`PHPSESSID`) is a plain PHP session ID — no other cookies are needed
- Schedule generation is capped at 5,000 combinations before sorting to keep response times fast
- The scraper selects the first available term/school year by default; the UI lets you choose any

---

## Possible Improvements

- Visual weekly timetable grid per schedule
- Export to PDF or image
- Filter by section type or program
- Toggle to hide 0-slot sections
