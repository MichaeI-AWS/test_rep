# 2014 West Africa Ebola outbreak — cleaned and checked

A public dashboard built on a cleaned, validated version of the WHO Ebola
situation-report time series. The raw file was hand-digitised and has real
problems; this project fixes what can be fixed, flags what can't, validates the
result, and publishes it as a small static website.

**Live site:** _add your Vercel URL here after deploying_

## What's in here

```
data/country_timeseries_raw.csv   the raw file, unchanged (source: github.com/cmrivers/ebola)
clean_ebola.py                    step 1: clean + validate  -> output/
export_for_web.py                 step 2: export for the site -> public/data.js
output/                           cleaned CSV, flagged records, cleaning report
public/                           the website (this is what Vercel serves)
  index.html, styles.css, app.js    the dashboard, plain HTML/CSS/JS
  data.js                           generated data file
  ebola_tidy.csv, issues.csv        downloads linked from the page
vercel.json                       tells Vercel to serve public/ with no build step
```

## What the cleaning found

| # | Problem | What was done |
|---|---------|---------------|
| 1 | 16 columns like `Cases_Guinea` pack two variables into each header | Reshaped to one row per (date, country) |
| 2 | Dates stored as text, newest first | Parsed with an explicit format, sorted oldest first |
| 3 | `Day` column wrong on 8 rows | Recomputed from the date |
| 4 | 32 cumulative counts go *down* | Flagged; raw value kept, running-max column added |
| 5 | 1 row with more deaths than cases | Flagged, not altered |
| 6 | 24–90% of each column missing | Left as gaps; not imputed |

Seven validation checks run on the cleaned output (unique keys, sorted dates,
no negative counts, and so on). The export step re-runs them on the exact file
being published.

## Run it yourself

```bash
pip install -r requirements.txt
python clean_ebola.py
python export_for_web.py
```

Then open `public/index.html` in a browser. It works straight from disk, no
server needed.

## Deploy to Vercel

The site is static (no build step), so Vercel just serves the `public/` folder.

1. Put this folder in a GitHub repository.
2. Sign in at vercel.com with your GitHub account.
3. **Add New → Project**, pick the repository, click **Deploy**.
   `vercel.json` already sets the framework to "Other" and the output folder to
   `public`, so you don't need to change any settings.

Every push to the main branch redeploys automatically.

## Tech

Python 3 and pandas for the pipeline; vanilla HTML, CSS and JavaScript with a
hand-drawn SVG chart for the site (no frameworks, no chart library). Light and
dark mode, keyboard-accessible chart, data table view for every chart.
