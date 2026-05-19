const express = require('express');
const { chromium } = require('playwright');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const F2F_DAYS = new Set(['M', 'W', 'TH', 'S']);
const DAY_ORDER = { M: 0, T: 1, W: 2, TH: 3, F: 4, S: 5 };

function timeToMinutes(t) {
  const [h, m] = t.split(':');
  return parseInt(h) * 60 + parseInt(m);
}

function parseDays(dayStr) {
  const result = [];
  let s = dayStr.toUpperCase();
  while (s.length) {
    if (s.startsWith('TH'))     { result.push('TH'); s = s.slice(2); }
    else if (s.startsWith('M')) { result.push('M');  s = s.slice(1); }
    else if (s.startsWith('T')) { result.push('T');  s = s.slice(1); }
    else if (s.startsWith('W')) { result.push('W');  s = s.slice(1); }
    else if (s.startsWith('F')) { result.push('F');  s = s.slice(1); }
    else if (s.startsWith('S')) { result.push('S');  s = s.slice(1); }
    else s = s.slice(1);
  }
  return result;
}

function sectionType(section) {
  return parseDays(section.DAY).some(d => F2F_DAYS.has(d)) ? 'f2f' : 'online';
}


function hasConflict(a, b) {
  const sharedDays = parseDays(a.DAY).filter(d => parseDays(b.DAY).includes(d));
  if (!sharedDays.length) return false;
  const [startA, endA] = a.TIME.split('-').map(timeToMinutes);
  const [startB, endB] = b.TIME.split('-').map(timeToMinutes);
  return startA < endB && startB < endA;
}

function scheduleStats(schedule) {
  const f2fDays = new Set();
  let f2fCount = 0;
  let earlyF2fCount = 0;
  let totalRemaining = 0;
  for (const s of schedule) {
    totalRemaining += parseInt(s.REMAINING || 0);
    if (sectionType(s) === 'f2f') {
      f2fCount++;
      parseDays(s.DAY).filter(d => F2F_DAYS.has(d)).forEach(d => f2fDays.add(d));
      if (timeToMinutes(s.TIME.split('-')[0]) < 9 * 60) earlyF2fCount++;
    }
  }
  return { f2fDays: [...f2fDays], f2fCount, earlyF2fCount, totalRemaining };
}

function generateSchedules(courseGroups, limit = 5000) {
  const courses = Object.keys(courseGroups);
  const results = [];

  function backtrack(idx, current) {
    if (results.length >= limit) return;
    if (idx === courses.length) {
      results.push([...current]);
      return;
    }
    for (const section of courseGroups[courses[idx]]) {
      if (results.length >= limit) return;
      if (!current.some(s => hasConflict(s, section))) {
        current.push(section);
        backtrack(idx + 1, current);
        current.pop();
      }
    }
  }

  backtrack(0, []);
  return results;
}

async function scrapeOfferings(phpsessid, term, schoolYear) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  await context.addCookies([{
    name: 'PHPSESSID',
    value: phpsessid,
    domain: 'solar.feutech.edu.ph',
    path: '/',
  }]);

  const page = await context.newPage();
  await page.goto('https://solar.feutech.edu.ph/course/offerings', {
    waitUntil: 'load',
    timeout: 30000,
  });

  if (!page.url().includes('offerings')) {
    await browser.close();
    throw new Error('Session expired or invalid. Please get a fresh PHPSESSID.');
  }

  await page.evaluate(({ term, schoolYear }) => {
    const termSel = document.querySelector('select[name="term"]');
    if (termSel) termSel.value = term;
    const yearSel = document.querySelector('select[name="school_year"]');
    if (yearSel) yearSel.value = schoolYear;
  }, { term, schoolYear });

  await page.click('button[type="submit"], input[type="submit"], button:has-text("Submit")');

  try {
    await page.waitForSelector('table', { timeout: 15000 });
  } catch {
    await browser.close();
    throw new Error('Table did not load. Try again.');
  }

  const result = await page.evaluate(() => {
    const table = document.querySelector('table');
    if (!table) return { error: 'No table found' };

    const headers = [...table.querySelectorAll('thead th, thead td')].map(c => c.textContent.trim());
    const rows = [...table.querySelectorAll('tbody tr')].map(row => {
      const cells = [...row.querySelectorAll('td')];
      const obj = {};
      cells.forEach((c, i) => { obj[headers[i] || `col${i}`] = c.textContent.trim(); });
      return obj;
    }).filter(r => Object.values(r).some(v => v !== ''));

    return { data: rows };
  });

  await browser.close();

  if (result.error) throw new Error(result.error);
  return result.data;
}

app.post('/api/recommend', async (req, res) => {
  const { phpsessid, courses, term, schoolYear } = req.body;
  if (!phpsessid || !courses?.length || !term || !schoolYear) {
    return res.status(400).json({ error: 'PHPSESSID, term, school year, and at least one course code are required.' });
  }

  try {
    const allData = await scrapeOfferings(phpsessid, term, schoolYear);

    const targetCourses = courses.map(c => c.toUpperCase());

    // Group sections by course, filter by acceptability (no 0-slot filter for testing)
    const courseGroups = {};
    targetCourses.forEach(c => { courseGroups[c] = []; });

    allData.forEach(row => {
      const key = row.COURSE?.toUpperCase();
      if (courseGroups[key]) {
        courseGroups[key].push({ ...row, type: sectionType(row) });
      }
    });

    const unavailable = targetCourses.filter(c => !courseGroups[c].length);
    const available = Object.fromEntries(Object.entries(courseGroups).filter(([, s]) => s.length));

    const sectionsByCourse = Object.fromEntries(
      Object.entries(courseGroups).map(([c, sections]) => [
        c,
        [...sections].sort((a, b) => {
          const da = parseDays(a.DAY)[0], db = parseDays(b.DAY)[0];
          return (DAY_ORDER[da] ?? 9) - (DAY_ORDER[db] ?? 9);
        }),
      ])
    );

    if (!Object.keys(available).length) {
      return res.json({ schedules: [], unavailable, sectionsByCourse });
    }

    const rawSchedules = generateSchedules(available);

    const schedules = rawSchedules
      .map(s => {
        const stats = scheduleStats(s);
        const sorted = [...s].sort((a, b) => (DAY_ORDER[parseDays(a.DAY)[0]] ?? 9) - (DAY_ORDER[parseDays(b.DAY)[0]] ?? 9));
        const sections = sorted.map(sec => ({
          ...sec,
          earlyF2f: sectionType(sec) === 'f2f' && timeToMinutes(sec.TIME.split('-')[0]) < 9 * 60,
        }));
        return { sections, ...stats };
      })
      .sort((a, b) => {
        if (a.f2fDays.length !== b.f2fDays.length) return a.f2fDays.length - b.f2fDays.length;
        if (a.f2fCount !== b.f2fCount) return a.f2fCount - b.f2fCount;
        if (a.earlyF2fCount !== b.earlyF2fCount) return a.earlyF2fCount - b.earlyF2fCount;
        return b.totalRemaining - a.totalRemaining;
      })
      .slice(0, 20);

    res.json({ schedules, unavailable, sectionsByCourse });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = 3000;
app.listen(PORT, () => console.log(`Schedule recommender running at http://localhost:${PORT}`));
